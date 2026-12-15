import { describe, expect, it } from "vitest";
import { classifyGpuDevicePaths, discoverHostCapabilities } from "../../src/infrastructure/host-capability-discovery.js";

describe("host capability discovery", () => {
  it("classifies common local GPU device paths without invoking external commands", () => {
    expect(classifyGpuDevicePaths([])).toBe("none");
    expect(classifyGpuDevicePaths(["/dev/nvidiactl"])).toBe("nvidia");
    expect(classifyGpuDevicePaths(["/dev/dri/renderD128"])).toBe("drm");
    expect(classifyGpuDevicePaths(["/dev/accelerator0"])).toBe("unknown");
  });

  it("returns bounded, read-only host facts and tolerates unavailable storage metadata", () => {
    const snapshot = discoverHostCapabilities("/path/that/does/not/exist");
    expect(snapshot.logicalCpuCount).toBeGreaterThan(0);
    expect(snapshot.totalMemoryBytes).toBeGreaterThan(0);
    expect(snapshot.availableMemoryBytes).toBeGreaterThan(0);
    expect(snapshot.storage).toEqual({
      path: "/path/that/does/not/exist",
      totalBytes: null,
      availableBytes: null
    });
    expect(snapshot.gpu.memoryBytes).toBeNull();
    expect(Number.isNaN(Date.parse(snapshot.discoveredAt))).toBe(false);
  });
});
