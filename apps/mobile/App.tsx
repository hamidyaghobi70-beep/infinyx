import { useEffect, useReducer, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import type { CoreEngineServiceState } from "./src/api/contracts";
import { mockApi } from "./src/api/mockApi";
import { loadDashboard } from "./src/api/dashboardLoader";
import {
  initialDashboardViewState,
  reduceDashboardViewState,
} from "./src/api/dashboardState";

const serviceStateLabels: Record<CoreEngineServiceState, string> = {
  unknown: "Status unknown",
  starting: "Starting",
  operational: "Operational",
  degraded: "Degraded",
  unavailable: "Unavailable",
};

const serviceStateColors: Record<CoreEngineServiceState, string> = {
  unknown: "#AAB5D0",
  starting: "#F4C66A",
  operational: "#62C69A",
  degraded: "#F4C66A",
  unavailable: "#F08A8A",
};

export default function App() {
  const [viewState, dispatch] = useReducer(
    reduceDashboardViewState,
    initialDashboardViewState,
  );
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let active = true;
    dispatch({ type: "loading" });

    loadDashboard(mockApi)
      .then((data) => {
        if (active) dispatch({ type: "loaded", data });
      })
      .catch(() => {
        if (active) {
          dispatch({
            type: "failed",
            message: "Demo data could not be loaded.",
          });
        }
      });

    return () => {
      active = false;
    };
  }, [retryCount]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text style={styles.eyebrow}>MODULAR INTELLIGENCE PLATFORM</Text>
          <Text style={styles.brand}>INFINYX</Text>
          <Text style={styles.subtitle}>Mobile dashboard · Preview</Text>
        </View>

        <View style={styles.notice}>
          <Text style={styles.noticeTitle}>DEVELOPMENT PREVIEW</Text>
          <Text style={styles.noticeText}>
            This screen uses local mock data. It is not connected to a server
            and does not provide real authentication or service monitoring.
          </Text>
        </View>

        {viewState.status === "loading" ? (
          <View style={styles.loading}>
            <ActivityIndicator />
            <Text style={styles.muted}>Loading local preview…</Text>
          </View>
        ) : null}

        {viewState.status === "error" ? (
          <View style={styles.errorPanel}>
            <Text style={styles.error}>{viewState.message}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading demo data"
              onPress={() => setRetryCount((count) => count + 1)}
              style={styles.retryButton}
            >
              <Text style={styles.retryButtonText}>Try again</Text>
            </Pressable>
          </View>
        ) : null}

        {viewState.status === "success" ? (
          <>
            <View style={styles.card}>
              <Text style={styles.cardLabel}>ACCOUNT</Text>
              <Text style={styles.cardTitle}>
                {viewState.data.me.displayName ?? "INFINYX user"}
              </Text>
              <Text style={styles.muted}>Demo identity · Not signed in</Text>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardLabel}>CORE ENGINE</Text>
              <View style={styles.statusRow}>
                <View
                  style={[
                    styles.statusDot,
                    {
                      backgroundColor:
                        serviceStateColors[viewState.data.summary.service.state],
                    },
                  ]}
                />
                <Text style={styles.statusText}>
                  {serviceStateLabels[viewState.data.summary.service.state]}
                </Text>
              </View>
              <Text style={styles.body}>
                This value comes from the local preview adapter, not a live
                server health or readiness check.
              </Text>
            </View>
          </>
        ) : null}

        <Text style={styles.footer}>
          INFINYX · Android and iOS · Read-only v1 preview
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#0B1020",
  },
  content: {
    flexGrow: 1,
    padding: 24,
    paddingTop: 44,
    gap: 20,
  },
  header: {
    gap: 8,
    marginBottom: 8,
  },
  eyebrow: {
    color: "#8EA0C8",
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 2,
  },
  brand: {
    color: "#FFFFFF",
    fontSize: 34,
    fontWeight: "800",
    letterSpacing: 1,
  },
  subtitle: {
    color: "#AAB5D0",
    fontSize: 14,
  },
  notice: {
    borderWidth: 1,
    borderColor: "#8A6A2D",
    backgroundColor: "#211B10",
    borderRadius: 14,
    padding: 16,
    gap: 8,
  },
  noticeTitle: {
    color: "#F4C66A",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1,
  },
  noticeText: {
    color: "#E7D9B9",
    fontSize: 13,
    lineHeight: 20,
  },
  loading: {
    padding: 28,
    alignItems: "center",
    gap: 12,
  },
  errorPanel: {
    borderWidth: 1,
    borderColor: "#7A3D4A",
    backgroundColor: "#25151D",
    borderRadius: 14,
    padding: 16,
    gap: 14,
  },
  retryButton: {
    alignSelf: "flex-start",
    backgroundColor: "#34466D",
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  retryButtonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  card: {
    backgroundColor: "#151D33",
    borderColor: "#293653",
    borderWidth: 1,
    borderRadius: 16,
    padding: 20,
    gap: 10,
  },
  cardLabel: {
    color: "#8EA0C8",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.5,
  },
  cardTitle: {
    color: "#FFFFFF",
    fontSize: 20,
    fontWeight: "700",
  },
  muted: {
    color: "#AAB5D0",
    fontSize: 13,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  statusText: {
    color: "#FFFFFF",
    fontSize: 17,
    fontWeight: "700",
  },
  body: {
    color: "#C2CBE0",
    fontSize: 13,
    lineHeight: 20,
  },
  error: {
    color: "#FF9A9A",
    fontSize: 14,
  },
  footer: {
    color: "#7180A2",
    fontSize: 11,
    textAlign: "center",
    marginTop: "auto",
    paddingTop: 24,
  },
});
