import assert from "node:assert/strict";
import request from "supertest";
import { describe, it } from "mocha";
import app from "./helpers/target.js";
import { createUser } from "./helpers/factories/user.js";
import { createApiKey, mcp, callTool } from "./helpers/mcp.js";
import { DB } from "../src/database/index.js";
import type { IAiAuditLog } from "../src/database/types.js";

describe("MCP endpoint", () => {
  it("should list the tools with their annotations", async () => {
    const { key } = await createApiKey(["links:read", "links:write", "analytics:read"]);
    const res = await mcp(key, "tools/list");

    assert.strictEqual(res.statusCode, 200);
    const tools = Object.fromEntries(res.body.result.tools.map((t: any) => [t.name, t]));
    assert.deepStrictEqual(Object.keys(tools), [
      "get_account",
      "check_code_available",
      "list_links",
      "create_link",
      "get_link_stats",
      "update_link_destination",
      "change_link_type",
      "delete_link",
    ]);
    assert.strictEqual(tools.list_links.annotations.readOnlyHint, true);
    assert.strictEqual(tools.create_link.annotations.destructiveHint, true);
    assert.strictEqual(tools.delete_link.annotations.destructiveHint, true);
    for (const tool of Object.values<any>(tools)) {
      assert.ok(tool.title, tool.name);
      assert.strictEqual(tool.annotations.title, tool.title, tool.name);
    }
  });

  it("should send its instructions when a client connects", async () => {
    const { key } = await createApiKey();

    const res = await request(app)
      .post("/mcp")
      .set("Authorization", `Bearer ${key}`)
      .set("Accept", "application/json, text/event-stream")
      .send({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "test", version: "1.0" },
        },
      });

    const data = res.text.split("\n").find((line) => line.startsWith("data: "));
    const body = data ? JSON.parse(data.slice(6)) : res.body;
    assert.match(body.result.instructions, /^weer is a URL shortener\./);
    assert.match(body.result.instructions, /can't be undone/);
    assert.match(body.result.instructions, /Before deleting more than one link, list the links and ask the user to confirm/);
  });

  it("should refuse requests without an API key", async () => {
    const res = await mcp(null, "tools/list");

    assert.strictEqual(res.statusCode, 401);
    assert.match(res.headers["www-authenticate"], /^Bearer resource_metadata=/);
  });

  it("should refuse a revoked API key", async () => {
    const agent = request.agent(app);
    await createUser(agent);
    const created = await agent.post("/ai/keys").send({ name: "Old", scopes: ["links:read"] });
    await agent.delete(`/ai/keys/${created.body.id}`);

    const res = await mcp(created.body.key, "tools/list");

    assert.strictEqual(res.statusCode, 401);
  });

  it("should only list the tools the scopes of the key allow", async () => {
    const { key: analytics } = await createApiKey(["analytics:read"]);
    const { key: read } = await createApiKey(["links:read"], "reader@example.com");

    const onlyStats = await mcp(analytics, "tools/list");
    const onlyRead = await mcp(read, "tools/list");

    assert.deepStrictEqual(onlyStats.body.result.tools.map((t: any) => t.name), ["get_link_stats"]);
    assert.deepStrictEqual(onlyRead.body.result.tools.map((t: any) => t.name), [
      "get_account",
      "check_code_available",
      "list_links",
    ]);
  });
});

describe("AI audit log", () => {
  it("should save every tool call with who made it", async () => {
    const { id, key, user } = await createApiKey();

    await callTool(key, "check_code_available", { code: "launch-day" });

    const rows = await DB.findMany<IAiAuditLog>("SELECT * FROM ai_audit_log");
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].user_id, user.id);
    assert.strictEqual(rows[0].api_key_id, id);
    assert.strictEqual(rows[0].client, "test 1.0");
    assert.strictEqual(rows[0].tool, "check_code_available");
    assert.deepStrictEqual(rows[0].arguments, { code: "launch-day", kind: "custom" });
    assert.strictEqual(rows[0].is_error, false);
    assert.match(rows[0].result, /launch-day is available/);
    assert.ok(rows[0].duration_ms >= 0);
  });

  it("should save a failed tool call as an error", async () => {
    const { key } = await createApiKey();

    await callTool(key, "check_code_available", { code: "abc" });

    const rows = await DB.findMany<IAiAuditLog>("SELECT * FROM ai_audit_log");
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].is_error, true);
  });

  it("should not save a call the SDK refused before running the tool", async () => {
    const { key } = await createApiKey();

    const res = await mcp(key, "tools/call", {
      name: "check_code_available",
      arguments: { code: "x".repeat(81) },
    });

    assert.strictEqual(res.body.result.isError, true);
    const rows = await DB.findMany<IAiAuditLog>("SELECT * FROM ai_audit_log");
    assert.strictEqual(rows.length, 0);
  });

  it("should not save anything for a request without an API key", async () => {
    await mcp(null, "tools/call", { name: "check_code_available", arguments: { code: "launch-day" } });

    const rows = await DB.findMany<IAiAuditLog>("SELECT * FROM ai_audit_log");
    assert.strictEqual(rows.length, 0);
  });
});
