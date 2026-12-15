import type { HostCapabilitySnapshot } from "./host-capability-discovery.js";

export type HostReadinessStatus = "ready" | "constrained" | "insufficient";

export interface HostReadinessRequirements {
  readonly minimumLogicalCpus: number;
  readonly minimumMemoryBytes: number;
  readonly minimumStorageBytes: number;
  readonly requireGpu: boolean;
}

export interface HostReadinessReport {
  readonly status: HostReadinessStatus;
  readonly checks: readonly {
    readonly capability: "cpu" | "memory" | "storage" | "gpu";
    readonly passed: boolean;
    readonly observed: number | boolean | null;
    readonly required: number | boolean;
    readonly reason: string;
  }[];
  readonly destructiveActionsPerformed: false;
  readonly externalServicesContacted: false;
}

const DEFAULT_REQUIREMENTS: HostReadinessRequirements = {
  minimumLogicalCpus: 2,
  minimumMemoryBytes: 4 * 1024 * 1024 * 1024,
  minimumStorageBytes: 20 * 1024 * 1024 * 1024,
  requireGpu: false
};

/**
 * Evaluates whether a host can support the bootstrap baseline.
 * This is advisory only: it never provisions, installs, formats or reconfigures.
 */
export function assessHostReadiness(
  host: HostCapabilitySnapshot,
  requirements: HostReadinessRequirements = DEFAULT_REQUIREMENTS
): HostReadinessReport {
  const checks: HostReadinessReport["checks"] = [
    {
      capability: "cpu",
      passed: host.logicalCpuCount >= requirements.minimumLogicalCpus,
      observed: host.logicalCpuCount,
      required: requirements.minimumLogicalCpus,
      reason: "Logical CPU count must meet the configured bootstrap baseline."
    },
    {
      capability: "memory",
      passed: host.totalMemoryBytes >= requirements.minimumMemoryBytes,
      observed: host.totalMemoryBytes,
      required: requirements.minimumMemoryBytes,
      reason: "Physical memory must meet the configured bootstrap baseline."
    },
    {
      capability: "storage",
      passed: host.storage.availableBytes !== null &&
        host.storage.availableBytes >= requirements.minimumStorageBytes,
      observed: host.storage.availableBytes,
      required: requirements.minimumStorageBytes,
      reason: "Available storage must be measurable and meet the configured baseline."
    },
    {
      capability: "gpu",
      passed: !requirements.requireGpu || host.gpu.devicePresent,
      observed: host.gpu.devicePresent,
      required: requirements.requireGpu,
      reason: "GPU is optional for the baseline; advanced local inference may require one."
    }
  ];

  const failed = checks.filter((check) => !check.passed);
  const status: HostReadinessStatus = failed.length === 0
    ? "ready"
    : failed.some((check) => check.capability === "storage" && check.observed === null)
      ? "constrained"
      : "insufficient";

  return {
    status,
    checks,
    destructiveActionsPerformed: false,
    externalServicesContacted: false
  };
}
