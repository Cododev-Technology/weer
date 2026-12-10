import type { Cluster, Redis } from "ioredis";
import { CREDIT_PACKS, LINKS, type LinkType } from "@weer/common";
import DOMAIN_ALLOWLIST from "@weer/common/dist/config/domain-allowlist.json" with { type: "json" };
import { DB } from "../database/index.js";
import keys from "../config/keys.js";
import { redis } from "../redis/redis.js";
import { VIEWS_STREAM_KEYS } from "../redis/views-stream.js";
import { recentCounts } from "../redis/health.js";
import { EVAL_CLIENT, RANGES, type Range } from "./ai-metrics.js";
import { isAllowlistedDomain } from "./domain-allowlist.js";
import { EMAIL_BURST_LIMIT, IP_BURST_LIMIT, LOGIN_BURST_LIMIT } from "./rate-limit.js";

export const PAGE_SIZE = 50;
export const EXPORT_LIMIT = 10_000;

export const LINK_TYPES: LinkType[] = ["classic", "custom", "affix", "ultra", "digit"];
export const LINK_OWNERS = ["all", "users", "anonymous"] as const;
export const USER_FILTERS = ["all", "paid", "out", "username", "ai"] as const;
export const USER_SORTS = ["joined", "links", "credits", "bought"] as const;

export type LinkOwner = (typeof LINK_OWNERS)[number];
export type UserFilter = (typeof USER_FILTERS)[number];
export type UserSort = (typeof USER_SORTS)[number];

const DIGIT_STOPS_AT = 0.7;
const STREAM_GROUP = "views_consumer";
const WAITING_COUNT_LIMIT = 1000;
const HEALTH_MINUTES = 5;

const PURCHASE = "payments.paddle_id = payments.transaction_id";
const NET_AMOUNT = `CASE WHEN ${PURCHASE} THEN payments.amount ELSE -payments.amount END`;
const SEQUENCE = "COALESCE(pg_sequence_last_value(pg_get_serial_sequence('urls', 'id')::regclass), 0)::int";

const host = (column: string) =>
  `regexp_replace(regexp_replace(lower(substring(${column} from '^[^:/?#]+://([^/?#]+)')), '^.*@|:[0-9]+$', '', 'g'), '^www\\.', '')`;

const inRange = (column: string, days: string) => `${column} > NOW() - make_interval(days => ${days})`;

const likePattern = (search: string) => `%${search.replace(/[\\%_]/g, "\\$&")}%`;

const LINK_COLUMNS = `
  urls.id, urls.real_url, urls.link_type, urls.user_id, urls.created_at,
  COALESCE(ultra_codes.code, urls.shortened_url_id, digit_codes.code) AS code,
  COALESCE(ultra_codes.expires_at, digit_codes.expires_at) AS expires_at,
  usernames.username, users.email, host(urls.ip_address) AS ip`;

const LINK_JOINS = `
  LEFT JOIN ultra_codes ON urls.id = ultra_codes.url_id AND urls.link_type = 'ultra'
  LEFT JOIN digit_codes ON urls.id = digit_codes.url_id AND urls.link_type = 'digit'
  LEFT JOIN usernames ON usernames.user_id = urls.user_id AND usernames.active AND urls.link_type = 'affix'
  LEFT JOIN users ON users.id = urls.user_id`;

interface LinkRow {
  id: number;
  real_url: string;
  link_type: LinkType;
  user_id: number | null;
  created_at: Date;
  code: string | null;
  expires_at: Date | null;
  username: string | null;
  email: string | null;
  ip: string | null;
}

const toLink = (row: LinkRow) => {
  const expiring = row.link_type === "ultra" || row.link_type === "digit";
  return {
    id: row.id,
    realUrl: row.real_url,
    type: row.link_type,
    path: row.code ? (row.link_type === "affix" ? `${row.username ?? "…"}/${row.code}` : row.code) : null,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    expired: expiring && (!row.code || !row.expires_at || row.expires_at.getTime() < Date.now()),
    owner: row.user_id ? { userId: row.user_id, email: row.email } : { ip: row.ip },
  };
};

const timeline = (range: Range, timeZone: string, table: string, where = "TRUE", values: unknown[] = []) => {
  const interval = range === "24h" ? "hour" : "day";
  const bars = range === "24h" ? 24 : RANGES[range];
  const [unit, zone, count] = [values.length + 1, values.length + 2, values.length + 3].map((n) => `$${n}`);

  return DB.findMany<{ start: string; count: number }>(
    `WITH series AS (
       SELECT generate_series(
         date_trunc(${unit}, NOW() AT TIME ZONE ${zone}) - (${count}::int - 1) * ('1 ' || ${unit})::interval,
         date_trunc(${unit}, NOW() AT TIME ZONE ${zone}),
         ('1 ' || ${unit})::interval
       ) AS bucket
     ),
     counts AS (
       SELECT date_trunc(${unit}, created_at AT TIME ZONE ${zone}) AS bucket, COUNT(*)::int AS count
       FROM ${table}
       WHERE ${where} AND created_at >= (SELECT MIN(bucket) FROM series) AT TIME ZONE ${zone}
       GROUP BY 1
     )
     SELECT to_char(series.bucket, 'YYYY-MM-DD"T"HH24:MI') AS start, COALESCE(counts.count, 0)::int AS count
     FROM series
     LEFT JOIN counts USING (bucket)
     ORDER BY series.bucket`,
    [...values, interval, timeZone, bars]
  );
};

