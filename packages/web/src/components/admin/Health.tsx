import React, { FC, useEffect, useState } from "react";
import axios from "axios";

import { formatNumber } from "../../lib/stats";
import lib from "../../lib";
import { Loading, Range, rangeLabel, shortDateTime } from "./shared";

interface Pool {
  type: "ultra" | "digit";
  length: number;
  inUse: number;
  taken: number;
  total: number;
  stopsAt: number;
}

interface RedisHealth {
  mode: "single" | "cluster";
  version: string | null;
  nodes: number;
  memory: number;
  streams: { count: number; withoutJanitor: number; waiting: number; waitingCapped: boolean; pending: number; behindMs: number | null };
  minutes: number;
  cacheLookups: number;
  cacheHitRate: number | null;
  redirects: number;
  redirectP95: number | null;
  redirectsOverMax: number;
}

interface HealthData {
  anonymousIps: { ip: string; links: number; destinations: number; topDestination: string | null; first: string; latest: string }[];
  pools: Pool[];
  signIns: {
    codesWaiting: number;
    codesWithWrongTries: number;
    loginsBlocked: number;
    emailsBlocked: number;
    ipsBlocked: number;
    topLogins: { email: string; attempts: number }[];
    limits: { login: number; email: number; ip: number };
  };
  database: { size: number; viewsSize: number; views: number | null; urls: number | null };
  redis: RedisHealth | { error: string } | null;
}

type Status = "good" | "warning" | "critical";

const STATUS = {
  good: { icon: "fa-solid fa-circle-check", label: "Good" },
  warning: { icon: "fa-solid fa-triangle-exclamation", label: "Warning" },
  critical: { icon: "fa-solid fa-circle-xmark", label: "Critical" },
};

const StatusLabel: FC<{ status: Status }> = ({ status }) => (
  <span className={`ai-dashboard__status ai-dashboard__status--${status}`}>
    <i className={STATUS[status].icon}></i>
    {STATUS[status].label}
  </span>
);

const bytes = (value: number) => {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return `${Number(size.toFixed(1))} ${units[unit]}`;
};

const duration = (ms: number) => (ms < 1000 ? "0 s" : ms < 120_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);

const poolStatus = (pool: Pool): Status => {
  const fill = pool.taken / (pool.total * pool.stopsAt);
  return fill >= 1 ? "critical" : fill >= 0.8 ? "warning" : "good";
};

const POOL_COLORS: Record<Status, string> = { good: "#35b46b", warning: "#fbb315", critical: "#dc3c3d" };

const Row: FC<{ label: string; value: React.ReactNode; status?: Status }> = ({ label, value, status }) => (
  <tr>
    <td>{label}</td>
    <td className="ai-dashboard__num">{value}</td>
    <td>{status && <StatusLabel status={status} />}</td>
  </tr>
);

const RedisRows: FC<{ redis: HealthData["redis"] }> = ({ redis }) => {
  if (redis === null) {
    return <Row label="Redis" value="off (REDIS=false): views go straight to the database, and there's no link cache" />;
  }
  if ("error" in redis) return <Row label="Redis" value={redis.error} status="critical" />;

  const { streams } = redis;
  const behind: Status =
    streams.withoutJanitor > 0 || streams.behindMs === null
      ? "critical"
      : streams.behindMs >= 300_000
        ? "critical"
        : streams.behindMs >= 60_000
          ? "warning"
          : "good";
  const cache: Status | undefined =
    redis.cacheHitRate === null || redis.cacheLookups < 100 ? undefined : redis.cacheHitRate < 0.8 ? "warning" : "good";
  const p95: Status | undefined =
    redis.redirectP95 === null ? undefined : redis.redirectP95 >= 200 ? "critical" : redis.redirectP95 >= 50 ? "warning" : "good";

  return (
    <>
      <Row
        label="Redis"
        value={`${redis.version ? `${redis.version} · ` : ""}${redis.mode}${redis.mode === "cluster" ? `, ${redis.nodes} masters` : ""} · ${bytes(redis.memory)} used`}
      />
      <Row
        label="Views waiting for the janitor"
        value={`${formatNumber(streams.waiting)}${streams.waitingCapped ? "+" : ""}${streams.pending ? ` · ${formatNumber(streams.pending)} being saved` : ""}`}
      />
      <Row
        label="Janitor is behind by"
        value={
          streams.withoutJanitor > 0
            ? `${streams.withoutJanitor} of ${streams.count} ${streams.count === 1 ? "stream has" : "streams have"} no janitor`
            : duration(streams.behindMs ?? 0)
        }
        status={behind}
      />
      <Row
        label={`Link cache hit rate, last ${redis.minutes} min`}
        value={redis.cacheHitRate === null ? "no lookups" : `${(redis.cacheHitRate * 100).toFixed(1)}% of ${formatNumber(redis.cacheLookups)}`}
        status={cache}
      />
      <Row
        label={`Redirect p95, last ${redis.minutes} min`}
        value={
          redis.redirectP95 === null
            ? redis.redirects
              ? "over 5 s"
              : "no redirects"
            : `≤ ${redis.redirectP95} ms of ${formatNumber(redis.redirects)}`
        }
        status={redis.redirects && redis.redirectP95 === null ? "critical" : p95}
      />
    </>
  );
};

