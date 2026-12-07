import type {
  DiscoveredProspect,
  DiscoveryRequest,
  ProspectDiscoveryPort,
  ProspectSignal
} from "./contracts.js";

export interface MetaInstagramHashtagDiscoveryOptions {
  readonly instagramProfessionalAccountId: string;
  readonly accessToken: string;
  readonly graphApiVersion: string;
  readonly maxHashtagsPerRun?: number;
  readonly fetchImpl?: typeof fetch;
}

interface GraphCollection {
  readonly data?: readonly unknown[];
}

interface HashtagNode {
  readonly id?: unknown;
}

interface MediaNode {
  readonly id?: unknown;
  readonly username?: unknown;
  readonly caption?: unknown;
  readonly timestamp?: unknown;
  readonly permalink?: unknown;
}

const BUYING_TERMS = [
  "قیمت", "خرید", "سفارش", "موجوده", "موجود است", "چطور بخرم", "ارسال دارید",
  "price", "buy", "purchase", "order", "available", "how to buy", "shipping",
  "السعر", "شراء", "اشتري", "طلب", "متوفر", "كيف أشتري", "التوصيل"
];

export class InstagramDiscoveryProviderError extends Error {
  readonly code = "INSTAGRAM_DISCOVERY_PROVIDER_ERROR";

  constructor() {
    super("The authorized Instagram discovery provider did not return usable data.");
    this.name = "InstagramDiscoveryProviderError";
  }
}

/**
 * Uses only Meta's official Instagram Graph API hashtag-search and recent-media
 * endpoints. It discovers public media authors; it does not scrape, follow,
 * message, or infer permission to contact those authors.
 */
