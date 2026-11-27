import { Cluster } from "ioredis";
import { DB, pool } from "../src/database/index.js";
import { truncateAll } from "../src/database/schema.js";
import type { IUser } from "../src/database/types.js";
import { redis } from "../src/redis/redis.js";
import keys from "../src/config/keys.js";
import { generateApiKey, SCOPES } from "../src/lib/api-keys.js";
import type { AccountState, Fixture, LinkState, SeedClicks, SeedLink } from "./types.js";

const DAY_MS = 24 * 60 * 60 * 1000;

const USER_AGENTS = {
  desktop:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  mobile:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
};

export async function resetDatabase() {
  await truncateAll(pool);

  if (keys.redisEnabled) {
    const nodes = redis instanceof Cluster ? redis.nodes("master") : [redis];
    await Promise.all(nodes.map((node) => node.flushdb()));
  }
}

async function seedClicks(urlId: number, link: SeedLink, group: SeedClicks, groupIndex: number) {
  await DB.query(
    `INSERT INTO views (url_id, user_agent, referrer, visitor_hash, link_type, via_qr, ip_address, created_at)
     SELECT $1, $2, $3, sha256(convert_to($4 || g, 'UTF8')), $5::link_type_enum, false, $6::inet,
            NOW() - ((g - 0.5) / $7) * $8 * INTERVAL '1 day'
     FROM generate_series(1, $7::int) AS g`,
    [
      urlId,
      USER_AGENTS[group.device ?? "desktop"],
      group.referrer ?? null,
      `${link.code}-${groupIndex}-`,
      link.type ?? "classic",
      group.ip ?? null,
      group.count,
      group.withinDays ?? 7,
    ]
  );
}

async function seedLink(userId: number, link: SeedLink) {
  const createdAt = link.createdAt ?? new Date(Date.now() - (link.daysAgo ?? 1) * DAY_MS);

  const url = await DB.insert<{ id: number }>("urls", {
    real_url: link.url,
    shortened_url_id: link.code,
    user_id: userId,
    link_type: link.type ?? "classic",
    created_at: createdAt,
    updated_at: createdAt,
  } as object);

  for (const [index, group] of (link.clicks ?? []).entries()) {
    await seedClicks(url.id, link, group, index);
  }
}

export async function seedAccount(fixture: Fixture = {}) {
  const user = await DB.insert<IUser>("users", {
    email: "evals@example.com",
    name: "Eval User",
    google_id: "google-evals",
    link_credits: fixture.credits ?? 25,
  } as Partial<IUser>);

  if (fixture.username) {
    await DB.insert("usernames", { user_id: user.id, username: fixture.username, active: true });
  }

  for (const [index, username] of (fixture.oldUsernames ?? []).entries()) {
    await DB.insert("usernames", {
      user_id: user.id,
      username,
      active: false,
      expires_at: new Date(Date.now() + (20 - index) * DAY_MS),
    });
  }

  for (const link of fixture.links ?? []) await seedLink(user.id, link);

  const { key, hash, prefix } = generateApiKey();
  await DB.insert("api_keys", {
    user_id: user.id,
    name: "evals",
    key_hash: hash,
    key_prefix: prefix,
    scopes: fixture.scopes ?? SCOPES,
  });

  return { userId: user.id, apiKey: key };
}

export async function snapshot(userId: number): Promise<AccountState> {
  const [user, username, links] = await Promise.all([
    DB.find<{ link_credits: number }>("SELECT link_credits FROM users WHERE id = $1", [userId]),
    DB.find<{ username: string }>(
      "SELECT username FROM usernames WHERE user_id = $1 AND active = true",
      [userId]
    ),
    DB.findMany<LinkState>(
      `SELECT urls.id, COALESCE(ultra_codes.code, urls.shortened_url_id, digit_codes.code) AS code,
              urls.link_type AS type, urls.real_url AS url
       FROM urls
       LEFT JOIN ultra_codes ON urls.id = ultra_codes.url_id AND urls.link_type = 'ultra'
       LEFT JOIN digit_codes ON urls.id = digit_codes.url_id AND urls.link_type = 'digit'
       WHERE urls.user_id = $1
       ORDER BY urls.id`,
      [userId]
    ),
  ]);

  return { credits: user?.link_credits ?? 0, username: username?.username ?? null, links };
}