const Health: FC<{ range: Range; onSearchLinks: (search: string) => void }> = ({ range, onSearchLinks }) => {
  const [data, setData] = useState<HealthData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setData(null);
    axios
      .get<HealthData>("/admin/health", { params: { range } })
      .then((res) => setData(res.data))
      .catch((error) => {
        setFailed(true);
        lib.handleErr(error);
      });
  }, [range]);

  if (!data) return <Loading failed={failed} />;

  const { signIns, database } = data;

  return (
    <>
      <div className="ai-dashboard__grid">
        <section className="ai-dashboard__card">
          <h2>Busiest anonymous IPs</h2>
          <p className="ai-dashboard__sub">Links made without an account in the {rangeLabel(range)} that still exist</p>
          {data.anonymousIps.length === 0 ? (
            <p className="ai-dashboard__note">No anonymous links in this time range.</p>
          ) : (
            <table className="ai-dashboard__table">
              <thead>
                <tr>
                  <th>IP</th>
                  <th className="ai-dashboard__num">Links</th>
                  <th>Top destination</th>
                  <th>First</th>
                  <th>Latest</th>
                </tr>
              </thead>
              <tbody>
                {data.anonymousIps.map((row) => (
                  <tr key={row.ip}>
                    <td>
                      <button type="button" className="button-reset admin__text-button admin__code" onClick={() => onSearchLinks(row.ip)}>
                        {row.ip}
                      </button>
                    </td>
                    <td className="ai-dashboard__num">
                      <strong>{formatNumber(row.links)}</strong>
                    </td>
                    <td>
                      {row.topDestination ?? "—"}
                      {row.destinations > 1 && <span className="admin__muted admin__small"> +{row.destinations - 1} more</span>}
                    </td>
                    <td className="admin__small">{shortDateTime(row.first)}</td>
                    <td className="admin__small">{shortDateTime(row.latest)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="ai-dashboard__card">
          <h2>Short-code pools</h2>
          <p className="ai-dashboard__sub">
            Ultra and digit codes expire and are handed out again. Digit codes of a length stop at {Math.round(
              (data.pools.find((pool) => pool.type === "digit")?.stopsAt ?? 0.7) * 100
            )}% taken, and the next length is used.
          </p>
          {data.pools.map((pool) => {
            const status = poolStatus(pool);
            return (
              <div key={`${pool.type}-${pool.length}`} className="admin__pool">
                <div className="admin__pool-head">
                  <strong>
                    {pool.type === "ultra" ? "Ultra" : "Digit"}, {pool.length} {pool.type === "ultra" ? (pool.length === 1 ? "character" : "characters") : "digits"}
                  </strong>
                  <span>
                    {formatNumber(pool.inUse)} of {formatNumber(pool.total)} in use
                    {pool.taken > pool.inUse && <span className="admin__muted"> · {formatNumber(pool.taken - pool.inUse)} expired, not freed yet</span>}
                  </span>
                </div>
                <div className="admin__meter" role="img" aria-label={`${Math.round((100 * pool.taken) / pool.total)}% taken, ${STATUS[status].label}`}>
                  <i style={{ width: `${Math.min(100, (100 * pool.taken) / pool.total)}%`, background: POOL_COLORS[status] }} />
                  {pool.stopsAt < 1 && <b style={{ left: `${pool.stopsAt * 100}%` }} />}
                </div>
              </div>
            );
          })}
        </section>
      </div>

      <div className="ai-dashboard__grid">
        <section className="ai-dashboard__card">
          <h2>Sign-ins and limits right now</h2>
          <p className="ai-dashboard__sub">The rate-limit tables only keep the current window, so these are live counts.</p>
          <table className="ai-dashboard__table">
            <tbody>
              <Row label="Email codes waiting to be used" value={formatNumber(signIns.codesWaiting)} />
              <Row label="… with wrong guesses" value={formatNumber(signIns.codesWithWrongTries)} />
              <Row
                label={`Emails locked out of login (over ${signIns.limits.login} tries in 10 min)`}
                value={formatNumber(signIns.loginsBlocked)}
                status={signIns.loginsBlocked ? "warning" : undefined}
              />
              <Row label={`Emails asking for too many codes (over ${signIns.limits.email} in 5 min)`} value={formatNumber(signIns.emailsBlocked)} />
              <Row
                label={`IPs blocked from making links (over ${signIns.limits.ip} in 10 min)`}
                value={formatNumber(signIns.ipsBlocked)}
                status={signIns.ipsBlocked ? "warning" : undefined}
              />
            </tbody>
          </table>
          {signIns.topLogins.length > 0 && (
            <>
              <h2 className="admin__subheading">Most login tries in the last 10 minutes</h2>
              <table className="ai-dashboard__table">
                <tbody>
                  {signIns.topLogins.map((row) => (
                    <tr key={row.email}>
                      <td>{row.email}</td>
                      <td className={`ai-dashboard__num${row.attempts > signIns.limits.login ? " admin__bad" : ""}`}>{row.attempts}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>

        <section className="ai-dashboard__card">
          <h2>Server health</h2>
          <p className="ai-dashboard__sub">The cache and redirect numbers come from the Node.js servers only.</p>
          <table className="ai-dashboard__table">
            <tbody>
              <Row
                label="Database"
                value={`${bytes(database.size)} · views ${bytes(database.viewsSize)}${database.views !== null ? `, about ${formatNumber(database.views)} rows` : ""}`}
              />
              <RedisRows redis={data.redis} />
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
};

export default Health;
