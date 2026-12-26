import {
  createRinovyxPhoneOtpChallenge,
  normalizeRinovyxE164PhoneNumber,
  createRinovyxPhoneOtpVerificationProof,
  type RinovyxPhoneOtpChallenge,
  type RinovyxPhoneOtpSecrets,
  type RinovyxSmsProvider
} from "./rinovyx-phone-otp.js";

export type RinovyxPhoneOtpIssueResult =
  | { readonly status: "accepted"; readonly eventId: string; readonly expiresAt: Date }
  | { readonly status: "delivery_unknown"; readonly eventId: string; readonly expiresAt: Date }
  | { readonly status: "delivery_rejected" }
  | { readonly status: "rate_limited" }
  | { readonly status: "cooldown" };

export type RinovyxPhoneOtpAttemptResult =
  | { readonly status: "verified"; readonly eventId: string; readonly phoneFingerprint: string; readonly verifiedAt: Date }
  | { readonly status: "invalid" };

export interface RinovyxPhoneOtpRepository {
  /**
   * Must atomically enforce per-tenant, per-user and per-phone issuance budgets,
   * supersede older pending challenges, and persist only the keyed digest.
   */
  createChallenge(challenge: RinovyxPhoneOtpChallenge): Promise<"created" | "rate_limited" | "cooldown">;
  /** Persist normalized delivery telemetry only; never persist the OTP. */
  recordDelivery(input: {
    readonly eventId: string;
    readonly status: "accepted" | "rejected" | "unknown";
    readonly providerMessageRef?: string;
  }): Promise<void>;
  /** Must compare both keyed proofs, increment failed attempts and consume atomically without returning the stored digest. */
  verifyProof(input: {
    readonly eventId: string;
    readonly tenantId: string;
    readonly userId: string;
    readonly phoneFingerprint: string;
    readonly candidateDigest: Buffer;
    readonly attemptedAt: Date;
  }): Promise<Date | null>;
}

export interface RinovyxPhoneOtpServiceOptions {
  readonly repository: RinovyxPhoneOtpRepository;
  readonly provider?: RinovyxSmsProvider;
  readonly secrets: RinovyxPhoneOtpSecrets;
}

async function sendWithBoundedTimeout(
  provider: RinovyxSmsProvider,
  input: { readonly destinationE164: string; readonly code: string; readonly idempotencyKey: string }
): Promise<Awaited<ReturnType<RinovyxSmsProvider["sendVerificationCode"]>>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("SMS provider timeout.")), 8_000);
    });
    return await Promise.race([provider.sendVerificationCode(input), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export class RinovyxPhoneOtpService {
  constructor(private readonly options: RinovyxPhoneOtpServiceOptions) {
    if (!options?.repository || !options?.secrets) {
      throw new TypeError("RINOVYX phone OTP dependencies are required.");
    }
  }

  async issue(input: {
    readonly tenantId: string;
    readonly userId: string;
    readonly phoneE164: string;
    readonly now?: Date;
  }): Promise<RinovyxPhoneOtpIssueResult> {
    if (!this.options.provider) throw new TypeError("RINOVYX SMS provider is not configured.");
    const phoneE164 = normalizeRinovyxE164PhoneNumber(input.phoneE164);
    const generated = createRinovyxPhoneOtpChallenge({
      tenantId: input.tenantId,
      userId: input.userId,
      phoneE164,
      secrets: this.options.secrets,
      ...(input.now ? { now: input.now } : {})
    });
    const persisted = await this.options.repository.createChallenge(generated.challenge);
    if (persisted !== "created") return { status: persisted };

    let delivery: Awaited<ReturnType<RinovyxSmsProvider["sendVerificationCode"]>>;
    try {
      delivery = await sendWithBoundedTimeout(this.options.provider!, {
        destinationE164: phoneE164,
        code: generated.code,
        idempotencyKey: generated.challenge.eventId
      });
    } catch {
      delivery = { status: "unknown" };
    }

    try {
      await this.options.repository.recordDelivery({
        eventId: generated.challenge.eventId,
        status: delivery.status,
        ...(delivery.providerMessageRef ? { providerMessageRef: delivery.providerMessageRef } : {})
      });
    } catch {
      // The provider may already have accepted the message. Do not retry here:
      // the delivery result is uncertain and a second send could duplicate it.
      return { status: "delivery_unknown", eventId: generated.challenge.eventId, expiresAt: generated.challenge.expiresAt };
    }

    if (delivery.status !== "accepted") {
      return delivery.status === "rejected"
        ? { status: "delivery_rejected" }
        : { status: "delivery_unknown", eventId: generated.challenge.eventId, expiresAt: generated.challenge.expiresAt };
    }
    return {
      status: "accepted",
      eventId: generated.challenge.eventId,
      expiresAt: generated.challenge.expiresAt
    };
  }

  async verify(input: {
    readonly eventId: string;
    readonly tenantId: string;
    readonly userId: string;
    readonly phoneE164: string;
    readonly code: string;
    readonly now?: Date;
  }): Promise<RinovyxPhoneOtpAttemptResult> {
    const now = input.now ? new Date(input.now.getTime()) : new Date();
    if (!Number.isFinite(now.getTime())) return { status: "invalid" };

    const proof = createRinovyxPhoneOtpVerificationProof({
      eventId: input.eventId,
      tenantId: input.tenantId,
      userId: input.userId,
      phoneE164: input.phoneE164,
      code: input.code,
      secrets: this.options.secrets
    });
    if (!proof) return { status: "invalid" };

    const verifiedAt = await this.options.repository.verifyProof({
      eventId: input.eventId,
      tenantId: input.tenantId,
      userId: input.userId,
      phoneFingerprint: proof.phoneFingerprint,
      candidateDigest: proof.candidateDigest,
      attemptedAt: now
    });
    if (!verifiedAt) return { status: "invalid" };

    return {
      status: "verified",
      eventId: input.eventId,
      phoneFingerprint: proof.phoneFingerprint,
      verifiedAt
    };
  }
}
