# weer's AI layer

weer is a remote MCP server. AI apps (Claude on the web, desktop and phone, Claude Code, Cursor) connect to `https://weer.pro/mcp`, sign in with the user's weer account, and manage that user's short links through 8 tools.

| Document | What it covers |
|---|---|
| This file | How the AI layer is built and why |
| [OBSERVABILITY.md](OBSERVABILITY.md) | What's recorded and the dashboard |
| [evals/README.md](../../evals/README.md) | The eval suite |
| [evals/FINDINGS.md](../../evals/FINDINGS.md) | What the eval suite measured |

## How a tool call flows

```
Claude (host)                       weer (packages/server)
─────────────                       ───────────────────────────────────────────────────────
model picks a tool ──POST /mcp──▶ authenticateApiKey: Bearer → api_keys row → user + scopes
                     Bearer token   requireApiKey: 401 + WWW-Authenticate if missing
                                    handleMcp: toolContext (AsyncLocalStorage) ← user, token, scopes, client
                                    McpServer (new per request) registers only the tools the scopes allow
                                    runAndAudit(tool) ── tool.run() ──HTTP──▶ weer's own API (/url…, /auth/status)
                                                                           same middlewares as the website:
                                                                           validation, URL safety, credits,
                                                                           rate limits, ownership
                                    ai_audit_log row ◀── result text (actionable errors, isError)
result ◀────────────────────────────
```

The server contains no AI. The host (Claude) runs the model and the loop. weer is the adapter between MCP and its own API.

## Files

| File | Role |
|---|---|
| `tools.ts` | The 8 tools. Each has a name, title, description, Zod input, scope, `readOnly` and `destructive`, and `run()`. Nothing in it is MCP-specific, so the eval harness and a future chat can use the same tools. |
| `api.ts` | `toolContext`, the per-request context, and `callApi()`, which calls weer's own HTTP API with the user's token |
| `mcp.ts` | `createMcpHandler`: a new `McpServer` per request, the server `instructions`, tools filtered by scope, and the client name |
| `audit.ts` | `runAndAudit()`: runs a tool, turns a crash into a clean error, and writes `ai_audit_log` |
| `agent.ts` | A hand-written tool-use loop on the Claude API: turn cap, step record, usage, served model, timing. The eval suite uses it. |
| `../lib/api-keys.ts` | Key generation and hashing, lookup, scopes, and the scope each route needs |
| `../lib/oauth.ts` | OAuth metadata, Client ID Metadata Documents, PKCE, redirect matching, resource binding |
| `../controllers/oauth.ts` | Discovery, the consent API and the token endpoint |
| `../controllers/ai.ts` | API keys, and the activity per key |
| `../lib/ai-metrics.ts`, `../controllers/admin.ts` | The operator dashboard |
| `../janitor/ai.ts` | Retention |

## Decisions, and why

### Only signed-in users can connect an AI app

Every `/mcp` request needs a valid token, and no tool is anonymous.

- **Business:**
  - Every link created through AI spends a credit.
  - "Connect to Claude" leads to signups, which happen inside the OAuth flow.
  - URL shorteners attract spam and phishing, so every link needs an owner who can be held to account.
- **Technical:**
  - claude.ai calls from Anthropic's servers, so limits per IP address would put every anonymous user in one bucket. Only limits per user work.
  - MCP clients start sign-in when `/mcp` answers 401. Mixing anonymous and signed-in tools means the app would never ask the user to sign in.
  - The database requires an owner for every link anyway (`chk_owner`).

### Tools call weer's own HTTP API, not the database

`tool.run()` calls `http://127.0.0.1:<port>/url…` with the user's own token. Everything the website enforces applies to AI calls without any extra code:

- URL validation and malware screening,
- credits and their refunds,
- rate limits,
- ownership checks.

There's one implementation of the business rules, and the controllers didn't change. The cost is one local HTTP hop per tool call, a few milliseconds compared with the model's seconds.

### Stateless MCP, both protocol versions

