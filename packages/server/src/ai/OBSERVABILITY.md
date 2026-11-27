# Observability of weer's AI tools

Every tool call an AI app makes through `/mcp` is recorded. That record feeds two views:

- **Users** see what each app did on their account, in **Connect to AI**.
- **Operators** see volume, errors, latency and clients on the AI dashboard at `/admin/ai`.

Errors found in production can be copied straight into the eval suite ([evals/FINDINGS.md](../../evals/FINDINGS.md)).

## What's recorded

`ai_audit_log`, written by `audit.ts` after every tool call that runs:

| Column | What it holds |
|---|---|
| `user_id`, `api_key_id` | Whose account, and which key or OAuth app (an app is a row in `api_keys`) |
| `client` | The client software and its version. It comes from MCP `clientInfo` in `_meta`, which the 2026-07-28 protocol sends with every request. Without it, the `User-Agent` is used. At most 200 characters, since the client sends it. |
| `tool`, `arguments` | The tool and the arguments it was called with |
| `is_error`, `result` | Whether the tool failed, and its result text (the first 1,000 characters) |
| `duration_ms` | How long the tool took on the server, including weer's own API call. Not the model's time. |
| `created_at` | When the call happened |

These aren't recorded:

- **Requests that never reach a tool:** a missing or revoked token (401), a missing scope, or arguments the MCP SDK rejects before running the tool.
- **`tools/list` and other protocol requests.**
- **Anything about the model:** tokens, model latency, or what the user typed. Those stay in the AI app, and weer never sees the user's prompt.

If the audit row can't be written, the error goes to the Cpeak error log and the tool call still succeeds. Logging never breaks a user's request.

## Privacy and retention

- **Arguments and results are personal data:** URLs, codes, link destinations.
- **The janitor deletes audit entries older than 90 days** (`src/janitor/ai.ts`). It deletes in batches of 5,000 so it never holds long locks, and it runs once a day and at startup.
- **It also deletes abandoned OAuth consents** (rows whose code was never exchanged) after a day.
- **Users only ever see their own keys' activity.** Another user's key gets a 404, like Revoke.
- **The AI dashboard shows raw examples, arguments included**, so only accounts in `ADMIN_EMAILS` can open it. Everyone else gets the normal 404 page, so the page's existence isn't revealed. That includes API keys, which can't reach `/admin` at all.

## For users: activity in Connect to AI

Each key or app card has a summary line, which is collapsed by default, for example "3 changes, 1 error in the last 7 days". Clicking it loads that key's last 10 changes and errors.

| Term | Meaning |
|---|---|
| Changes | Successful calls of the write tools (`readOnly: false` in `tools.ts`: create, change destination, change type, delete) |
| Reads | Successful calls of the read tools. They're counted but not listed, because they make up most of the calls and bury what changed. |
| Errors | Calls where the tool returned an error |

| Endpoint | Returns |
|---|---|
| `GET /ai/keys` | Each key with `changes`, `reads` and `errors` for the last 7 days |
| `GET /ai/keys/:id/activity` | The key's last 10 changes and errors, newest first. Each has `summary`, the first line of the result. |

## For operators: the AI dashboard (`/admin/ai`)

`GET /admin/ai/metrics?range=24h|7d|30d|90d&tz=<IANA zone>&evals=hide|show` returns everything the page shows. The SQL is in `src/lib/ai-metrics.ts`.

| Number | Definition |
|---|---|
| Tool calls | Rows in the range |
| Error rate | `is_error` rows ÷ all rows |
| p50 / p95 latency | `percentile_cont` over `duration_ms`. Percentiles, because an average hides the slow calls users notice. |
| Active users | Distinct `user_id` |
| Changes made | Successful write-tool calls |
| vs the previous … | The same numbers for the equally long period just before |
| Connected apps and keys | Keys and OAuth apps that aren't revoked |

- **Health labels**, always shown with an icon and the words, never color alone:
  - Error rate: under 2% is Good, under 5% is Warning, 5% or more is Critical.
  - p95: under 1 s is Good, under 2 s is Warning.
  - A tool shows the worse of its two labels.
- **The charts** show calls, and the error rate, per hour (24h) or per day. They use `generate_series`, so quiet hours or days still get a zero bar. They're in the viewer's time zone, like the link stats.
- **Top errors** group the first line of each error, with quoted parts replaced by `"…"`, so `There's no link "zz9"` and `There's no link "abc"` count together. Each group keeps its latest example: the tool, its arguments and the full result.
- **Eval traffic** (client `weer-evals …`) is hidden by default, so eval runs don't distort the numbers.

## From production errors to eval cases

**Copy as eval case** on a top error copies a draft case for `evals/cases/`. It includes:

- the real failing call, with its arguments;
- the error;
- its category;
- a judge rubric.

**The prompt is left empty on purpose.** The log has the tool call but not what the user typed, and an invented prompt would make the case measure the wrong thing.

The loop:

1. An error shows up in production.
2. Copy it as an eval case.
3. Fix the tool's description or error message.
4. Run the evals to confirm the fix and check for regressions.

## Indexes

| Index | Used by |
|---|---|
| `(user_id, created_at DESC)` | A user's activity |
| `(api_key_id, created_at DESC)` | A key's counts and its activity list |
| `BRIN (created_at)` | The dashboard's time filters and the 90-day clean-up. The log is only ever appended to, so rows are stored in time order, and a BRIN index stays a few kilobytes even with millions of rows. |

## Tests

| File | Covers |
|---|---|
| `__tests__/mcp.test.ts` | The audit row, including `client` |
| `__tests__/ai-keys.test.ts` | The 7-day counts (an 8-day-old change isn't counted), the activity list, and other users' keys |
| `__tests__/admin.test.ts` | Who can see the dashboard; exact metrics from known rows; the eval filter; bad input |
| `__tests__/janitor-ai.test.ts` | The 90-day edge, more than one batch, and abandoned consents only |
| `packages/web/.../AiModal.test.js` | Activity hidden by default, then loaded when opened |
| `packages/web/.../AiDashboard.test.js` | The KPIs, the health labels, the range switch, and the eval case draft |

## Limits

- **Model-side numbers aren't visible to the server:** tokens, cost, model latency. They're measured in the eval suite instead.
- **Older clients (protocol 2025-11-25)** send `clientInfo` only once, when they connect, so their tool calls are identified by `User-Agent`.
- **The health thresholds are a starting point.** Tune them once there's real traffic.
- **The Rust server (server-turbo) doesn't record AI calls yet.**
