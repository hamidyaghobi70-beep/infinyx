export type RacTaskStatus =
  | "queued"
  | "leased"
  | "running"
  | "retry_wait"
  | "cancel_requested"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "dead_letter"
  | "reconciliation_required";

export type RacTaskScope =
  | { readonly kind: "platform" }
  | { readonly kind: "tenant"; readonly tenantId: string };

export interface RacTaskLease {
  readonly workerId: string;
  readonly leaseToken: string;
  readonly leaseExpiresAt: string;
}

export interface RacTaskRecord {
  readonly taskId: string;
  readonly scope: RacTaskScope;
  readonly taskType: string;
  readonly idempotencyKey: string;
  readonly payloadVersion: number;
  readonly status: RacTaskStatus;
  readonly version: number;
  readonly attemptCount: number;
  readonly maxAttempts: number;
  readonly availableAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lease?: RacTaskLease | undefined;
  readonly lastErrorCode?: string | undefined;
}

export type RacTaskCommand =
  | { readonly type: "lease"; readonly workerId: string; readonly leaseToken: string; readonly leaseExpiresAt: string; readonly now: string }
  | { readonly type: "start"; readonly leaseToken: string; readonly now: string }
  | { readonly type: "renew_lease"; readonly workerId: string; readonly leaseToken: string; readonly leaseExpiresAt: string; readonly now: string }
  | { readonly type: "complete"; readonly leaseToken: string; readonly now: string }
  | { readonly type: "retry"; readonly leaseToken: string; readonly now: string; readonly retryAt: string; readonly retryable: boolean; readonly errorCode: string }
  | { readonly type: "request_cancel"; readonly now: string }
  | { readonly type: "acknowledge_cancel"; readonly leaseToken: string; readonly now: string }
  | { readonly type: "expire_lease"; readonly now: string };

const STATUSES = new Set<RacTaskStatus>([
  "queued", "leased", "running", "retry_wait", "cancel_requested",
  "succeeded", "failed", "cancelled", "dead_letter", "reconciliation_required"
]);
const TERMINAL = new Set<RacTaskStatus>(["succeeded", "failed", "cancelled", "dead_letter", "reconciliation_required"]);
const TOKEN_PATTERN = /^[A-Za-z0-9._:-]{16,256}$/;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;

function validTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}

function requireTimestamp(value: string, label: string): void {
  if (!validTimestamp(value)) throw new TypeError(`${label} must be a canonical ISO-8601 timestamp.`);
}

function assertRecord(record: RacTaskRecord): void {
  if (!record || typeof record !== "object") throw new TypeError("Task record is required.");
  if (!STATUSES.has(record.status)) throw new TypeError("Task status is invalid.");
  if (!IDENTIFIER_PATTERN.test(record.taskId) ||
      !IDENTIFIER_PATTERN.test(record.taskType) ||
      typeof record.idempotencyKey !== "string" ||
      record.idempotencyKey.length < 1 || record.idempotencyKey.length > 200) {
    throw new TypeError("Task identity fields are invalid.");
  }
  if (record.scope?.kind === "tenant") {
    if (!IDENTIFIER_PATTERN.test(record.scope.tenantId)) throw new TypeError("Tenant scope is invalid.");
  } else if (record.scope?.kind !== "platform") {
    throw new TypeError("Task scope is invalid.");
  }
  if (!Number.isSafeInteger(record.payloadVersion) || record.payloadVersion < 1 ||
      !Number.isSafeInteger(record.version) || record.version < 0 ||
      !Number.isSafeInteger(record.maxAttempts) || record.maxAttempts < 1 || record.maxAttempts > 20 ||
      !Number.isSafeInteger(record.attemptCount) || record.attemptCount < 0 ||
      record.attemptCount > record.maxAttempts) {
    throw new TypeError("Task version or attempt limits are invalid.");
  }
  requireTimestamp(record.availableAt, "availableAt");
  requireTimestamp(record.createdAt, "createdAt");
  requireTimestamp(record.updatedAt, "updatedAt");
  if (record.lease !== undefined) {
    if (!IDENTIFIER_PATTERN.test(record.lease.workerId) || !TOKEN_PATTERN.test(record.lease.leaseToken)) {
      throw new TypeError("Task lease identity is invalid.");
    }
    requireTimestamp(record.lease.leaseExpiresAt, "leaseExpiresAt");
  }
  const requiresLease = record.status === "leased" || record.status === "running" ||
    record.status === "cancel_requested";
  if (requiresLease !== (record.lease !== undefined)) {
    throw new TypeError("Task lease presence does not match its status.");
  }
  if (record.lastErrorCode !== undefined && !ERROR_CODE_PATTERN.test(record.lastErrorCode)) {
    throw new TypeError("Task error code is invalid.");
  }
}

/**
 * Pure deterministic task transition logic. Persistence, authorization, lease
 * acquisition and event recording belong to the repository/worker boundary.
 * Model output must never call this function with authority-bearing decisions.
 */
