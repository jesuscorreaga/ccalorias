from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from bson import ObjectId
from fastapi.testclient import TestClient
from google.genai import errors as genai_errors

import main


class ColeccionUsuariosFalsa:
    def __init__(self, documentos=None):
        self.documentos = list(documentos or [])

    async def find_one(self, filtro, collation=None):
        if "_id" in filtro:
            return next(
                (doc for doc in self.documentos if doc["_id"] == filtro["_id"]),
                None,
            )
        email = filtro["email"].lower()
        return next(
            (doc for doc in self.documentos if doc["email"].lower() == email),
            None,
        )

    async def update_one(self, filtro, actualizacion):
        usuario = await self.find_one(filtro)
        if usuario is None:
            return SimpleNamespace(matched_count=0)
        usuario.update(actualizacion["$set"])
        return SimpleNamespace(matched_count=1)

    async def insert_one(self, documento):
        documento = dict(documento)
        documento["_id"] = ObjectId()
        self.documentos.append(documento)
        return SimpleNamespace(inserted_id=documento["_id"])


class CursorFalso:
    def __init__(self, documentos):
        self.documentos = documentos

    def sort(self, campo, orden):
        self.documentos.sort(
            key=lambda documento: documento[campo],
            reverse=orden < 0,
        )
        return self

    def __aiter__(self):
        self.indice = 0
        return self

    async def __anext__(self):
        if self.indice >= len(self.documentos):
            raise StopAsyncIteration
        documento = self.documentos[self.indice]
        self.indice += 1
        return documento


class ResultadoAgregadoFalso:
    def __init__(self, resultado):
        self.resultado = resultado

    async def to_list(self, limite):
        return self.resultado[:limite]


class ColeccionRegistrosFalsa:
    def __init__(self, documentos=None, agregado=None):
        self.documentos = list(documentos or [])
        self.agregado = agregado

    async def insert_one(self, documento):
        self.documentos.append(documento)

    def find(self, filtro):
        return CursorFalso(
            [
                documento
                for documento in self.documentos
                if documento["usuario_id"] == filtro["usuario_id"]
                and filtro["fecha_hora"]["$gte"]
                <= documento["fecha_hora"]
                < filtro["fecha_hora"]["$lt"]
            ]
        )

    def aggregate(self, pipeline):
        return ResultadoAgregadoFalso(self.agregado or [])


@pytest.fixture
def cliente():
    return TestClient(main.app)


@pytest.fixture
def usuarios(monkeypatch):
    coleccion = ColeccionUsuariosFalsa()
    monkeypatch.setattr(main, "db", SimpleNamespace(usuarios=coleccion))
    return coleccion


def test_registro_crea_usuario_y_no_guarda_contrasena_plana(
    cliente, usuarios, monkeypatch
):
    monkeypatch.setattr(main.pwd_context, "hash", lambda password: f"hash:{password}")

    respuesta = cliente.post(
        "/auth/register",
        json={"email": "Ana@Correo.com", "password": "Clave123"},
    )

    assert respuesta.status_code == 200
    assert respuesta.json()["email"] == "ana@correo.com"
    assert respuesta.json()["meta_calorias_diaria"] == 2000
    assert len(usuarios.documentos) == 1
    assert usuarios.documentos[0]["password_hash"] == "hash:Clave123"
    assert "password" not in usuarios.documentos[0]


def test_registro_rechaza_email_duplicado(cliente, usuarios):
    usuarios.documentos.append(
        {"_id": ObjectId(), "email": "ana@correo.com", "password_hash": "hash"}
    )

    respuesta = cliente.post(
        "/auth/register",
        json={"email": "ANA@CORREO.COM", "password": "Clave123"},
    )

    assert respuesta.status_code == 400
    assert len(usuarios.documentos) == 1


