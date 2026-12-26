# Rina — Meta Instagram Graph API connector boundary

Status: implementation contract only; no Meta app, OAuth grant, access token, account, or live provider is configured.

## What the official Instagram Graph API can support

The Meta-maintained Instagram API collection documents the Facebook Login flow for Instagram professional accounts (Business and Creator). It requires a Facebook Page linked to the professional Instagram account and an access token with the required permissions. The documented capabilities include:
- reading media owned by the connected professional account;
- reading media in which the connected account is mentioned/tagged;
- finding public media tagged with a hashtag;
- reading limited public metadata and metrics for other Instagram Business and Creator accounts.

Official API collection: https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api

## Hard limits for Rina's two tracks

### Track A — related pages and stores
- Business Discovery is a lookup for a known Instagram username; it is not a general Instagram username search engine.
- It only covers eligible Business/Creator accounts, not ordinary personal accounts.
- Therefore, Rina needs a separately approved source to discover candidate usernames, or a seller-supplied/CRM seed list, before Business Discovery can enrich those accounts.
- Never claim that Graph API itself can search all Instagram profiles by product/category keywords.

### Track B — public buyer-intent content
- Hashtag Search can discover public media tagged with a chosen hashtag. It is not unrestricted keyword search over all public posts, comments, Reels, or Stories.
- Do not infer the poster's identity from fields the API does not provide. Retain the public permalink and evidence metadata; the seller can open the source and decide whether to engage manually.
- Any intent classification must be grounded in the returned public content and carry a source permalink, observation time, category fit, and explainable reasons.
- Hashtag usage and endpoint rate limits must be tracked. Business Discovery and Hashtag Search are subject to Meta Platform Rate Limits; inspect response usage headers and stop/retry only according to Meta's returned guidance.

Official rate-limit documentation: https://developers.facebook.com/docs/graph-api/overview/rate-limiting/

## Meta Content Library is not a general commercial fallback

Meta Content Library/API has broader searchable public-content coverage, but it is a controlled-access research environment. Access requires approval and agreement to research terms; programmatic use occurs inside Meta's Secure Research Environment, and the public-data subset is not downloadable through the API. Do not treat it as a purchasable commercial prospecting API or use it for Rina's seller lead generation without written eligibility and policy approval.

Official overview: https://developers.facebook.com/documentation/meta-content-library

## Required external prerequisites before enabling a Meta connector

1. A Facebook App with the correct Instagram API product/login configuration.
2. An eligible Instagram Business or Creator account and linked Facebook Page for the documented Facebook Login flow.
3. User/Business OAuth consent and the exact permissions/features required by the endpoints selected.
4. Any required App Review and Business Verification approvals for the requested permissions/features.
5. Secure server-side token storage and rotation; tokens never enter browser code, model prompts, or tenant-supplied request arguments.
6. A reviewed purpose/terms assessment and a durable per-account rate-limit/hashtag-usage ledger.
7. A tested adapter implementing only the approved endpoints and supported discovery modes.

## RINOVYX implementation rule

Keep the provider-neutral adapter contract as the stable boundary. The adapter must declare its server-side commercial-use approval reference, approval expiry, supported modes, and result cap. It must enforce provider pagination/rate limits, normalize public results, and fail closed on missing/expired authorization. No scraping, login bypass, private-account access, automated follows, DMs, comments, or publishing are permitted by this contract.

## Consequence for delivery

A Meta access token alone does not unlock the full two-track hunter. The official Graph API can be one constrained source. Broad related-account discovery and broad public buyer-intent search require a separate source whose commercial-use rights and platform terms are explicitly reviewed. Rina must show per-track source availability honestly and must not fabricate results when a track has no approved source.
