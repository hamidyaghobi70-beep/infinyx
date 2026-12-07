import { describe, expect, it } from "vitest";

/**
 * Provider-neutral reference model for the Stage 4 nonce-budget contract.
 *
 * IMPORTANT: this is a deterministic model, not a provider implementation and
 * not evidence that any hosted database/witness has the required consistency,
 * durability, administrative separation, or rollback resistance. A real provider
 * must run an equivalent suite against its own transactional and recovery APIs.
 */

interface Usage {
  readonly plaintextBytes: number;
  readonly aadBytes: number;
}

interface Budget {
  readonly keyId: string;
  readonly generation: number;
  readonly invocations: number;
  readonly gcmBlocks: number;
}

interface Limits {
  readonly maxInvocations: number;
  readonly maxGcmBlocks: number;
}

interface Witness {
  read(keyId: string): Budget | undefined;
  compareAndSet(keyId: string, expectedGeneration: number, next: Budget): Promise<void>;
}

class ModelWitness implements Witness {
  readonly #states = new Map<string, Budget>();
  readonly history: Budget[] = [];
  failBeforeCommit = false;
  loseResponseAfterCommit = false;

  read(keyId: string): Budget | undefined {
    const value = this.#states.get(keyId);
    return value ? { ...value } : undefined;
  }

  seed(value: Budget): void {
    this.#states.set(value.keyId, { ...value });
  }

  async compareAndSet(keyId: string, expectedGeneration: number, next: Budget): Promise<void> {
    const current = this.#states.get(keyId) ?? {
      keyId,
      generation: 0,
      invocations: 0,
      gcmBlocks: 0
    };
    if (this.failBeforeCommit) throw new Error("witness unavailable before commit");
    if (current.generation !== expectedGeneration || next.generation !== expectedGeneration + 1) {
      throw new Error("witness generation conflict");
    }
    this.#states.set(keyId, { ...next });
    this.history.push({ ...next });
    if (this.loseResponseAfterCommit) {
      this.loseResponseAfterCommit = false;
      throw new Error("witness committed but acknowledgement was lost");
    }
  }
}

class NonceBudgetAuthorityModel {
  #state: Budget;
  #locked = false;
  #tail: Promise<void> = Promise.resolve();

  constructor(
    readonly keyId: string,
    readonly limits: Limits,
    readonly witness: Witness,
    initial?: Budget
  ) {
    this.#state = initial ? { ...initial } : {
      keyId,
      generation: 0,
      invocations: 0,
      gcmBlocks: 0
    };
    if (this.#state.keyId !== keyId) throw new Error("key identity mismatch");
  }