@pytest.mark.parametrize(
    "datos",
    [
        {"email": "no-es-email", "password": "Clave123"},
        {"email": "ana@correo.com", "password": "corta"},
        {"email": "ana@correo.com", "password": "a" * 73},
    ],
)
def test_registro_rechaza_datos_invalidos(cliente, usuarios, datos):
    respuesta = cliente.post("/auth/register", json=datos)

    assert respuesta.status_code == 422
    assert usuarios.documentos == []


def test_login_correcto_devuelve_token(cliente, usuarios, monkeypatch):
    usuario_id = ObjectId()
    usuarios.documentos.append(
        {
            "_id": usuario_id,
            "email": "ana@correo.com",
            "password_hash": "hash-correcto",
        }
    )
    monkeypatch.setattr(main.pwd_context, "verify", lambda clave, hash_: clave == "Clave123")

    respuesta = cliente.post(
        "/auth/login",
        json={"email": "ANA@CORREO.COM", "password": "Clave123"},
    )

    assert respuesta.status_code == 200
    assert respuesta.json()["token_type"] == "bearer"
    assert main.jwt.decode(
        respuesta.json()["access_token"],
        main.JWT_SECRET,
        algorithms=[main.JWT_ALGORITHM],
    )["sub"] == str(usuario_id)


@pytest.mark.parametrize(
    "documento, password",
    [
        (None, "Clave123"),
        ({"_id": ObjectId(), "email": "ana@correo.com", "password_hash": "hash"}, "mal"),
        (
            {"_id": ObjectId(), "email": "ana@correo.com", "password_hash": None},
            "Clave123",
        ),
    ],
)
def test_login_rechaza_usuario_o_contrasena_incorrectos(
    cliente, usuarios, monkeypatch, documento, password
):
    if documento:
        usuarios.documentos.append(documento)
    monkeypatch.setattr(main.pwd_context, "verify", lambda clave, hash_: False)

    respuesta = cliente.post(
        "/auth/login",
        json={"email": "ana@correo.com", "password": password},
    )

    assert respuesta.status_code == 401
    assert respuesta.json()["detail"] == "Email o contraseña incorrectos"


@pytest.fixture
def entorno_foto(monkeypatch):
    usuario = {"_id": ObjectId(), "meta_calorias_diaria": 2000}
    registros = ColeccionRegistrosFalsa()
    monkeypatch.setattr(
        main,
        "db",
        SimpleNamespace(registros_comida=registros),
    )
    subir = AsyncMock(return_value="https://cdn.example/foto.jpg")
    monkeypatch.setattr(main, "subir_foto", subir)
    generar = AsyncMock(
        return_value=SimpleNamespace(
            text=(
                '{"contiene_comida": true, "alimentos": '
                '[{"nombre": "arroz", "cantidad_estimada": "1 taza", "calorias": 200}], '
                '"calorias_totales": 999}'
            )
        )
    )
    monkeypatch.setattr(
        main.genai_client.aio.models,
        "generate_content",
        generar,
    )
    main.app.dependency_overrides[main.get_usuario_actual] = lambda: usuario
    yield registros, subir, generar
    main.app.dependency_overrides.pop(main.get_usuario_actual, None)


def test_analisis_foto_exitoso_guarda_calorias_calculadas(
    cliente, entorno_foto
):
    registros, subir, generar = entorno_foto
    jpeg = bytes.fromhex("ffd8ffe0") + b"contenido"

    respuesta = cliente.post(
        "/analisis/foto",
        files={"foto": ("comida.jpg", jpeg, "image/jpeg")},
    )

    assert respuesta.status_code == 200
    assert respuesta.json()["calorias_totales"] == 200
    assert generar.await_count == 1
    subir.assert_awaited_once_with(jpeg)
    assert len(registros.documentos) == 1
    assert registros.documentos[0]["calorias_estimadas"] == 200


