import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider } from "@/lib/auth";
import { colors } from "@/lib/theme";

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{ headerTintColor: colors.charcoal, headerStyle: { backgroundColor: colors.warm }, contentStyle: { backgroundColor: colors.warm }, headerShadowVisible: false }}>
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="login" options={{ headerShown: false }} />
          <Stack.Screen name="register" options={{ headerShown: false }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="project/[id]" options={{ title: "Project" }} />
          <Stack.Screen name="project/structure" options={{ title: "Structure review" }} />
          <Stack.Screen name="project/upload" options={{ title: "Upload building inputs", presentation: "modal" }} />
          <Stack.Screen name="elevation/[id]" options={{ title: "Design" }} />
        </Stack>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
