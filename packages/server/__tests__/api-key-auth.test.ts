import assert from "node:assert/strict";
import request from "supertest";
import { describe, it } from "mocha";
import app from "./helpers/target.js";
import { DB } from "../src/database/index.js";
import type { IApiKey, IUrl, IUser } from "../src/database/types.js";
import { createUser } from "./helpers/factories/user.js";

const URL = "https://github.com/agile8118/weer";

async function createApiKey(scopes: string[], email = "user@example.com") {
  const agent = request.agent(app);
  const user = await createUser(agent, email);
  const res = await agent.post("/ai/keys").send({ name: "Test", scopes });
  return { agent, user, key: res.body.key as string, id: res.body.id as number };
}

describe("Using an API key", () => {
  it("should create a link for the user of the key and spend their credit", async () => {
    const { user, key } = await createApiKey(["links:write"]);

    const res = await request(app)
      .post("/url")
      .set("Authorization", `Bearer ${key}`)
      .send({ url: URL, type: "classic" });

    assert.strictEqual(res.statusCode, 200);
    const url = await DB.find<IUrl>("SELECT * FROM urls WHERE id = $1", [res.body.URLId]);
    assert.strictEqual(url!.user_id, user.id);
    const after = await DB.find<IUser>("SELECT link_credits FROM users WHERE id = $1", [user.id]);
    assert.strictEqual(after!.link_credits, 24);
  });

  it("should refuse a key without the scope the route needs", async () => {
    const { key } = await createApiKey(["links:read"]);

    const res = await request(app)
      .post("/url")
      .set("Authorization", `Bearer ${key}`)
      .send({ url: URL, type: "classic" });

    assert.strictEqual(res.statusCode, 403);
    assert.match(res.body.error, /links:write/);
  });

  it("should read the account with links:read, but not with analytics:read alone", async () => {
    const { key } = await createApiKey(["links:read"]);
    const { key: analytics } = await createApiKey(["analytics:read"], "stats@example.com");

    const res = await request(app).get("/auth/status").set("Authorization", `Bearer ${key}`);
    const refused = await request(app)
      .get("/auth/status")
      .set("Authorization", `Bearer ${analytics}`);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.email, "user@example.com");
    assert.strictEqual(refused.statusCode, 403);
  });

  it("should refuse a key that doesn't exist", async () => {
    const res = await request(app)
      .get("/url")
      .set("Authorization", "Bearer weer_not-a-real-key");

    assert.strictEqual(res.statusCode, 401);
    assert.match(res.headers["www-authenticate"], /invalid_token/);
  });

  it("should not let a key manage keys, even next to a logged in cookie", async () => {
    const { agent, key } = await createApiKey(["links:read", "links:write", "analytics:read"]);

    const list = await agent.get("/ai/keys").set("Authorization", `Bearer ${key}`);
    const create = await agent
      .post("/ai/keys")
      .set("Authorization", `Bearer ${key}`)
      .send({ name: "Another", scopes: ["links:write"] });

    assert.strictEqual(list.statusCode, 403);
    assert.strictEqual(create.statusCode, 403);
    const keys = await DB.findMany<IApiKey>("SELECT id FROM api_keys");
    assert.strictEqual(keys.length, 1);
  });

  it("should not let a key change the link of someone else", async () => {
    const alice = request.agent(app);
    await createUser(alice, "alice@example.com");
    const link = await alice.post("/url").send({ url: URL, type: "classic" });
    const { key } = await createApiKey(["links:write"], "bob@example.com");

    const res = await request(app)
      .delete(`/url/${link.body.URLId}`)
      .set("Authorization", `Bearer ${key}`);

    assert.strictEqual(res.statusCode, 403);
    const url = await DB.find<IUrl>("SELECT id FROM urls WHERE id = $1", [link.body.URLId]);
    assert.ok(url);
  });

  it("should need analytics:read for the analytics of a link", async () => {
    const { agent, key } = await createApiKey(["links:read"]);
    const link = await agent.post("/url").send({ url: URL, type: "classic" });

    const res = await request(app)
      .get(`/url/${link.body.URLId}/analytics`)
      .set("Authorization", `Bearer ${key}`);

    assert.strictEqual(res.statusCode, 403);
    assert.match(res.body.error, /analytics:read/);
  });

  it("should save when the key was last used", async () => {
    const { key, id } = await createApiKey(["links:read"]);

    await request(app).get("/url").set("Authorization", `Bearer ${key}`);
    await new Promise((resolve) => setTimeout(resolve, 100));

    const row = await DB.find<IApiKey>("SELECT last_used_at FROM api_keys WHERE id = $1", [id]);
    assert.ok(row!.last_used_at);
  });
});