- `createMcpHandler` builds a new `McpServer` for every request. It serves the 2025-11-25 protocol (an `initialize` handshake, answered with SSE through the SDK's stateless fallback) and the 2026-07-28 protocol (no handshake; the version and client information travel in `_meta` on every request; answers are plain JSON).
- With no session state, any instance behind PM2 can answer any request.
- The SDK doesn't pass custom arguments to tools, so the user, token, scopes and client reach them through `AsyncLocalStorage`.

### Narrow tools, written for the model

Tool names, descriptions and error messages are the entire prompt weer controls, so they're written as context for the model:

- **Separate tools for each action.** There are 4 read tools and 4 write tools, and the writes are split into create, change destination, change code and delete. Each tool's annotations match what it does: hosts ask the user before a destructive tool runs, and read-only tools run without asking.
- **Links are referred to the way people refer to them:** `launch-week`, `weer.pro/launch-week`, `acme/docs` or a full URL. Database ids are never shown to the model.
- **Errors say what to do next.** For example, "There's no link "x" in this account. To find an existing link, use list_links. To make a new link with this code, use create_link."
- **Nothing is spent on a request that will fail.** Custom and affix codes are checked before any credit is spent, and affix links need a username first.
- **Results are short.** `list_links` returns at most 50 lines with "Showing N of M". Stats are a summary, not the full timeline.
- **Guidance goes in the server `instructions`, facts in the descriptions.** The instructions give an overview of weer (what costs credits, the link types, that deleting can't be undone) and the guidance the evals showed the model needs: confirm before deleting several links, offer a permanent type for links used later, and use `create_link` for a new link. Tool descriptions only say what each tool does, as Claude's directory requires.

The eval suite measured these choices, and four description and error fixes came out of it (`evals/FINDINGS.md`).

### Least privilege through scopes

The three scopes are:

- `links:read`;
- `links:write`, which includes `links:read`;
- `analytics:read`.

The MCP server **registers only the tools a token's scopes allow**, so the model never even sees a tool it can't use. A read-only key has no `delete_link` to call, which is stronger than any instruction.

Bearer tokens are accepted only on `/mcp`, the `/url` routes and `GET /auth/status`. Every other route answers 403, so a leaked key can't manage keys, change accounts or buy credits.

### API keys

- **Format:** `weer_` plus 32 random bytes in base64url. Only the SHA-256 is stored. A fast hash is enough because the key is random, unlike a password.
- **Shown once.** Afterwards only the first 12 characters are shown, to recognize the key.
- **Revoking** sets `revoked_at`, so audit history keeps pointing at the key.
- **Limits:** at most 10 active keys per user. `last_used_at` is updated at most once a minute, without waiting on it.

### OAuth: built in-house, with no new tables

The aim was the smallest part of OAuth that MCP needs: one flow (authorization code with PKCE), random opaque tokens stored as hashes, and weer's existing login.

- **Built rather than bought.**
  - A hosted provider (Auth0, WorkOS) would mean moving weer's users onto it.
  - `oidc-provider` brings Koa and its own storage.
  - `@node-oauth/oauth2-server` would replace only the token grants, the generic 100 lines.
  - The parts specific to MCP and Claude would have to be written anyway: discovery, Client ID Metadata Documents, binding tokens to `/mcp`, any port on localhost, and the consent page.
- **No new tables.** An OAuth access token is an API key that an app got by signing in. A connected app is therefore a row in `api_keys` with a few more columns:
  - `client_id`, `redirect_uri`;
  - the one-time code (`code_hash`, `code_challenge`, `code_expires_at`);
  - `refresh_hash`;
  - `expires_at`, since access tokens last an hour.

  The same lookup, scopes, revoking, audit log and Connect to AI list work for both keys and apps.
- **Client ID Metadata Documents, with no registration endpoint.** The MCP spec (2026-07-28) makes these the recommended way and deprecates dynamic registration. claude.ai and Claude Code both use them when the server advertises `client_id_metadata_document_supported` and the `none` client authentication method. `fetchClient()`:
  - fetches the client's document over HTTPS only;
  - refuses IP addresses and localhost, doesn't follow redirects, and stops after 5 seconds or 10 KB;
  - checks the `client_id`, `client_name` and `redirect_uris`, accepting any port on loopback for Claude Code.
- **Codes and tokens:**
  - **A code works once:** a single `UPDATE … SET code_hash = NULL … RETURNING` consumes it, so two requests can't race. A wrong PKCE verifier, client or redirect revokes the half-made connection.
  - **Refresh rotates both tokens in place.** An old refresh token gets `invalid_grant`.
  - **Tokens are bound to `https://weer.pro/mcp`** through the `resource` parameter.
  - **A parameter sent twice is refused.**
- **The consent page** (`/oauth/authorize`, a React page) shows who's asking and where the user will be sent back, and lets them switch scopes off.
  - The Allow request is JSON. `parseForm()` runs only on `/oauth/token`, so another site can't submit Allow with an HTML form.
  - The page can't be put in a frame (`frame-ancestors 'none'`, `X-Frame-Options: DENY`).
- **Cpeak 2.11.0's `parseForm()`** was added to the framework for this. The OAuth token request is `application/x-www-form-urlencoded`, and it's a general-purpose feature every Cpeak app now gets.
- **Clients that only support dynamic registration** can't use OAuth with weer, and can use an API key instead.

Every check has a Mocha test that attempts the attack (`__tests__/oauth.test.ts`, 27 tests): a code used twice, an expired code, a wrong redirect, a wrong client, a PKCE mismatch, a token for another server, an expired token, a refresh token used twice, a revoked connection, a parameter sent twice, a client metadata document for another `client_id`, and client ids that would make the server fetch internal addresses.

### A separate username check on the server

Changing a link to an affix link (`weer.pro/<username>/<code>`) needs an active username. The check runs before the old code is cleared, because the website hid the option and the API had never checked. Tools that hit the check get a message explaining how to pick a username and how switching works.

## Tests

`yarn test` in `packages/server` runs about 260 Mocha tests. These cover the AI layer:

| File | Covers |
|---|---|
| `__tests__/mcp.test.ts` | The endpoint, the tool list and annotations, the instructions, scope filtering, and the audit log |
| `__tests__/mcp-tools.test.ts` | Each tool, credits, other users' links, and read-only keys |
| `__tests__/api-key-auth.test.ts` | Bearer tokens on the routes, and scopes |
| `__tests__/ai-keys.test.ts` | Key management and the activity per key |
| `__tests__/oauth.test.ts` | Discovery, consent, tokens, and the attacks above |
| `__tests__/admin.test.ts` | The dashboard |
| `__tests__/janitor-ai.test.ts` | Retention |

The eval suite (`yarn eval`) measures the model's behavior on top of these tests.

## Not done yet

- **server-turbo** (the Rust server) has none of the AI layer yet: `/mcp`, OAuth, the AI keys, the extended `GET /url`, the affix username check, or the audit log.
- **Confirmation before bulk deletes** is in the server instructions. MCP elicitation, where the server asks the user through the client, would enforce it at the protocol level.
- **Client metadata documents** aren't cached yet.
