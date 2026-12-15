import { chmod, constants, lstat, mkdir, mkdtemp, open, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";

export interface LabWorkspace {
  readonly id: string;
  readonly path: string;
  readonly createdAt: number;
}

function isWithin(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/** Creates short-lived, private workspaces; never points at the repository or production data. */
export class LabWorkspaceManager {
  readonly #root: string;
  readonly #active = new Map<string, LabWorkspace>();

  private constructor(root: string) { this.#root = root; }

  static async create(root = resolve(tmpdir(), "rinovyx-lab")): Promise<LabWorkspaceManager> {
    await mkdir(root, { recursive: true, mode: 0o700 });
    const canonical = await realpath(root);
    await chmod(canonical, 0o700);
    return new LabWorkspaceManager(canonical);
  }

  get root(): string { return this.#root; }
  get activeCount(): number { return this.#active.size; }

  async createWorkspace(label = "scenario"): Promise<LabWorkspace> {
    if (!/^[a-z0-9][a-z0-9-]{0,31}$/u.test(label)) throw new TypeError("Lab workspace label is invalid.");
    const id = `${label}-${randomUUID()}`;
    const path = await mkdtemp(resolve(this.#root, `${id}-`));
    await chmod(path, 0o700);
    const workspace = Object.freeze({ id, path: await realpath(path), createdAt: Date.now() });
    if (!isWithin(this.#root, workspace.path)) {
      await rm(workspace.path, { recursive: true, force: true });
      throw new Error("Lab workspace escaped its configured root.");
    }
    this.#active.set(id, workspace);
    await mkdir(resolve(workspace.path, "home"), { mode: 0o700 });
    return workspace;
  }

  async writeFixture(workspace: LabWorkspace, relativePath: string, content: string | Uint8Array): Promise<string> {
    const active = this.#requireActive(workspace);
    if (typeof relativePath !== "string" || relativePath.length === 0 || isAbsolute(relativePath)) {
      throw new TypeError("Lab fixture path must be relative.");
    }
    const destination = resolve(active.path, relativePath);
    if (!isWithin(active.path, destination)) throw new Error("Lab fixture path escapes its workspace.");
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    const parent = await realpath(dirname(destination));
    if (!isWithin(active.path, parent)) throw new Error("Lab fixture parent resolves outside its workspace.");
    try {
      const existing = await lstat(destination);
      if (existing.isSymbolicLink() || !existing.isFile()) {
        throw new Error("Lab fixture destination must be a regular file, not a symlink or directory.");
      }
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
    }
    const handle = await open(destination, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
    try { await handle.writeFile(content); } finally { await handle.close(); }
    return destination;
  }

  async destroyWorkspace(workspace: LabWorkspace): Promise<void> {
    const active = this.#requireActive(workspace);
    await rm(active.path, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    this.#active.delete(active.id);
  }

  async destroyAll(): Promise<void> {
    const workspaces = [...this.#active.values()];
    for (const workspace of workspaces) await this.destroyWorkspace(workspace);
  }

  #requireActive(workspace: LabWorkspace): LabWorkspace {
    const active = this.#active.get(workspace.id);
    if (!active || active.path !== workspace.path) throw new Error("Lab workspace is not active in this manager.");
    return active;
  }
}
