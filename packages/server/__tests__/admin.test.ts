import assert from "node:assert/strict";
import request from "supertest";
import { after, before, describe } from "mocha";
import app, { itInProcess } from "./helpers/target.js";
import { createUser } from "./helpers/factories/user.js";
import { createApiKey } from "./helpers/mcp.js";
import { DB } from "../src/database/index.js";
import keys from "../src/config/keys.js";

const ADMIN = "admin@example.com";

async function signInAdmin() {
  const agent = request.agent(app);
  const user = await createUser(agent, ADMIN);
  return { agent, user };
}

const log = (
  userId: number,
  tool: string,
  { isError = false, durationMs = 50, client = "claude-code 2.1.3", hoursAgo = 1, result = `${tool} done.` } = {}
) =>
  DB.query(
    `INSERT INTO ai_audit_log (user_id, client, tool, arguments, is_error, result, duration_ms, created_at)
     VALUES ($1, $2, $3, '{"code": "x"}', $4, $5, $6, NOW() - make_interval(hours => $7))`,
    [userId, client, tool, isError, result, durationMs, hoursAgo]
  );

describe("The AI dashboard", () => {
  before(() => {
    keys.adminEmails.push(ADMIN);
  });

  after(() => {
    keys.adminEmails.splice(keys.adminEmails.indexOf(ADMIN), 1);
  });

  itInProcess("should not exist for anyone but the admins", async () => {
    const user = request.agent(app);
    await createUser(user, "someone@example.com");
    const { key } = await createApiKey(["links:read"], "keyholder@example.com");

    const responses = [
      await request(app).get("/admin/ai/metrics"),
      await user.get("/admin/ai/metrics"),
      await request(app).get("/admin/ai/metrics").set("Authorization", `Bearer ${key}`),
      await user.get("/admin/ai"),
    ];

    for (const res of responses) assert.ok([403, 404].includes(res.statusCode), String(res.statusCode));
    assert.strictEqual(responses[1].statusCode, 404);
    assert.strictEqual(responses[3].statusCode, 404);
  });

  itInProcess("should show the page to an admin", async () => {
    const { agent } = await signInAdmin();

    const res = await agent.get("/admin/ai");

    assert.strictEqual(res.statusCode, 200);
    assert.match(res.text, /<title>AI dashboard \| Weer<\/title>/);
  });

  itInProcess("should measure the tool calls of the range, without eval traffic", async () => {
    const { agent, user } = await signInAdmin();
    await log(user.id, "create_link", { durationMs: 100 });
    await log(user.id, "create_link", {
      isError: true,
      durationMs: 300,
      hoursAgo: 3,
      result: 'The code "launch" is already taken, so nothing was created.',
    });
    await log(user.id, "create_link", {
      isError: true,
      durationMs: 200,
      hoursAgo: 2,
      result: 'The code "promo" is already taken, so nothing was created.',
    });
    await log(user.id, "list_links", { durationMs: 20 });
    await log(user.id, "list_links", { durationMs: 40 });
    await log(user.id, "delete_link", {
      isError: true,
      client: "Cursor 1.8.0",
      result: `There's no link "zz9" in this account.\nTo find an existing link, use list_links.`,
    });
    await log(user.id, "list_links", { client: "weer-evals 1.0.0" });
    await log(user.id, "create_link", { hoursAgo: 24 * 10 });

    const res = await agent.get("/admin/ai/metrics").query({ range: "7d", tz: "UTC" });

    assert.strictEqual(res.statusCode, 200);
    const { totals, timeline, tools, clients, topErrors } = res.body;
    assert.deepStrictEqual(
      { calls: totals.calls, errors: totals.errors, changes: totals.changes, users: totals.users },
      { calls: 6, errors: 3, changes: 1, users: 1 }
    );
    assert.strictEqual(totals.errorRate, 0.5);
    assert.strictEqual(totals.previousCalls, 1);
    assert.strictEqual(timeline.length, 7);
    assert.strictEqual(timeline.reduce((sum: number, bar: any) => sum + bar.calls, 0), 6);

    assert.deepStrictEqual(
      tools.map((t: any) => [t.tool, t.calls]),
      [["create_link", 3], ["list_links", 2], ["delete_link", 1]]
    );
    assert.strictEqual(tools[0].p50, 200);

    assert.deepStrictEqual(clients.map((c: any) => c.client), ["claude-code 2.1.3", "Cursor 1.8.0"]);

    assert.strictEqual(topErrors[0].message, 'The code "…" is already taken, so nothing was created.');
    assert.strictEqual(topErrors[0].count, 2);
    assert.deepStrictEqual(topErrors[0].tools, ["create_link"]);
    assert.match(topErrors[0].example.result, /"promo"/);
    assert.strictEqual(topErrors[1].message, `There's no link "…" in this account.`);

    const withEvals = await agent.get("/admin/ai/metrics").query({ range: "7d", evals: "show" });
    assert.strictEqual(withEvals.body.totals.calls, 7);
  });

  itInProcess("should refuse a range or a time zone it doesn't know", async () => {
    const { agent } = await signInAdmin();

    const badRange = await agent.get("/admin/ai/metrics").query({ range: "1y" });
    const badZone = await agent.get("/admin/ai/metrics").query({ tz: "Mars/Olympus" });

    assert.strictEqual(badRange.statusCode, 400);
    assert.strictEqual(badZone.statusCode, 400);
  });
});
