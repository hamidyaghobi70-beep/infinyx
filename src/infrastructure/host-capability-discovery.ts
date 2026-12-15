import { cpus, freemem, platform, release, totalmem, arch } from "node:os";
import { existsSync, readFileSync, statfsSync } from "node:fs";

/**
 * Read-only host discovery. This module never installs packages, changes system
 * configuration, starts processes, or contacts a remote service.
 */
export interface HostCapabilitySnapshot {
  readonly platform: string;
  readonly osRelease: string;
  readonly architecture: string;
  readonly logicalCpuCount: number;
  readonly totalMemoryBytes: number;
  readonly availableMemoryBytes: number;
  readonly storage: {
    readonly path: string;
    readonly totalBytes: number | null;
    readonly availableBytes: number | null;
  };
  readonly gpu: {
    readonly devicePresent: boolean;
    readonly deviceClass: "nvidia" | "drm" | "unknown" | "none";
    readonly memoryBytes: null;
  };
  readonly discoveredAt: string;
}

export function classifyGpuDevicePaths(paths: readonly string[]): HostCapabilitySnapshot["gpu"]["deviceClass"] {
  if (paths.some((path) => path === "/dev/nvidiactl" || path.startsWith("/dev/nvidia"))) return "nvidia";
  if (paths.some((path) => path.startsWith("/dev/dri/"))) return "drm";
  return paths.length > 0 ? "unknown" : "none";
}

function readOsRelease(): string {
  if (platform() !== "linux") return release();
  try {
    const content = readFileSync("/etc/os-release", "utf8");
    const prettyName = content.split("\n").find((line) => line.startsWith("PRETTY_NAME="));
    return prettyName?.slice("PRETTY_NAME=".length).replace(/^"|"$/g, "") || release();
  } catch {
    return release();
  }
}

function discoverGpu(): HostCapabilitySnapshot["gpu"] {
  const candidates = ["/dev/nvidiactl", "/dev/dri/renderD128", "/dev/dri/card0"];
  const present = candidates.filter((path) => existsSync(path));
  const deviceClass = classifyGpuDevicePaths(present);
  return { devicePresent: deviceClass !== "none", deviceClass, memoryBytes: null };
}

export function discoverHostCapabilities(storagePath = process.cwd()): HostCapabilitySnapshot {
  const cpuCount = cpus().length;
  let storage: HostCapabilitySnapshot["storage"] = {
    path: storagePath,
    totalBytes: null,
    availableBytes: null
  };
  try {
    const stats = statfsSync(storagePath);
    storage = {
      path: storagePath,
      totalBytes: Number(stats.blocks) * Number(stats.bsize),
      availableBytes: Number(stats.bavail) * Number(stats.bsize)
    };
  } catch {
    // Storage discovery is best-effort and must not prevent application startup.
  }

  return {
    platform: platform(),
    osRelease: readOsRelease(),
    architecture: arch(),
    logicalCpuCount: cpuCount,
    totalMemoryBytes: totalmem(),
    availableMemoryBytes: freemem(),
    storage,
    gpu: discoverGpu(),
    discoveredAt: new Date().toISOString()
  };
}
