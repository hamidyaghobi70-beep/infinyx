import { useState } from "react";
import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import type { DashboardViewState } from "../src/api/contracts";
import { toDashboardViewState } from "../src/dashboard/dashboard-state";

const MOCK_DASHBOARD: DashboardViewState = toDashboardViewState({
  kind: "success",
  displayName: "Demo account",
  serviceState: "unknown",
  observedAt: "2026-12-02T00:00:00Z",
});

function stateLabel(state: DashboardViewState): string {
  if (state.kind !== "ready") {
    const labels: Record<Exclude<DashboardViewState, { kind: "ready" } | { kind: "loading" }, string> = {
      empty: "No dashboard data",
      unauthorized: "Sign-in required",
      "server-error": "Service error",
      offline: "You appear to be offline",
    };
    return state.kind === "loading" ? "Loading…" : labels[state.kind];
  }

  const labels = {
    ready: "Ready",
    degraded: "Degraded",
    unavailable: "Unavailable",
    unknown: "Unknown",
  } satisfies Record<"ready" | "degraded" | "unavailable" | "unknown", string>;
  return labels[state.serviceState];
}

export default function DashboardScreen() {
  const [dashboard, setDashboard] = useState<DashboardViewState>(MOCK_DASHBOARD);
  const [retryCount, setRetryCount] = useState(0);

  function retryMockRequest() {
    setRetryCount((count) => count + 1);
    setDashboard(MOCK_DASHBOARD);
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>MOBILE PREVIEW · MOCK DATA</Text>
        <Text style={styles.title}>Dashboard</Text>
        <Text style={styles.subtitle}>A read-only view of your INFINYX service.</Text>

        <View style={styles.card}>
          <Text style={styles.cardLabel}>ACCOUNT</Text>
          <Text style={styles.accountName}>
            {dashboard.kind === "ready" ? dashboard.displayName : "Demo account"}
          </Text>
          <Text style={styles.helper}>Authenticated identity will appear here after sign-in is implemented.</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardLabel}>CORE ENGINE</Text>
          <Text style={styles.status}>{stateLabel(dashboard)}</Text>
          <Text style={styles.helper}>
            Unknown is intentional in this prototype. The app does not infer readiness from the liveness endpoint.
          </Text>
          {dashboard.kind === "ready" ? (
            <Text style={styles.timestamp}>Observed: {dashboard.observedAt}</Text>
          ) : null}
        </View>

        <Pressable accessibilityRole="button" onPress={retryMockRequest} style={styles.button}>
          <Text style={styles.buttonText}>Retry preview</Text>
        </Pressable>
        <Text style={styles.footer}>Mock-only · No credentials · No server connection · Retry {retryCount}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#0b1020" },
  content: { flexGrow: 1, padding: 24, gap: 16 },
  eyebrow: { color: "#91a4c7", fontSize: 11, fontWeight: "700", letterSpacing: 1.5, marginTop: 20 },
  title: { color: "#f4f7ff", fontSize: 32, fontWeight: "800" },
  subtitle: { color: "#aab6cc", fontSize: 15, lineHeight: 22, marginBottom: 8 },
  card: { backgroundColor: "#151e33", borderColor: "#293754", borderWidth: 1, borderRadius: 16, padding: 18, gap: 8 },
  cardLabel: { color: "#91a4c7", fontSize: 11, fontWeight: "700", letterSpacing: 1.2 },
  accountName: { color: "#f4f7ff", fontSize: 20, fontWeight: "700" },
  status: { color: "#f4f7ff", fontSize: 22, fontWeight: "700" },
  helper: { color: "#aab6cc", fontSize: 13, lineHeight: 19 },
  timestamp: { color: "#91a4c7", fontSize: 11, marginTop: 4 },
  button: { backgroundColor: "#3458a5", borderRadius: 12, padding: 15, alignItems: "center" },
  buttonText: { color: "#ffffff", fontWeight: "700", fontSize: 15 },
  footer: { color: "#71809b", fontSize: 11, lineHeight: 16, textAlign: "center", marginTop: 8 },
});