export async function overview(range: Range, timeZone: string) {
  const days = RANGES[range];

  const [links, users, clicks, revenue, byType, ai, topLinks, destinations, newest, linksTimeline, signupsTimeline] =
    await Promise.all([
      DB.find<{ ever: number; live: number; current: number; previous: number; anonymous: number }>(
        `SELECT ${SEQUENCE} AS ever,
                COUNT(*)::int AS live,
                COUNT(*) FILTER (WHERE ${inRange("created_at", "$1")})::int AS current,
                COUNT(*) FILTER (WHERE NOT ${inRange("created_at", "$1")} AND ${inRange("created_at", "$1 * 2")})::int AS previous,
                COUNT(*) FILTER (WHERE ${inRange("created_at", "$1")} AND user_id IS NULL)::int AS anonymous
         FROM urls`,
        [days]
      ),
      DB.find<{ total: number; current: number; previous: number; paying: number }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE ${inRange("created_at", "$1")})::int AS current,
                COUNT(*) FILTER (WHERE NOT ${inRange("created_at", "$1")} AND ${inRange("created_at", "$1 * 2")})::int AS previous,
                (SELECT COUNT(DISTINCT payments.user_id)::int FROM payments WHERE ${PURCHASE}) AS paying
         FROM users`,
        [days]
      ),
      DB.find<{ current: number; previous: number; qr: number }>(
        `SELECT COUNT(*) FILTER (WHERE ${inRange("created_at", "$1")})::int AS current,
                COUNT(*) FILTER (WHERE NOT ${inRange("created_at", "$1")})::int AS previous,
                COUNT(*) FILTER (WHERE ${inRange("created_at", "$1")} AND via_qr)::int AS qr
         FROM views
         WHERE ${inRange("created_at", "$1 * 2")}`,
        [days]
      ),
      DB.findMany<{ currency: string; amount: number; purchases: number; refunds: number }>(
        `SELECT payments.currency, SUM(${NET_AMOUNT})::float8 AS amount,
                COUNT(*) FILTER (WHERE ${PURCHASE})::int AS purchases,
                COUNT(*) FILTER (WHERE NOT ${PURCHASE})::int AS refunds
         FROM payments
         WHERE ${inRange("payments.created_at", "$1")}
         GROUP BY payments.currency
         ORDER BY amount DESC`,
        [days]
      ),
      DB.findMany<{ type: LinkType; count: number }>(
        `SELECT link_type AS type, COUNT(*)::int AS count
         FROM urls
         WHERE ${inRange("created_at", "$1")}
         GROUP BY 1
         ORDER BY count DESC, type`,
        [days]
      ),
      DB.find<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM ai_audit_log
         WHERE tool = 'create_link' AND NOT is_error AND ${inRange("created_at", "$1")}
           AND (client IS NULL OR client NOT LIKE $2)`,
        [days, EVAL_CLIENT]
      ),
      DB.findMany<LinkRow & { clicks: number }>(
        `SELECT top.clicks, ${LINK_COLUMNS}
         FROM (
           SELECT url_id, COUNT(*)::int AS clicks
           FROM views
           WHERE ${inRange("created_at", "$1")}
           GROUP BY url_id
           ORDER BY clicks DESC, url_id
           LIMIT 5
         ) AS top
         JOIN urls ON urls.id = top.url_id
         ${LINK_JOINS}
         ORDER BY top.clicks DESC, urls.id`,
        [days]
      ),
      DB.findMany<{ host: string; links: number; makers: number }>(
        `SELECT host, COUNT(*)::int AS links,
                COUNT(DISTINCT COALESCE('user ' || user_id, 'ip ' || host(ip_address), 'session ' || session_id))::int AS makers
         FROM (
           SELECT ${host("real_url")} AS host, user_id, ip_address, session_id
           FROM urls
           WHERE ${inRange("created_at", "$1")}
         ) AS made
         WHERE host <> ''
         GROUP BY host
         ORDER BY links DESC, host
         LIMIT 8`,
        [days]
      ),
      DB.findMany<{ id: number; name: string | null; email: string; google: boolean; links: number; credits: number; created_at: Date }>(
        `SELECT id, name, email, google_id IS NOT NULL AS google, link_count AS links, link_credits AS credits, created_at
         FROM users
         ORDER BY created_at DESC, id DESC
         LIMIT 5`
      ),
      timeline(range, timeZone, "urls"),
      timeline(range, timeZone, "users"),
    ]);

  return {
    range,
    interval: range === "24h" ? "hour" : "day",
    domain: keys.domain,
    totals: {
      linksEver: links?.ever ?? 0,
      liveLinks: links?.live ?? 0,
      links: links?.current ?? 0,
      previousLinks: links?.previous ?? 0,
      anonymousLinks: links?.anonymous ?? 0,
      aiLinks: ai?.count ?? 0,
      clicks: clicks?.current ?? 0,
      previousClicks: clicks?.previous ?? 0,
      qrClicks: clicks?.qr ?? 0,
      users: users?.total ?? 0,
      signups: users?.current ?? 0,
      previousSignups: users?.previous ?? 0,
      payingUsers: users?.paying ?? 0,
      revenue: revenue.map(({ currency, amount }) => ({ currency, amount })),
      purchases: revenue.reduce((sum, row) => sum + row.purchases, 0),
      refunds: revenue.reduce((sum, row) => sum + row.refunds, 0),
    },
    linksTimeline,
    signupsTimeline,
    byType,
    topLinks: topLinks.map((row) => ({ ...toLink(row), clicks: row.clicks })),
    destinations: destinations.map((row) => ({ ...row, allowlisted: isAllowlistedDomain(`https://${row.host}`) })),
    newestUsers: newest.map((user) => ({
      id: user.id,
      name: user.name,
      email: user.email,
      google: user.google,
      links: user.links,
      credits: user.credits,
      createdAt: user.created_at,
    })),
  };
}

