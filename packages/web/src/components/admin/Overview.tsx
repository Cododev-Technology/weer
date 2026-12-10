import React, { FC, useEffect, useState } from "react";
import axios from "axios";

import ClicksChart from "../stats/ClicksChart";
import { formatNumber, timeAgo, timeZone } from "../../lib/stats";
import lib from "../../lib";
import {
  Amount,
  Kpi,
  Link,
  LinkType,
  Loading,
  Owner,
  Range,
  TypePill,
  comparedTo,
  moneyList,
  percent,
  rangeLabel,
  shortLink,
} from "./shared";

interface OverviewData {
  interval: "hour" | "day";
  domain: string;
  totals: {
    linksEver: number;
    liveLinks: number;
    links: number;
    previousLinks: number;
    anonymousLinks: number;
    aiLinks: number;
    clicks: number;
    previousClicks: number;
    qrClicks: number;
    users: number;
    signups: number;
    previousSignups: number;
    payingUsers: number;
    revenue: Amount[];
    purchases: number;
    refunds: number;
  };
  linksTimeline: { start: string; count: number }[];
  signupsTimeline: { start: string; count: number }[];
  byType: { type: LinkType; count: number }[];
  topLinks: Link[];
  destinations: { host: string; links: number; makers: number; allowlisted: boolean }[];
  newestUsers: { id: number; name: string | null; email: string; google: boolean; links: number; credits: number; createdAt: string }[];
}

const BarList: FC<{ rows: { key: string; label: React.ReactNode; value: number }[] }> = ({ rows }) => {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <div className="admin__bar-list">
      {rows.map((row) => (
        <div key={row.key} className="admin__bar-row">
          <span>{row.label}</span>
          <span className="admin__bar-track">
            <span className="admin__bar-fill" style={{ width: `${(100 * row.value) / max}%` }} />
          </span>
          <span className="ai-dashboard__num">{formatNumber(row.value)}</span>
        </div>
      ))}
    </div>
  );
};

