import assert from "node:assert/strict";
import request from "supertest";
import { after, before, describe, it } from "mocha";
import app, { itInProcess } from "./helpers/target.js";
import { createUser } from "./helpers/factories/user.js";
import { createApiKey } from "./helpers/mcp.js";
import { DB } from "../src/database/index.js";
import keys from "../src/config/keys.js";
import { countCacheLookup, countRedirect, flush, recentCounts } from "../src/redis/health.js";

const ADMIN = "admin@example.com";

async function signInAdmin() {
  const agent = request.agent(app);
  const user = await createUser(agent, ADMIN);
  return { agent, user };
}

const addUser = async (email: string, fields: { name?: string; credits?: number; linkCount?: number; daysAgo?: number; password?: string } = {}) =>
  DB.find<{ id: number }>(
    `INSERT INTO users (email, name, google_id, password, link_credits, link_count, verified, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, true, NOW() - make_interval(days => $7))
     RETURNING id`,
    [
      email,
      fields.name ?? email.split("@")[0],
      fields.password ? null : `google-${email}`,
      fields.password ?? null,
      fields.credits ?? 25,
      fields.linkCount ?? 0,
      fields.daysAgo ?? 0,
    ]
  ).then((row) => row!.id);

const addSession = async () =>
  DB.find<{ id: number }>(
    `INSERT INTO sessions (session_token) VALUES (substr(md5(random()::text), 1, 32)) RETURNING id`
  ).then((row) => row!.id);

const addLink = async (
  realUrl: string,
  owner: { userId?: number; sessionId?: number },
  { type = "classic", code = Math.random().toString(36).slice(2, 8), ip = "203.0.113.4", daysAgo = 0 } = {}
) =>
  DB.find<{ id: number }>(
    `INSERT INTO urls (real_url, shortened_url_id, user_id, session_id, link_type, ip_address, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW() - make_interval(days => $7))
     RETURNING id`,
    [realUrl, type === "digit" || type === "ultra" ? null : code, owner.userId ?? null, owner.sessionId ?? null, type, ip, daysAgo]
  ).then((row) => row!.id);

const addViews = (urlId: number, count: number, { qr = false, daysAgo = 0 } = {}) =>
  DB.query(
    `INSERT INTO views (url_id, link_type, via_qr, created_at)
     SELECT $1, CASE WHEN $3 THEN NULL ELSE 'classic'::link_type_enum END, $3, NOW() - make_interval(days => $4)
     FROM generate_series(1, $2)`,
    [urlId, count, qr, daysAgo]
  );

const addPayment = (userId: number, credits: number, amount: number, { currency = "USD", refundOf = "", daysAgo = 0 } = {}) => {
  const paddleId = refundOf ? `adj_${Math.random().toString(36).slice(2)}` : `txn_${Math.random().toString(36).slice(2)}`;
  return DB.query(
    `INSERT INTO payments (paddle_id, transaction_id, user_id, credits, amount, currency, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW() - make_interval(days => $7))`,
    [paddleId, refundOf || paddleId, userId, credits, amount, currency, daysAgo]
  ).then(() => paddleId);
};