const USER_FILTER_SQL: Record<UserFilter, string> = {
  all: "TRUE",
  paid: `EXISTS (SELECT 1 FROM payments WHERE payments.user_id = users.id AND ${PURCHASE})`,
  out: "users.link_credits < 1",
  username: "EXISTS (SELECT 1 FROM usernames WHERE usernames.user_id = users.id AND usernames.active)",
  ai: "EXISTS (SELECT 1 FROM api_keys WHERE api_keys.user_id = users.id AND api_keys.revoked_at IS NULL AND api_keys.key_hash IS NOT NULL)",
};

const USER_ORDER_SQL: Record<UserSort, string> = {
  joined: "users.created_at DESC, users.id DESC",
  links: "users.link_count DESC, users.id DESC",
  credits: "users.link_credits DESC, users.id DESC",
  bought: "(SELECT COALESCE(SUM(payments.credits), 0) FROM payments WHERE payments.user_id = users.id) DESC, users.id DESC",
};

interface UserListOptions {
  search?: string;
  filter: UserFilter;
  sort: UserSort;
  page: number;
  limit?: number;
}

export async function listUsers({ search, filter, sort, page, limit = PAGE_SIZE }: UserListOptions) {
  const values: unknown[] = [];
  const conditions = [USER_FILTER_SQL[filter]];

  if (search) {
    values.push(likePattern(search));
    const pattern = `$${values.length}`;
    const matches = [
      `users.email ILIKE ${pattern}`,
      `users.name ILIKE ${pattern}`,
      `EXISTS (SELECT 1 FROM usernames WHERE usernames.user_id = users.id AND usernames.username ILIKE ${pattern})`,
    ];
    if (/^\d{1,9}$/.test(search)) {
      values.push(Number(search));
      matches.push(`users.id = $${values.length}`);
    }
    conditions.push(`(${matches.join(" OR ")})`);
  }

  const where = conditions.join(" AND ");
  const order = USER_ORDER_SQL[sort];

  const [rows, count, chips] = await Promise.all([
    DB.findMany<{
      id: number;
      name: string | null;
      email: string;
      google: boolean;
      email_login: boolean;
      credits: number;
      links_made: number;
      created_at: Date;
      username: string | null;
      live_links: number;
      clicks_30d: number;
      paid: { currency: string; amount: number }[];
      credits_bought: number;
      ai_connections: number;
    }>(
      `WITH page AS (
         SELECT users.*, ROW_NUMBER() OVER (ORDER BY ${order}) AS position
         FROM users
         WHERE ${where}
         ORDER BY ${order}
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}
       ),
       live AS (
         SELECT user_id, COUNT(*)::int AS count FROM urls WHERE user_id IN (SELECT id FROM page) GROUP BY user_id
       ),
       clicks AS (
         SELECT urls.user_id, COUNT(*)::int AS count
         FROM urls
         JOIN views ON views.url_id = urls.id
         WHERE urls.user_id IN (SELECT id FROM page) AND ${inRange("views.created_at", "30")}
         GROUP BY urls.user_id
       ),
       paid AS (
         SELECT user_id,
                json_agg(json_build_object('currency', currency, 'amount', amount) ORDER BY amount DESC) AS amounts,
                SUM(credits)::int AS credits
         FROM (
           SELECT payments.user_id, payments.currency, SUM(${NET_AMOUNT})::float8 AS amount, SUM(payments.credits) AS credits
           FROM payments
           WHERE payments.user_id IN (SELECT id FROM page)
           GROUP BY payments.user_id, payments.currency
         ) AS sums
         GROUP BY user_id
       ),
       ai AS (
         SELECT user_id, COUNT(*)::int AS count
         FROM api_keys
         WHERE user_id IN (SELECT id FROM page) AND revoked_at IS NULL AND key_hash IS NOT NULL
         GROUP BY user_id
       )
       SELECT page.id, page.name, page.email, page.google_id IS NOT NULL AS google, page.password IS NOT NULL AS email_login,
              page.link_credits AS credits, page.link_count AS links_made, page.created_at,
              usernames.username,
              COALESCE(live.count, 0) AS live_links,
              COALESCE(clicks.count, 0) AS clicks_30d,
              COALESCE(paid.amounts, '[]'::json) AS paid,
              COALESCE(paid.credits, 0) AS credits_bought,
              COALESCE(ai.count, 0) AS ai_connections
       FROM page
       LEFT JOIN usernames ON usernames.user_id = page.id AND usernames.active
       LEFT JOIN live ON live.user_id = page.id
       LEFT JOIN clicks ON clicks.user_id = page.id
       LEFT JOIN paid ON paid.user_id = page.id
       LEFT JOIN ai ON ai.user_id = page.id
       ORDER BY page.position`,
      [...values, limit, (page - 1) * limit]
    ),
    DB.find<{ total: number }>(`SELECT COUNT(*)::int AS total FROM users WHERE ${where}`, values),
    DB.find<Record<UserFilter, number>>(
      `SELECT ${USER_FILTERS.map((name) => `COUNT(*) FILTER (WHERE ${USER_FILTER_SQL[name]})::int AS "${name}"`).join(", ")}
       FROM users`
    ),
  ]);

  return {
    page,
    pageSize: limit,
    total: count?.total ?? 0,
    counts: chips,
    users: rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      google: row.google,
      emailLogin: row.email_login,
      username: row.username,
      credits: row.credits,
      linksMade: row.links_made,
      liveLinks: row.live_links,
      clicks30d: row.clicks_30d,
      paid: row.paid,
      creditsBought: row.credits_bought,
      aiConnections: row.ai_connections,
      createdAt: row.created_at,
    })),
  };
}