@pytest.mark.parametrize(
    "contenido, esperado",
    [
        (b"", 400),
        (b"no es imagen", 415),
        (bytes.fromhex("ffd8ffe0") + b"x" * (main.TAMANO_MAXIMO_BYTES + 1), 413),
    ],
)
def test_analisis_foto_rechaza_archivo_antes_de_llamar_gemini(
    cliente, entorno_foto, contenido, esperado
):
    registros, subir, generar = entorno_foto

    respuesta = cliente.post(
        "/analisis/foto",
        files={"foto": ("archivo.bin", contenido, "application/octet-stream")},
    )

    assert respuesta.status_code == esperado
    generar.assert_not_awaited()
    subir.assert_not_awaited()
    assert registros.documentos == []


@pytest.mark.parametrize(
    "respuesta_gemini",
    [
        '{"contiene_comida": false, "alimentos": [], "calorias_totales": 0}',
        '{"contiene_comida": true, "alimentos": [], "calorias_totales": 0}',
    ],
)
def test_analisis_foto_sin_alimentos_no_guarda_registro(
    cliente, entorno_foto, respuesta_gemini
):
    registros, subir, generar = entorno_foto
    generar.return_value.text = respuesta_gemini
    jpeg = bytes.fromhex("ffd8ffe0") + b"contenido"

    respuesta = cliente.post(
        "/analisis/foto",
        files={"foto": ("objeto.jpg", jpeg, "image/jpeg")},
    )

    assert respuesta.status_code == 422
    subir.assert_not_awaited()
    assert registros.documentos == []



def test_analisis_foto_gemini_limite_de_uso_devuelve_429(
    cliente, entorno_foto, monkeypatch
):
    registros, subir, generar = entorno_foto
    generar.side_effect = genai_errors.ClientError(
        429,
        {"error": {"message": "rate limit"}},
        None,
    )
    jpeg = bytes.fromhex("ffd8ffe0") + b"contenido"

    respuesta = cliente.post(
        "/analisis/foto",
        files={"foto": ("comida.jpg", jpeg, "image/jpeg")},
    )

    assert respuesta.status_code == 429
    assert respuesta.headers["retry-after"] == "60"
    assert registros.documentos == []
    subir.assert_not_awaited()


def test_analisis_foto_gemini_rechaza_imagen_con_400(
    cliente, entorno_foto
):
    registros, subir, generar = entorno_foto
    generar.side_effect = genai_errors.ClientError(
        400,
        {"error": {"message": "invalid image"}},
        None,
    )
    jpeg = bytes.fromhex("ffd8ffe0") + b"contenido"

    respuesta = cliente.post(
        "/analisis/foto",
        files={"foto": ("comida.jpg", jpeg, "image/jpeg")},
    )

    assert respuesta.status_code == 422
    assert registros.documentos == []
    subir.assert_not_awaited()


def test_analisis_foto_error_de_api_key_devuelve_503(
    cliente, entorno_foto
):
    registros, subir, generar = entorno_foto
    generar.side_effect = genai_errors.ClientError(
        400,
        {"error": {"message": "API key invalid"}},
        None,
    )
    jpeg = bytes.fromhex("ffd8ffe0") + b"contenido"

    respuesta = cliente.post(
        "/analisis/foto",
        files={"foto": ("comida.jpg", jpeg, "image/jpeg")},
    )

    assert respuesta.status_code == 503
    assert registros.documentos == []
    subir.assert_not_awaited()


def test_analisis_foto_error_de_conexion_devuelve_504(
    cliente, entorno_foto
):
    registros, subir, generar = entorno_foto
    generar.side_effect = httpx.ConnectError("connection failed")
    jpeg = bytes.fromhex("ffd8ffe0") + b"contenido"

    respuesta = cliente.post(
        "/analisis/foto",
        files={"foto": ("comida.jpg", jpeg, "image/jpeg")},
    )

    assert respuesta.status_code == 504
    assert registros.documentos == []
    subir.assert_not_awaited()


