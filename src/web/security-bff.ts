import type { Pool } from "pg";
import type { Server } from "node:http";
import { createBffHttpServer } from "./bff-server.js";
import {
  createOidcBffHandlers,
  discoverOidcClient,
  type OidcBffConfiguration
} from "./oidc-bff.js";
import { PostgresOidcLoginTransactionStore } from "./oidc-login-transactions.js";
import { PostgresWebSessionStore } from "./session-store.js";
import {
  NOOP_SESSION_REFRESH_OBSERVER,
  type SessionRefreshObserver
} from "./session-refresh-observer.js";

/**
 * Assembles a private BFF server but does not listen on a network interface.
 * The caller owns the server lifecycle, pool lifecycle, secrets and bind address.
 */
export async function createSecurityBffServer(input: {
  readonly pool: Pool;
  readonly configuration: OidcBffConfiguration;
  readonly sessionEncryptionKey: Buffer;
  readonly transactionEncryptionKey: Buffer;
  readonly now?: () => Date;
  readonly refreshObserver?: SessionRefreshObserver;
}): Promise<Server> {
  const client = await discoverOidcClient(input.configuration);
  const sessions = new PostgresWebSessionStore(
    input.pool,
    input.sessionEncryptionKey,
    input.now,
    input.refreshObserver ?? NOOP_SESSION_REFRESH_OBSERVER
  );
  const loginTransactions = new PostgresOidcLoginTransactionStore(
    input.pool,
    input.transactionEncryptionKey,
    input.now
  );
  const handlers = createOidcBffHandlers({
    configuration: input.configuration,
    client,
    database: input.pool,
    sessions,
    loginTransactions,
    now: input.now
  });
  return createBffHttpServer(handlers);
}
