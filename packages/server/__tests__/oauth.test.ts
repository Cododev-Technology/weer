import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import request from "supertest";
import { afterEach, beforeEach, describe, it } from "mocha";
import app, { itInProcess } from "./helpers/target.js";
import { createUser } from "./helpers/factories/user.js";
import { mcp } from "./helpers/mcp.js";
import { DB } from "../src/database/index.js";
import keys from "../src/config/keys.js";

const CLIENT_ID = "https://client.example/oauth/metadata.json";
const REDIRECT_URI = "https://client.example/callback";
const RESOURCE = `${keys.domain}/mcp`;

const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");

let clientDocument: Record<string, unknown>;
const realFetch = global.fetch;

const authorizeParams = (overrides: Record<string, unknown> = {}) => ({
  response_type: "code",
  client_id: CLIENT_ID,
  redirect_uri: REDIRECT_URI,
  code_challenge: challenge,
  code_challenge_method: "S256",
  state: "xyz",
  scope: "links:read links:write",
  resource: RESOURCE,
  ...overrides,
});

async function signIn(email = "user@example.com") {
  const agent = request.agent(app);
  const user = await createUser(agent, email);
  return { agent, user };
}

async function authorize(agent: any, overrides: Record<string, unknown> = {}) {
  const res = await agent.post("/oauth/consent").send({ ...authorizeParams(overrides), allow: true });
  const redirect = new URL(res.body.redirect);
  return { res, redirect, code: redirect.searchParams.get("code")! };
}

const exchange = (code: string, overrides: Record<string, string> = {}) =>
  request(app)
    .post("/oauth/token")
    .type("form")
    .send({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: REDIRECT_URI,
      client_id: CLIENT_ID,
      resource: RESOURCE,
      ...overrides,
    });

const refresh = (refreshToken: string) =>
  request(app)
    .post("/oauth/token")
    .type("form")
    .send({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: CLIENT_ID });

async function connect(overrides: Record<string, unknown> = {}) {
  const { agent, user } = await signIn();
  const { code } = await authorize(agent, overrides);
  const res = await exchange(code);
  return { agent, user, tokens: res.body };
}

