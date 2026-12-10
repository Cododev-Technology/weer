import { DB } from "../database/index.js";
import { tools } from "../ai/tools.js";

export const RANGES = { "24h": 1, "7d": 7, "30d": 30, "90d": 90 } as const;
export type Range = keyof typeof RANGES;

const CHANGE_TOOLS = tools.filter((tool) => !tool.readOnly).map((tool) => tool.name);

export const EVAL_CLIENT = "weer-evals%";

const kept = (alias: string) =>
  `($2::boolean IS FALSE OR ${alias}.client IS NULL OR ${alias}.client NOT LIKE '${EVAL_CLIENT}')`;

const rate = (errors: number, calls: number) => (calls > 0 ? errors / calls : 0);
const ms = (value: number | null) => (value === null ? null : Math.round(value));

export function isTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export async function aiMetrics(range: Range, hideEvals: boolean, timeZone: string) {
  const days = RANGES[range];
  const interval = range === "24h" ? "hour" : "day";
  const bars = range === "24h" ? 24 : days;
  const params = [days, hideEvals];

  const [totals, connections, timeline, byTool, byClient, topErrors] = await Promise.all([
    DB.find<{
      calls: number;
      errors: number;
      changes: number;
      users: number;
      p95: number | null;
      previous_calls: number;
      previous_users: number;
    }>(
      `SELECT COUNT(*) FILTER (WHERE current)::int AS calls,
              COUNT(*) FILTER (WHERE current AND is_error)::int AS errors,
              COUNT(*) FILTER (WHERE current AND NOT is_error AND tool = ANY($3))::int AS changes,
              COUNT(DISTINCT user_id) FILTER (WHERE current)::int AS users,
              percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE current) AS p95,
              COUNT(*) FILTER (WHERE NOT current)::int AS previous_calls,
              COUNT(DISTINCT user_id) FILTER (WHERE NOT current)::int AS previous_users
       FROM (
         SELECT log.*, log.created_at > NOW() - make_interval(days => $1) AS current
         FROM ai_audit_log log
         WHERE log.created_at > NOW() - make_interval(days => $1 * 2) AND ${kept("log")}
       ) AS log`,
      [...params, CHANGE_TOOLS]
    ),
    DB.find<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM api_keys WHERE revoked_at IS NULL AND key_hash IS NOT NULL"
    ),
    DB.findMany<{ start: string; calls: number; errors: number }>(
      `WITH series AS (
         SELECT generate_series(
           date_trunc($3, NOW() AT TIME ZONE $4) - ($5::int - 1) * ('1 ' || $3)::interval,
           date_trunc($3, NOW() AT TIME ZONE $4),
           ('1 ' || $3)::interval
         ) AS bucket
       )
       SELECT to_char(series.bucket, 'YYYY-MM-DD"T"HH24:MI') AS start,
              COUNT(log.id)::int AS calls,
              COUNT(log.id) FILTER (WHERE log.is_error)::int AS errors
       FROM series
       LEFT JOIN ai_audit_log log
         ON date_trunc($3, log.created_at AT TIME ZONE $4) = series.bucket
         AND log.created_at > NOW() - make_interval(days => $1)
         AND ${kept("log")}
       GROUP BY series.bucket
       ORDER BY series.bucket`,
      [...params, interval, timeZone, bars]
    ),
    DB.findMany<{ tool: string; calls: number; errors: number; p50: number | null; p95: number | null }>(
      `SELECT tool, COUNT(*)::int AS calls, COUNT(*) FILTER (WHERE is_error)::int AS errors,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) AS p50,
              percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95
       FROM ai_audit_log log
       WHERE log.created_at > NOW() - make_interval(days => $1) AND ${kept("log")}
       GROUP BY tool
       ORDER BY calls DESC, tool`,
      params
    ),
    DB.findMany<{ client: string; calls: number; errors: number }>(
      `SELECT COALESCE(client, 'unknown') AS client, COUNT(*)::int AS calls,
              COUNT(*) FILTER (WHERE is_error)::int AS errors
       FROM ai_audit_log log
       WHERE log.created_at > NOW() - make_interval(days => $1) AND ${kept("log")}
       GROUP BY 1
       ORDER BY calls DESC, client`,
      params
    ),
    DB.findMany<{
      message: string;
      count: number;
      tools: string[];
      last_seen: Date;
      example: { tool: string; arguments: Record<string, unknown>; result: string };
    }>(
      `SELECT regexp_replace(split_part(result, E'\\n', 1), '"[^"]*"', '"…"', 'g') AS message,
              COUNT(*)::int AS count,
              array_agg(DISTINCT tool ORDER BY tool) AS tools,
              MAX(created_at) AS last_seen,
              (array_agg(json_build_object('tool', tool, 'arguments', arguments, 'result', result)
                         ORDER BY created_at DESC))[1] AS example
       FROM ai_audit_log log
       WHERE log.created_at > NOW() - make_interval(days => $1) AND ${kept("log")} AND log.is_error
       GROUP BY 1
       ORDER BY count DESC, last_seen DESC
       LIMIT 10`,
      params
    ),
  ]);

  const calls = totals?.calls ?? 0;
  const errors = totals?.errors ?? 0;

  return {
    range,
    interval,
    totals: {
      calls,
      errors,
      errorRate: rate(errors, calls),
      changes: totals?.changes ?? 0,
      users: totals?.users ?? 0,
      p95: ms(totals?.p95 ?? null),
      previousCalls: totals?.previous_calls ?? 0,
      previousUsers: totals?.previous_users ?? 0,
      connections: connections?.count ?? 0,
    },
    timeline: timeline.map((bar) => ({ ...bar, errorRate: rate(bar.errors, bar.calls) })),
    tools: byTool.map((row) => ({
      tool: row.tool,
      calls: row.calls,
      errorRate: rate(row.errors, row.calls),
      p50: ms(row.p50),
      p95: ms(row.p95),
    })),
    clients: byClient.map((row) => ({ ...row, errorRate: rate(row.errors, row.calls) })),
    topErrors: topErrors.map((row) => ({
      message: row.message,
      count: row.count,
      tools: row.tools,
      lastSeen: row.last_seen,
      example: row.example,
    })),
  };
}
