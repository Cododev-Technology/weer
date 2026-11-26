import type { CpeakRequest as Request, CpeakResponse as Response } from "cpeak";
import { DB } from "../database/index.js";
import type { IApiKey } from "../database/types.js";
import { generateApiKey, hashApiKey } from "../lib/api-keys.js";
import {
  ACCESS_TOKEN_SECONDS,
  CODE_SECONDS,
  RESOURCE,
  authorizationServerMetadata,
  checkAuthorizeRequest,
  isThisResource,
  protectedResourceMetadata,
  redirectWith,
  verifyPkce,
} from "../lib/oauth.js";

const sendMetadata = (metadata: object) => (req: Request, res: Response) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.json(metadata);
};

const protectedResource = sendMetadata(protectedResourceMetadata);
const authorizationServer = sendMetadata(authorizationServerMetadata);

const getConsent = async (req: Request, res: Response) => {
  const request = await checkAuthorizeRequest(req.query ?? {});

  res.json({
    client: { name: request.client.name, host: new URL(request.client.id).host },
    redirectHost: new URL(request.redirectUri).host,
    scopes: request.scopes,
  });
};

const answerConsent = async (req: Request, res: Response) => {
  const body = req.body ?? {};
  const request = await checkAuthorizeRequest(body);

  if (body.allow !== true) {
    return res.json({
      redirect: redirectWith(request.redirectUri, { error: "access_denied", state: request.state }),
    });
  }

  const scopes: unknown[] = Array.isArray(body.scopes) ? body.scopes : request.scopes;

  if (
    scopes.length === 0 ||
    !scopes.every((scope) => typeof scope === "string" && request.scopes.includes(scope))
  ) {
    throw { status: 400, message: "Turn on at least one of the things the app asked for." };
  }

  const code = generateApiKey();

  await DB.insert<IApiKey>("api_keys", {
    user_id: req.user.id,
    name: request.client.name,
    key_prefix: "",
    scopes: [...new Set(scopes as string[])],
    client_id: request.client.id,
    redirect_uri: request.redirectUri,
    code_hash: code.hash,
    code_challenge: request.codeChallenge,
    code_expires_at: new Date(Date.now() + CODE_SECONDS * 1000),
  });

  res.json({ redirect: redirectWith(request.redirectUri, { code: code.key, state: request.state }) });
};

const tokenError = (res: Response, error: string, description: string) =>
  res.status(400).json({ error, error_description: description });

async function issueTokens(where: string, params: unknown[]) {
  const access = generateApiKey();
  const refresh = generateApiKey();

  const [row] = await DB.query(
    `UPDATE api_keys
     SET key_hash = $1, key_prefix = $2, refresh_hash = $3, expires_at = NOW() + make_interval(secs => $4)
     WHERE ${where} AND revoked_at IS NULL
     RETURNING scopes`,
    [access.hash, access.prefix, refresh.hash, ACCESS_TOKEN_SECONDS, ...params]
  );

  return (
    row && {
      access_token: access.key,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_SECONDS,
      refresh_token: refresh.key,
      scope: (row.scopes as string[]).join(" "),
    }
  );
}

async function exchangeCode(body: Record<string, string>, res: Response) {
  const { code, code_verifier, redirect_uri, client_id } = body;

  if (!code || !code_verifier || !redirect_uri || !client_id) {
    return tokenError(res, "invalid_request", "code, code_verifier, redirect_uri and client_id are required.");
  }

  const [row] = (await DB.query(
    `UPDATE api_keys SET code_hash = NULL
     WHERE code_hash = $1 AND code_expires_at > NOW() AND revoked_at IS NULL
     RETURNING id, client_id, redirect_uri, code_challenge`,
    [hashApiKey(code)]
  )) as IApiKey[];

  if (!row) {
    return tokenError(res, "invalid_grant", "The code is not valid, has been used or has expired.");
  }

  if (
    row.client_id !== client_id ||
    row.redirect_uri !== redirect_uri ||
    !verifyPkce(code_verifier, row.code_challenge ?? "")
  ) {
    await DB.query("UPDATE api_keys SET revoked_at = NOW() WHERE id = $1", [row.id]);
    return tokenError(res, "invalid_grant", "The code was given for another client_id, redirect_uri or code_verifier.");
  }

  res.json(await issueTokens("id = $5", [row.id]));
}

async function refreshTokens(body: Record<string, string>, res: Response) {
  const { refresh_token, client_id } = body;

  if (!refresh_token) return tokenError(res, "invalid_request", "refresh_token is required.");

  const tokens = await issueTokens("refresh_hash = $5 AND ($6::text IS NULL OR client_id = $6)", [
    hashApiKey(refresh_token),
    client_id ?? null,
  ]);

  if (!tokens) {
    return tokenError(res, "invalid_grant", "The refresh token is not valid, has been used or was revoked.");
  }

  res.json(tokens);
}

const token = async (req: Request, res: Response) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "no-store");

  const body = req.body ?? {};

  if (Object.values(body).some((value) => typeof value !== "string")) {
    return tokenError(res, "invalid_request", "Send every parameter once.");
  }

  if (body.resource !== undefined && !isThisResource(body.resource)) {
    return tokenError(res, "invalid_target", `resource must be ${RESOURCE}.`);
  }

  if (body.grant_type === "authorization_code") return exchangeCode(body, res);
  if (body.grant_type === "refresh_token") return refreshTokens(body, res);

  tokenError(res, "unsupported_grant_type", "grant_type must be authorization_code or refresh_token.");
};

export default { protectedResource, authorizationServer, getConsent, answerConsent, token };
