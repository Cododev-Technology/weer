import assert from "node:assert/strict";
import request from "supertest";
import { describe, it } from "mocha";
import app from "./helpers/target.js";
import { DB } from "../src/database/index.js";
import type { IApiKey } from "../src/database/types.js";
import { createUser } from "./helpers/factories/user.js";
import { hashApiKey } from "../src/lib/api-keys.js";

describe("API keys", () => {
  it("should not let anonymous visitors create a key", async () => {
    const res = await request(app)
      .post("/ai/keys")
      .send({ name: "Claude Code", scopes: ["links:read"] });

    assert.strictEqual(res.statusCode, 401);
  });

  it("should create a key, show it once and store only its hash", async () => {
    const agent = request.agent(app);
    const user = await createUser(agent);

    const res = await agent
      .post("/ai/keys")
      .send({ name: "Claude Code", scopes: ["links:read", "links:write"] });

    assert.strictEqual(res.statusCode, 201);
    assert.match(res.body.key, /^weer_[A-Za-z0-9_-]{43}$/);
    assert.strictEqual(res.body.key_prefix, res.body.key.slice(0, 12));
    assert.deepStrictEqual(res.body.scopes, ["links:read", "links:write"]);

    const row = await DB.find<IApiKey>("SELECT * FROM api_keys WHERE id = $1", [res.body.id]);
    assert.strictEqual(row!.user_id, user.id);
    assert.strictEqual(row!.key_hash, hashApiKey(res.body.key));
    assert.notStrictEqual(row!.key_hash, res.body.key);
  });

  it("should not create a key without a name or with an unknown scope", async () => {
    const agent = request.agent(app);
    await createUser(agent);

    const noName = await agent.post("/ai/keys").send({ name: " ", scopes: ["links:read"] });
    const badScope = await agent.post("/ai/keys").send({ name: "x", scopes: ["admin"] });
    const noScope = await agent.post("/ai/keys").send({ name: "x", scopes: [] });

    assert.strictEqual(noName.statusCode, 400);
    assert.strictEqual(badScope.statusCode, 400);
    assert.strictEqual(noScope.statusCode, 400);
  });

  it("should list only the user's own active keys, without the key itself", async () => {
    const alice = request.agent(app);
    const bob = request.agent(app);
    await createUser(alice, "alice@example.com");
    await createUser(bob, "bob@example.com");

    await alice.post("/ai/keys").send({ name: "Alice key", scopes: ["links:read"] });
    await bob.post("/ai/keys").send({ name: "Bob key", scopes: ["links:read"] });

    const res = await alice.get("/ai/keys");

    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.body.keys.map((k: any) => k.name), ["Alice key"]);
    assert.strictEqual(res.body.keys[0].key, undefined);
    assert.strictEqual(res.body.keys[0].key_hash, undefined);
  });

  describe("activity", () => {
    const createKeyWithLog = async (email = "user@example.com") => {
      const agent = request.agent(app);
      const user = await createUser(agent, email);
      const { body } = await agent.post("/ai/keys").send({ name: "Claude Code", scopes: ["links:read"] });

      const log = (tool: string, { isError = false, daysAgo = 0 } = {}) =>
        DB.query(
          `INSERT INTO ai_audit_log (user_id, api_key_id, tool, arguments, is_error, result, duration_ms, created_at)
           VALUES ($1, $2, $3, '{}', $4, $5, 10, NOW() - make_interval(days => $6))`,
          [user.id, body.id, tool, isError, `${tool} result\nsecond line`, daysAgo]
        );

      return { agent, id: body.id as number, log };
    };

    it("should count each key's changes, reads and errors of the last 7 days", async () => {
      const { agent, log } = await createKeyWithLog();
      await log("create_link");
      await log("delete_link");
      await log("list_links");
      await log("get_link_stats");
      await log("get_account");
      await log("delete_link", { isError: true });
      await log("create_link", { daysAgo: 8 });

      const res = await agent.get("/ai/keys");

      const [key] = res.body.keys;
      assert.deepStrictEqual(
        { changes: key.changes, reads: key.reads, errors: key.errors },
        { changes: 2, reads: 3, errors: 1 }
      );
    });

    it("should show a key's last changes and errors, newest first, but not its reads", async () => {
      const { agent, id, log } = await createKeyWithLog();
      await log("create_link", { daysAgo: 2 });
      await log("list_links", { daysAgo: 1 });
      await log("delete_link", { isError: true });

      const res = await agent.get(`/ai/keys/${id}/activity`);

      assert.strictEqual(res.statusCode, 200);
      assert.deepStrictEqual(
        res.body.activity.map((a: any) => [a.tool, a.is_error, a.summary]),
        [
          ["delete_link", true, "delete_link result"],
          ["create_link", false, "create_link result"],
        ]
      );
    });

    it("should not show the activity of someone else's key", async () => {
      const alice = await createKeyWithLog("alice@example.com");
      const bob = request.agent(app);
      await createUser(bob, "bob@example.com");

      const res = await bob.get(`/ai/keys/${alice.id}/activity`);

      assert.strictEqual(res.statusCode, 404);
    });
  });

  it("should revoke a key and hide it from the list", async () => {
    const agent = request.agent(app);
    await createUser(agent);
    const created = await agent.post("/ai/keys").send({ name: "Old", scopes: ["links:read"] });

    const res = await agent.delete(`/ai/keys/${created.body.id}`);
    const list = await agent.get("/ai/keys");

    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(list.body.keys, []);
    const row = await DB.find<IApiKey>("SELECT * FROM api_keys WHERE id = $1", [created.body.id]);
    assert.ok(row!.revoked_at);
  });

  it("should not let a user revoke someone else's key", async () => {
    const alice = request.agent(app);
    const bob = request.agent(app);
    await createUser(alice, "alice@example.com");
    await createUser(bob, "bob@example.com");
    const created = await alice.post("/ai/keys").send({ name: "Alice key", scopes: ["links:read"] });

    const res = await bob.delete(`/ai/keys/${created.body.id}`);

    assert.strictEqual(res.statusCode, 404);
    const row = await DB.find<IApiKey>("SELECT * FROM api_keys WHERE id = $1", [created.body.id]);
    assert.strictEqual(row!.revoked_at, null);
  });

  it("should allow at most 10 active keys", async () => {
    const agent = request.agent(app);
    await createUser(agent);

    for (let i = 0; i < 10; i++) {
      await agent.post("/ai/keys").send({ name: `Key ${i}`, scopes: ["links:read"] });
    }
    const res = await agent.post("/ai/keys").send({ name: "One too many", scopes: ["links:read"] });

    assert.strictEqual(res.statusCode, 400);
    assert.match(res.body.error, /up to 10 keys/);
  });
});