export async function getUser(id: number, timeZone: string) {
  const [user, usernames, liveByType, clicks, payments, connections, lastAi, latest] = await Promise.all([
    DB.find<{
      id: number;
      name: string | null;
      email: string;
      google: boolean;
      email_login: boolean;
      verified: boolean | null;
      credits: number;
      links_made: number;
      created_at: Date;
      last_link_at: Date | null;
    }>(
      `SELECT id, name, email, google_id IS NOT NULL AS google, password IS NOT NULL AS email_login, verified,
              link_credits AS credits, link_count AS links_made, created_at,
              (SELECT MAX(created_at) FROM urls WHERE user_id = $1) AS last_link_at
       FROM users
       WHERE id = $1`,
      [id]
    ),
    DB.findMany<{ username: string; active: boolean; created_at: Date; expires_at: Date | null }>(
      `SELECT username, active, created_at, expires_at
       FROM usernames
       WHERE user_id = $1
       ORDER BY active DESC, created_at DESC`,
      [id]
    ),
    DB.findMany<{ type: LinkType; count: number }>(
      `SELECT link_type AS type, COUNT(*)::int AS count
       FROM urls
       WHERE user_id = $1
       GROUP BY 1
       ORDER BY count DESC, type`,
      [id]
    ),
    DB.find<{ total: number; last_30_days: number }>(
      `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE ${inRange("views.created_at", "30")})::int AS last_30_days
       FROM urls
       JOIN views ON views.url_id = urls.id
       WHERE urls.user_id = $1`,
      [id]
    ),
    DB.findMany<{
      paddle_id: string;
      credits: number;
      amount: number;
      currency: string;
      purchase: boolean;
      created_at: Date;
    }>(
      `SELECT paddle_id, credits, amount::float8 AS amount, currency, ${PURCHASE} AS purchase, created_at
       FROM payments
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC`,
      [id]
    ),
    DB.findMany<{
      name: string;
      key_prefix: string;
      oauth: boolean;
      scopes: string[];
      last_used_at: Date | null;
      created_at: Date;
    }>(
      `SELECT name, key_prefix, client_id IS NOT NULL AS oauth, scopes, last_used_at, created_at
       FROM api_keys
       WHERE user_id = $1 AND revoked_at IS NULL AND key_hash IS NOT NULL
       ORDER BY COALESCE(last_used_at, created_at) DESC`,
      [id]
    ),
    DB.find<{ client: string | null; created_at: Date }>(
      `SELECT client, created_at FROM ai_audit_log WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [id]
    ),
    listLinks({ userId: id, owner: "all", page: 1, limit: 10, timeZone }),
  ]);

  if (!user) return null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    google: user.google,
    emailLogin: user.email_login,
    verified: user.verified === true,
    credits: user.credits,
    linksMade: user.links_made,
    createdAt: user.created_at,
    lastLinkAt: user.last_link_at,
    lastAi: lastAi ? { client: lastAi.client, at: lastAi.created_at } : null,
    usernames: usernames.map((row) => ({
      username: row.username,
      active: row.active,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    })),
    liveLinks: liveByType.reduce((sum, row) => sum + row.count, 0),
    liveByType,
    clicks: { total: clicks?.total ?? 0, last30Days: clicks?.last_30_days ?? 0 },
    payments: payments.map((row) => ({
      paddleId: row.paddle_id,
      credits: row.credits,
      amount: row.amount,
      currency: row.currency,
      refund: !row.purchase,
      createdAt: row.created_at,
    })),
    connections: connections.map((row) => ({
      name: row.name,
      keyPrefix: row.key_prefix,
      oauth: row.oauth,
      scopes: row.scopes,
      lastUsedAt: row.last_used_at,
      createdAt: row.created_at,
    })),
    latestLinks: latest.links,
    domain: keys.domain,
  };
}

interface LinkListOptions {
  search?: string;
  type?: LinkType;
  owner: LinkOwner;
  unlisted?: boolean;
  userId?: number;
  page: number;
  limit?: number;
  timeZone: string;
  withDays?: boolean;
}

export async function listLinks({
  search,
  type,
  owner,
  unlisted,
  userId,
  page,
  limit = PAGE_SIZE,
  timeZone,
  withDays = true,
}: LinkListOptions) {
  const values: unknown[] = [];
  const conditions = ["TRUE"];

  if (userId) {
    values.push(userId);
    conditions.push(`urls.user_id = $${values.length}`);
  }

  if (type) {
    values.push(type);
    conditions.push(`urls.link_type = $${values.length}`);
  }

  if (owner === "users") conditions.push("urls.user_id IS NOT NULL");
  if (owner === "anonymous") conditions.push("urls.user_id IS NULL");

  if (unlisted) {
    values.push(DOMAIN_ALLOWLIST, DOMAIN_ALLOWLIST.map((domain) => `%.${domain}`));
    const urlHost = host("urls.real_url");
    conditions.push(
      `NOT (${urlHost} = ANY($${values.length - 1}::text[]) OR ${urlHost} LIKE ANY($${values.length}::text[]))`
    );
  }

  if (search) {
    values.push(likePattern(search));
    const pattern = `$${values.length}`;
    conditions.push(
      `(urls.real_url ILIKE ${pattern}
        OR COALESCE(ultra_codes.code, urls.shortened_url_id, digit_codes.code) ILIKE ${pattern}
        OR usernames.username ILIKE ${pattern}
        OR users.email ILIKE ${pattern}
        OR host(urls.ip_address) ILIKE ${pattern})`
    );
  }

  const where = conditions.join(" AND ");

  const [rows, count] = await Promise.all([
    DB.findMany<LinkRow>(
      `SELECT ${LINK_COLUMNS}
       FROM urls
       ${LINK_JOINS}
       WHERE ${where}
       ORDER BY urls.id DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, limit, (page - 1) * limit]
    ),
    DB.find<{ total: number }>(`SELECT COUNT(*)::int AS total FROM urls ${LINK_JOINS} WHERE ${where}`, values),
  ]);

  const ids = rows.map((row) => row.id);

  const [clicks, days] = await Promise.all([
    ids.length
      ? DB.findMany<{ url_id: number; clicks: number; qr: number }>(
          `SELECT url_id, COUNT(*)::int AS clicks, COUNT(*) FILTER (WHERE via_qr)::int AS qr
           FROM views
           WHERE url_id = ANY($1)
           GROUP BY url_id`,
          [ids]
        )
      : [],
    ids.length && withDays
      ? DB.findMany<{ url_id: number; days: number[] }>(
          `WITH days AS (
             SELECT generate_series(
               date_trunc('day', NOW() AT TIME ZONE $2) - interval '6 days',
               date_trunc('day', NOW() AT TIME ZONE $2),
               interval '1 day'
             ) AS day
           ),
           counts AS (
             SELECT url_id, date_trunc('day', created_at AT TIME ZONE $2) AS day, COUNT(*)::int AS count
             FROM views
             WHERE url_id = ANY($1) AND created_at >= (SELECT MIN(day) FROM days) AT TIME ZONE $2
             GROUP BY 1, 2
           )
           SELECT ids.id AS url_id, array_agg(COALESCE(counts.count, 0) ORDER BY days.day) AS days
           FROM unnest($1::int[]) AS ids(id)
           CROSS JOIN days
           LEFT JOIN counts ON counts.url_id = ids.id AND counts.day = days.day
           GROUP BY ids.id`,
          [ids, timeZone]
        )
      : [],
  ]);

  const clicksOf = new Map(clicks.map((row) => [row.url_id, row]));
  const daysOf = new Map(days.map((row) => [row.url_id, row.days]));

  return {
    page,
    pageSize: limit,
    total: count?.total ?? 0,
    domain: keys.domain,
    links: rows.map((row) => ({
      ...toLink(row),
      clicks: clicksOf.get(row.id)?.clicks ?? 0,
      qrClicks: clicksOf.get(row.id)?.qr ?? 0,
      ...(withDays ? { last7Days: daysOf.get(row.id) ?? [0, 0, 0, 0, 0, 0, 0] } : {}),
    })),
  };
}