  snapshot(): Budget {
    return { ...this.#state };
  }

  isLocked(): boolean {
    return this.#locked;
  }

  cloneWritable(): NonceBudgetAuthorityModel {
    return new NonceBudgetAuthorityModel(this.keyId, this.limits, this.witness, this.#state);
  }

  restore(snapshot: Budget): void {
    this.#state = { ...snapshot };
    this.reconcile();
  }

  reconcile(): void {
    const witnessed = this.witness.read(this.keyId);
    if (!witnessed ||
        witnessed.generation !== this.#state.generation ||
        witnessed.invocations !== this.#state.invocations ||
        witnessed.gcmBlocks !== this.#state.gcmBlocks) {
      this.#locked = true;
    }
  }

  revoke(): void {
    this.#locked = true;
  }

  async reserve(keyId: string, usage: Usage): Promise<void> {
    await this.#exclusive(async () => {
      if (this.#locked) throw new Error("authority locked");
      if (keyId !== this.keyId) throw new Error("unknown or inactive key");
      if (!Number.isSafeInteger(usage.plaintextBytes) || usage.plaintextBytes < 0 ||
          !Number.isSafeInteger(usage.aadBytes) || usage.aadBytes < 0) {
        this.#locked = true;
        throw new Error("invalid usage");
      }

      const blocks =
        Math.ceil(usage.plaintextBytes / 16) +
        Math.ceil(usage.aadBytes / 16) +
        1; // GCM length block, conservatively included for every invocation.
      const next: Budget = {
        keyId,
        generation: this.#state.generation + 1,
        invocations: this.#state.invocations + 1,
        gcmBlocks: this.#state.gcmBlocks + blocks
      };
      if (!Number.isSafeInteger(next.generation) ||
          next.invocations > this.limits.maxInvocations ||
          next.gcmBlocks > this.limits.maxGcmBlocks) {
        this.#locked = true;
        throw new Error("nonce budget exhausted");
      }

      const previousGeneration = this.#state.generation;
      // Model durable primary commit first. A failed/ambiguous witness step burns
      // this reservation and permanently locks this model; it is never refunded.
      this.#state = next;
      try {
        await this.witness.compareAndSet(this.keyId, previousGeneration, next);
      } catch (error) {
        this.#locked = true;
        throw error;
      }
    });
  }

  async #exclusive<T>(operation: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const previous = this.#tail;
    this.#tail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }
}

const oneBlockUsage: Usage = { plaintextBytes: 16, aadBytes: 16 };
const defaultLimits: Limits = { maxInvocations: 1_000, maxGcmBlocks: 10_000 };

describe("Stage 4 nonce-budget authority reference model", () => {
  it("serializes concurrent reservations into a strictly monotonic witness history", async () => {
    const witness = new ModelWitness();
    const authority = new NonceBudgetAuthorityModel("enc-v1", defaultLimits, witness);

    await Promise.all(Array.from({ length: 128 }, () => authority.reserve("enc-v1", oneBlockUsage)));

    const generations = witness.history.map((item) => item.generation);
    expect(generations).toEqual(Array.from({ length: 128 }, (_, index) => index + 1));
    expect(authority.snapshot()).toMatchObject({
      generation: 128,
      invocations: 128,
      gcmBlocks: 384
    });
  });

  it("enforces invocation and aggregate GCM-block ceilings independently", async () => {
    const invocationWitness = new ModelWitness();
    const invocationLimited = new NonceBudgetAuthorityModel(
      "enc-inv", { maxInvocations: 1, maxGcmBlocks: 100 }, invocationWitness
    );
    await invocationLimited.reserve("enc-inv", oneBlockUsage);
    await expect(invocationLimited.reserve("enc-inv", oneBlockUsage)).rejects.toThrow("nonce budget exhausted");
    expect(invocationLimited.snapshot().invocations).toBe(1);

    const blockWitness = new ModelWitness();
    const blockLimited = new NonceBudgetAuthorityModel(
      "enc-block", { maxInvocations: 100, maxGcmBlocks: 5 }, blockWitness
    );
    await blockLimited.reserve("enc-block", oneBlockUsage); // 3 blocks
    await expect(blockLimited.reserve("enc-block", oneBlockUsage)).rejects.toThrow("nonce budget exhausted");
    expect(blockLimited.snapshot().gcmBlocks).toBe(3);
  });

  it("burns a reservation and locks when the witness commits but its response is lost", async () => {
    const witness = new ModelWitness();
    const authority = new NonceBudgetAuthorityModel("enc-v1", defaultLimits, witness);
    witness.loseResponseAfterCommit = true;

    await expect(authority.reserve("enc-v1", oneBlockUsage)).rejects.toThrow("acknowledgement was lost");
    expect(authority.snapshot()).toMatchObject({ generation: 1, invocations: 1, gcmBlocks: 3 });
    expect(witness.read("enc-v1")).toMatchObject({ generation: 1, invocations: 1, gcmBlocks: 3 });
    expect(authority.isLocked()).toBe(true);
    await expect(authority.reserve("enc-v1", oneBlockUsage)).rejects.toThrow("authority locked");
  });

  it("locks on witness outage after the primary reservation and never refunds it", async () => {
    const witness = new ModelWitness();
    const authority = new NonceBudgetAuthorityModel("enc-v1", defaultLimits, witness);
    witness.failBeforeCommit = true;

    await expect(authority.reserve("enc-v1", oneBlockUsage)).rejects.toThrow("witness unavailable");
    expect(authority.snapshot()).toMatchObject({ generation: 1, invocations: 1, gcmBlocks: 3 });
    expect(witness.read("enc-v1")).toBeUndefined();
    expect(authority.isLocked()).toBe(true);
  });

  it("detects restoration of a stale primary snapshot against the independent witness", async () => {
    const witness = new ModelWitness();
    const authority = new NonceBudgetAuthorityModel("enc-v1", defaultLimits, witness);
    const stale = authority.snapshot();

    await authority.reserve("enc-v1", oneBlockUsage);
    await authority.reserve("enc-v1", oneBlockUsage);
    authority.restore(stale);

    expect(authority.isLocked()).toBe(true);
    await expect(authority.reserve("enc-v1", oneBlockUsage)).rejects.toThrow("authority locked");
  });

  it("prevents two writable clones from both committing the same generation", async () => {
    const witness = new ModelWitness();
    const first = new NonceBudgetAuthorityModel("enc-v1", defaultLimits, witness);
    const second = first.cloneWritable();

    const results = await Promise.allSettled([
      first.reserve("enc-v1", oneBlockUsage),
      second.reserve("enc-v1", oneBlockUsage)
    ]);

    expect(results.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((item) => item.status === "rejected")).toHaveLength(1);
    expect(witness.history).toHaveLength(1);
    expect(witness.history[0]?.generation).toBe(1);
    expect([first.isLocked(), second.isLocked()].filter(Boolean)).toHaveLength(1);
  });

  it("fails closed when the witness is missing or ahead of the restored authority", () => {
    const missingWitness = new ModelWitness();
    const missing = new NonceBudgetAuthorityModel("enc-missing", defaultLimits, missingWitness);
    missing.reconcile();
    expect(missing.isLocked()).toBe(true);

    const aheadWitness = new ModelWitness();
    aheadWitness.seed({ keyId: "enc-ahead", generation: 4, invocations: 4, gcmBlocks: 12 });
    const behind = new NonceBudgetAuthorityModel("enc-ahead", defaultLimits, aheadWitness);
    behind.reconcile();
    expect(behind.isLocked()).toBe(true);
  });

  it("isolates budgets by immutable key identity and refuses a revoked key", async () => {
    const witness = new ModelWitness();
    const oldKey = new NonceBudgetAuthorityModel("enc-v1", defaultLimits, witness);
    const newKey = new NonceBudgetAuthorityModel("enc-v2", defaultLimits, witness);

    await oldKey.reserve("enc-v1", oneBlockUsage);
    oldKey.revoke();
    await expect(oldKey.reserve("enc-v1", oneBlockUsage)).rejects.toThrow("authority locked");
    await newKey.reserve("enc-v2", oneBlockUsage);

    expect(witness.read("enc-v1")).toMatchObject({ generation: 1, invocations: 1 });
    expect(witness.read("enc-v2")).toMatchObject({ generation: 1, invocations: 1 });
  });
});
