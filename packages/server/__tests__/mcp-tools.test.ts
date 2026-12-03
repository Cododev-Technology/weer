import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { createApiKey, mcp, callTool } from "./helpers/mcp.js";
import { DB } from "../src/database/index.js";
import type { IUrl, IUser } from "../src/database/types.js";
import keys from "../src/config/keys.js";

const DESTINATION = "https://github.com/agile8118/weer";
const ALL = ["links:read", "links:write", "analytics:read"];

const creditsOf = async (userId: number) =>
  (await DB.find<IUser>("SELECT link_credits FROM users WHERE id = $1", [userId]))!.link_credits;

describe("MCP tools", () => {
  describe("get_account", () => {
    it("should show the username and the old ones", async () => {
      const { agent, key } = await createApiKey();
      await agent.patch("/user/username").send({ username: "joe" });
      await agent.patch("/user/username").send({ username: "joey" });

      const result = await callTool(key, "get_account", {});

      assert.match(result.text, /^Email: user@example\.com\nLink credits left: 25\n/);
      assert.ok(result.text.includes(`Username: joey, so affix links are ${keys.domain}/joey/<code>`));
      assert.match(result.text, /Old usernames: joe \(expires \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\)/);
      assert.match(result.text, /switch back to an old one/);
    });

    it("should say how to pick a username when there's none", async () => {
      const { key } = await createApiKey();

      const result = await callTool(key, "get_account", {});

      assert.match(result.text, /^Email: user@example\.com\n/);
      assert.match(result.text, /no username yet[\s\S]*Choose a username/);
    });
  });

  describe("check_code_available", () => {
    it("should check an affix code under the username", async () => {
      const { key, user } = await createApiKey();
      await DB.insert("usernames", { user_id: user.id, username: "joe", active: true });

      const result = await callTool(key, "check_code_available", { code: "docs", kind: "affix" });

      assert.strictEqual(result.text, `${keys.domain}/joe/docs is available.`);
    });

    it("should say an account without a username can't have affix links", async () => {
      const { key } = await createApiKey();

      const result = await callTool(key, "check_code_available", { code: "docs", kind: "affix" });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /no username yet/);
    });
  });

  describe("list_links", () => {
    it("should list the links newest first, and search them", async () => {
      const { agent, key } = await createApiKey();
      await agent.post("/url").send({ url: DESTINATION, type: "classic" });
      await agent
        .post("/url")
        .send({ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", type: "classic" });

      const all = await callTool(key, "list_links", {});
      const youtube = await callTool(key, "list_links", { search: "youtube" });

      assert.match(all.text, /youtube[\s\S]*github[\s\S]*\n2 in total\.$/);
      assert.match(
        youtube.text,
        /^- \S+ → https:\/\/www\.youtube\.com\S* \(classic, permanent, created \d{4}-\d{2}-\d{2}\)\n1 in total\.$/
      );
    });

    it("should say how many links it left out", async () => {
      const { agent, key } = await createApiKey();
      for (let i = 0; i < 3; i++) {
        await agent.post("/url").send({ url: `${DESTINATION}/${i}`, type: "classic" });
      }

      const result = await callTool(key, "list_links", { limit: 2 });

      assert.match(result.text, /Showing 2 of 3\./);
    });

    it("should only list the links created in a date range", async () => {
      const { agent, key } = await createApiKey();
      const old = await agent.post("/url").send({ url: `${DESTINATION}/old`, type: "classic" });
      await agent.post("/url").send({ url: `${DESTINATION}/new`, type: "classic" });
      await DB.query("UPDATE urls SET created_at = '2025-03-15' WHERE id = $1", [old.body.URLId]);

      const result = await callTool(key, "list_links", {
        created_after: "2025-01-01",
        created_before: "2026-01-01",
      });

      assert.match(result.text, /\/old/);
      assert.doesNotMatch(result.text, /\/new/);
    });

    it("should show an expired digit link as expired once its code is released", async () => {
      const { agent, key } = await createApiKey();
      const { body } = await agent.post("/url").send({ url: DESTINATION, type: "digit" });
      await DB.query("DELETE FROM digit_codes WHERE url_id = $1", [body.URLId]);

      const result = await callTool(key, "list_links", {});

      assert.match(
        result.text,
        /^- An expired digit link \(its code was released\) → https:\/\/github\.com\/agile8118\/weer \(created \d{4}-\d{2}-\d{2}\)\n1 in total\.$/
      );
    });
  });

  describe("create_link", () => {
    it("should create a classic link for the user of the key", async () => {
      const { key, user } = await createApiKey(ALL);

      const result = await callTool(key, "create_link", { url: DESTINATION });

      assert.match(result.text, /^Created \S+\/[a-kmnp-z0-9]{6} → https:\/\/github\.com\/agile8118\/weer \(classic, permanent\)\.$/);
      const urls = await DB.findMany<IUrl>("SELECT user_id FROM urls");
      assert.strictEqual(urls[0].user_id, user.id);
      assert.strictEqual(await creditsOf(user.id), 24);
    });

    it("should create a custom link with 2 credits", async () => {
      const { key, user } = await createApiKey(ALL);

      const result = await callTool(key, "create_link", {
        url: DESTINATION,
        type: "custom",
        code: "launch-day",
      });

      assert.strictEqual(result.text, `Created ${keys.domain}/launch-day → ${DESTINATION} (custom, permanent).`);
      assert.strictEqual(await creditsOf(user.id), 23);
    });

    it("should not create anything or spend a credit when the code is taken", async () => {
      const { key, user } = await createApiKey(ALL);
      await callTool(key, "create_link", { url: DESTINATION, type: "custom", code: "launch-day" });

      const result = await callTool(key, "create_link", {
        url: DESTINATION,
        type: "custom",
        code: "launch-day",
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /already taken, so nothing was created/);
      const urls = await DB.findMany<IUrl>("SELECT id FROM urls");
      assert.strictEqual(urls.length, 1);
      assert.strictEqual(await creditsOf(user.id), 23);
    });

    it("should create an affix link under the username", async () => {
      const { key, user } = await createApiKey(ALL);
      await DB.insert("usernames", { user_id: user.id, username: "joe", active: true });

      const result = await callTool(key, "create_link", { url: DESTINATION, type: "affix", code: "docs" });

      assert.strictEqual(result.text, `Created ${keys.domain}/joe/docs → ${DESTINATION} (affix, permanent).`);
      assert.strictEqual(await creditsOf(user.id), 23);
    });

    it("should tell how to pick a username instead of creating an affix link without one", async () => {
      const { key, user } = await createApiKey(ALL);

      const result = await callTool(key, "create_link", { url: DESTINATION, type: "affix", code: "docs" });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /no username yet[\s\S]*Choose a username/);
      const urls = await DB.findMany<IUrl>("SELECT id FROM urls");
      assert.strictEqual(urls.length, 0);
      assert.strictEqual(await creditsOf(user.id), 25);
    });

    it("should pass weer's own error back for a bad URL", async () => {
      const { key } = await createApiKey(ALL);

      const result = await callTool(key, "create_link", { url: "not a url" });

      assert.strictEqual(result.isError, true);
      assert.strictEqual(result.text, "The URL you put is not valid.");
    });
  });

  describe("get_link_stats", () => {
    it("should find the link however it's written", async () => {
      const { agent, key } = await createApiKey(ALL);
      const { body } = await agent.post("/url").send({ url: DESTINATION, type: "classic" });
      const host = new URL(keys.domain).host;

      for (const reference of [body.code, `weer.pro/${body.code}`, `http://${host}/${body.code}`, `/${body.code}`]) {
        const result = await callTool(key, "get_link_stats", { link: reference });

        assert.strictEqual(
          result.text,
          `${keys.domain}/${body.code} had no clicks in the last 30 days.`,
          reference
        );
      }
    });

    it("should find a link when an expired digit link matches the search too", async () => {
      const { agent, key } = await createApiKey(ALL);
      const { body } = await agent.post("/url").send({ url: DESTINATION, type: "classic" });
      const digit = await agent.post("/url").send({ url: `${DESTINATION}?ref=${body.code}`, type: "digit" });
      await DB.query("DELETE FROM digit_codes WHERE url_id = $1", [digit.body.URLId]);

      const result = await callTool(key, "get_link_stats", { link: body.code });

      assert.strictEqual(result.text, `${keys.domain}/${body.code} had no clicks in the last 30 days.`);
    });

    it("should say when there's no such link", async () => {
      const { key } = await createApiKey(ALL);

      const result = await callTool(key, "get_link_stats", { link: "nope123" });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /There's no link "nope123"/);
    });
  });

  describe("update_link_destination", () => {
    it("should point a link somewhere else", async () => {
      const { agent, key } = await createApiKey(ALL);
      const { body } = await agent.post("/url").send({ url: DESTINATION, type: "classic" });

      const result = await callTool(key, "update_link_destination", {
        link: body.code,
        url: `${DESTINATION}/pulls`,
      });

      assert.strictEqual(
        result.text,
        `${keys.domain}/${body.code} now points to ${DESTINATION}/pulls (it pointed to ${DESTINATION}).`
      );
      const url = await DB.find<IUrl>("SELECT real_url FROM urls");
      assert.strictEqual(url!.real_url, `${DESTINATION}/pulls`);
    });
  });

  describe("change_link_type", () => {
    it("should turn a classic link into a custom one", async () => {
      const { agent, key } = await createApiKey(ALL);
      const { body } = await agent.post("/url").send({ url: DESTINATION, type: "classic" });

      const result = await callTool(key, "change_link_type", {
        link: body.code,
        type: "custom",
        code: "launch-day",
      });

      assert.strictEqual(
        result.text,
        `${keys.domain}/${body.code} is now ${keys.domain}/launch-day (custom, permanent). The old link doesn't work anymore.`
      );
    });

    it("should not change a link to a taken code, so the old link keeps working", async () => {
      const { agent, key } = await createApiKey(ALL);
      await callTool(key, "create_link", { url: DESTINATION, type: "custom", code: "launch-day" });
      const { body } = await agent.post("/url").send({ url: DESTINATION, type: "classic" });

      const result = await callTool(key, "change_link_type", {
        link: body.code,
        type: "custom",
        code: "launch-day",
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /already taken, so nothing was changed/);
      const url = await DB.find<IUrl>("SELECT shortened_url_id FROM urls WHERE id = $1", [body.URLId]);
      assert.strictEqual(url!.shortened_url_id, body.code);
    });

    it("should not turn a link into an affix link without a username", async () => {
      const { agent, key } = await createApiKey(ALL);
      const { body } = await agent.post("/url").send({ url: DESTINATION, type: "classic" });

      const result = await callTool(key, "change_link_type", {
        link: body.code,
        type: "affix",
        code: "docs",
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /no username yet/);
      const url = await DB.find<IUrl>(
        "SELECT link_type, shortened_url_id FROM urls WHERE id = $1",
        [body.URLId]
      );
      assert.deepStrictEqual(url, { link_type: "classic", shortened_url_id: body.code });
    });
  });

  describe("delete_link", () => {
    it("should delete a link", async () => {
      const { agent, key } = await createApiKey(ALL);
      const { body } = await agent.post("/url").send({ url: DESTINATION, type: "classic" });

      const result = await callTool(key, "delete_link", { link: `weer.pro/${body.code}` });

      assert.strictEqual(result.text, `Deleted ${keys.domain}/${body.code} (it pointed to ${DESTINATION}).`);
      const urls = await DB.findMany<IUrl>("SELECT id FROM urls");
      assert.strictEqual(urls.length, 0);
    });

    it("should not find the link of someone else", async () => {
      const alice = await createApiKey(ALL, "alice@example.com");
      const { body } = await alice.agent.post("/url").send({ url: DESTINATION, type: "classic" });
      const bob = await createApiKey(ALL, "bob@example.com");

      const result = await callTool(bob.key, "delete_link", { link: body.code });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /There's no link/);
      const urls = await DB.findMany<IUrl>("SELECT id FROM urls");
      assert.strictEqual(urls.length, 1);
    });
  });

  describe("scopes", () => {
    it("should not run a write tool with a read-only key", async () => {
      const { key } = await createApiKey(["links:read"]);

      const res = await mcp(key, "tools/call", {
        name: "create_link",
        arguments: { url: DESTINATION },
      });

      assert.ok(res.body.error || res.body.result?.isError);
      const urls = await DB.findMany<IUrl>("SELECT id FROM urls");
      assert.strictEqual(urls.length, 0);
    });
  });
});
