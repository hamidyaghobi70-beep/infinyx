import { performance } from "node:perf_hooks";
import {
  DIAGNOSTICS_ROLE_FIELD_MATRIX,
  type DiagnosticsAuthorizationPort,
  type DiagnosticsAuthorizationRequest,
  type DiagnosticsGrant,
  type DiagnosticsRole
} from "../core/shutdown-diagnostics.js";
import type { HostPrincipalDirectory } from "./host-identity.js";

/**
 * Minimal structural contract compatible with a node-postgres Pool or Client.
 * Keeping the driver injected avoids coupling core authorization to a specific
 * pool implementation and makes connection policy the host's responsibility.
 */
export interface PostgresQueryResult<Row extends Record<string, unknown>> {
  readonly rows: readonly Row[];
}

export interface PostgresQueryable {
  query<Row extends Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<PostgresQueryResult<Row>>;
}

const MAX_GRANT_LIFETIME_MS = 5_000;

interface IdentityRow extends Record<string, unknown> {
  readonly principal_id: unknown;
}

interface GrantRow extends Record<string, unknown> {
  readonly role: unknown;
  readonly remaining_ms: unknown;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/**
 * Resolves only active internal principals. Exact issuer and subject strings
 * are passed to PostgreSQL unchanged; unknown identities and database errors
 * deny rather than falling back to the external subject.
 */
export class PostgresHostPrincipalDirectory implements HostPrincipalDirectory {
  constructor(private readonly database: PostgresQueryable) {}

  async resolvePrincipalId(
    issuer: string,
    subject: string,
    signal?: AbortSignal
  ): Promise<string | undefined> {
    if (!isNonEmptyString(issuer) || !isNonEmptyString(subject)) return undefined;
    if (signal?.aborted) {
      throw signal.reason ?? new Error("Host identity lookup aborted");
    }

    try {
      const result = await this.database.query<IdentityRow>(
        `SELECT p.id::text AS principal_id
           FROM external_identities AS e
           JOIN principals AS p ON p.id = e.principal_id
          WHERE e.issuer = $1
            AND e.subject = $2
            AND p.status = 'active'
          LIMIT 2`,
        [issuer, subject]
      );
      if (signal?.aborted) {
        throw signal.reason ?? new Error("Host identity lookup aborted");
      }
      if (result.rows.length !== 1) return undefined;
      const principalId = result.rows[0]?.principal_id;
      return isNonEmptyString(principalId) ? principalId : undefined;
    } catch (error) {
      // Operational database failures must reach the API boundary as 503,
      // never become an apparent unmapped identity (403). This query interface
      // does not expose driver-level cancellation; the signal only prevents
      // starting work after cancellation and rejects a late result.
      if (signal?.aborted) {
        throw signal.reason ?? error;
      }
      throw error;
    }
  }
}

/**
 * Queries current grants on every call. No role claims from Keycloak are
 * consulted. The returned monotonic expiry is deliberately short; the next
 * read still performs a fresh database authorization query.
 */
export class PostgresDiagnosticsAuthorizer implements DiagnosticsAuthorizationPort {
  constructor(
    private readonly database: PostgresQueryable,
    private readonly expectedRuntimeScope: string
  ) {
    if (!expectedRuntimeScope.trim()) {
      throw new TypeError("A non-empty diagnostics runtime scope is required.");
    }
  }

  async authorize(
    request: DiagnosticsAuthorizationRequest
  ): Promise<DiagnosticsGrant | undefined> {
    if (!request.principalId.trim() ||
        request.runtimeScope !== this.expectedRuntimeScope ||
        request.capability !== "diagnostics:read" ||
        request.requestedFields.length === 0) return undefined;

    try {
      const result = await this.database.query<GrantRow>(
        `SELECT g.role,
                CASE
                  WHEN g.expires_at IS NULL THEN $3::double precision
                  ELSE GREATEST(
                    0,
                    EXTRACT(EPOCH FROM (g.expires_at - statement_timestamp())) * 1000
                  )
                END AS remaining_ms
           FROM principal_role_grants AS g
           JOIN principals AS p ON p.id = g.principal_id
          WHERE g.principal_id = $1::uuid
            AND g.runtime_scope = $2
            AND p.status = 'active'
            AND g.revoked_at IS NULL
            AND (g.expires_at IS NULL OR g.expires_at > statement_timestamp())
            AND g.role IN ('runtime_operator', 'security_quality_reviewer')
          ORDER BY CASE g.role
                     WHEN 'security_quality_reviewer' THEN 0
                     ELSE 1
                   END,
                   g.granted_at DESC
          LIMIT 1`,
        [
          request.principalId,
          request.runtimeScope,
          MAX_GRANT_LIFETIME_MS
        ]
      );

      if (result.rows.length !== 1) return undefined;
      const row = result.rows[0];
      const role = row?.role;
      const remaining = row?.remaining_ms;
      if ((role !== "runtime_operator" && role !== "security_quality_reviewer") ||
          typeof remaining !== "number" || !Number.isFinite(remaining) || remaining <= 0) {
        return undefined;
      }

      const typedRole = role as DiagnosticsRole;
      const fields = DIAGNOSTICS_ROLE_FIELD_MATRIX[typedRole];
      if (!request.requestedFields.every((field) => fields.includes(field))) return undefined;

      const lifetime = Math.min(remaining, MAX_GRANT_LIFETIME_MS);
      return Object.freeze({
        principalId: request.principalId,
        role: typedRole,
        runtimeScope: request.runtimeScope,
        fields: Object.freeze([...request.requestedFields]),
        expiresAtMonotonic: performance.now() + lifetime
      });
    } catch {
      // Database failures, including timeouts and malformed UUIDs, deny access.
      return undefined;
    }
  }
}