export class MetaInstagramHashtagDiscoveryPort implements ProspectDiscoveryPort {
  private readonly accountId: string;
  private readonly accessToken: string;
  private readonly graphApiVersion: string;
  private readonly maxHashtagsPerRun: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: MetaInstagramHashtagDiscoveryOptions) {
    if (!/^[0-9]{3,32}$/u.test(options.instagramProfessionalAccountId) ||
        !options.accessToken.trim() || options.accessToken.length > 4096 ||
        !/^v[0-9]{1,2}\.[0-9]$/u.test(options.graphApiVersion)) {
      throw new TypeError("Instagram Graph API configuration is invalid.");
    }
    const maxHashtags = options.maxHashtagsPerRun ?? 5;
    if (!Number.isSafeInteger(maxHashtags) || maxHashtags < 1 || maxHashtags > 10) {
      throw new RangeError("Instagram hashtag search budget is outside the permitted range.");
    }
    this.accountId = options.instagramProfessionalAccountId;
    this.accessToken = options.accessToken;
    this.graphApiVersion = options.graphApiVersion;
    this.maxHashtagsPerRun = maxHashtags;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async discover(request: DiscoveryRequest): Promise<readonly DiscoveredProspect[]> {
    const terms = this.discoveryTerms(request).slice(0, this.maxHashtagsPerRun);
    if (terms.length === 0) return [];
    const output = new Map<string, DiscoveredProspect>();

    for (const term of terms) {
      if (request.signal.aborted || Date.now() >= request.deadlineAt ||
          output.size >= request.limit) break;

      const hashtagResponse = await this.graphGet<GraphCollection>(
        this.accountId + "/ig_hashtag_search",
        { user_id: this.accountId, q: term },
        request.signal,
        request.deadlineAt
      );
      const hashtag = Array.isArray(hashtagResponse.data)
        ? hashtagResponse.data[0] as HashtagNode | undefined : undefined;
      if (!hashtag || typeof hashtag.id !== "string" || !/^[0-9]{1,32}$/u.test(hashtag.id)) {
        continue;
      }

      const mediaResponse = await this.graphGet<GraphCollection>(
        hashtag.id + "/recent_media",
        {
          user_id: this.accountId,
          fields: "id,username,caption,timestamp,permalink",
          limit: String(Math.min(50, request.limit))
        },
        request.signal,
        request.deadlineAt
      );
      if (!Array.isArray(mediaResponse.data)) continue;

      for (const raw of mediaResponse.data) {
        if (request.signal.aborted || Date.now() >= request.deadlineAt ||
            output.size >= request.limit || typeof raw !== "object" || raw === null) break;
        const media = raw as MediaNode;
        if (typeof media.id !== "string" || typeof media.username !== "string" ||
            !/^[A-Za-z0-9._]{1,30}$/u.test(media.username) ||
            typeof media.caption !== "string" || typeof media.timestamp !== "string") {
          continue;
        }
        const timestamp = Date.parse(media.timestamp);
        if (!Number.isFinite(timestamp) || timestamp > Date.now() + 60_000) continue;
        const username = media.username.toLowerCase();
        const signals = this.signalsFor(media.caption, request);
        const prospect: DiscoveredProspect = {
          sourceId: username,
          source: "instagram",
          profileUrl: "https://www.instagram.com/" + encodeURIComponent(username) + "/",
          displayName: media.username,
          publicContent: media.caption.slice(0, 3000),
          language: request.profile.locale,
          observedAt: new Date(timestamp).toISOString(),
          signals
        };
        if (!output.has(username)) output.set(username, prospect);
      }
    }

    return [...output.values()].slice(0, request.limit);
  }

  private discoveryTerms(request: DiscoveryRequest): string[] {
    const raw = [
      ...(request.profile.discoveryTerms ?? []),
      ...request.profile.products.flatMap(product => [
        product.name,
        ...(product.keywords ?? [])
      ])
    ];
    const unique = new Set<string>();
    for (const value of raw) {
      const term = value.trim().replace(/^#/u, "").replace(/\s+/gu, "");
      if (/^[\p{L}\p{N}_]{2,64}$/u.test(term)) unique.add(term);
    }
    return [...unique];
  }

  private signalsFor(caption: string, request: DiscoveryRequest): readonly ProspectSignal[] {
    const normalized = caption.normalize("NFKC").toLocaleLowerCase();
    const buying = BUYING_TERMS.some(term => normalized.includes(term.toLocaleLowerCase()));
    const productTerms = request.profile.products.flatMap(product => [
      product.name,
      ...(product.keywords ?? [])
    ]).filter(term => term.trim().length > 1);
    const categoryMatch = productTerms.some(term =>
      normalized.includes(term.normalize("NFKC").toLocaleLowerCase())
    );
    const signals: ProspectSignal[] = [];
    if (buying) signals.push({ kind: "buying_intent", strength: 2 });
    if (categoryMatch) signals.push({ kind: "category_interest", strength: 2 });
    if (/[?؟]/u.test(caption)) signals.push({ kind: "product_question", strength: 1 });
    if (signals.length === 0) signals.push({ kind: "engagement", strength: 1 });
    return signals;
  }

  private async graphGet<T>(
    path: string,
    parameters: Readonly<Record<string, string>>,
    signal: AbortSignal,
    deadlineAt: number
  ): Promise<T> {
    if (signal.aborted || Date.now() >= deadlineAt) throw new InstagramDiscoveryProviderError();
    const url = new URL(
      "https://graph.facebook.com/" + this.graphApiVersion + "/" + path
    );
    for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(abort, Math.max(1, Math.min(10_000, deadlineAt - Date.now())));
    try {
      const response = await this.fetchImpl(url, {
        method: "GET",
        redirect: "error",
        headers: { authorization: "Bearer " + this.accessToken },
        signal: controller.signal
      });
      if (!response.ok) throw new InstagramDiscoveryProviderError();
      const payload: unknown = await response.json();
      if (typeof payload !== "object" || payload === null || Array.isArray(payload) ||
          controller.signal.aborted || Date.now() >= deadlineAt) {
        throw new InstagramDiscoveryProviderError();
      }
      if ("error" in payload) throw new InstagramDiscoveryProviderError();
      return payload as T;
    } catch (error) {
      if (error instanceof InstagramDiscoveryProviderError) throw error;
      throw new InstagramDiscoveryProviderError();
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
    }
  }
}
