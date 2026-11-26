import { createHash, timingSafeEqual } from "node:crypto";
import keys from "../config/keys.js";
import { SCOPES } from "./api-keys.js";

export const RESOURCE = `${keys.domain}/mcp`;
export const RESOURCE_METADATA_URL = `${keys.domain}/.well-known/oauth-protected-resource/mcp`;
export const ACCESS_TOKEN_SECONDS = 60 * 60;
export const CODE_SECONDS = 5 * 60;

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const MAX_CLIENT_DOCUMENT_BYTES = 10_000;

export const protectedResourceMetadata = {
  resource: RESOURCE,
  authorization_servers: [keys.domain],
  scopes_supported: SCOPES,
  bearer_methods_supported: ["header"],
  resource_name: "weer",
};

export const authorizationServerMetadata = {
  issuer: keys.domain,
  authorization_endpoint: `${keys.domain}/oauth/authorize`,
  token_endpoint: `${keys.domain}/oauth/token`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
  scopes_supported: SCOPES,
};

export const bearerChallenge = (error?: string) =>
  `Bearer ${error ? `error="${error}", ` : ""}resource_metadata="${RESOURCE_METADATA_URL}", scope="${SCOPES.join(" ")}"`;

export interface OAuthClient {
  id: string;
  name: string;
}

export interface AuthorizeRequest {
  client: OAuthClient;
  redirectUri: string;
  codeChallenge: string;
  scopes: string[];
  state: string;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

function fail(message: string): never {
  throw { status: 400, message };
}

const parseUrl = (value: string) => {
  try {
    return new URL(value);
  } catch {
    return null;
  }
};

export function isThisResource(resource: string) {
  const url = parseUrl(resource);
  return (
    !!url && !url.search && !url.hash && url.origin + url.pathname.replace(/\/$/, "") === RESOURCE
  );
}

const isLoopback = (url: URL) => url.protocol === "http:" && LOOPBACK_HOSTS.includes(url.hostname);

export function isAllowedRedirect(redirectUri: string) {
  const url = parseUrl(redirectUri);
  return !!url && !url.hash && (url.protocol === "https:" || isLoopback(url));
}

export function redirectUriMatches(registered: string, requested: string) {
  if (registered === requested) return true;

  const a = parseUrl(registered);
  const b = parseUrl(requested);
  return (
    !!a &&
    !!b &&
    isLoopback(a) &&
    isLoopback(b) &&
    a.hostname === b.hostname &&
    a.pathname === b.pathname &&
    a.search === b.search
  );
}

export function verifyPkce(verifier: string, challenge: string) {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;

  const expected = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
  const actual = Buffer.from(challenge);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function redirectWith(redirectUri: string, params: Record<string, string>) {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries(params)) {
    if (value) url.searchParams.set(name, value);
  }
  url.searchParams.set("iss", keys.domain);
  return url.toString();
}

export async function fetchClient(clientId: string, redirectUri: string): Promise<OAuthClient> {
  const url = parseUrl(clientId);

  if (
    !url ||
    url.protocol !== "https:" ||
    url.pathname === "/" ||
    url.hash ||
    url.username ||
    url.password ||
    url.hostname === "localhost" ||
    url.hostname.startsWith("[") ||
    /^[\d.]+$/.test(url.hostname)
  ) {
    fail("client_id must be the https URL of a client metadata document.");
  }

  let document: any;
  try {
    const res = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: { Accept: "application/json" },
    });

    if (!res.ok || Number(res.headers.get("content-length")) > MAX_CLIENT_DOCUMENT_BYTES) {
      throw new Error();
    }

    const body = await res.text();
    if (body.length > MAX_CLIENT_DOCUMENT_BYTES) throw new Error();
    document = JSON.parse(body);
  } catch {
    fail("Couldn't read the client metadata document at client_id.");
  }

  if (document?.client_id !== clientId) {
    fail("The client metadata document is for another client_id.");
  }

  if (typeof document.client_name !== "string" || !document.client_name.trim()) {
    fail("The client metadata document has no client_name.");
  }

  if (document.token_endpoint_auth_method && document.token_endpoint_auth_method !== "none") {
    fail("Only public clients are supported (token_endpoint_auth_method none).");
  }

  const redirectUris: unknown[] = Array.isArray(document.redirect_uris) ? document.redirect_uris : [];
  if (!redirectUris.some((uri) => typeof uri === "string" && redirectUriMatches(uri, redirectUri))) {
    fail("redirect_uri isn't one of the client's redirect_uris.");
  }

  return { id: clientId, name: document.client_name.trim().slice(0, 100) };
}

export async function checkAuthorizeRequest(
  params: Record<string, unknown>
): Promise<AuthorizeRequest> {
  const redirectUri = text(params.redirect_uri);
  const codeChallenge = text(params.code_challenge);

  if (text(params.response_type) !== "code") fail("response_type must be code.");
  if (!isAllowedRedirect(redirectUri)) fail("redirect_uri must use https, or http on localhost.");
  if (text(params.code_challenge_method) !== "S256") {
    fail("PKCE is required, with code_challenge_method S256.");
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) fail("code_challenge isn't valid.");
  if (params.resource !== undefined && !isThisResource(text(params.resource))) {
    fail(`resource must be ${RESOURCE}.`);
  }

  const requested = text(params.scope).split(" ").filter(Boolean);
  if (!requested.every((scope) => SCOPES.includes(scope))) {
    fail(`scope can only have ${SCOPES.join(", ")}.`);
  }

  const client = await fetchClient(text(params.client_id), redirectUri);

  return {
    client,
    redirectUri,
    codeChallenge,
    scopes: requested.length > 0 ? [...new Set(requested)] : SCOPES,
    state: text(params.state),
  };
}