def test_analisis_foto_respuesta_invalida_de_gemini_devuelve_502(
    cliente, entorno_foto
):
    registros, subir, generar = entorno_foto
    generar.return_value.text = "esto no es JSON"
    jpeg = bytes.fromhex("ffd8ffe0") + b"contenido"

    respuesta = cliente.post(
        "/analisis/foto",
        files={"foto": ("comida.jpg", jpeg, "image/jpeg")},
    )

    assert respuesta.status_code == 502
    assert registros.documentos == []
    subir.assert_not_awaited()



def test_usuario_actual_rechaza_token_invalido(cliente, monkeypatch):
    monkeypatch.setattr(
        main,
        "db",
        SimpleNamespace(usuarios=ColeccionUsuariosFalsa()),
    )

    respuesta = cliente.get(
        "/registros",
        headers={"Authorization": "Bearer token-invalido"},
    )

    assert respuesta.status_code == 401
    assert respuesta.json()["detail"] == "Token inválido o expirado"


def test_usuario_actual_rechaza_usuario_que_ya_no_existe(cliente, monkeypatch):
    monkeypatch.setattr(
        main,
        "db",
        SimpleNamespace(usuarios=ColeccionUsuariosFalsa()),
    )
    token = main.crear_token(str(ObjectId()))

    respuesta = cliente.get(
        "/registros",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert respuesta.status_code == 401
    assert respuesta.json()["detail"] == "Usuario no encontrado"


def test_listar_registros_devuelve_solo_registros_del_usuario(cliente, monkeypatch):
    usuario_id = ObjectId()
    otro_usuario_id = ObjectId()
    usuario = {"_id": usuario_id, "meta_calorias_diaria": 2000}
    ahora = datetime.now(UTC)
    registro = {
        "_id": ObjectId(),
        "usuario_id": usuario_id,
        "calorias_estimadas": 350,
        "alimentos_detectados": [
            {"nombre": "huevo", "cantidad_estimada": "2 unidades", "calorias": 350}
        ],
        "foto_url": "https://cdn.example/foto.jpg",
        "fecha_hora": ahora,
    }
    otro_registro = {
        **registro,
        "_id": ObjectId(),
        "usuario_id": otro_usuario_id,
    }
    registros = ColeccionRegistrosFalsa([registro, otro_registro])
    monkeypatch.setattr(
        main,
        "db",
        SimpleNamespace(
            usuarios=ColeccionUsuariosFalsa([usuario]),
            registros_comida=registros,
        ),
    )
    token = main.crear_token(str(usuario_id))

    respuesta = cliente.get(
        "/registros",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert respuesta.status_code == 200
    datos = respuesta.json()
    assert len(datos) == 1
    assert datos[0]["id"] == str(registro["_id"])
    assert datos[0]["calorias_estimadas"] == 350
    assert datos[0]["foto_url"] == "https://cdn.example/foto.jpg"


def test_resumen_hoy_calcula_calorias_consumidas_y_restantes(
    cliente, monkeypatch
):
    usuario_id = ObjectId()
    usuario = {"_id": usuario_id, "meta_calorias_diaria": 2000}
    registros = ColeccionRegistrosFalsa(
        agregado=[{"_id": None, "total": 750, "cantidad": 2}]
    )
    monkeypatch.setattr(
        main,
        "db",
        SimpleNamespace(
            usuarios=ColeccionUsuariosFalsa([usuario]),
            registros_comida=registros,
        ),
    )
    token = main.crear_token(str(usuario_id))

    respuesta = cliente.get(
        "/resumen/hoy",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert respuesta.status_code == 200
    assert respuesta.json()["calorias_consumidas"] == 750
    assert respuesta.json()["calorias_restantes"] == 1250
    assert respuesta.json()["cantidad_comidas"] == 2


def test_resumen_hoy_sin_registros_devuelve_cero(cliente, monkeypatch):
    usuario_id = ObjectId()
    usuario = {"_id": usuario_id, "meta_calorias_diaria": 2000}
    monkeypatch.setattr(
        main,
        "db",
        SimpleNamespace(
            usuarios=ColeccionUsuariosFalsa([usuario]),
            registros_comida=ColeccionRegistrosFalsa(),
        ),
    )
    token = main.crear_token(str(usuario_id))

    respuesta = cliente.get(
        "/resumen/hoy",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert respuesta.status_code == 200
    assert respuesta.json()["calorias_consumidas"] == 0
    assert respuesta.json()["calorias_restantes"] == 2000
    assert respuesta.json()["cantidad_comidas"] == 0


def test_actualizar_meta_calorias_modifica_usuario(cliente, usuarios):
    usuario_id = ObjectId()
    usuarios.documentos.append(
        {
            "_id": usuario_id,
            "email": "ana@correo.com",
            "meta_calorias_diaria": 2000,
        }
    )
    token = main.crear_token(str(usuario_id))

    respuesta = cliente.patch(
        "/usuario/meta",
        headers={"Authorization": f"Bearer {token}"},
        json={"meta_calorias_diaria": 1800},
    )

    assert respuesta.status_code == 200
    assert respuesta.json()["meta_calorias_diaria"] == 1800
    assert usuarios.documentos[0]["meta_calorias_diaria"] == 1800


def test_actualizar_meta_calorias_rechaza_usuario_inexistente(cliente, monkeypatch):
    usuario_id = ObjectId()
    usuarios = ColeccionUsuariosFalsa()
    monkeypatch.setattr(
        main,
        "db",
        SimpleNamespace(usuarios=usuarios),
    )
    token = main.crear_token(str(usuario_id))

    respuesta = cliente.patch(
        "/usuario/meta",
        headers={"Authorization": f"Bearer {token}"},
        json={"meta_calorias_diaria": 1800},
    )

    assert respuesta.status_code == 401
    assert respuesta.json()["detail"] == "Usuario no encontrado"


@pytest.mark.parametrize("meta", [799, 6001])
def test_actualizar_meta_calorias_rechaza_valores_fuera_de_rango(
    cliente, usuarios, meta
):
    usuario_id = ObjectId()
    usuarios.documentos.append(
        {
            "_id": usuario_id,
            "email": "ana@correo.com",
            "meta_calorias_diaria": 2000,
        }
    )
    token = main.crear_token(str(usuario_id))

    respuesta = cliente.patch(
        "/usuario/meta",
        headers={"Authorization": f"Bearer {token}"},
        json={"meta_calorias_diaria": meta},
    )

    assert respuesta.status_code == 422
    assert usuarios.documentos[0]["meta_calorias_diaria"] == 2000



def test_endpoint_raiz_responde_estado_ok(cliente):
    respuesta = cliente.get("/")

    assert respuesta.status_code == 200
    assert respuesta.json() == {"status": "ok"}


def test_health_db_confirma_conexion(cliente, monkeypatch):
    ping = AsyncMock()
    monkeypatch.setattr(main, "db", SimpleNamespace(command=ping))

    respuesta = cliente.get("/health/db")

    assert respuesta.status_code == 200
    assert respuesta.json() == {"mongo": "conectado"}
    ping.assert_awaited_once_with("ping")


def test_actualizar_meta_devuelve_404_si_usuario_desaparece_durante_actualizacion(
    cliente, monkeypatch
):
    usuario_id = ObjectId()
    usuario = {
        "_id": usuario_id,
        "email": "ana@correo.com",
        "meta_calorias_diaria": 2000,
    }

    class ColeccionConCarrera(ColeccionUsuariosFalsa):
        async def update_one(self, filtro, actualizacion):
            return SimpleNamespace(matched_count=0)

    monkeypatch.setattr(
        main,
        "db",
        SimpleNamespace(usuarios=ColeccionConCarrera([usuario])),
    )
    token = main.crear_token(str(usuario_id))

    respuesta = cliente.patch(
        "/usuario/meta",
        headers={"Authorization": f"Bearer {token}"},
        json={"meta_calorias_diaria": 1800},
    )

    assert respuesta.status_code == 404
    assert respuesta.json()["detail"] == "Usuario no encontrado"
