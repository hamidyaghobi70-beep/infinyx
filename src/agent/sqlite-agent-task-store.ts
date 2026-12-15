import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  AgentExecutionState,
  AgentTaskRecord,
  AgentTaskStatus
} from "./agent-contracts.js";

export interface StoredAgentTaskRecord extends AgentTaskRecord {
  readonly revision: number;
}

export type AgentTaskWriteResult =
  | { readonly status: "created"; readonly revision: 1 }
  | { readonly status: "updated"; readonly revision: number }
  | { readonly status: "conflict"; readonly currentRevision: number }
  | { readonly status: "not_found" };

export interface AgentTaskStore {
  create(record: AgentTaskRecord): Promise<AgentTaskWriteResult>;
  read(taskId: string): Promise<StoredAgentTaskRecord | null>;
  update(record: AgentTaskRecord, expectedRevision: number): Promise<AgentTaskWriteResult>;
  close(): void;
}

interface TaskRow {
  readonly task_id: string;
  readonly status: AgentTaskStatus;
  readonly execution_state: AgentExecutionState;
  readonly started_at: number;
  readonly finished_at: number | null;
  readonly reason: string | null;
  readonly revision: number;
}

const openDatabasePaths = new Set<string>();
const TASK_STATUSES = new Set<AgentTaskStatus>([
  "running", "completed", "cancelled", "timed_out", "rejected", "error"
]);
const EXECUTION_STATES = new Set<AgentExecutionState>(["running", "unresolved", "settled"]);

/**
 * Local durable task metadata for one owning Node.js process.
 *
 * Prompts, model outputs, credentials and tool arguments are deliberately not
 * persisted. A task left running after a process restart is marked unresolved;
 * it is never replayed automatically because the provider outcome may be unknown.
 * This adapter is single-process and its SQLite file is not encrypted.
 */
export class SQLiteAgentTaskStore implements AgentTaskStore {
  readonly #db: DatabaseSync;
  readonly #path: string;
  readonly #ownerPid: number;
  #closed = false;

  constructor(databasePath: string) {
    if (typeof databasePath !== "string" || databasePath.trim().length === 0 ||
        databasePath === ":memory:") {
      throw new TypeError("A non-empty file path is required for durable agent task storage.");
    }

    const path = resolve(databasePath);
    if (openDatabasePaths.has(path)) {
      throw new Error("This agent task database is already open in this process.");
    }

    mkdirSync(dirname(path), { recursive: true });
    openDatabasePaths.add(path);

    let database: DatabaseSync | undefined;
    try {
      database = new DatabaseSync(path);
      database.exec("PRAGMA journal_mode = DELETE;");
      database.exec("PRAGMA synchronous = FULL;");
      database.exec("PRAGMA locking_mode = EXCLUSIVE;");
      database.exec("PRAGMA busy_timeout = 5000;");
      database.exec(`
        CREATE TABLE IF NOT EXISTS agent_task_records (
          task_id TEXT PRIMARY KEY,
          status TEXT NOT NULL CHECK (status IN (
            'running', 'completed', 'cancelled', 'timed_out', 'rejected', 'error'
          )),
          execution_state TEXT NOT NULL CHECK (execution_state IN ('running', 'unresolved', 'settled')),
          started_at INTEGER NOT NULL CHECK (started_at >= 0),
          finished_at INTEGER CHECK (finished_at IS NULL OR finished_at >= started_at),
          reason TEXT CHECK (reason IS NULL OR length(reason) <= 512),
          revision INTEGER NOT NULL CHECK (revision >= 1)
        );
      `);

      // A running task cannot be assumed to have failed or succeeded after a crash.
      // Preserve its status and explicitly record that its external outcome is unknown.
      database.prepare(`
        UPDATE agent_task_records
        SET execution_state = 'unresolved',
            reason = COALESCE(reason, 'Process restarted before task outcome was confirmed.'),
            revision = revision + 1
        WHERE execution_state = 'running'
      `).run();

      this.#db = database;
      this.#path = path;
      this.#ownerPid = process.pid;
    } catch (error) {
      try { database?.close(); } catch { /* preserve original initialization error */ }
      openDatabasePaths.delete(path);
      throw error;
    }
  }

