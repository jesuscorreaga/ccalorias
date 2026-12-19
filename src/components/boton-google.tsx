import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Google from "expo-auth-session/providers/google";
import * as WebBrowser from "expo-web-browser";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { useTheme } from "@/hooks/use-theme";
import { loginConGoogle } from "@/lib/api";

WebBrowser.maybeCompleteAuthSession();

const CLIENTES = {
  webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
  androidClientId: process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID,
  iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
};

export const MENSAJE_GOOGLE_CANCELADO =
  "Cancelaste el inicio con Google. Puedes entrar con tu email y contraseña.";

/**
 * Dice por qué el botón de Google no se puede usar aquí, o null si sí se puede.
 *
 * - Expo Go no permite volver a la app después de elegir la cuenta de Google
 *   (Google no acepta su dirección de regreso), así que en el celular solo
 *   funciona con la app instalada (development build). En el navegador sí funciona.
 * - Cada plataforma necesita su propio ID de cliente de Google Cloud.
 */
function motivoNoDisponible(): string | null {
  if (
    Platform.OS !== "web" &&
    Constants.executionEnvironment === ExecutionEnvironment.StoreClient
  ) {
    return "En Expo Go no se puede entrar con Google. Usa tu email y contraseña, o prueba en el navegador.";
  }
  const clientId = Platform.select({
    ios: CLIENTES.iosClientId,
    android: CLIENTES.androidClientId,
    default: CLIENTES.webClientId,
  });
  if (!clientId) {
    return "El inicio con Google no está configurado en esta versión de la app.";
  }
  return null;
}

type Props = {
  deshabilitado: boolean;
  onInicio: () => void;
  onExito: () => void;
  onError: (mensaje: string) => void;
  onFin: () => void;
};

/** Botón "Continuar con Google" (HU13). */
export function BotonGoogle(props: Props) {
  const motivo = motivoNoDisponible();
  if (motivo) {
    return <BotonGoogleNoDisponible motivo={motivo} onError={props.onError} />;
  }
  return <BotonGoogleActivo {...props} />;
}

function BotonGoogleActivo({ deshabilitado, onInicio, onExito, onError, onFin }: Props) {
  const [request, , promptGoogle] = Google.useIdTokenAuthRequest({
    ...CLIENTES,
    scopes: ["openid", "profile", "email"],
  });
  const inactivo = !request || deshabilitado;

  async function iniciar() {
    if (inactivo) return;
    onInicio();
    try {
      const resultado = await promptGoogle();

      if (resultado.type === "cancel" || resultado.type === "dismiss") {
        onError(MENSAJE_GOOGLE_CANCELADO);
        return;
      }
      if (resultado.type !== "success") {
        onError("No se pudo iniciar sesión con Google. Intenta de nuevo o usa tu email y contraseña.");
        return;
      }

      const idToken = resultado.params.id_token;
      if (!idToken) {
        throw new Error("Google no devolvió un token de identificación");
      }

      // Guarda el token de la app igual que el login normal
      await loginConGoogle(idToken);
      onExito();
    } catch (e) {
      onError(e instanceof Error ? e.message : "No se pudo iniciar sesión con Google");
    } finally {
      onFin();
    }
  }

  return <Boton onPress={iniciar} inactivo={inactivo} />;
}

function BotonGoogleNoDisponible({
  motivo,
  onError,
}: {
  motivo: string;
  onError: (mensaje: string) => void;
}) {
  return <Boton onPress={() => onError(motivo)} inactivo={false} atenuado />;
}

function Boton({
  onPress,
  inactivo,
  atenuado = false,
}: {
  onPress: () => void;
  inactivo: boolean;
  atenuado?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactivo }}
      onPress={onPress}
      disabled={inactivo}
      style={({ pressed }) => [
        styles.boton,
        {
          borderColor: theme.border,
          backgroundColor: theme.backgroundElement,
          opacity: inactivo || atenuado ? 0.5 : pressed ? 0.7 : 1,
        },
      ]}>
      <View style={styles.fila}>
        <Text style={styles.g}>G</Text>
        <Text style={[styles.texto, { color: theme.text }]}>Continuar con Google</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  boton: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    alignItems: "center",
    marginTop: 8,
  },
  fila: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  g: {
    fontSize: 18,
    fontWeight: "900",
    color: "#4285F4",
  },
  texto: {
    fontSize: 16,
    fontWeight: "600",
  },
});
