import { Image } from "expo-image";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useTheme } from "@/hooks/use-theme";

type Props = {
  /** URL de la foto guardada. Los registros viejos no la tienen. */
  uri?: string | null;
  tamano?: number;
};

/**
 * Miniatura de la foto de una comida.
 * Si el registro no tiene foto (registros viejos) o la foto no carga, muestra
 * un marcador en lugar de un error.
 */
export function MiniaturaFoto({ uri, tamano = 56 }: Props) {
  const theme = useTheme();
  const [fallo, setFallo] = useState(false);
  const caja = {
    width: tamano,
    height: tamano,
    borderRadius: tamano * 0.25,
    backgroundColor: theme.background,
    borderColor: theme.border,
  };

  if (!uri || fallo) {
    return (
      <View
        style={[styles.caja, styles.marcador, caja]}
        accessibilityLabel="Comida sin foto">
        <Text style={{ fontSize: tamano * 0.42 }}>🍽️</Text>
      </View>
    );
  }

  return (
    <Image
      source={{ uri }}
      style={[styles.caja, caja]}
      contentFit="cover"
      transition={150}
      cachePolicy="memory-disk"
      recyclingKey={uri}
      onError={() => setFallo(true)}
      accessibilityLabel="Foto de la comida"
    />
  );
}

const styles = StyleSheet.create({
  caja: {
    borderWidth: 1,
    overflow: "hidden",
  },
  marcador: {
    alignItems: "center",
    justifyContent: "center",
  },
});