  async create(record: AgentTaskRecord): Promise<AgentTaskWriteResult> {
    this.#assertOpen();
    validateRecord(record);
    try {
      this.#db.prepare(`
        INSERT INTO agent_task_records (
          task_id, status, execution_state, started_at, finished_at, reason, revision
        ) VALUES (?, ?, ?, ?, ?, ?, 1)
      `).run(
        record.taskId, record.status, record.executionState, record.startedAt,
        record.finishedAt ?? null, record.reason ?? null
      );
      return { status: "created", revision: 1 };
    } catch (error) {
      if (this.#isTaskIdConflict(error)) {
        const current = this.#getRow(record.taskId);
        return { status: "conflict", currentRevision: current?.revision ?? 1 };
      }
      throw error;
    }
  }

  async read(taskId: string): Promise<StoredAgentTaskRecord | null> {
    this.#assertOpen();
    validateTaskId(taskId);
    const row = this.#getRow(taskId);
    return row ? toRecord(row) : null;
  }

  async update(
    record: AgentTaskRecord,
    expectedRevision: number
  ): Promise<AgentTaskWriteResult> {
    this.#assertOpen();
    validateRecord(record);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
      throw new TypeError("Expected task revision must be a positive safe integer.");
    }

    const result = this.#db.prepare(`
      UPDATE agent_task_records
      SET status = ?, execution_state = ?, started_at = ?, finished_at = ?,
          reason = ?, revision = revision + 1
      WHERE task_id = ? AND revision = ?
    `).run(
      record.status, record.executionState, record.startedAt,
      record.finishedAt ?? null, record.reason ?? null,
      record.taskId, expectedRevision
    );

    if (Number(result.changes) === 1) {
      return { status: "updated", revision: expectedRevision + 1 };
    }
    const current = this.#getRow(record.taskId);
    return current
      ? { status: "conflict", currentRevision: current.revision }
      : { status: "not_found" };
  }

  close(): void {
    if (this.#closed) return;
    this.#assertOwnerProcess();
    this.#db.close();
    this.#closed = true;
    openDatabasePaths.delete(this.#path);
  }

  #getRow(taskId: string): TaskRow | undefined {
    return this.#db.prepare(`
      SELECT task_id, status, execution_state, started_at, finished_at, reason, revision
      FROM agent_task_records WHERE task_id = ?
    `).get(taskId) as TaskRow | undefined;
  }

  #isTaskIdConflict(error: unknown): boolean {
    return error instanceof Error && /UNIQUE constraint failed: agent_task_records\.task_id/u.test(error.message);
  }

  #assertOpen(): void {
    this.#assertOwnerProcess();
    if (this.#closed) throw new Error("Agent task database is closed.");
  }

  #assertOwnerProcess(): void {
    if (process.pid !== this.#ownerPid) {
      throw new Error("Agent task database cannot be used by a different process.");
    }
  }
}

function validateTaskId(taskId: string): void {
  if (typeof taskId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(taskId)) {
    throw new TypeError("Task identifier is invalid.");
  }
}

function validateRecord(record: AgentTaskRecord): void {
  if (!record || typeof record !== "object") throw new TypeError("Task record is invalid.");
  validateTaskId(record.taskId);
  if (!TASK_STATUSES.has(record.status) || !EXECUTION_STATES.has(record.executionState)) {
    throw new TypeError("Task status or execution state is invalid.");
  }
  if (!Number.isSafeInteger(record.startedAt) || record.startedAt < 0) {
    throw new TypeError("Task start time is invalid.");
  }
  if (record.finishedAt !== undefined &&
      (!Number.isSafeInteger(record.finishedAt) || record.finishedAt < record.startedAt)) {
    throw new TypeError("Task finish time is invalid.");
  }
  if (record.reason !== undefined &&
      (typeof record.reason !== "string" || record.reason.length > 512 ||
       /[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]/u.test(record.reason))) {
    throw new TypeError("Task reason is invalid.");
  }
}

function toRecord(row: TaskRow): StoredAgentTaskRecord {
  return Object.freeze({
    taskId: row.task_id,
    status: row.status,
    executionState: row.execution_state,
    startedAt: row.started_at,
    ...(row.finished_at === null ? {} : { finishedAt: row.finished_at }),
    ...(row.reason === null ? {} : { reason: row.reason }),
    revision: row.revision
  });
}
