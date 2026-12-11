const REQUIRED_SCOPE = "instagram_business_basic";
const ALLOWED_SCOPES = new Set([
  "instagram_business_basic",
  "instagram_business_content_publish",
  "instagram_business_manage_comments",
  "instagram_business_manage_messages",
  "instagram_business_manage_insights"
]);

export class MetaInstagramAuthorizationConfigurationError extends Error {
  constructor() {
    super("Meta Instagram authorization configuration is invalid.");
    this.name = "MetaInstagramAuthorizationConfigurationError";
  }
}

/**
 * Adds a one-time state value to the official Business Login embed URL copied
 * from Meta App Dashboard. Requiring that URL avoids guessing the Instagram
 * Login app ID, callback URI, or permission configuration.
 */
export function createMetaInstagramAuthorizationUrl(input: {
  readonly dashboardEmbedUrl: string;
  readonly expectedRedirectUri: string;
  readonly state: string;
}): URL {
  if (!input || typeof input.dashboardEmbedUrl !== "string" ||
      typeof input.expectedRedirectUri !== "string" ||
      typeof input.state !== "string" || !/^[A-Za-z0-9_-]{32,128}$/u.test(input.state)) {
    throw new MetaInstagramAuthorizationConfigurationError();
  }

  let authorization: URL;
  let redirect: URL;
  try {
    authorization = new URL(input.dashboardEmbedUrl);
    redirect = new URL(input.expectedRedirectUri);
  } catch {
    throw new MetaInstagramAuthorizationConfigurationError();
  }

  const scopes = authorization.searchParams.getAll("scope");
  const clientIds = authorization.searchParams.getAll("client_id");
  const redirectUris = authorization.searchParams.getAll("redirect_uri");
  const responseTypes = authorization.searchParams.getAll("response_type");

  if (authorization.protocol !== "https:" ||
      authorization.hostname !== "www.instagram.com" ||
      authorization.pathname !== "/oauth/authorize" ||
      authorization.username || authorization.password ||
      authorization.hash || authorization.searchParams.has("state") ||
      redirect.protocol !== "https:" || redirect.username || redirect.password ||
      redirect.hash || scopes.length !== 1 || clientIds.length !== 1 ||
      redirectUris.length !== 1 || responseTypes.length !== 1 ||
      !clientIds[0] || clientIds[0].length > 256 ||
      redirectUris[0] !== redirect.href ||
      responseTypes[0] !== "code") {
    throw new MetaInstagramAuthorizationConfigurationError();
  }

  const requestedScopes = scopes[0]!.split(",").map(scope => scope.trim()).filter(Boolean);
  if (new Set(requestedScopes).size !== requestedScopes.length ||
      !requestedScopes.includes(REQUIRED_SCOPE) ||
      requestedScopes.some(scope => !ALLOWED_SCOPES.has(scope))) {
    throw new MetaInstagramAuthorizationConfigurationError();
  }

  authorization.searchParams.set("state", input.state);
  return authorization;
}