const Overview: FC<{ range: Range; onOpenUser: (id: number) => void }> = ({ range, onOpenUser }) => {
  const [data, setData] = useState<OverviewData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setData(null);
    axios
      .get<OverviewData>("/admin/overview", { params: { range, tz: timeZone() } })
      .then((res) => setData(res.data))
      .catch((error) => {
        setFailed(true);
        lib.handleErr(error);
      });
  }, [range]);

  if (!data) return <Loading failed={failed} />;

  const { totals, interval } = data;
  const period = rangeLabel(range).replace("last ", "");
  const signedIn = totals.links - totals.anonymousLinks;

  return (
    <>
      <div className="ai-dashboard__kpis admin__kpis--six">
        <Kpi label="Links shortened, ever" value={formatNumber(totals.linksEver)} note={`${formatNumber(totals.liveLinks)} still live`} />
        <Kpi label="Links made" value={formatNumber(totals.links)} note={comparedTo(totals.links, totals.previousLinks, period)} />
        <Kpi
          label="Clicks"
          value={formatNumber(totals.clicks)}
          note={`${comparedTo(totals.clicks, totals.previousClicks, period)} · ${percent(totals.qrClicks, totals.clicks)} by QR`}
        />
        <Kpi label="Users" value={formatNumber(totals.users)} note={`+${formatNumber(totals.signups)} signed up · ${comparedTo(totals.signups, totals.previousSignups, period)}`} />
        <Kpi
          label="Revenue"
          value={moneyList(totals.revenue, "$0.00")}
          note={`${totals.purchases} ${totals.purchases === 1 ? "purchase" : "purchases"} · ${totals.refunds} ${totals.refunds === 1 ? "refund" : "refunds"}`}
        />
        <Kpi label="Paying users" value={percent(totals.payingUsers, totals.users)} note={`${formatNumber(totals.payingUsers)} of ${formatNumber(totals.users)} ever bought`} />
      </div>

      <div className="ai-dashboard__grid">
        <section className="ai-dashboard__card">
          <h2>Links made per {interval}</h2>
          <ClicksChart
            timeline={data.linksTimeline.map((bar) => ({ start: bar.start, clicks: bar.count }))}
            interval={interval}
            title="Links made"
            unit={["link", "links"]}
            empty="No links were made in this time range."
          />
        </section>
        <section className="ai-dashboard__card">
          <h2>Signups per {interval}</h2>
          <ClicksChart
            timeline={data.signupsTimeline.map((bar) => ({ start: bar.start, clicks: bar.count }))}
            interval={interval}
            title="Signups"
            unit={["signup", "signups"]}
            empty="Nobody signed up in this time range."
          />
        </section>
      </div>

      <div className="admin__grid-3">
        <section className="ai-dashboard__card">
          <h2>Who makes links</h2>
          <p className="ai-dashboard__sub">Links made in the {rangeLabel(range)} that still exist</p>
          <BarList
            rows={[
              { key: "signed-in", label: "Signed in", value: signedIn },
              { key: "anonymous", label: "Anonymous", value: totals.anonymousLinks },
              { key: "ai", label: "Through AI", value: totals.aiLinks },
            ]}
          />
          <h2 className="admin__subheading">By type</h2>
          {data.byType.length === 0 ? (
            <p className="ai-dashboard__note">No links in this time range.</p>
          ) : (
            <BarList rows={data.byType.map((row) => ({ key: row.type, label: <TypePill type={row.type} />, value: row.count }))} />
          )}
        </section>

        <section className="ai-dashboard__card">
          <h2>Most clicked links</h2>
          <p className="ai-dashboard__sub">{rangeLabel(range)}</p>
          {data.topLinks.length === 0 && <p className="ai-dashboard__note">No clicks in this time range.</p>}
          <table className="ai-dashboard__table">
            <tbody>
              {data.topLinks.map((link) => (
                <tr key={link.id}>
                  <td>
                    <span className="admin__code">{link.path ? shortLink(data.domain, link.path) : "(no code)"}</span>
                    <span className="admin__dest">{link.realUrl}</span>
                    <Owner owner={link.owner} onOpenUser={onOpenUser} />
                  </td>
                  <td className="ai-dashboard__num">
                    <strong>{formatNumber(link.clicks)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="ai-dashboard__card">
          <h2>Top destinations</h2>
          <p className="ai-dashboard__sub">Domains of the links made in the {rangeLabel(range)}</p>
          {data.destinations.length === 0 && <p className="ai-dashboard__note">No links in this time range.</p>}
          <table className="ai-dashboard__table">
            <tbody>
              {data.destinations.map((row) => (
                <tr key={row.host}>
                  <td>
                    <strong>{row.host}</strong>{" "}
                    {row.allowlisted && (
                      <span className="admin__ok admin__small">
                        <i className="fa-solid fa-shield-halved"></i> allowlist
                      </span>
                    )}
                    <span className="admin__dest">
                      by {row.makers} {row.makers === 1 ? "maker" : "makers"}
                    </span>
                  </td>
                  <td className="ai-dashboard__num">{formatNumber(row.links)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="ai-dashboard__card">
        <h2>Newest users</h2>
        <table className="ai-dashboard__table">
          <thead>
            <tr>
              <th>User</th>
              <th>Sign-in</th>
              <th className="ai-dashboard__num">Links made</th>
              <th className="ai-dashboard__num">Credits left</th>
              <th>Joined</th>
            </tr>
          </thead>
          <tbody>
            {data.newestUsers.map((user) => (
              <tr key={user.id} className="admin__row-link" onClick={() => onOpenUser(user.id)}>
                <td>
                  <strong className="admin__name">{user.name || user.email}</strong>
                  <span className="admin__dest">{user.email}</span>
                </td>
                <td>{user.google ? <><i className="fa-brands fa-google"></i> Google</> : <><i className="fa-regular fa-envelope"></i> Email</>}</td>
                <td className="ai-dashboard__num">{formatNumber(user.links)}</td>
                <td className="ai-dashboard__num">{formatNumber(user.credits)}</td>
                <td>{timeAgo(user.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
};

export default Overview;