export function transitionRacTask(record: RacTaskRecord, command: RacTaskCommand): RacTaskRecord {
  assertRecord(record);
  requireTimestamp(command.now, "now");
  if (TERMINAL.has(record.status)) throw new Error("Terminal tasks cannot transition.");
  if (record.version >= Number.MAX_SAFE_INTEGER) throw new RangeError("Task version space is exhausted.");
  if (Date.parse(command.now) < Date.parse(record.updatedAt)) {
    throw new Error("Task transitions cannot move time backwards.");
  }

  const next = (patch: Partial<RacTaskRecord>, clearLease = false, clearLastError = false): RacTaskRecord => {
    const result: { -readonly [K in keyof RacTaskRecord]: RacTaskRecord[K] } = {
      ...record, ...patch, version: record.version + 1, updatedAt: command.now
    };
    if (clearLease) delete result.lease;
    if (clearLastError) delete result.lastErrorCode;
    assertRecord(result);
    return Object.freeze(result);
  };
  const requireLease = (token: string): void => {
    if (!record.lease || record.lease.leaseToken !== token) throw new Error("Task lease token does not match.");
    if (Date.parse(record.lease.leaseExpiresAt) <= Date.parse(command.now)) {
      throw new Error("Task lease has expired.");
    }
  };
  switch (command.type) {
    case "lease": {
      if (record.status !== "queued" && record.status !== "retry_wait") {
        throw new Error("Only queued or retry-wait tasks can be leased.");
      }
      if (Date.parse(record.availableAt) > Date.parse(command.now)) {
        throw new Error("Task is not available yet.");
      }
      if (record.attemptCount >= record.maxAttempts) {
        throw new Error("Task has exhausted its attempt budget.");
      }
      if (!IDENTIFIER_PATTERN.test(command.workerId) || !TOKEN_PATTERN.test(command.leaseToken)) {
        throw new TypeError("Worker or lease token is invalid.");
      }
      requireTimestamp(command.leaseExpiresAt, "leaseExpiresAt");
      if (Date.parse(command.leaseExpiresAt) <= Date.parse(command.now)) {
        throw new TypeError("Lease expiry must be later than now.");
      }
      return next({ status: "leased", lease: {
        workerId: command.workerId,
        leaseToken: command.leaseToken,
        leaseExpiresAt: command.leaseExpiresAt
      } });
    }
    case "start":
      if (record.status !== "leased") throw new Error("Only leased tasks can start.");
      requireLease(command.leaseToken);
      return next({ status: "running", attemptCount: record.attemptCount + 1 });
    case "renew_lease": {
      if (record.status !== "leased" && record.status !== "running" && record.status !== "cancel_requested") {
        throw new Error("Only active leased tasks can renew their lease.");
      }
      requireLease(command.leaseToken);
      if (record.lease?.workerId !== command.workerId ||
          !IDENTIFIER_PATTERN.test(command.workerId)) {
        throw new Error("Task lease worker identity does not match.");
      }
      requireTimestamp(command.leaseExpiresAt, "leaseExpiresAt");
      const nextExpiry = Date.parse(command.leaseExpiresAt);
      const currentExpiry = Date.parse(record.lease!.leaseExpiresAt);
      if (nextExpiry <= currentExpiry || nextExpiry > Date.parse(command.now) + 900_000) {
        throw new TypeError("Renewed lease must extend the current lease by no more than 900 seconds.");
      }
      return next({
        lease: {
          workerId: command.workerId,
          leaseToken: command.leaseToken,
          leaseExpiresAt: command.leaseExpiresAt
        }
      });
    }
    case "complete":
      if (record.status !== "running") throw new Error("Only running tasks can complete.");
      requireLease(command.leaseToken);
      return next({ status: "succeeded" }, true, true);
    case "retry": {
      if (record.status !== "running") throw new Error("Only running tasks can be retried.");
      requireLease(command.leaseToken);
      requireTimestamp(command.retryAt, "retryAt");
      if (Date.parse(command.retryAt) < Date.parse(command.now) ||
          !ERROR_CODE_PATTERN.test(command.errorCode)) {
        throw new TypeError("Retry time or error code is invalid.");
      }
      if (!command.retryable) {
        return next({ status: "failed", lastErrorCode: command.errorCode }, true);
      }
      if (record.attemptCount >= record.maxAttempts) {
        return next({ status: "dead_letter", lastErrorCode: command.errorCode }, true);
      }
      return next({
        status: "retry_wait",
        availableAt: command.retryAt,
        lastErrorCode: command.errorCode
      }, true);
    }
    case "request_cancel":
      if (record.status === "queued" || record.status === "retry_wait") {
        return next({ status: "cancelled" }, true);
      }
      if (record.status === "leased" || record.status === "running") {
        return next({ status: "cancel_requested" });
      }
      throw new Error("Cancellation cannot be requested in the current state.");
    case "acknowledge_cancel":
      if (record.status !== "cancel_requested") throw new Error("No cancellation is pending.");
      requireLease(command.leaseToken);
      return next({ status: "cancelled" }, true);
    case "expire_lease":
      if (record.status !== "leased" && record.status !== "running" && record.status !== "cancel_requested") {
        throw new Error("Only leased or running tasks have expirable leases.");
      }
      if (!record.lease || Date.parse(record.lease.leaseExpiresAt) > Date.parse(command.now)) {
        throw new Error("Task lease has not expired.");
      }
      if (record.status === "leased") {
        return next({ status: "queued" }, true);
      }
      // A running task may have performed a side effect before the worker died.
      // Never retry it blindly: require deterministic reconciliation first.
      return next({
        status: "reconciliation_required",
        lastErrorCode: "LEASE_EXPIRED_DURING_EXECUTION"
      }, true);
  }
}
