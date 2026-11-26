import assert from "node:assert/strict";
import request from "supertest";
import { describe, it } from "mocha";
import app from "./helpers/target.js";
import { DB } from "../src/database/index.js";
import type { IUrl } from "../src/database/types.js";
import keys from "../src/config/keys.js";
import { createUser } from "./helpers/factories/user.js";

// A destination on the domain allowlist, so the server never has to ask the Web Risk API about it
const URL = "https://github.com/agile8118/weer";

describe("Listing the URLs", () => {
  it("should return nothing for a visitor without a session", async () => {
    const res = await request(app).get("/url");

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(
      res.text,
      JSON.stringify({ urls: [], total: 0, domain: keys.domain, username: null })
    );
  });

  it("should return nothing for a session that does not exist anymore", async () => {
    const agent = request.agent(app);
    await agent.get("/auth/status");
    await DB.query("DELETE FROM sessions");

    const res = await agent.get("/url");

    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.body, {
      urls: [],
      total: 0,
      domain: keys.domain,
      username: null,
    });
  });

  it("should return the links of the session, newest first", async () => {
    const agent = request.agent(app);
    await agent.get("/auth/status");

    const classic = await agent.post("/url").send({ url: URL, type: "classic" });
    const digit = await agent.post("/url").send({ url: URL + "/issues", type: "digit" });

    const res = await agent.get("/url");

    assert.strictEqual(res.statusCode, 200);

    // Digit codes come with the dates they were assigned and expire at
    const [first, second] = res.body.urls;
    assert.match(first.assigned_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.ok(Math.abs(new Date(first.assigned_at).getTime() - Date.now()) < 60_000);
    assert.ok(Math.abs(new Date(second.created_at).getTime() - Date.now()) < 60_000);

    // The values that are null in the database are left out
    assert.strictEqual(
      res.text,
      JSON.stringify({
        urls: [
          {
            id: digit.body.URLId,
            real_url: URL + "/issues",
            link_type: "digit",
            code: digit.body.code,
            assigned_at: first.assigned_at,
            expires_at: digit.body.expiresAt,
            created_at: first.created_at,
          },
          {
            id: classic.body.URLId,
            real_url: URL,
            link_type: "classic",
            code: classic.body.code,
            created_at: second.created_at,
          },
        ],
        total: 2,
        domain: keys.domain,
        username: null,
      })
    );
  });

  it("should return the links of the logged in user", async () => {
    const agent = request.agent(app);
    await createUser(agent);

    const ultra = await agent.post("/url").send({ url: URL, type: "ultra" });

    const res = await agent.get("/url");

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.urls.length, 1);
    assert.deepStrictEqual(Object.keys(res.body.urls[0]), [
      "id",
      "real_url",
      "link_type",
      "code",
      "assigned_at",
      "expires_at",
      "created_at",
    ]);
    assert.strictEqual(res.body.urls[0].code, "0");
    assert.strictEqual(res.body.urls[0].link_type, "ultra");
    assert.strictEqual(res.body.urls[0].expires_at, ultra.body.expiresAt);
  });

  it("should not return the links of someone else", async () => {
    const owner = request.agent(app);
    await owner.get("/auth/status");
    await owner.post("/url").send({ url: URL, type: "classic" });

    const user = request.agent(app);
    await createUser(user);
    await user.post("/url").send({ url: URL, type: "classic" });

    const stranger = request.agent(app);
    await stranger.get("/auth/status");
    const res = await stranger.get("/url");

    assert.deepStrictEqual(res.body, {
      urls: [],
      total: 0,
      domain: keys.domain,
      username: null,
    });
  });

  it("should give the active username of the user", async () => {
    const agent = request.agent(app);
    const user = await createUser(agent);
    await DB.insert("usernames", { user_id: user.id, username: "joe", active: true });

    const res = await agent.get("/url");

    assert.strictEqual(res.body.username, "joe");
  });

  it("should search the destinations and the codes, whatever the letter case", async () => {
    const agent = request.agent(app);
    await createUser(agent);
    await agent.post("/url").send({ url: URL, type: "classic" });
    const youtube = await agent
      .post("/url")
      .send({ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", type: "classic" });

    const byUrl = await agent.get("/url").query({ search: "YouTube" });
    const byCode = await agent.get("/url").query({ search: youtube.body.code });

    assert.deepStrictEqual(byUrl.body.urls.map((u: any) => u.id), [youtube.body.URLId]);
    assert.strictEqual(byUrl.body.total, 1);
    assert.deepStrictEqual(byCode.body.urls.map((u: any) => u.id), [youtube.body.URLId]);
  });

  it("should not treat % and _ in a search as wildcards", async () => {
    const agent = request.agent(app);
    await createUser(agent);
    await agent.post("/url").send({ url: URL, type: "classic" });

    const res = await agent.get("/url").query({ search: "%" });

    assert.deepStrictEqual(res.body.urls, []);
    assert.strictEqual(res.body.total, 0);
  });

  it("should only return the links created in a date range", async () => {
    const agent = request.agent(app);
    await createUser(agent);
    const old = await agent.post("/url").send({ url: URL, type: "classic" });
    await agent.post("/url").send({ url: URL + "/issues", type: "classic" });
    await DB.query("UPDATE urls SET created_at = '2025-03-15' WHERE id = $1", [old.body.URLId]);

    const lastYear = await agent
      .get("/url")
      .query({ since: "2025-01-01", before: "2026-01-01" });

    assert.deepStrictEqual(lastYear.body.urls.map((u: any) => u.id), [old.body.URLId]);
    assert.strictEqual(lastYear.body.total, 1);
  });

  it("should page the links and still count all of them", async () => {
    const agent = request.agent(app);
    await createUser(agent);
    for (let i = 0; i < 5; i++) {
      await agent.post("/url").send({ url: `${URL}/${i}`, type: "classic" });
    }

    const page = await agent.get("/url").query({ limit: 2, offset: 2 });

    assert.deepStrictEqual(
      page.body.urls.map((u: any) => u.real_url),
      [`${URL}/2`, `${URL}/1`]
    );
    assert.strictEqual(page.body.total, 5);
  });

  it("should refuse a query it can't use", async () => {
    const agent = request.agent(app);
    await createUser(agent);

    for (const query of [
      { limit: "0" },
      { limit: "101" },
      { limit: "abc" },
      { offset: "-1" },
      { since: "not a date" },
      { search: "x".repeat(201) },
    ]) {
      const res = await agent.get("/url").query(query);
      assert.strictEqual(res.statusCode, 400, JSON.stringify(query));
    }
  });
});

describe("Deleting a URL", () => {
  it("should delete a link of the session", async () => {
    const agent = request.agent(app);
    await agent.get("/auth/status");
    const { body } = await agent.post("/url").send({ url: URL, type: "digit" });

    const res = await agent.delete("/url/" + body.URLId);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.text, JSON.stringify({ message: "deleted" }));

    // Its digit code goes with it
    const urls = await DB.findMany<IUrl>("SELECT id FROM urls");
    const codes = await DB.query("SELECT id FROM digit_codes");
    assert.strictEqual(urls.length, 0);
    assert.strictEqual(codes.length, 0);
  });

  it("should free the ultra code of a deleted link", async () => {
    const agent = request.agent(app);
    await createUser(agent);
    const { body } = await agent.post("/url").send({ url: URL, type: "ultra" });

    const res = await agent.delete("/url/" + body.URLId);

    assert.strictEqual(res.statusCode, 200);

    const taken = await DB.query(
      "SELECT code FROM ultra_codes WHERE url_id IS NOT NULL"
    );
    assert.strictEqual(taken.length, 0);

    // The next ultra link gets the same code again
    const next = await agent.post("/url").send({ url: URL, type: "ultra" });
    assert.strictEqual(next.body.code, body.code);
  });

  it("should not delete a link of someone else", async () => {
    const owner = request.agent(app);
    await owner.get("/auth/status");
    const { body } = await owner.post("/url").send({ url: URL, type: "classic" });

    const stranger = request.agent(app);
    await stranger.get("/auth/status");
    const user = request.agent(app);
    await createUser(user);

    for (const agent of [stranger, user, request.agent(app)]) {
      const res = await agent.delete("/url/" + body.URLId);

      assert.strictEqual(res.statusCode, 403);
      assert.strictEqual(
        res.text,
        JSON.stringify({ error: "Not allowed to access." })
      );
    }

    const urls = await DB.findMany<IUrl>("SELECT id FROM urls");
    assert.strictEqual(urls.length, 1);
  });

  it("should not let an anonymous visitor delete the link of a user", async () => {
    const user = request.agent(app);
    await createUser(user);
    const { body } = await user.post("/url").send({ url: URL, type: "classic" });

    // With and without a session
    const stranger = request.agent(app);
    await stranger.get("/auth/status");

    for (const agent of [stranger, request.agent(app)]) {
      const res = await agent.delete("/url/" + body.URLId);
      assert.strictEqual(res.statusCode, 403);
    }
  });

  it("should not delete a link that does not exist", async () => {
    const agent = request.agent(app);
    await agent.get("/auth/status");

    const res = await agent.delete("/url/12345");

    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual(
      res.text,
      JSON.stringify({ error: "Not allowed to access." })
    );
  });

  it("should not accept an id that is not a number", async () => {
    const agent = request.agent(app);
    await agent.get("/auth/status");

    for (const id of ["abc", "0", "12abc", "NaN"]) {
      const res = await agent.delete("/url/" + id);

      assert.strictEqual(res.statusCode, 400, id);
      assert.strictEqual(res.text, JSON.stringify({ error: "Invalid URL ID." }));
    }
  });

  it("should not accept a number that cannot be an id", async () => {
    const agent = request.agent(app);
    await agent.get("/auth/status");

    // An id is only digits, and not more than the database can hold
    for (const id of ["12.5", "1e3", "-5", "+5", "0x10", "2147483648", "99999999999"]) {
      const res = await agent.delete("/url/" + id);

      assert.strictEqual(res.statusCode, 400, id);
      assert.strictEqual(res.text, JSON.stringify({ error: "Invalid URL ID." }));
    }

    // The biggest id there can be is fine, there just is no such link
    const res = await agent.delete("/url/2147483647");
    assert.strictEqual(res.statusCode, 403);
  });
});

