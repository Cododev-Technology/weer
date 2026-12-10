import type { CpeakRequest as Request, CpeakResponse as Response } from "cpeak";
import { redis } from "./redis.js";
import keys from "../config/keys.js";

export const REDIRECT_BUCKETS = [1, 2, 3, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];

const FLUSH_EVERY = 10_000;
const KEEP_FOR = 60 * 60;

const minuteKey = (minute: number) => `weer:health:${minute}`;

let counts: Record<string, number> = {};
let timer: ReturnType<typeof setInterval> | null = null;

const count = (field: string) => {
  if (!keys.redisEnabled) return;

  counts[field] = (counts[field] ?? 0) + 1;

  if (!timer) {
    timer = setInterval(flush, FLUSH_EVERY);
    timer.unref();
  }
};

export const flush = async (): Promise<void> => {
  const fields = Object.entries(counts);
  counts = {};
  if (!fields.length) return;

  const key = minuteKey(Math.floor(Date.now() / 60_000));
  const pipeline = redis.pipeline();
  for (const [field, value] of fields) pipeline.hincrby(key, field, value);
  pipeline.expire(key, KEEP_FOR);

  try {
    await pipeline.exec();
  } catch (err: any) {
    console.error("[health] flush failed:", err.message);
  }
};

export const countCacheLookup = (found: boolean) => count(found ? "cache_hits" : "cache_misses");

export const countRedirect = (milliseconds: number) =>
  count(`ms:${REDIRECT_BUCKETS.find((bound) => milliseconds <= bound) ?? "more"}`);

export const timeRedirects =
  (handler: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    const start = performance.now();
    try {
      return await handler(req, res);
    } finally {
      countRedirect(performance.now() - start);
    }
  };

export const recentCounts = async (minutes: number) => {
  const now = Math.floor(Date.now() / 60_000);
  const hashes = await Promise.all(
    Array.from({ length: minutes }, (_, i) => redis.hgetall(minuteKey(now - i)))
  );

  const total: Record<string, number> = {};
  for (const hash of hashes) {
    for (const [field, value] of Object.entries(hash)) total[field] = (total[field] ?? 0) + Number(value);
  }

  const lookups = (total.cache_hits ?? 0) + (total.cache_misses ?? 0);
  const buckets = [...REDIRECT_BUCKETS.map(String), "more"].map((bound) => total[`ms:${bound}`] ?? 0);
  const redirects = buckets.reduce((sum, n) => sum + n, 0);

  let p95: number | null = null;
  let seen = 0;
  for (let i = 0; i < buckets.length && redirects > 0; i++) {
    seen += buckets[i];
    if (seen >= redirects * 0.95) {
      p95 = REDIRECT_BUCKETS[i] ?? null;
      break;
    }
  }

  return {
    cacheLookups: lookups,
    cacheHitRate: lookups > 0 ? (total.cache_hits ?? 0) / lookups : null,
    redirects,
    redirectP95: p95,
    redirectsOverMax: buckets[buckets.length - 1],
  };
};