const codePools = async () => {
  const [ultra, digit] = await Promise.all([
    DB.findMany<{ length: number; total: number; in_use: number }>(
      `SELECT length(code) AS length, COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE url_id IS NOT NULL AND expires_at > NOW())::int AS in_use
       FROM ultra_codes
       GROUP BY 1
       ORDER BY 1`
    ),
    DB.findMany<{ length: number; taken: number; in_use: number }>(
      `SELECT code_length AS length, COUNT(*)::int AS taken, COUNT(*) FILTER (WHERE expires_at > NOW())::int AS in_use
       FROM digit_codes
       GROUP BY 1`
    ),
  ]);

  const digitLengths = Array.from(
    { length: LINKS.digit.maxLength - LINKS.digit.minLength + 1 },
    (_, i) => LINKS.digit.minLength + i
  );

  return [
    ...ultra.map((row) => ({
      type: "ultra" as const,
      length: row.length,
      inUse: row.in_use,
      taken: row.in_use,
      total: row.total,
      stopsAt: 1,
    })),
    ...digitLengths.map((length) => {
      const row = digit.find((r) => r.length === length);
      return {
        type: "digit" as const,
        length,
        inUse: row?.in_use ?? 0,
        taken: row?.taken ?? 0,
        total: 10 ** length,
        stopsAt: DIGIT_STOPS_AT,
      };
    }),
  ];
};

