# RINOVYX — Domain Registration Record

- **Document ID:** `RINOVYX-DOMAIN-001`
- **Document status:** `REGISTERED — IMPLEMENTATION PENDING`
- **Record date:** 2026-12-25
- **Scope:** Documentation record only. This document does not authorize or perform infrastructure changes.

## Brand identity

| Field | Recorded value |
|---|---|
| Brand name | RINOVYX |
| Persian name | رینوویکس |
| Official Persian slogan | آینده همینجاست |
| English slogan | The Future Is Here |

## Domain registration

| Field | Recorded value |
|---|---|
| Domain | `RINOVYX.IR` |
| Registrar / registry context | IRNIC |
| Registration status | Founder-confirmed active and renewed on 2026-12-25; public IRNIC WHOIS recognizes the domain but does not expose a formal status |
| Registered holder | Founder's brother (Founder-reported; public WHOIS hides holder details) |
| Current expiration date | Not publicly disclosed in the WHOIS response |
| Expiration verification | Still requires confirmation in the authenticated IRNIC control panel |

The Founder confirmed the exact spelling `rinovyx.ir` and stated that the domain is active and renewed. On 2026-12-25, a read-only query of the official IRNIC WHOIS service returned the domain and these nameservers:
- `donovan.ns.cloudflare.com`
- `venus.ns.cloudflare.com`

The registry response also stated: "The information about this domain is hidden by the domain holder." It did not expose a formal domain status, expiration date, or registrant details. Therefore, the public query confirms that IRNIC has a record for the exact domain and publishes the nameservers above; it does not independently confirm renewal or the expiry date.

### Ownership and technical responsibility

- The domain's current registered holder is reported by the Founder to be the Founder's brother.
- Legal/registry registration of the domain is distinct from ownership of the RINOVYX brand and product.
- No registrant transfer or change is authorized by this record.
- Technical administration and infrastructure configuration are to be coordinated with the Founder.
- This document does not establish or imply a transfer of domain ownership, brand ownership, or account access.

## Proposed domain structure

The following hostnames are proposals only, except that the apex domain is confirmed in the IRNIC WHOIS record. Their application routing is not yet verified.

| Hostname | Proposed purpose | Current evidence |
|---|---|---|
| `rinovyx.ir` | Main website | IRNIC WHOIS record exists; a public HTTPS fetch returned HTTP 403, so usable site content was not verified |
| `www.rinovyx.ir` | Redirect to the main website | Not verified |
| `app.rinovyx.ir` | User and store dashboard | Proposed only; not verified |
| `api.rinovyx.ir` | Backend API | Proposed only; not verified |
| `admin.rinovyx.ir` | Internal administration | Proposed only; not verified |
| `support.rinovyx.ir` | Customer support | Proposed only; not verified |

## Infrastructure plan and current status

| Component | Recorded plan / status |
|---|---|
| Hosting model | Managed Hosting / PaaS |
| Preferred region | Iran |
| Primary provider candidate | Liara (candidate only; not selected or contracted) |
| Database | Managed PostgreSQL |
| Backend | Node.js 22+ / TypeScript / Express 5 |
| Authoritative nameservers | `donovan.ns.cloudflare.com`, `venus.ns.cloudflare.com` (confirmed by public IRNIC WHOIS on 2026-12-25) |
| DNS records / application routing | Not yet independently audited; no records changed |
| HTTPS | Public fetch to `https://rinovyx.ir` returned HTTP 403; certificate validity and application routing still require dedicated verification |
| Hosting purchase | Not purchased under this record |
| Operational domain connection | Not performed |

Provider, region, hosting model, and database details are planning preferences, not procurement or deployment decisions. The nameservers identify the currently delegated DNS provider, but do not by themselves prove that any RINOVYX application service is correctly routed or that the old `infinyx` Cloudflare service is part of RINOVYX. Do not attach this project to that unrelated legacy service.

## Security and authorization boundaries

1. No passwords, one-time passcodes (OTP), IRNIC credentials, recovery codes, private keys, account identifiers, or other confidential registrant information may be stored in this repository.
2. No DNS records, nameservers, registrar settings, SSL/TLS certificates, hosting settings, or production service connections may be changed under this approval.
3. No hosting, domain, certificate, database, or other infrastructure purchase may be made under this approval.
4. No external service may be connected and no production workload may be deployed under this approval.
5. Any infrastructure implementation requires separate, explicit Founder approval for the specific action and target environment.
6. The domain must remain with its current registered holder unless a separate lawful decision is made by the holder and approved by the Founder.

## Approval record

- **Founder approval:** Documentation registration and maintenance are authorized.
- **Infrastructure implementation:** `HOLD`.
- **Permitted action:** Add and maintain this documentation record in the project repository.
- **Not permitted:** Domain transfer, DNS or nameserver changes, SSL/TLS activation, hosting procurement, service integration, production deployment, or other operational changes.

---

This record documents the domain and observed public registry response only. It is not proof of holder identity, renewal, expiry date, certificate validity, provider availability, or operational readiness. Confirm registration and expiry details directly in the authenticated IRNIC control panel before any future implementation planning.