describe("The admin dashboard", () => {
  before(() => {
    keys.adminEmails.push(ADMIN);
  });

  after(() => {
    keys.adminEmails.splice(keys.adminEmails.indexOf(ADMIN), 1);
  });

  const ROUTES = [
    "/admin/overview",
    "/admin/users",
    "/admin/users/1",
    "/admin/links",
    "/admin/links/summary",
    "/admin/payments",
    "/admin/health",
    "/admin/export/users",
    "/admin/export/links",
  ];

  itInProcess("should not exist for anyone but the admins", async () => {
    const user = request.agent(app);
    await createUser(user, "someone@example.com");
    const { key } = await createApiKey(["links:read"], "keyholder@example.com");

    for (const route of ROUTES) {
      const responses = [
        await request(app).get(route),
        await user.get(route),
        await request(app).get(route).set("Authorization", `Bearer ${key}`),
      ];
      for (const res of responses) assert.ok([401, 403, 404].includes(res.statusCode), `${route}: ${res.statusCode}`);
      assert.strictEqual(responses[1].statusCode, 404, route);
    }

    assert.strictEqual((await user.get("/admin")).statusCode, 404);
  });

  itInProcess("should not let anyone take admin as a username", async () => {
    const agent = request.agent(app);
    await createUser(agent, "someone@example.com");

    const res = await agent.patch("/user/username").send({ username: "Admin" });

    assert.strictEqual(res.statusCode, 400);
  });

  itInProcess("should show the page to an admin", async () => {
    const { agent } = await signInAdmin();

    const res = await agent.get("/admin");

    assert.strictEqual(res.statusCode, 200);
    assert.match(res.text, /<title>Admin \| Weer<\/title>/);
  });

  itInProcess("should sum up the links, clicks, users and sales of the range", async () => {
    const { agent } = await signInAdmin();
    const ana = await addUser("ana@example.com", { daysAgo: 2 });
    await addUser("old@example.com", { daysAgo: 10 });
    const session = await addSession();

    const launch = await addLink("https://www.Launch.example.com/posts/1", { userId: ana }, { type: "custom", code: "launch-week" });
    await addLink("https://youtube.com/watch?v=1", { sessionId: session });
    await addLink("https://youtube.com/watch?v=2", { sessionId: session }, { ip: "198.51.100.9" });
    await addLink("https://example.com/old", { userId: ana }, { daysAgo: 10 });
    const gone = await addLink("https://example.com/gone", { userId: ana });
    await DB.query("DELETE FROM urls WHERE id = $1", [gone]);

    await addViews(launch, 3);
    await addViews(launch, 2, { qr: true });
    await addViews(launch, 4, { daysAgo: 9 });

    const txn = await addPayment(ana, 5000, 1499);
    await addPayment(ana, -5000, 1499, { refundOf: txn });
    await addPayment(ana, 200, 499, { currency: "EUR" });
    await DB.query(
      `INSERT INTO ai_audit_log (user_id, client, tool, arguments, is_error, result, duration_ms)
       VALUES ($1, 'claude-code 2.1.3', 'create_link', '{}', false, 'done', 10),
              ($1, 'weer-evals 1.0.0', 'create_link', '{}', false, 'done', 10),
              ($1, 'claude-code 2.1.3', 'create_link', '{}', true, 'taken', 10)`,
      [ana]
    );

    const res = await agent.get("/admin/overview").query({ range: "7d", tz: "UTC" });

    assert.strictEqual(res.statusCode, 200);
    const { totals, linksTimeline, signupsTimeline, byType, topLinks, destinations, newestUsers } = res.body;
    assert.strictEqual(totals.linksEver, 5);
    assert.strictEqual(totals.liveLinks, 4);
    assert.strictEqual(totals.links, 3);
    assert.strictEqual(totals.previousLinks, 1);
    assert.strictEqual(totals.anonymousLinks, 2);
    assert.strictEqual(totals.aiLinks, 1);
    assert.deepStrictEqual([totals.clicks, totals.previousClicks, totals.qrClicks], [5, 4, 2]);
    assert.deepStrictEqual([totals.users, totals.signups, totals.previousSignups, totals.payingUsers], [3, 2, 1, 1]);
    assert.deepStrictEqual(totals.revenue, [{ currency: "EUR", amount: 499 }, { currency: "USD", amount: 0 }]);
    assert.deepStrictEqual([totals.purchases, totals.refunds], [2, 1]);

    assert.strictEqual(linksTimeline.length, 7);
    assert.strictEqual(linksTimeline.at(-1).count, 3);
    assert.strictEqual(signupsTimeline.reduce((sum: number, bar: any) => sum + bar.count, 0), 2);
    assert.deepStrictEqual(byType, [{ type: "classic", count: 2 }, { type: "custom", count: 1 }]);

    assert.strictEqual(topLinks[0].path, "launch-week");
    assert.strictEqual(topLinks[0].clicks, 5);
    assert.deepStrictEqual(topLinks[0].owner, { userId: ana, email: "ana@example.com" });

    assert.deepStrictEqual(destinations[0], { host: "youtube.com", links: 2, makers: 2, allowlisted: true });
    assert.deepStrictEqual(destinations[1], { host: "launch.example.com", links: 1, makers: 1, allowlisted: false });

    assert.strictEqual(newestUsers[0].email, ADMIN);
    assert.strictEqual(newestUsers.length, 3);
  });

  itInProcess("should list the users, with what they made, paid and connected", async () => {
    const { agent } = await signInAdmin();
    const ana = await addUser("ana@example.com", { name: "Ana Silva", credits: 4212, linkCount: 30, daysAgo: 3 });
    const bob = await addUser("bob@example.com", { credits: 0, linkCount: 25, daysAgo: 2, password: "hash" });
    await addUser("cleo@example.com", { credits: 12, linkCount: 2, daysAgo: 1 });

    await DB.query("INSERT INTO usernames (username, user_id, active) VALUES ('anas', $1, true), ('ana-old', $1, false)", [ana]);
    const link = await addLink("https://example.com", { userId: ana });
    await addLink("https://example.com/2", { userId: ana });
    await addViews(link, 6);
    await addViews(link, 2, { daysAgo: 40 });
    const txn = await addPayment(ana, 5000, 1499);
    await addPayment(ana, 200, 499, { currency: "EUR" });
    await addPayment(ana, -1000, 300, { refundOf: txn });
    await DB.query(
      `INSERT INTO api_keys (user_id, name, key_hash, key_prefix, scopes)
       VALUES ($1, 'Claude', repeat('a', 64), 'wr_aaaa', '{links:read}'),
              ($1, 'Old', repeat('b', 64), 'wr_bbbb', '{links:read}')`,
      [ana]
    );
    await DB.query("UPDATE api_keys SET revoked_at = NOW() WHERE name = 'Old'");

    const res = await agent.get("/admin/users");

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.total, 4);
    assert.deepStrictEqual(res.body.counts, { all: 4, paid: 1, out: 1, username: 1, ai: 1 });
    assert.deepStrictEqual(
      res.body.users.map((user: any) => user.email),
      [ADMIN, "cleo@example.com", "bob@example.com", "ana@example.com"]
    );

    const anaRow = res.body.users[3];
    assert.deepStrictEqual(
      {
        name: anaRow.name,
        google: anaRow.google,
        username: anaRow.username,
        credits: anaRow.credits,
        linksMade: anaRow.linksMade,
        liveLinks: anaRow.liveLinks,
        clicks30d: anaRow.clicks30d,
        creditsBought: anaRow.creditsBought,
        aiConnections: anaRow.aiConnections,
      },
      { name: "Ana Silva", google: true, username: "anas", credits: 4212, linksMade: 30, liveLinks: 2, clicks30d: 6, creditsBought: 4200, aiConnections: 1 }
    );
    assert.deepStrictEqual(anaRow.paid, [{ currency: "USD", amount: 1199 }, { currency: "EUR", amount: 499 }]);
    assert.strictEqual(res.body.users[2].emailLogin, true);
    assert.strictEqual(res.body.users[2].google, false);

    const byLinks = await agent.get("/admin/users").query({ sort: "links" });
    assert.deepStrictEqual(byLinks.body.users.map((user: any) => user.id).slice(0, 2), [ana, bob]);

    const outOfCredits = await agent.get("/admin/users").query({ filter: "out" });
    assert.deepStrictEqual(outOfCredits.body.users.map((user: any) => user.id), [bob]);
    assert.strictEqual(outOfCredits.body.total, 1);

    for (const search of ["ANA@", "silva", "ana-old", String(bob)]) {
      const found = await agent.get("/admin/users").query({ search });
      assert.strictEqual(found.body.users.length, 1, search);
    }

    const secondPage = await agent.get("/admin/users").query({ page: 2 });
    assert.deepStrictEqual(secondPage.body.users, []);
    assert.strictEqual(secondPage.body.total, 4);
  });

  itInProcess("should show everything about one user", async () => {
    const { agent } = await signInAdmin();
    const ana = await addUser("ana@example.com", { linkCount: 3 });
    await DB.query(
      `INSERT INTO usernames (username, user_id, active, expires_at)
       VALUES ('anas', $1, true, NULL), ('ana-old', $1, false, NOW() + interval '20 days')`,
      [ana]
    );
    await addLink("https://example.com/a", { userId: ana }, { type: "affix", code: "podcast" });
    const classic = await addLink("https://example.com/b", { userId: ana }, { code: "b4c5d6" });
    await addViews(classic, 2);
    await addViews(classic, 1, { daysAgo: 45 });
    await addPayment(ana, 200, 499);
    await DB.query(
      `INSERT INTO api_keys (user_id, name, key_hash, key_prefix, scopes, client_id)
       VALUES ($1, 'Claude', repeat('a', 64), 'wr_aaaa', '{links:write}', 'https://claude.ai')`,
      [ana]
    );
    await DB.query(
      `INSERT INTO ai_audit_log (user_id, client, tool, arguments, is_error, result, duration_ms)
       VALUES ($1, 'claude-ai', 'create_link', '{}', false, 'done', 10)`,
      [ana]
    );

    const res = await agent.get(`/admin/users/${ana}`).query({ tz: "UTC" });

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.email, "ana@example.com");
    assert.strictEqual(res.body.liveLinks, 2);
    assert.deepStrictEqual(res.body.liveByType, [{ type: "classic", count: 1 }, { type: "affix", count: 1 }]);
    assert.deepStrictEqual(res.body.clicks, { total: 3, last30Days: 2 });
    assert.deepStrictEqual(res.body.usernames.map((u: any) => [u.username, u.active]), [["anas", true], ["ana-old", false]]);
    assert.strictEqual(res.body.payments.length, 1);
    assert.strictEqual(res.body.payments[0].refund, false);
    assert.deepStrictEqual(res.body.connections.map((c: any) => [c.name, c.oauth, c.scopes]), [["Claude", true, ["links:write"]]]);
    assert.strictEqual(res.body.lastAi.client, "claude-ai");
    assert.ok(res.body.lastLinkAt);
    assert.deepStrictEqual(res.body.latestLinks.map((link: any) => link.path), ["b4c5d6", "anas/podcast"]);

    assert.strictEqual((await agent.get("/admin/users/999999")).statusCode, 404);
    assert.strictEqual((await agent.get("/admin/users/nope")).statusCode, 404);
  });

  itInProcess("should list the links, with their owners and clicks", async () => {
    const { agent } = await signInAdmin();
    const ana = await addUser("ana@example.com");
    const session = await addSession();
    await DB.query("INSERT INTO usernames (username, user_id, active) VALUES ('anas', $1, true)", [ana]);

    const custom = await addLink("https://phish.example.net/login", { sessionId: session }, { type: "classic", code: "p2vf8n", ip: "185.220.101.44" });
    await addLink("https://youtube.com/watch?v=1", { userId: ana }, { type: "affix", code: "menu" });
    const digit = await addLink("https://forms.gle/x", { sessionId: session }, { type: "digit" });
    await DB.query(
      `INSERT INTO digit_codes (code, url_id, code_length, assigned_at, expires_at)
       VALUES ('4821', $1, 4, NOW() - interval '3 hours', NOW() - interval '1 hour')`,
      [digit]
    );
    await addViews(custom, 3);
    await addViews(custom, 1, { qr: true, daysAgo: 2 });

    const res = await agent.get("/admin/links").query({ tz: "UTC" });

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.total, 3);
    const [digitLink, affixLink, classicLink] = res.body.links;
    assert.deepStrictEqual(
      [digitLink.path, digitLink.expired, affixLink.path, affixLink.expired, classicLink.path],
      ["4821", true, "anas/menu", false, "p2vf8n"]
    );
    assert.deepStrictEqual(classicLink.owner, { ip: "185.220.101.44" });
    assert.deepStrictEqual(affixLink.owner, { userId: ana, email: "ana@example.com" });
    assert.deepStrictEqual([classicLink.clicks, classicLink.qrClicks], [4, 1]);
    assert.deepStrictEqual(classicLink.last7Days, [0, 0, 0, 0, 1, 0, 3]);

    const filters: [Record<string, string>, number[]][] = [
      [{ type: "affix" }, [affixLink.id]],
      [{ owner: "anonymous" }, [digit, custom]],
      [{ owner: "users" }, [affixLink.id]],
      [{ unlisted: "true" }, [digit, custom]],
      [{ search: "ana@example" }, [affixLink.id]],
      [{ search: "185.220" }, [custom]],
      [{ search: "4821" }, [digit]],
    ];
    for (const [query, ids] of filters) {
      const filtered = await agent.get("/admin/links").query({ tz: "UTC", ...query });
      assert.deepStrictEqual(filtered.body.links.map((link: any) => link.id), ids, JSON.stringify(query));
    }

    const summary = await agent.get("/admin/links/summary").query({ tz: "UTC" });
    assert.deepStrictEqual(
      { ...summary.body, ultra: summary.body.ultra.inUse, digit: summary.body.digit },
      { linksEver: 3, liveLinks: 3, today: 3, anonymous: 2, ultra: 0, digit: { inUse: 0, total: 111000 } }
    );
  });

  itInProcess("should sum up the sales per currency, with the refunds taken out", async () => {
    const { agent } = await signInAdmin();
    const ana = await addUser("ana@example.com");
    const bob = await addUser("bob@example.com");

    await addPayment(ana, 200, 499, { daysAgo: 20 });
    const second = await addPayment(ana, 5000, 1499);
    await addPayment(bob, 5000, 1694, { currency: "CAD" });
    await addPayment(ana, -5000, 1499, { refundOf: second });

    const res = await agent.get("/admin/payments").query({ range: "7d", tz: "UTC" });

    assert.strictEqual(res.statusCode, 200);
    const { totals, purchasesTimeline, packs, transactions, total } = res.body;
    assert.deepStrictEqual(totals.revenue, [{ currency: "CAD", amount: 1694 }, { currency: "USD", amount: 0 }]);
    assert.deepStrictEqual(totals.refunded, [{ currency: "USD", amount: 1499 }]);
    assert.deepStrictEqual(
      [totals.purchases, totals.returningPurchases, totals.refunds, totals.credits, totals.buyers],
      [2, 1, 1, 5000, 2]
    );
    assert.deepStrictEqual(totals.revenueEver, [{ currency: "CAD", amount: 1694 }, { currency: "USD", amount: 499 }]);
    assert.strictEqual(purchasesTimeline.reduce((sum: number, bar: any) => sum + bar.count, 0), 2);
    assert.deepStrictEqual(packs, [{ credits: 5000, price: "14.99", count: 2 }]);
    assert.strictEqual(total, 3);
    assert.strictEqual(transactions[0].refund, true);
    assert.strictEqual(transactions[0].packCredits, 5000);
    assert.strictEqual(transactions[0].user.email, "ana@example.com");
  });

  itInProcess("should show the busiest anonymous IPs, the code pools and the sign-in limits", async () => {
    const { agent } = await signInAdmin();
    const session = await addSession();
    for (let i = 0; i < 3; i++) await addLink(`https://bad.example.top/${i}`, { sessionId: session }, { ip: "185.220.101.44" });
    await addLink("https://docs.google.com/x", { sessionId: session }, { ip: "72.14.201.9" });

    const ultraLink = await addLink("https://example.com/u", { userId: (await addUser("u@example.com")) }, { type: "ultra" });
    await DB.query(
      "UPDATE ultra_codes SET url_id = $1, assigned_at = NOW(), expires_at = NOW() + interval '30 minutes' WHERE code = '7'",
      [ultraLink]
    );
    await DB.query(
      `INSERT INTO digit_codes (code, code_length, assigned_at, expires_at)
       VALUES ('123', 3, NOW(), NOW() + interval '1 hour'), ('456', 3, NOW() - interval '3 hours', NOW() - interval '1 hour')`
    );
    await DB.query(
      `INSERT INTO login_rate_limits (email, burst_count, burst_reset_at) VALUES ('target@example.com', 9, NOW()), ('calm@example.com', 1, NOW())`
    );
    await DB.query(`INSERT INTO email_codes (email, code, expires_at, attempts) VALUES ('new@example.com', 12345, NOW() + interval '10 minutes', 2)`);

    const res = await agent.get("/admin/health").query({ range: "24h" });

    assert.strictEqual(res.statusCode, 200);
    const { anonymousIps, pools, signIns, database, redis } = res.body;
    assert.deepStrictEqual(
      anonymousIps.map((row: any) => [row.ip, row.links, row.destinations, row.topDestination]),
      [["185.220.101.44", 3, 1, "bad.example.top"], ["72.14.201.9", 1, 1, "docs.google.com"]]
    );
    assert.deepStrictEqual(
      pools.map((pool: any) => [pool.type, pool.length, pool.inUse, pool.taken, pool.total]),
      [["ultra", 1, 1, 1, 34], ["ultra", 2, 0, 0, 1156], ["digit", 3, 1, 2, 1000], ["digit", 4, 0, 0, 10000], ["digit", 5, 0, 0, 100000]]
    );
    assert.deepStrictEqual(
      [signIns.codesWaiting, signIns.codesWithWrongTries, signIns.loginsBlocked, signIns.emailsBlocked, signIns.ipsBlocked],
      [1, 1, 1, 0, 0]
    );
    assert.deepStrictEqual(signIns.topLogins[0], { email: "target@example.com", attempts: 9 });
    assert.ok(database.size > 0);
    if (!keys.redisEnabled) assert.strictEqual(redis, null);
  });

  itInProcess("should export the users and the links as CSV files", async () => {
    const { agent } = await signInAdmin();
    const ana = await addUser("ana@example.com", { name: "=Ana, the first" });
    await addLink("https://example.com/a", { userId: ana }, { code: "abc123" });

    const users = await agent.get("/admin/export/users").query({ filter: "all" });
    const links = await agent.get("/admin/export/links").query({ tz: "UTC" });

    assert.strictEqual(users.statusCode, 200);
    assert.match(users.headers["content-type"], /^text\/csv/);
    assert.match(users.headers["content-disposition"], /weer-users\.csv/);
    const userLines = users.text.trim().split("\r\n");
    assert.strictEqual(userLines.length, 3);
    assert.match(userLines[0], /^id,name,email,sign_in/);
    assert.match(users.text, /"'=Ana, the first",ana@example\.com,google/);

    const linkLines = links.text.trim().split("\r\n");
    assert.strictEqual(linkLines.length, 2);
    assert.match(linkLines[1], new RegExp(`${keys.domain}/abc123,https://example\\.com/a,classic,ana@example\\.com,0,0`));
  });

  itInProcess("should refuse options it doesn't know", async () => {
    const { agent } = await signInAdmin();

    const responses = await Promise.all([
      agent.get("/admin/overview").query({ range: "1y" }),
      agent.get("/admin/overview").query({ tz: "Mars/Olympus" }),
      agent.get("/admin/users").query({ filter: "rich" }),
      agent.get("/admin/users").query({ sort: "name" }),
      agent.get("/admin/users").query({ page: "0" }),
      agent.get("/admin/links").query({ type: "qr" }),
      agent.get("/admin/links").query({ owner: "ai" }),
      agent.get("/admin/payments").query({ page: "1.5" }),
    ]);

    responses.forEach((res, i) => assert.strictEqual(res.statusCode, 400, String(i)));
  });

  (keys.redisEnabled ? itInProcess : it.skip)("should count the cache lookups and time the redirects", async () => {
    countCacheLookup(true);
    countCacheLookup(true);
    countCacheLookup(false);
    for (let i = 0; i < 19; i++) countRedirect(4);
    countRedirect(180);
    await flush();

    const counts = await recentCounts(5);

    assert.strictEqual(counts.cacheLookups, 3);
    assert.strictEqual(counts.cacheHitRate, 2 / 3);
    assert.strictEqual(counts.redirects, 20);
    assert.strictEqual(counts.redirectP95, 5);
  });
});
