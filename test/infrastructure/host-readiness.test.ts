import { describe, expect, it } from "vitest";
import { assessHostReadiness } from "../../src/infrastructure/host-readiness.js";
import type { HostCapabilitySnapshot } from "../../src/infrastructure/host-capability-discovery.js";

function host(overrides: Partial<HostCapabilitySnapshot> = {}): HostCapabilitySnapshot {
  return {
    platform: "linux",
    osRelease: "test-linux",
    architecture: "x64",
    logicalCpuCount: 4,
    totalMemoryBytes: 8 * 1024 * 1024 * 1024,
    availableMemoryBytes: 4 * 1024 * 1024 * 1024,
    storage: { path: "/srv/rinovyx", totalBytes: 100e9, availableBytes: 50e9 },
    gpu: { devicePresent: false, deviceClass: "none", memoryBytes: null },
    discoveredAt: "2026-12-15T00:00:00.000Z",
    ...overrides
  };
}

describe("host readiness assessment", () => {
  it("accepts a host meeting the baseline without requiring a GPU", () => {
    const report = assessHostReadiness(host());
    expect(report.status).toBe("ready");
    expect(report.destructiveActionsPerformed).toBe(false);
    expect(report.externalServicesContacted).toBe(false);
  });

  it("reports insufficient compute without attempting to provision resources", () => {
    const report = assessHostReadiness(host({ logicalCpuCount: 1 }));
    expect(report.status).toBe("insufficient");
    expect(report.checks.find((check) => check.capability === "cpu")?.passed).toBe(false);
  });

  it("reports unknown storage capacity as constrained, not as zero or ready", () => {
    const report = assessHostReadiness(host({
      storage: { path: "/missing", totalBytes: null, availableBytes: null }
    }));
    expect(report.status).toBe("constrained");
    expect(report.checks.find((check) => check.capability === "storage")?.observed).toBeNull();
  });

  it("enforces GPU only when explicitly required by the deployment profile", () => {
    const report = assessHostReadiness(host(), {
      minimumLogicalCpus: 2,
      minimumMemoryBytes: 4 * 1024 * 1024 * 1024,
      minimumStorageBytes: 20 * 1024 * 1024 * 1024,
      requireGpu: true
    });
    expect(report.status).toBe("insufficient");
    expect(report.checks.find((check) => check.capability === "gpu")?.passed).toBe(false);
  });
});
