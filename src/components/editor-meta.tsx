import { useEffect, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { BotonGrande } from "@/components/ui/boton-grande";
import { useTheme } from "@/hooks/use-theme";
import { cambiarMetaDiaria, validarMeta } from "@/lib/api";

type Props = {
  /** Meta actual del usuario. */
  meta: number;
  /** Se llama con la meta nueva cuando el servidor la guarda. */
  onGuardada: (meta: number) => void;
  onSesionExpirada: () => void;
};

/** Ver y cambiar la meta diaria de calorías (HU09). */
export function EditorMeta({ meta, onGuardada, onSesionExpirada }: Props) {
  const theme = useTheme();
  const [texto, setTexto] = useState(String(meta));
  const [error, setError] = useState<string | null>(null);
  const [confirmacion, setConfirmacion] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  // Si la meta llega del servidor después de abrir el editor, se muestra
  useEffect(() => {
    setTexto(String(meta));
  }, [meta]);

  async function guardar() {
    if (guardando) return;
    setConfirmacion(null);

    // Un valor vacío o inválido no se envía
    const problema = validarMeta(texto);
    if (problema) {
      setError(problema);
      return;
    }

    setError(null);
    setGuardando(true);
    try {
      const nueva = await cambiarMetaDiaria(Number(texto.trim()));
      onGuardada(nueva);
      setConfirmacion(`Listo, tu meta ahora es de ${nueva} kcal al día`);
    } catch (e) {
      if (e instanceof Error && e.message === "SESION_EXPIRADA") {
        onSesionExpirada();
        return;
      }
      setError(e instanceof Error ? e.message : "No se pudo guardar la meta");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <View style={styles.contenedor}>
      <ThemedText type="smallBold" themeColor="textSecondary">
        META DIARIA DE CALORÍAS
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {`Meta actual: ${meta} kcal`}
      </ThemedText>

      <View style={styles.fila}>
        <TextInput
          accessibilityLabel="Nueva meta diaria en kcal"
          style={[
            styles.input,
            {
              backgroundColor: theme.background,
              borderColor: error ? theme.danger : theme.border,
              color: theme.text,
            },
          ]}
          value={texto}
          onChangeText={(t) => {
            setTexto(t);
            setError(null);
            setConfirmacion(null);
          }}
          keyboardType="number-pad"
          inputMode="numeric"
          maxLength={5}
          returnKeyType="done"
          onSubmitEditing={guardar}
          placeholder="2000"
          placeholderTextColor={theme.textSecondary}
        />
        <Text style={[styles.unidad, { color: theme.textSecondary }]}>kcal</Text>
      </View>

      {error ? (
        <ThemedText type="small" themeColor="danger" accessibilityRole="alert">
          {error}
        </ThemedText>
      ) : null}
      {confirmacion ? (
        <ThemedText type="small" themeColor="accent" accessibilityRole="alert">
          {`✅ ${confirmacion}`}
        </ThemedText>
      ) : null}

      <BotonGrande titulo="Guardar meta" onPress={guardar} cargando={guardando} />
    </View>
  );
}

const styles = StyleSheet.create({
  contenedor: {
    gap: 8,
  },
  fila: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  input: {
    flex: 1,
    borderWidth: 2,
    borderRadius: 14,
    padding: 12,
    fontSize: 18,
    fontWeight: "700",
  },
  unidad: {
    fontSize: 16,
    fontWeight: "600",
  },
});
