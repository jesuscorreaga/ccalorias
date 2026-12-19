import { API_URL, borrarToken, obtenerToken } from "@/lib/api";
import { claveFecha, inicioDelDia, obtenerRegistrosDia, sumarDias } from "@/lib/diario";

/** Calorías de un día para la gráfica de la semana. */
export type DiaSemana = {
  /** "2026-12-19" */
  fecha: string;
  calorias: number;
};

/** Los 7 días que terminan hoy, del más viejo al más nuevo. */
export function ultimos7Dias(hoy: Date = new Date()): Date[] {
  const base = inicioDelDia(hoy);
  return Array.from({ length: 7 }, (_, i) => sumarDias(base, i - 6));
}

/**
 * Pone los datos en el orden de los 7 días y rellena con 0 los días sin
 * comidas, venga como venga la respuesta del servidor.
 */
export function completarSemana(datos: DiaSemana[], hoy: Date = new Date()): DiaSemana[] {
  const porFecha = new Map(datos.map((d) => [d.fecha.slice(0, 10), d.calorias]));
  return ultimos7Dias(hoy).map((d) => {
    const fecha = claveFecha(d);
    return { fecha, calorias: Math.round(porFecha.get(fecha) ?? 0) };
  });
}

/** Acepta una lista de días o { dias: [...] }, con "calorias" o "calorias_consumidas". */
function leerRespuestaSemana(data: unknown): DiaSemana[] | null {
  const lista = Array.isArray(data)
    ? data
    : Array.isArray((data as { dias?: unknown })?.dias)
      ? (data as { dias: unknown[] }).dias
      : null;
  if (!lista) return null;
  return lista
    .map((d) => {
      const dia = d as { fecha?: string; calorias?: number; calorias_consumidas?: number };
      return {
        fecha: String(dia.fecha ?? ""),
        calorias: Number(dia.calorias ?? dia.calorias_consumidas ?? 0),
      };
    })
    .filter((d) => d.fecha);
}

/**
 * Calorías de los últimos 7 días.
 *
 * Usa GET /resumen/semana (HU10-BE). Mientras ese endpoint no esté publicado
 * (responde 404), suma las calorías de cada día con GET /registros?fecha=.
 */
export async function obtenerResumenSemana(): Promise<DiaSemana[]> {
  const token = await obtenerToken();
  let res: Response | null = null;
  try {
    res = await fetch(`${API_URL}/resumen/semana`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    res = null;
  }

  if (res) {
    if (res.status === 401) {
      await borrarToken();
      throw new Error("SESION_EXPIRADA");
    }
    if (res.ok) {
      const datos = leerRespuestaSemana(await res.json().catch(() => null));
      if (datos) return completarSemana(datos);
    }
  }

  // Respaldo: un pedido por día al historial
  const dias = ultimos7Dias();
  const registros = await Promise.all(dias.map((d) => obtenerRegistrosDia(d)));
  return dias.map((d, i) => ({
    fecha: claveFecha(d),
    calorias: Math.round(
      registros[i].reduce((suma, r) => suma + (r.calorias_estimadas ?? 0), 0),
    ),
  }));
}
