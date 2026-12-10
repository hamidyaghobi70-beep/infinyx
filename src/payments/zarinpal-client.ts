/**
 * Server-only ZarinPal REST v4 client.
 * This module creates payment authorities and verifies them; it does not
 * persist invoices, activate subscriptions, trust browser redirects, or expose
 * merchant credentials. Those actions belong to the authenticated billing boundary.
 */
export type ZarinpalMode = "sandbox" | "production";
export interface ZarinpalMetadata {
  readonly mobile?: string;
  readonly email?: string;
}
export interface ZarinpalClientOptions {
  readonly merchantId: string;
  readonly mode: ZarinpalMode;
  readonly callbackUrl: string;
  readonly fetchImpl?: typeof fetch;
}
export interface CreateZarinpalPaymentInput {
  /** Exact whole Rials expected by ZarinPal; never Toman or ISO minor units. */
  readonly amountRial: string;
  readonly description: string;
  readonly metadata?: ZarinpalMetadata;
}
export interface ZarinpalPaymentRequest {
  readonly authority: string;
  readonly redirectUrl: string;
}
export type ZarinpalVerification =
  | { readonly status: "verified"; readonly authority: string; readonly referenceId: string }
  | { readonly status: "already_verified"; readonly authority: string; readonly referenceId: string | null }
  | { readonly status: "rejected"; readonly authority: string; readonly providerCode: number | null };