export async function linksSummary(timeZone: string) {
  const [links, pools] = await Promise.all([
    DB.find<{ ever: number; live: number; today: number; anonymous: number }>(
      `SELECT ${SEQUENCE} AS ever,
              COUNT(*)::int AS live,
              COUNT(*) FILTER (WHERE created_at >= date_trunc('day', NOW() AT TIME ZONE $1) AT TIME ZONE $1)::int AS today,
              COUNT(*) FILTER (WHERE user_id IS NULL)::int AS anonymous
       FROM urls`,
      [timeZone]
    ),
    codePools(),
  ]);

  const sum = (type: "ultra" | "digit", field: "inUse" | "total") =>
    pools.filter((pool) => pool.type === type).reduce((total, pool) => total + pool[field], 0);

  return {
    linksEver: links?.ever ?? 0,
    liveLinks: links?.live ?? 0,
    today: links?.today ?? 0,
    anonymous: links?.anonymous ?? 0,
    ultra: { inUse: sum("ultra", "inUse"), total: sum("ultra", "total") },
    digit: { inUse: sum("digit", "inUse"), total: sum("digit", "total") },
  };
}

export async function paymentsMetrics(range: Range, timeZone: string, page: number) {
  const days = RANGES[range];

  const [byCurrency, totals, ever, everByCurrency, purchasesTimeline, packs, transactions, count] = await Promise.all([
    DB.findMany<{ currency: string; sales: number; refunded: number }>(
      `SELECT payments.currency,
              COALESCE(SUM(payments.amount) FILTER (WHERE ${PURCHASE}), 0)::float8 AS sales,
              COALESCE(SUM(payments.amount) FILTER (WHERE NOT ${PURCHASE}), 0)::float8 AS refunded
       FROM payments
       WHERE ${inRange("payments.created_at", "$1")}
       GROUP BY payments.currency
       ORDER BY sales DESC`,
      [days]
    ),
    DB.find<{ purchases: number; previous_purchases: number; refunds: number; credits: number; returning: number }>(
      `SELECT COUNT(*) FILTER (WHERE current AND ${PURCHASE})::int AS purchases,
              COUNT(*) FILTER (WHERE NOT current AND ${PURCHASE})::int AS previous_purchases,
              COUNT(*) FILTER (WHERE current AND NOT ${PURCHASE})::int AS refunds,
              COALESCE(SUM(payments.credits) FILTER (WHERE current), 0)::int AS credits,
              COUNT(*) FILTER (
                WHERE current AND ${PURCHASE} AND EXISTS (
                  SELECT 1 FROM payments earlier
                  WHERE earlier.user_id = payments.user_id
                    AND earlier.paddle_id = earlier.transaction_id
                    AND earlier.created_at < payments.created_at
                )
              )::int AS returning
       FROM (
         SELECT *, ${inRange("created_at", "$1")} AS current
         FROM payments
         WHERE ${inRange("created_at", "$1 * 2")}
       ) AS payments`,
      [days]
    ),
    DB.find<{ buyers: number; first: Date | null }>(
      `SELECT COUNT(DISTINCT payments.user_id) FILTER (WHERE ${PURCHASE})::int AS buyers, MIN(payments.created_at) AS first
       FROM payments`
    ),
    DB.findMany<{ currency: string; amount: number }>(
      `SELECT payments.currency, SUM(${NET_AMOUNT})::float8 AS amount
       FROM payments
       GROUP BY payments.currency
       ORDER BY amount DESC`
    ),
    timeline(range, timeZone, "payments", "paddle_id = transaction_id"),
    DB.findMany<{ credits: number; count: number }>(
      `SELECT payments.credits, COUNT(*)::int AS count
       FROM payments
       WHERE ${PURCHASE} AND ${inRange("payments.created_at", "$1")}
       GROUP BY payments.credits
       ORDER BY payments.credits`,
      [days]
    ),
    DB.findMany<{
      id: number;
      paddle_id: string;
      credits: number;
      amount: number;
      currency: string;
      purchase: boolean;
      pack_credits: number | null;
      created_at: Date;
      user_id: number;
      name: string | null;
      email: string;
    }>(
      `SELECT payments.id, payments.paddle_id, payments.credits, payments.amount::float8 AS amount, payments.currency,
              ${PURCHASE} AS purchase,
              (SELECT purchase.credits FROM payments purchase WHERE purchase.paddle_id = payments.transaction_id) AS pack_credits,
              payments.created_at, users.id AS user_id, users.name, users.email
       FROM payments
       JOIN users ON users.id = payments.user_id
       WHERE ${inRange("payments.created_at", "$1")}
       ORDER BY payments.created_at DESC, payments.id DESC
       LIMIT $2 OFFSET $3`,
      [days, PAGE_SIZE, (page - 1) * PAGE_SIZE]
    ),
    DB.find<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM payments WHERE ${inRange("created_at", "$1")}`,
      [days]
    ),
  ]);

  return {
    range,
    interval: range === "24h" ? "hour" : "day",
    totals: {
      revenue: byCurrency.map((row) => ({ currency: row.currency, amount: row.sales - row.refunded })),
      refunded: byCurrency.filter((row) => row.refunded > 0).map((row) => ({ currency: row.currency, amount: row.refunded })),
      purchases: totals?.purchases ?? 0,
      previousPurchases: totals?.previous_purchases ?? 0,
      returningPurchases: totals?.returning ?? 0,
      refunds: totals?.refunds ?? 0,
      credits: totals?.credits ?? 0,
      buyers: ever?.buyers ?? 0,
      firstPayment: ever?.first ?? null,
      revenueEver: everByCurrency,
    },
    purchasesTimeline,
    packs: packs.map((row) => ({
      credits: row.credits,
      price: CREDIT_PACKS.find((pack) => pack.credits === row.credits)?.price ?? null,
      count: row.count,
    })),
    page,
    pageSize: PAGE_SIZE,
    total: count?.total ?? 0,
    transactions: transactions.map((row) => ({
      id: row.id,
      paddleId: row.paddle_id,
      credits: row.credits,
      packCredits: row.pack_credits,
      amount: row.amount,
      currency: row.currency,
      refund: !row.purchase,
      createdAt: row.created_at,
      user: { id: row.user_id, name: row.name, email: row.email },
    })),
  };
}

const fields = (flat: unknown[]): Record<string, any> => {
  const object: Record<string, any> = {};
  for (let i = 0; i < flat.length; i += 2) object[String(flat[i])] = flat[i + 1];
  return object;
};

const idTime = (id: string) => Number(id.split("-")[0]);

const streamHealth = async (key: string) => {
  let stream: Record<string, any>;
  try {
    stream = fields((await redis.xinfo("STREAM", key)) as unknown[]);
  } catch {
    return { key, janitor: false, consumers: 0, pending: 0, waiting: 0, behindMs: 0 };
  }

  const groups = ((await redis.xinfo("GROUPS", key)) as unknown[][]).map(fields);
  const group = groups.find((g) => g.name === STREAM_GROUP);

  if (!group) {
    return { key, janitor: false, consumers: 0, pending: 0, waiting: Number(stream.length), behindMs: null };
  }

  const lastDelivered = String(group["last-delivered-id"]);
  const lag = group.lag === undefined || group.lag === null ? null : Number(group.lag);
  const upcoming = (await redis.xrange(key, lastDelivered, "+", "COUNT", lag === null ? WAITING_COUNT_LIMIT + 1 : 2))
    .filter(([id]) => id !== lastDelivered)
    .slice(0, lag === null ? WAITING_COUNT_LIMIT : 1);

  return {
    key,
    janitor: Number(group.consumers) > 0,
    consumers: Number(group.consumers),
    pending: Number(group.pending),
    waiting: lag ?? upcoming.length,
    waitingCapped: lag === null && upcoming.length >= WAITING_COUNT_LIMIT,
    behindMs: upcoming.length ? Math.max(0, Date.now() - idTime(upcoming[0][0])) : 0,
  };
};

const redisHealth = async () => {
  if (!keys.redisEnabled) return null;

  try {
    const nodes: (Redis | Cluster)[] = keys.redisCluster ? (redis as Cluster).nodes("master") : [redis];
    const [memory, server, streams, counters] = await Promise.all([
      Promise.all(nodes.map((node) => node.info("memory"))),
      nodes[0].info("server"),
      Promise.all(VIEWS_STREAM_KEYS.map(streamHealth)),
      recentCounts(HEALTH_MINUTES),
    ]);

    const info = (text: string, name: string) => text.match(new RegExp(`^${name}:(.*)$`, "m"))?.[1]?.trim();

    return {
      mode: keys.redisCluster ? "cluster" : "single",
      version: info(server, "redis_version") ?? null,
      nodes: nodes.length,
      memory: memory.reduce((sum, text) => sum + Number(info(text, "used_memory") ?? 0), 0),
      streams: {
        count: streams.length,
        withoutJanitor: streams.filter((stream) => !stream.janitor).length,
        waiting: streams.reduce((sum, stream) => sum + stream.waiting, 0),
        waitingCapped: streams.some((stream) => "waitingCapped" in stream && stream.waitingCapped),
        pending: streams.reduce((sum, stream) => sum + stream.pending, 0),
        behindMs: streams.some((stream) => stream.behindMs === null)
          ? null
          : Math.max(0, ...streams.map((stream) => stream.behindMs ?? 0)),
      },
      minutes: HEALTH_MINUTES,
      ...counters,
    };
  } catch (err: any) {
    return { error: err.message as string };
  }
};

export async function healthMetrics(range: Range) {
  const days = RANGES[range];

  const [ips, pools, limits, logins, database, redisInfo] = await Promise.all([
    DB.findMany<{
      ip: string;
      links: number;
      destinations: number;
      top_destination: string | null;
      first: Date;
      latest: Date;
    }>(
      `SELECT host(ip_address) AS ip, COUNT(*)::int AS links,
              COUNT(DISTINCT ${host("real_url")})::int AS destinations,
              mode() WITHIN GROUP (ORDER BY ${host("real_url")}) AS top_destination,
              MIN(created_at) AS first, MAX(created_at) AS latest
       FROM urls
       WHERE user_id IS NULL AND ip_address IS NOT NULL AND ${inRange("created_at", "$1")}
       GROUP BY ip_address
       ORDER BY links DESC, ip
       LIMIT 10`,
      [days]
    ),
    codePools(),
    DB.find<{
      codes_waiting: number;
      codes_wrong_tries: number;
      logins_blocked: number;
      emails_blocked: number;
      ips_blocked: number;
    }>(
      `SELECT (SELECT COUNT(*)::int FROM email_codes WHERE expires_at > NOW()) AS codes_waiting,
              (SELECT COUNT(*)::int FROM email_codes WHERE expires_at > NOW() AND attempts > 0) AS codes_wrong_tries,
              (SELECT COUNT(*)::int FROM login_rate_limits
               WHERE burst_count > $1 AND burst_reset_at > NOW() - interval '10 minutes') AS logins_blocked,
              (SELECT COUNT(*)::int FROM email_rate_limits
               WHERE burst_count > $2 AND burst_reset_at > NOW() - interval '5 minutes') AS emails_blocked,
              (SELECT COUNT(*)::int FROM rate_limits
               WHERE burst_count > $3 AND burst_reset_at > NOW() - interval '10 minutes') AS ips_blocked`,
      [LOGIN_BURST_LIMIT, EMAIL_BURST_LIMIT, IP_BURST_LIMIT]
    ),
    DB.findMany<{ email: string; attempts: number }>(
      `SELECT email, burst_count AS attempts
       FROM login_rate_limits
       WHERE burst_reset_at > NOW() - interval '10 minutes'
       ORDER BY burst_count DESC, email
       LIMIT 5`
    ),
    DB.find<{ size: number; views_size: number; views_estimate: number; urls_estimate: number }>(
      `SELECT pg_database_size(current_database())::float8 AS size,
              pg_total_relation_size('views')::float8 AS views_size,
              (SELECT reltuples::float8 FROM pg_class WHERE oid = 'views'::regclass) AS views_estimate,
              (SELECT reltuples::float8 FROM pg_class WHERE oid = 'urls'::regclass) AS urls_estimate`
    ),
    redisHealth(),
  ]);

  const estimate = (value: number | undefined) => (value === undefined || value < 0 ? null : Math.round(value));

  return {
    range,
    anonymousIps: ips.map((row) => ({
      ip: row.ip,
      links: row.links,
      destinations: row.destinations,
      topDestination: row.top_destination,
      first: row.first,
      latest: row.latest,
    })),
    pools,
    signIns: {
      codesWaiting: limits?.codes_waiting ?? 0,
      codesWithWrongTries: limits?.codes_wrong_tries ?? 0,
      loginsBlocked: limits?.logins_blocked ?? 0,
      emailsBlocked: limits?.emails_blocked ?? 0,
      ipsBlocked: limits?.ips_blocked ?? 0,
      topLogins: logins,
      limits: { login: LOGIN_BURST_LIMIT, email: EMAIL_BURST_LIMIT, ip: IP_BURST_LIMIT },
    },
    database: {
      size: database?.size ?? 0,
      viewsSize: database?.views_size ?? 0,
      views: estimate(database?.views_estimate),
      urls: estimate(database?.urls_estimate),
    },
    redis: redisInfo,
  };
}
