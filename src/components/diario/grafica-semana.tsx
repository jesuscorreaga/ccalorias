import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { BotonGrande } from "@/components/ui/boton-grande";
import { useTheme } from "@/hooks/use-theme";
import { type DiaSemana, obtenerResumenSemana } from "@/lib/semana";

const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const ALTO_GRAFICA = 160;

type Props = {
  /** Meta diaria: se dibuja como una línea punteada. */
  metaKcal: number;
  /** Cambia cada vez que hay que volver a cargar (por ejemplo, al volver a la pestaña). */
  refresco: number;
  onSesionExpirada: () => void;
};

/** "1.250" o "1,2k" para que el número quepa encima de la barra. */
function valorCorto(kcal: number) {
  if (kcal >= 10000) return `${Math.round(kcal / 1000)}k`;
  return String(kcal);
}

/** Gráfica de barras con las calorías de los últimos 7 días (HU10). */
export function GraficaSemana({ metaKcal, refresco, onSesionExpirada }: Props) {
  const theme = useTheme();
  const [dias, setDias] = useState<DiaSemana[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reintento, setReintento] = useState(0);

  useEffect(() => {
    let activo = true;
    setError(null);
    obtenerResumenSemana()
      .then((datos) => {
        if (activo) setDias(datos);
      })
      .catch((e) => {
        if (!activo) return;
        if (e instanceof Error && e.message === "SESION_EXPIRADA") {
          onSesionExpirada();
          return;
        }
        setError(e instanceof Error ? e.message : "No se pudo cargar la semana");
      });
    return () => {
      activo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresco, reintento]);

  const maximo = Math.max(metaKcal, ...(dias ?? []).map((d) => d.calorias), 1);
  const sinDatos = dias !== null && dias.every((d) => d.calorias === 0);
  const promedio = dias
    ? Math.round(dias.reduce((s, d) => s + d.calorias, 0) / dias.length)
    : 0;

  function contenido() {
    if (error) {
      return (
        <View style={styles.centrado}>
          <ThemedText themeColor="textSecondary" style={styles.textoCentrado}>
            {error}
          </ThemedText>
          <BotonGrande
            titulo="Reintentar"
            variante="secundario"
            compacto
            onPress={() => setReintento((n) => n + 1)}
          />
        </View>
      );
    }
    if (!dias) {
      return (
        <View style={[styles.centrado, { height: ALTO_GRAFICA }]}>
          <ActivityIndicator color={theme.primary} />
        </View>
      );
    }
    if (sinDatos) {
      return (
        <View style={styles.centrado}>
          <Text style={styles.emoji}>📊</Text>
          <ThemedText style={styles.textoCentrado}>
            Aún no hay comidas en los últimos 7 días
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary" style={styles.textoCentrado}>
            Cuando registres tus platos verás aquí cuántas calorías comiste cada día.
          </ThemedText>
        </View>
      );
    }

    const altoMeta = (metaKcal / maximo) * ALTO_GRAFICA;

    return (
      <>
        <View style={[styles.grafica, { height: ALTO_GRAFICA + 22 }]}>
          {/* Línea de la meta */}
          {metaKcal > 0 ? (
            <View
              pointerEvents="none"
              style={[
                styles.lineaMeta,
                { bottom: altoMeta, borderColor: theme.textSecondary },
              ]}
            />
          ) : null}

          {dias.map((d, i) => {
            const alto = d.calorias > 0 ? Math.max(4, (d.calorias / maximo) * ALTO_GRAFICA) : 0;
            const pasado = metaKcal > 0 && d.calorias > metaKcal;
            const esHoy = i === dias.length - 1;
            return (
              <View
                key={d.fecha}
                style={styles.columna}
                accessible
                accessibilityLabel={`${etiqueta(d.fecha, esHoy)}: ${d.calorias} kcal`}>
                <Text
                  style={[styles.valor, { color: d.calorias ? theme.text : theme.textSecondary }]}
                  numberOfLines={1}>
                  {valorCorto(d.calorias)}
                </Text>
                <View
                  style={[
                    styles.barra,
                    {
                      height: alto,
                      backgroundColor: pasado ? theme.danger : theme.primary,
                      opacity: esHoy ? 1 : 0.8,
                    },
                  ]}
                />
              </View>
            );
          })}
        </View>

        <View style={styles.etiquetas}>
          {dias.map((d, i) => (
            <Text
              key={d.fecha}
              style={[
                styles.etiqueta,
                {
                  color: i === dias.length - 1 ? theme.text : theme.textSecondary,
                  fontWeight: i === dias.length - 1 ? "800" : "600",
                },
              ]}
              numberOfLines={2}>
              {etiqueta(d.fecha, i === dias.length - 1)}
            </Text>
          ))}
        </View>

        <View style={styles.leyenda}>
          <ThemedText type="small" themeColor="textSecondary">
            {`Promedio: ${promedio} kcal/día`}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {`- - - Meta ${metaKcal} kcal`}
          </ThemedText>
        </View>
      </>
    );
  }

  return (
    <View
      style={[
        styles.tarjeta,
        { backgroundColor: theme.backgroundElement, borderColor: theme.border },
      ]}>
      <ThemedText type="smallBold" themeColor="textSecondary">
        ÚLTIMOS 7 DÍAS
      </ThemedText>
      {contenido()}
    </View>
  );
}

/** "Hoy" o "lun\n14" a partir de "2026-12-14". */
function etiqueta(fecha: string, esHoy: boolean) {
  if (esHoy) return "Hoy";
  const [a, m, d] = fecha.split("-").map(Number);
  const dia = new Date(a, m - 1, d);
  return `${DIAS[dia.getDay()]}\n${dia.getDate()}`;
}

const styles = StyleSheet.create({
  tarjeta: {
    padding: 16,
    borderRadius: 24,
    borderWidth: 1,
    gap: 12,
  },
  centrado: {
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 16,
  },
  textoCentrado: {
    textAlign: "center",
  },
  emoji: {
    fontSize: 28,
  },
  grafica: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 6,
  },
  lineaMeta: {
    position: "absolute",
    left: 0,
    right: 0,
    borderTopWidth: 1,
    borderStyle: "dashed",
  },
  columna: {
    flex: 1,
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 4,
  },
  valor: {
    fontSize: 11,
    fontWeight: "700",
  },
  barra: {
    width: "70%",
    maxWidth: 36,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
  },
  etiquetas: {
    flexDirection: "row",
    gap: 6,
  },
  etiqueta: {
    flex: 1,
    textAlign: "center",
    fontSize: 12,
    lineHeight: 15,
  },
  leyenda: {
    flexDirection: "row",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
});