export class ZarinpalGatewayError extends Error {
  public constructor(message: string, public readonly httpStatus: number | null = null,
    public readonly providerCode: number | null = null) {
    super(message);
    this.name = "ZarinpalGatewayError";
  }
}
interface ProviderData {
  readonly code?: unknown;
  readonly authority?: unknown;
  readonly ref_id?: unknown;
}
interface ProviderResponse {
  readonly data?: ProviderData;
  readonly errors?: { readonly code?: unknown } | null;
}
const SANDBOX_API = "https://sandbox.zarinpal.com/pg/v4/payment";
const PRODUCTION_API = "https://payment.zarinpal.com/pg/v4/payment";
const SANDBOX_START_PAY = "https://sandbox.zarinpal.com/pg/StartPay/";
const PRODUCTION_START_PAY = "https://www.zarinpal.com/pg/StartPay/";
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function parseProviderResponse(value: unknown): ProviderResponse {
  if (!isRecord(value)) throw new ZarinpalGatewayError("Invalid payment provider response.");
  if (value.data !== undefined && !isRecord(value.data)) {
    throw new ZarinpalGatewayError("Invalid payment provider response.");
  }
  const errors = value.errors;
  if (errors !== undefined && errors !== null &&
      !Array.isArray(errors) && !isRecord(errors)) {
    throw new ZarinpalGatewayError("Invalid payment provider response.");
  }
  // ZarinPal returns an empty array for errors on successful responses.
  return { ...value, errors: Array.isArray(errors) ? null : errors } as ProviderResponse;
}
function requireAmountRial(value: string): number {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,14}$/u.test(value)) {
    throw new TypeError("Payment amount must be a positive whole-Rial integer string.");
  }
  const amount = BigInt(value);
  if (amount > MAX_SAFE_BIGINT) throw new TypeError("Payment amount exceeds the supported integer range.");
  return Number(amount);
}
/** Exact conversion for whole-Toman subscription prices. */
export function tomanToRial(amountToman: string): string {
  if (typeof amountToman !== "string" || !/^(0|[1-9][0-9]{0,14})$/u.test(amountToman)) {
    throw new TypeError("Toman amount must be a non-negative whole-number string.");
  }
  return (BigInt(amountToman) * 10n).toString();
}
function requireAuthority(value: string): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,64}$/u.test(value)) {
    throw new TypeError("Invalid payment authority.");
  }
  return value;
}
function requireHttpsCallback(value: string): string {
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new TypeError("Payment callback URL must be a valid HTTPS URL."); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash) {
    throw new TypeError("Payment callback URL must be a valid HTTPS URL.");
  }
  return parsed.toString();
}
function parseReferenceId(value: unknown): string | null {
  if (typeof value === "string" && /^[0-9]{1,32}$/u.test(value)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  return null;
}
export function createZarinpalClient(options: ZarinpalClientOptions) {
  if (typeof options.merchantId !== "string" || options.merchantId.trim().length === 0 ||
      options.merchantId.length > 256) throw new TypeError("A valid ZarinPal merchant ID is required.");
  const callbackUrl = requireHttpsCallback(options.callbackUrl);
  const apiBase = options.mode === "sandbox" ? SANDBOX_API :
    options.mode === "production" ? PRODUCTION_API : null;
  const startPayBase = options.mode === "sandbox" ? SANDBOX_START_PAY :
    options.mode === "production" ? PRODUCTION_START_PAY : null;
  if (!apiBase || !startPayBase) throw new TypeError("Invalid ZarinPal mode.");
  const fetcher = options.fetchImpl ?? fetch;

  async function post(path: "request.json" | "verify.json", body: Record<string, unknown>): Promise<ProviderResponse> {
    let response: Response;
    try {
      response = await fetcher(apiBase + "/" + path, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000)
      });
    } catch {
      throw new ZarinpalGatewayError("Payment provider could not be reached.");
    }
    let raw: unknown;
    try { raw = await response.json(); } catch {
      throw new ZarinpalGatewayError("Payment provider returned an unreadable response.", response.status);
    }
    const parsed = parseProviderResponse(raw);
    if (!response.ok) {
      const code = typeof parsed.errors?.code === "number" ? parsed.errors.code :
        typeof parsed.data?.code === "number" ? parsed.data.code : null;
      throw new ZarinpalGatewayError("Payment provider rejected the request.", response.status, code);
    }
    return parsed;
  }

  return Object.freeze({
    async createPayment(input: CreateZarinpalPaymentInput): Promise<ZarinpalPaymentRequest> {
      const amount = requireAmountRial(input.amountRial);
      if (typeof input.description !== "string" || input.description.trim().length === 0 ||
          input.description.length > 500) throw new TypeError("Payment description is invalid.");
      const metadata = input.metadata;
      if (metadata?.mobile !== undefined && !/^09[0-9]{9}$/u.test(metadata.mobile)) {
        throw new TypeError("Payment mobile metadata is invalid.");
      }
      if (metadata?.email !== undefined && (metadata.email.length > 254 ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(metadata.email))) {
        throw new TypeError("Payment email metadata is invalid.");
      }
      const result = await post("request.json", {
        merchant_id: options.merchantId, amount, callback_url: callbackUrl,
        description: input.description, ...(metadata ? { metadata } : {})
      });
      const code = result.data?.code;
      const authority = result.data?.authority;
      if (code !== 100 || typeof authority !== "string" ||
          !/^[A-Za-z0-9_-]{8,64}$/u.test(authority)) {
        throw new ZarinpalGatewayError("Payment authority was not created.", null,
          typeof code === "number" ? code : null);
      }
      return Object.freeze({ authority, redirectUrl: startPayBase + encodeURIComponent(authority) });
    },
    async verifyPayment(input: { readonly authority: string; readonly amountRial: string }): Promise<ZarinpalVerification> {
      const authority = requireAuthority(input.authority);
      const amount = requireAmountRial(input.amountRial);
      const result = await post("verify.json", { merchant_id: options.merchantId, amount, authority });
      const code = typeof result.data?.code === "number" ? result.data.code : null;
      const referenceId = parseReferenceId(result.data?.ref_id);
      if (code === 100 && referenceId !== null) {
        return Object.freeze({ status: "verified", authority, referenceId });
      }
      if (code === 101) {
        return Object.freeze({ status: "already_verified", authority, referenceId });
      }
      return Object.freeze({ status: "rejected", authority, providerCode: code });
    }
  });
}
