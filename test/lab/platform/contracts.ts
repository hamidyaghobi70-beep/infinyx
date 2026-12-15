export type LabIsolationLevel = "unit" | "process" | "os-sandbox";

export interface LabResourceLimits {
  readonly timeoutMs: number;
  readonly memoryBytes: number;
  readonly cpuSeconds: number;
  readonly maxOutputBytes: number;
  readonly maxFileBytes: number;
  readonly maxProcesses: number;
  readonly maxOpenFiles: number;
}

export const DEFAULT_LAB_LIMITS: LabResourceLimits = Object.freeze({
  timeoutMs: 30_000,
  memoryBytes: 512 * 1024 * 1024,
  cpuSeconds: 30,
  maxOutputBytes: 1 * 1024 * 1024,
  maxFileBytes: 16 * 1024 * 1024,
  maxProcesses: 32,
  maxOpenFiles: 128
});

export interface LabExecutionRequest {
  readonly workspacePath: string;
  /** Absolute executable path; never interpreted by a shell. */
  readonly command: string;
  readonly args: readonly string[];
  /** Explicit host paths mounted read-only inside the sandbox. */
  readonly readOnlyPaths: readonly string[];
  /** Only non-secret, explicitly approved environment values. */
  readonly env?: Readonly<Record<string, string>>;
  readonly limits?: Partial<LabResourceLimits>;
}

export interface LabExecutionResult {
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  readonly timedOut: boolean;
  readonly outputLimitExceeded: boolean;
}

export interface LabExecutionBackend {
  readonly isolationLevel: LabIsolationLevel;
  run(request: LabExecutionRequest, signal?: AbortSignal): Promise<LabExecutionResult>;
}

export class LabIsolationUnavailableError extends Error {
  readonly code = "LAB_ISOLATION_UNAVAILABLE";
  constructor(message = "A supported operating-system sandbox is unavailable; execution was refused.") {
    super(message);
    this.name = "LabIsolationUnavailableError";
  }
}

export function resolveLabLimits(overrides: Partial<LabResourceLimits> = {}): LabResourceLimits {
  const limits = { ...DEFAULT_LAB_LIMITS, ...overrides };
  const bounds: Record<keyof LabResourceLimits, readonly [number, number]> = {
    timeoutMs: [100, 10 * 60_000],
    memoryBytes: [64 * 1024 * 1024, 4 * 1024 * 1024 * 1024],
    cpuSeconds: [1, 600],
    maxOutputBytes: [1_024, 16 * 1024 * 1024],
    maxFileBytes: [1_024, 256 * 1024 * 1024],
    maxProcesses: [1, 256],
    maxOpenFiles: [16, 4_096]
  };
  for (const key of Object.keys(bounds) as Array<keyof LabResourceLimits>) {
    const value = limits[key];
    const [min, max] = bounds[key];
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      throw new RangeError(`Lab resource limit ${key} is outside the permitted range.`);
    }
  }
  return Object.freeze(limits);
}