describe("OAuth for MCP clients", () => {
  beforeEach(() => {
    clientDocument = {
      client_id: CLIENT_ID,
      client_name: "Test AI",
      redirect_uris: [REDIRECT_URI, "http://localhost/callback"],
      token_endpoint_auth_method: "none",
    };

    global.fetch = (async (input: any, init?: any) => {
      if (String(input) === CLIENT_ID) {
        return new Response(JSON.stringify(clientDocument), {
          headers: { "content-type": "application/json" },
        });
      }
      return realFetch(input, init);
    }) as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
  });

  describe("discovery", () => {
    it("should describe /mcp as a protected resource on both well-known paths", async () => {
      for (const path of [
        "/.well-known/oauth-protected-resource/mcp",
        "/.well-known/oauth-protected-resource",
      ]) {
        const res = await request(app).get(path);

        assert.strictEqual(res.statusCode, 200, path);
        assert.strictEqual(res.body.resource, RESOURCE);
        assert.deepStrictEqual(res.body.authorization_servers, [keys.domain]);
      }
    });

    it("should describe the authorization server, with PKCE and client metadata documents", async () => {
      const res = await request(app).get("/.well-known/oauth-authorization-server");

      assert.strictEqual(res.body.issuer, keys.domain);
      assert.strictEqual(res.body.token_endpoint, `${keys.domain}/oauth/token`);
      assert.deepStrictEqual(res.body.code_challenge_methods_supported, ["S256"]);
      assert.deepStrictEqual(res.body.token_endpoint_auth_methods_supported, ["none"]);
      assert.strictEqual(res.body.client_id_metadata_document_supported, true);
    });

    it("should point a request without a token to the metadata", async () => {
      const res = await mcp(null, "tools/list");

      assert.strictEqual(res.statusCode, 401);
      assert.match(
        res.headers["www-authenticate"],
        new RegExp(`^Bearer resource_metadata="${keys.domain}/.well-known/oauth-protected-resource/mcp"`)
      );
    });

    it("should keep the consent page out of frames", async () => {
      const res = await request(app).get("/oauth/authorize");

      assert.strictEqual(res.headers["x-frame-options"], "DENY");
      assert.strictEqual(res.headers["content-security-policy"], "frame-ancestors 'none'");
    });
  });

  describe("consent", () => {
    itInProcess("should tell the consent page who is asking and for what", async () => {
      const { agent } = await signIn();

      const res = await agent.get("/oauth/consent").query(authorizeParams());

      assert.strictEqual(res.statusCode, 200);
      assert.deepStrictEqual(res.body, {
        client: { name: "Test AI", host: "client.example" },
        redirectHost: "client.example",
        scopes: ["links:read", "links:write"],
      });
    });

    it("should need a signed in user", async () => {
      const res = await request(app).get("/oauth/consent").query(authorizeParams());

      assert.strictEqual(res.statusCode, 401);
    });

    itInProcess("should send the user back with a code, the state and the issuer", async () => {
      const { agent } = await signIn();

      const { redirect, code } = await authorize(agent);

      assert.strictEqual(redirect.origin + redirect.pathname, REDIRECT_URI);
      assert.match(code, /^weer_/);
      assert.strictEqual(redirect.searchParams.get("state"), "xyz");
      assert.strictEqual(redirect.searchParams.get("iss"), keys.domain);
    });

    itInProcess("should send the user back with access_denied when they say no", async () => {
      const { agent } = await signIn();

      const res = await agent.post("/oauth/consent").send({ ...authorizeParams(), allow: false });

      const redirect = new URL(res.body.redirect);
      assert.strictEqual(redirect.searchParams.get("error"), "access_denied");
      assert.strictEqual(redirect.searchParams.get("state"), "xyz");
      assert.strictEqual(redirect.searchParams.get("code"), null);
      const rows = await DB.findMany("SELECT id FROM api_keys");
      assert.strictEqual(rows.length, 0);
    });

    itInProcess("should only give the scopes the user left on", async () => {
      const { agent } = await signIn();
      const { code } = await authorize(agent, { scopes: ["links:read"] });

      const res = await exchange(code);

      assert.strictEqual(res.body.scope, "links:read");
    });

    itInProcess("should not give a scope the app didn't ask for, or none at all", async () => {
      const { agent } = await signIn();

      for (const scopes of [["analytics:read"], []]) {
        const res = await agent.post("/oauth/consent").send({ ...authorizeParams(), scopes, allow: true });

        assert.strictEqual(res.statusCode, 400, JSON.stringify(scopes));
      }
      const rows = await DB.findMany("SELECT id FROM api_keys");
      assert.strictEqual(rows.length, 0);
    });

    itInProcess("should only send the code to a redirect_uri of the client", async () => {
      const { agent } = await signIn();

      const res = await agent
        .get("/oauth/consent")
        .query(authorizeParams({ redirect_uri: "https://attacker.example/callback" }));

      assert.strictEqual(res.statusCode, 400);
      assert.match(res.body.error, /redirect_uri/);
    });

    itInProcess("should take any port on localhost, for apps on the user's computer", async () => {
      const { agent } = await signIn();

      const { redirect } = await authorize(agent, { redirect_uri: "http://localhost:53682/callback" });

      assert.strictEqual(redirect.host, "localhost:53682");
    });

    itInProcess("should refuse a client metadata document for another client_id", async () => {
      const { agent } = await signIn();
      clientDocument.client_id = "https://someone-else.example/metadata.json";

      const res = await agent.get("/oauth/consent").query(authorizeParams());

      assert.strictEqual(res.statusCode, 400);
      assert.match(res.body.error, /another client_id/);
    });

    it("should not fetch a client_id that isn't an https URL on a public host", async () => {
      const { agent } = await signIn();

      for (const clientId of ["http://client.example/m.json", "https://127.0.0.1/m.json", "https://localhost/m.json"]) {
        const res = await agent.get("/oauth/consent").query(authorizeParams({ client_id: clientId }));

        assert.strictEqual(res.statusCode, 400, clientId);
        assert.match(res.body.error, /client_id must be/);
      }
    });

    it("should need PKCE with S256", async () => {
      const { agent } = await signIn();

      for (const params of [{ code_challenge_method: "plain" }, { code_challenge: undefined }]) {
        const res = await agent.get("/oauth/consent").query(authorizeParams(params));

        assert.strictEqual(res.statusCode, 400);
      }
    });

    it("should refuse a token for another server", async () => {
      const { agent } = await signIn();

      const res = await agent
        .get("/oauth/consent")
        .query(authorizeParams({ resource: "https://other.example/mcp" }));

      assert.strictEqual(res.statusCode, 400);
      assert.match(res.body.error, /resource must be/);
    });
  });

  describe("tokens", () => {
    itInProcess("should turn a code into tokens that work on /mcp", async () => {
      const { agent, user } = await signIn();
      const { code } = await authorize(agent);

      const res = await exchange(code);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.headers["cache-control"], "no-store");
      assert.strictEqual(res.body.token_type, "Bearer");
      assert.strictEqual(res.body.expires_in, 3600);
      assert.strictEqual(res.body.scope, "links:read links:write");
      assert.match(res.body.refresh_token, /^weer_/);

      const tools = await mcp(res.body.access_token, "tools/list");
      const names = tools.body.result.tools.map((tool: any) => tool.name);
      assert.ok(names.includes("create_link"));
      assert.ok(!names.includes("get_link_stats"));

      const list = await agent.get("/ai/keys");
      assert.strictEqual(list.body.keys.length, 1);
      assert.strictEqual(list.body.keys[0].name, "Test AI");
      assert.strictEqual(list.body.keys[0].client_id, CLIENT_ID);
      const row = await DB.find<{ user_id: number }>("SELECT user_id FROM api_keys");
      assert.strictEqual(row!.user_id, user.id);
    });

    itInProcess("should take a code only once", async () => {
      const { agent } = await signIn();
      const { code } = await authorize(agent);
      await exchange(code);

      const again = await exchange(code);

      assert.strictEqual(again.statusCode, 400);
      assert.strictEqual(again.body.error, "invalid_grant");
    });

    itInProcess("should not take an expired code", async () => {
      const { agent } = await signIn();
      const { code } = await authorize(agent);
      await DB.query("UPDATE api_keys SET code_expires_at = NOW() - INTERVAL '1 second'");

      const res = await exchange(code);

      assert.strictEqual(res.body.error, "invalid_grant");
    });

    itInProcess("should refuse a wrong code_verifier and burn the code", async () => {
      const { agent } = await signIn();
      const { code } = await authorize(agent);

      const wrong = await exchange(code, { code_verifier: randomBytes(32).toString("base64url") });
      const right = await exchange(code);

      assert.strictEqual(wrong.body.error, "invalid_grant");
      assert.strictEqual(right.body.error, "invalid_grant");
    });

    itInProcess("should refuse a code sent with another redirect_uri or client_id", async () => {
      for (const overrides of [
        { redirect_uri: "https://client.example/other" },
        { client_id: "https://other.example/metadata.json" },
      ]) {
        const { agent } = await signIn(`${Object.keys(overrides)[0]}@example.com`);
        const { code } = await authorize(agent);

        const res = await exchange(code, overrides);

        assert.strictEqual(res.body.error, "invalid_grant");
      }
    });

    itInProcess("should refuse a resource other than /mcp", async () => {
      const { agent } = await signIn();
      const { code } = await authorize(agent);

      const res = await exchange(code, { resource: "https://other.example/mcp" });

      assert.strictEqual(res.body.error, "invalid_target");
    });

    it("should refuse a parameter sent twice", async () => {
      const res = await request(app)
        .post("/oauth/token")
        .type("form")
        .send("grant_type=authorization_code&code=a&code=b");

      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.body.error, "invalid_request");
    });

    it("should refuse a grant type it doesn't have", async () => {
      const res = await request(app).post("/oauth/token").type("form").send({ grant_type: "password" });

      assert.strictEqual(res.body.error, "unsupported_grant_type");
    });

    itInProcess("should give new tokens for a refresh token, and take each one only once", async () => {
      const { tokens } = await connect();

      const refreshed = await refresh(tokens.refresh_token);
      const reused = await refresh(tokens.refresh_token);

      assert.strictEqual(refreshed.statusCode, 200);
      assert.notStrictEqual(refreshed.body.refresh_token, tokens.refresh_token);
      assert.strictEqual(reused.body.error, "invalid_grant");
      assert.strictEqual((await mcp(refreshed.body.access_token, "tools/list")).statusCode, 200);
      assert.strictEqual((await mcp(tokens.access_token, "tools/list")).statusCode, 401);
    });

    itInProcess("should refuse an expired access token, so the client refreshes it", async () => {
      const { tokens } = await connect();
      await DB.query("UPDATE api_keys SET expires_at = NOW() - INTERVAL '1 second'");

      const res = await mcp(tokens.access_token, "tools/list");

      assert.strictEqual(res.statusCode, 401);
      assert.match(res.headers["www-authenticate"], /error="invalid_token"/);
      assert.strictEqual((await refresh(tokens.refresh_token)).statusCode, 200);
    });

    itInProcess("should stop both tokens when the user disconnects the app", async () => {
      const { agent, tokens } = await connect();
      const { body } = await agent.get("/ai/keys");

      await agent.delete(`/ai/keys/${body.keys[0].id}`);

      assert.strictEqual((await mcp(tokens.access_token, "tools/list")).statusCode, 401);
      assert.strictEqual((await refresh(tokens.refresh_token)).body.error, "invalid_grant");
    });
  });
});
