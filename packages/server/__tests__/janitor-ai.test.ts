import assert from "node:assert/strict";
import request from "supertest";
import { describe, it } from "mocha";
import app from "./helpers/target.js";
import { createUser } from "./helpers/factories/user.js";
import { DB } from "../src/database/index.js";
import { cleanUpAiData } from "../src/janitor/ai.js";

describe("The janitor's AI clean up", () => {
  it("should delete the audit entries older than 90 days, in batches", async () => {
    const user = await createUser(request.agent(app));
    await DB.query(
      `INSERT INTO ai_audit_log (user_id, tool, arguments, is_error, result, duration_ms, created_at)
       SELECT $1, 'list_links', '{}', false, 'ok', 10, NOW() - INTERVAL '91 days'
       FROM generate_series(1, 5003)`,
      [user.id]
    );
    await DB.query(
      `INSERT INTO ai_audit_log (user_id, tool, arguments, is_error, result, duration_ms, created_at)
       VALUES ($1, 'list_links', '{}', false, 'kept', 10, NOW() - INTERVAL '89 days')`,
      [user.id]
    );

    const { auditEntries } = await cleanUpAiData();

    assert.strictEqual(auditEntries, 5003);
    const left = await DB.findMany<{ result: string }>("SELECT result FROM ai_audit_log");
    assert.deepStrictEqual(left.map((row) => row.result), ["kept"]);
  });

  it("should delete only the OAuth consents whose code was never exchanged, after a day", async () => {
    const user = await createUser(request.agent(app));
    const row = (name: string, keyHash: string | null, age: string) =>
      DB.query(
        `INSERT INTO api_keys (user_id, name, key_hash, key_prefix, scopes, created_at)
         VALUES ($1, $2, $3, '', '{links:read}', NOW() - $4::interval)`,
        [user.id, name, keyHash, age]
      );
    await row("abandoned", null, "2 days");
    await row("pending", null, "1 minute");
    await row("connected", "a".repeat(64), "30 days");

    const { abandonedConsents } = await cleanUpAiData();

    assert.strictEqual(abandonedConsents, 1);
    const left = await DB.findMany<{ name: string }>("SELECT name FROM api_keys ORDER BY name");
    assert.deepStrictEqual(left.map((r) => r.name), ["connected", "pending"]);
  });
});
