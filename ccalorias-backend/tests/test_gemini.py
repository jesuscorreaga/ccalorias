from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient
from google.genai import errors as genai_errors

import main


class ColeccionRegistrosFalsa:
    def __init__(self):
        self.documentos = []

    async def insert_one(self, documento):
        self.documentos.append(documento)


@pytest.fixture
def entorno_analisis(monkeypatch):
    usuario = {"_id": ObjectId(), "meta_calorias_diaria": 2000}
    registros = ColeccionRegistrosFalsa()

    monkeypatch.setattr(
        main,
        "db",
        SimpleNamespace(registros_comida=registros),
    )
    monkeypatch.setattr(main, "subir_foto", AsyncMock())

    main.app.dependency_overrides[main.get_usuario_actual] = lambda: usuario
    yield registros
    main.app.dependency_overrides.pop(main.get_usuario_actual, None)


def crear_error_503():
    # Creamos una excepción del tipo que captura generar_con_reintentos,
    # sin depender de una respuesta HTTP real de Google.
    error = genai_errors.ServerError.__new__(genai_errors.ServerError)
    Exception.__init__(error, "503 Service Unavailable")
    return error


def test_cp24_gemini_503_tres_veces_no_guarda_registro(
    entorno_analisis,
    monkeypatch,
):
    registros = entorno_analisis
    generar_contenido = AsyncMock(
        side_effect=[crear_error_503(), crear_error_503(), crear_error_503()]
    )
    dormir = AsyncMock()

    monkeypatch.setattr(
        main.genai_client.aio.models,
        "generate_content",
        generar_contenido,
    )
    monkeypatch.setattr(main.asyncio, "sleep", dormir)

    # Cabecera JPEG mínima reconocible por detectar_tipo_imagen().
    imagen_jpeg = bytes.fromhex("ffd8ffe0") + b"contenido"
    cliente = TestClient(main.app)
    respuesta = cliente.post(
        "/analisis/foto",
        files={"foto": ("comida.jpg", imagen_jpeg, "image/jpeg")},
    )

    assert respuesta.status_code == 503
    assert generar_contenido.await_count == 3
    assert dormir.await_count == 2
    assert registros.documentos == []
    main.subir_foto.assert_not_awaited()
