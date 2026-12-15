import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import {
  LabIsolationUnavailableError,
  resolveLabLimits,
  type LabExecutionBackend,
  type LabExecutionRequest,
  type LabExecutionResult
} from "./contracts.js";

function within(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

function safeEnv(env: LabExecutionRequest["env"]): string[] {
  const allowed = new Set(["LANG", "LC_ALL", "TZ", "NODE_ENV"]);
  const entries: string[] = [];
  for (const [key, value] of Object.entries(env ?? {})) {
    if (!allowed.has(key) || typeof value !== "string" || value.length > 256 ||
        /[\u0000-\u001f\u007f]/u.test(value)) {
      throw new TypeError("Lab environment contains an unapproved or invalid variable.");
    }
    entries.push(key, value);
  }
  return entries;
}

export function buildBubblewrapArgs(request: LabExecutionRequest, canonicalPaths: {
  workspace: string; command: string; readOnly: readonly string[];
}): string[] {
  const limits = resolveLabLimits(request.limits);
  const args = [
    "--die-with-parent", "--new-session", "--unshare-all", "--cap-drop", "ALL",
    "--ro-bind", "/usr", "/usr"
  ];
  for (const systemPath of ["/bin", "/lib", "/lib64"]) {
    args.push("--ro-bind-try", systemPath, systemPath);
  }
  args.push(
    "--dev", "/dev",
    "--proc", "/proc",
    "--tmpfs", "/tmp",
    "--dir", "/workspace",
    "--bind", canonicalPaths.workspace, "/workspace"
  );
  const existingMountRoots = new Set(["/usr", "/bin", "/lib", "/lib64", "/dev", "/proc", "/tmp", "/workspace"]);
  const destinationDirectories = new Set<string>();
  for (const mountPath of canonicalPaths.readOnly) {
    const segments = mountPath.split("/").filter(Boolean);
    let current = "";
    for (const segment of segments) {
      current += `/${segment}`;
      if (!existingMountRoots.has(current)) destinationDirectories.add(current);
    }
  }
  for (const directory of [...destinationDirectories].sort((a, b) => a.length - b.length)) {
    args.push("--dir", directory);
  }
  for (const path of canonicalPaths.readOnly) args.push("--ro-bind", path, path);
  args.push(
    "--chdir", "/workspace",
    "--clearenv",
    "--setenv", "PATH", "/usr/bin:/bin",
    "--setenv", "HOME", "/workspace",
    "--setenv", "TMPDIR", "/tmp",
    "--setenv", "LANG", "C.UTF-8"
  );
  const env = safeEnv(request.env);
  for (let index = 0; index < env.length; index += 2) {
    args.push("--setenv", env[index]!, env[index + 1]!);
  }
  args.push("--", canonicalPaths.command, ...request.args);
  return args;
}

/**
 * Linux-only execution backend. bubblewrap creates user, PID, IPC, UTS and
 * network namespaces; prlimit applies kernel resource ceilings. It fails closed
 * when either executable or required namespace support is unavailable.
 */
export class BubblewrapLabBackend implements LabExecutionBackend {
  readonly isolationLevel = "os-sandbox" as const;

  constructor(
    private readonly workspaceRoot: string,
    private readonly allowedReadOnlyRoots: readonly string[],
    private readonly bubblewrapPath = "bwrap",
    private readonly prlimitPath = "prlimit"
  ) {}

  static isAvailable(): boolean {
    if (process.platform !== "linux") return false;
    const bwrap = spawnSync("bwrap", ["--version"], { encoding: "utf8", timeout: 2_000 });
    const prlimit = spawnSync("prlimit", ["--version"], { encoding: "utf8", timeout: 2_000 });
    return bwrap.status === 0 && prlimit.status === 0;
  }

  async run(request: LabExecutionRequest, signal?: AbortSignal): Promise<LabExecutionResult> {
    if (process.platform !== "linux") throw new LabIsolationUnavailableError("The OS sandbox backend currently requires Linux.");
    if (signal?.aborted) throw signal.reason ?? new Error("Lab execution cancelled.");
    if (!isAbsolute(request.command) || request.args.some((arg) => typeof arg !== "string" || arg.includes("\u0000"))) {
      throw new TypeError("Lab command and arguments are invalid; shell commands are not accepted.");
    }

    const root = await realpath(this.workspaceRoot);
    const rootStat = await stat(root);
    if (!rootStat.isDirectory()) throw new TypeError("Configured lab workspace root must be a directory.");
    const workspace = await realpath(request.workspacePath);
    const workspaceStat = await stat(workspace);
    if (!workspaceStat.isDirectory() || workspace === root || !within(root, workspace)) {
      throw new TypeError("Writable workspace must be a child of the configured disposable workspace root.");
    }
    const allowedRoots = await Promise.all(this.allowedReadOnlyRoots.map((path) => realpath(path)));
    const command = await realpath(request.command);
    const commandStat = await stat(command);
    if (!commandStat.isFile() || (commandStat.mode & 0o111) === 0) throw new TypeError("Lab command must resolve to an executable regular file.");
    const readOnly: string[] = [];
    for (const path of request.readOnlyPaths) {
      if (!isAbsolute(path)) throw new TypeError("Read-only sandbox mounts must use absolute host paths.");
      const canonical = await realpath(path);
      if (!(await stat(canonical)).isDirectory()) throw new TypeError("Read-only sandbox mounts must be directories.");
      const forbiddenRoots = ["/usr", "/bin", "/lib", "/lib64", "/etc", "/proc", "/sys", "/dev", "/run", "/root", "/var", "/tmp", "/mnt", "/media"];
      if (readOnly.includes(canonical) || within(canonical, workspace) || within(workspace, canonical) ||
          !allowedRoots.some((rootPath) => within(rootPath, canonical)) ||
          ["/", "/usr", "/bin", "/lib", "/lib64", "/home", ...forbiddenRoots].includes(canonical) ||
          forbiddenRoots.some((forbidden) => within(forbidden, canonical))) {
        throw new TypeError("Read-only mount is duplicated, overlaps the writable workspace, or is outside approved source roots.");
      }
      readOnly.push(canonical);
    }
    const commandMounted = ["/usr", "/bin", "/lib", "/lib64", ...readOnly]
      .some((root) => within(root, command));
    if (!commandMounted) throw new TypeError("Executable is not inside a read-only mounted runtime path.");

    const bwrapCheck = spawnSync(this.bubblewrapPath, ["--version"], { encoding: "utf8", timeout: 2_000 });
    const prlimitCheck = spawnSync(this.prlimitPath, ["--version"], { encoding: "utf8", timeout: 2_000 });
    if (bwrapCheck.status !== 0 || prlimitCheck.status !== 0) throw new LabIsolationUnavailableError();
    const limits = resolveLabLimits(request.limits);
    const bwrapArgs = buildBubblewrapArgs(request, { workspace, command, readOnly });
    const prlimitArgs = [
      `--as=${limits.memoryBytes}`,
      `--cpu=${limits.cpuSeconds}`,
      `--fsize=${limits.maxFileBytes}`,
      `--nproc=${limits.maxProcesses}`,
      `--nofile=${limits.maxOpenFiles}`,
      "--",
      this.bubblewrapPath,
      ...bwrapArgs
    ];

    return await this.#collect(prlimitArgs, limits.timeoutMs, limits.maxOutputBytes, signal);
  }

  async #collect(args: string[], timeoutMs: number, maxOutputBytes: number, signal?: AbortSignal): Promise<LabExecutionResult> {
    const started = Date.now();
    let child: ChildProcess;
    try {
      child = spawn(this.prlimitPath, args, {
        shell: false,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin" }
      });
    } catch {
      throw new LabIsolationUnavailableError("Could not start the Linux sandbox launcher.");
    }

    return await new Promise((resolve, reject) => {
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let outputBytes = 0;
      let timedOut = false;
      let outputLimitExceeded = false;
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const terminate = () => {
        if (child.pid) {
          try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
        } else child.kill("SIGKILL");
      };
      const finish = (error?: Error, code: number | null = null, childSignal: string | null = null) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        if (error) { reject(error); return; }
        resolve(Object.freeze({
          exitCode: code,
          signal: childSignal,
          stdout: Buffer.concat(stdout).toString("utf8"),
          stderr: Buffer.concat(stderr).toString("utf8"),
          durationMs: Date.now() - started,
          timedOut,
          outputLimitExceeded
        }));
      };
      const onAbort = () => { terminate(); finish(signal?.reason instanceof Error ? signal.reason : new Error("Lab execution cancelled.")); };
      const collect = (target: Buffer[], chunk: Buffer) => {
        const remaining = Math.max(0, maxOutputBytes - outputBytes);
        outputBytes += Math.min(chunk.length, remaining);
        if (chunk.length > remaining) {
          if (remaining > 0) target.push(chunk.subarray(0, remaining));
          outputLimitExceeded = true;
          terminate();
        } else target.push(chunk);
      };
      timer = setTimeout(() => { timedOut = true; terminate(); }, timeoutMs);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) { onAbort(); return; }
      child.stdout?.on("data", (chunk: Buffer) => collect(stdout, chunk));
      child.stderr?.on("data", (chunk: Buffer) => collect(stderr, chunk));
      child.once("error", () => finish(new LabIsolationUnavailableError("Sandbox process could not be started.")));
      child.once("close", (code, childSignal) => finish(undefined, code, childSignal));
    });
  }
}
