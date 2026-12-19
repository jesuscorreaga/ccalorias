import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

export const API_URL =
  process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000";

const TOKEN_KEY = "token";

async function fetchConTimeout(
  url: string,
  options: RequestInit = {},
  ms = 30000,
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch {
    throw new Error("No se pudo conectar con el servidor, revisa tu conexión");
  } finally {
    clearTimeout(timer);
  }
}

export async function guardarToken(token: string) {
  if (Platform.OS === "web") {
    localStorage.setItem(TOKEN_KEY, token);
    return;
  }
  await SecureStore.setItemAsync(TOKEN_KEY, token);
}

export async function obtenerToken() {
  if (Platform.OS === "web") return localStorage.getItem(TOKEN_KEY);
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function borrarToken() {
  if (Platform.OS === "web") {
    localStorage.removeItem(TOKEN_KEY);
    return;
  }
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

function mensajeDeError(detail: unknown, porDefecto: string) {
  return typeof detail === "string" ? detail : porDefecto;
}

export async function login(email: string, password: string) {
  const res = await fetchConTimeout(`${API_URL}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(mensajeDeError(data?.detail, "No se pudo iniciar sesión"));
  }
  await guardarToken(data.access_token);
}

export async function loginConGoogle(idToken: string) {
  const res = await fetchConTimeout(`${API_URL}/auth/google`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id_token: idToken }),
  });

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    throw new Error(
      mensajeDeError(data?.detail, "No se pudo iniciar sesión con Google"),
    );
  }

  await guardarToken(data.access_token);
}

export async function registrar(email: string, password: string) {
  const res = await fetchConTimeout(`${API_URL}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      mensajeDeError(data?.detail, "Datos inválidos, revisa el email"),
    );
  }
  await login(email, password);
}

export type AlimentoDetectado = {
  nombre: string;
  cantidad_estimada: string;
  calorias: number;
};

export type AnalisisFoto = {
  contiene_comida: boolean;
  alimentos: AlimentoDetectado[];
  calorias_totales: number;
};

export async function analizarFoto(uri: string): Promise<AnalisisFoto> {
  const token = await obtenerToken();
  const url = `${API_URL}/analisis/foto`;
  const headers = { Authorization: `Bearer ${token}` };
  const formData = new FormData();
  let res: Response;

  if (Platform.OS === "web") {
    const blob = await (await fetch(uri)).blob();
    formData.append("foto", blob, "foto.jpg");
    res = await fetch(url, { method: "POST", headers, body: formData });
  } else {
    const { File } = await import("expo-file-system");
    const { fetch: expoFetch } = await import("expo/fetch");
    formData.append("foto", new File(uri) as unknown as Blob);
    res = (await expoFetch(url, {
      method: "POST",
      headers,
      body: formData,
    })) as unknown as Response;
  }

  const data = await res.json().catch(() => null);

  if (res.status === 401) {
    await borrarToken();
    throw new Error("SESION_EXPIRADA");
  }
  if (!res.ok) {
    throw new Error(
      mensajeDeError(data?.detail, "No se pudo analizar la foto"),
    );
  }
  return data;
}

export type ResumenDiario = {
  fecha: string;
  calorias_consumidas: number;
  meta_calorias_diaria: number;
  calorias_restantes: number;
  cantidad_comidas: number;
};

export async function obtenerResumenHoy(): Promise<ResumenDiario> {
  const token = await obtenerToken();
  const res = await fetchConTimeout(`${API_URL}/resumen/hoy`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => null);

  if (res.status === 401) {
    await borrarToken();
    throw new Error("SESION_EXPIRADA");
  }
  if (!res.ok) {
    throw new Error(
      mensajeDeError(data?.detail, "No se pudo cargar el resumen"),
    );
  }
  return data;
}
export type RegistroComida = {
  id: string;
  calorias_estimadas: number;
  alimentos_detectados: AlimentoDetectado[];
  fecha_hora: string;
};

export async function obtenerRegistrosHoy(): Promise<RegistroComida[]> {
  const token = await obtenerToken();
  const res = await fetchConTimeout(`${API_URL}/registros`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => null);

  if (res.status === 401) {
    await borrarToken();
    throw new Error("SESION_EXPIRADA");
  }
  if (!res.ok) {
    throw new Error(
      mensajeDeError(data?.detail, "No se pudo cargar el historial"),
    );
  }
  return data;
}

// ---------------------------------------------------------------
// Meta diaria (HU09)
// ---------------------------------------------------------------

/** Límites que acepta el backend en PATCH /usuario/meta. */
export const META_MINIMA = 800;
export const META_MAXIMA = 6000;

/** Revisa la meta escrita. Devuelve el mensaje de error, o null si es válida. */
export function validarMeta(texto: string): string | null {
  const limpio = texto.trim();
  if (!limpio) return "Escribe tu meta diaria de calorías";
  if (!/^\d+$/.test(limpio)) return "La meta debe ser un número entero, sin puntos ni letras";
  const valor = Number(limpio);
  if (valor < META_MINIMA || valor > META_MAXIMA) {
    return `La meta debe estar entre ${META_MINIMA} y ${META_MAXIMA} kcal`;
  }
  return null;
}

export async function cambiarMetaDiaria(meta: number): Promise<number> {
  const token = await obtenerToken();
  const res = await fetchConTimeout(`${API_URL}/usuario/meta`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ meta_calorias_diaria: meta }),
  });
  const data = await res.json().catch(() => null);

  if (res.status === 401) {
    await borrarToken();
    throw new Error("SESION_EXPIRADA");
  }
  if (res.status === 422) {
    throw new Error(`La meta debe estar entre ${META_MINIMA} y ${META_MAXIMA} kcal`);
  }
  if (!res.ok) {
    throw new Error(mensajeDeError(data?.detail, "No se pudo guardar la meta"));
  }
  return data?.meta_calorias_diaria ?? meta;
}