describe("Updating the destination of a URL", () => {
  it("should update the destination of a link", async () => {
    const agent = request.agent(app);
    await agent.get("/auth/status");
    const { body } = await agent.post("/url").send({ url: URL, type: "classic" });

    const res = await agent
      .patch(`/url/${body.URLId}/real-url`)
      .send({ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(
      res.text,
      JSON.stringify({ realUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" })
    );

    const url = await DB.find<IUrl>(
      "SELECT real_url, shortened_url_id FROM urls WHERE id = $1",
      [body.URLId]
    );
    assert.deepStrictEqual(url, {
      real_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      shortened_url_id: body.code,
    });
  });

  it("should take one credit from a logged in user", async () => {
    const agent = request.agent(app);
    const user = await createUser(agent);
    const { body } = await agent.post("/url").send({ url: URL, type: "classic" });

    await agent.patch(`/url/${body.URLId}/real-url`).send({ url: URL + "/pulls" });

    const [{ link_credits }] = await DB.query(
      "SELECT link_credits FROM users WHERE id = $1",
      [user.id]
    );
    assert.strictEqual(link_credits, 23);
  });

  it("should not update the destination to a URL that is not valid", async () => {
    const agent = request.agent(app);
    await agent.get("/auth/status");
    const { body } = await agent.post("/url").send({ url: URL, type: "classic" });

    const missing = await agent.patch(`/url/${body.URLId}/real-url`).send({});
    assert.strictEqual(missing.statusCode, 400);
    assert.strictEqual(
      missing.text,
      JSON.stringify({ error: "Please first put your URL here." })
    );

    const invalid = await agent
      .patch(`/url/${body.URLId}/real-url`)
      .send({ url: "not a url" });
    assert.strictEqual(invalid.statusCode, 400);
    assert.strictEqual(
      invalid.text,
      JSON.stringify({ error: "The URL you put is not valid." })
    );

    const url = await DB.find<IUrl>("SELECT real_url FROM urls");
    assert.strictEqual(url!.real_url, URL);
  });

  it("should not update the destination of the link of someone else", async () => {
    const owner = request.agent(app);
    await owner.get("/auth/status");
    const { body } = await owner.post("/url").send({ url: URL, type: "classic" });

    const stranger = request.agent(app);
    await stranger.get("/auth/status");

    const res = await stranger
      .patch(`/url/${body.URLId}/real-url`)
      .send({ url: URL + "/pulls" });

    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual(
      res.text,
      JSON.stringify({ error: "Not allowed to access." })
    );

    const url = await DB.find<IUrl>("SELECT real_url FROM urls");
    assert.strictEqual(url!.real_url, URL);
  });
});
