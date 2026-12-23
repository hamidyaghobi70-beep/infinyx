import {
  createRinovyxPhoneOtpChallenge,
  normalizeRinovyxE164PhoneNumber,
  verifyRinovyxPhoneOtpCode,
  type RinovyxPhoneOtpChallenge,
  type RinovyxPhoneOtpSecrets,
  type RinovyxSmsProvider
} from "./rinovyx-phone-otp.js";

export type RinovyxPhoneOtpIssueResult =
  | { readonly status: "accepted"; readonly eventId: string; readonly expiresAt: Date }
  | { readonly status: "delivery_rejected" | "delivery_unknown" | "rate_limited" | "cooldown" };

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
  /** Must scope lookup to the authenticated tenant and user and return only unexpired, non-consumed challenges whose delivery was accepted or remains uncertain. */
  readChallenge(input: {
    readonly eventId: string;
    readonly tenantId: string;
    readonly userId: string;
  }): Promise<RinovyxPhoneOtpChallenge | null>;
  /** Must increment atomically and lock/supersede at the configured attempt ceiling. */
  recordFailedAttempt(input: {
    readonly eventId: string;
    readonly tenantId: string;
    readonly userId: string;
    readonly attemptedAt: Date;
  }): Promise<void>;
  /** Must consume exactly once with a conditional update in the same DB transaction. */
  consumeChallenge(input: {
    readonly eventId: string;
    readonly tenantId: string;
    readonly userId: string;
    readonly phoneFingerprint: string;
    readonly consumedAt: Date;
  }): Promise<boolean>;
}

export interface RinovyxPhoneOtpServiceOptions {
  readonly repository: RinovyxPhoneOtpRepository;
  readonly provider: RinovyxSmsProvider;
  readonly secrets: RinovyxPhoneOtpSecrets;
}

export class RinovyxPhoneOtpService {
  constructor(private readonly options: RinovyxPhoneOtpServiceOptions) {
    if (!options?.repository || !options?.provider || !options?.secrets) {
      throw new TypeError("RINOVYX phone OTP dependencies are required.");
    }
  }

  async issue(input: {
    readonly tenantId: string;
    readonly userId: string;
    readonly phoneE164: string;
    readonly now?: Date;
  }): Promise<RinovyxPhoneOtpIssueResult> {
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
      delivery = await this.options.provider.sendVerificationCode({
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
      return { status: "delivery_unknown" };
    }

    if (delivery.status !== "accepted") {
      return { status: delivery.status === "rejected" ? "delivery_rejected" : "delivery_unknown" };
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
    readonly code: string;
    readonly now?: Date;
  }): Promise<RinovyxPhoneOtpAttemptResult> {
    const now = input.now ? new Date(input.now.getTime()) : new Date();
    if (!Number.isFinite(now.getTime())) return { status: "invalid" };

    const challenge = await this.options.repository.readChallenge({
      eventId: input.eventId,
      tenantId: input.tenantId,
      userId: input.userId
    });
    if (!challenge) return { status: "invalid" };

    const valid = verifyRinovyxPhoneOtpCode({
      code: input.code,
      challenge,
      secrets: this.options.secrets,
      now
    });
    if (!valid) {
      await this.options.repository.recordFailedAttempt({
        eventId: challenge.eventId,
        tenantId: input.tenantId,
        userId: input.userId,
        attemptedAt: now
      });
      return { status: "invalid" };
    }

    const consumed = await this.options.repository.consumeChallenge({
      eventId: challenge.eventId,
      tenantId: input.tenantId,
      userId: input.userId,
      phoneFingerprint: challenge.phoneFingerprint,
      consumedAt: now
    });
    if (!consumed) return { status: "invalid" };

    return {
      status: "verified",
      eventId: challenge.eventId,
      phoneFingerprint: challenge.phoneFingerprint,
      verifiedAt: now
    };
  }
}
