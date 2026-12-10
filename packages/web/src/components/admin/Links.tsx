import React, { FC, useEffect, useState } from "react";
import axios from "axios";

import { formatNumber, timeZone } from "../../lib/stats";
import lib from "../../lib";
import {
  Chips,
  Expires,
  Kpi,
  Link,
  LinkType,
  Loading,
  Owner,
  Pager,
  Sparkline,
  TypePill,
  percent,
  shortDate,
  shortLink,
  useDebounced,
} from "./shared";

type Owners = "all" | "users" | "anonymous";

interface LinksData {
  page: number;
  pageSize: number;
  total: number;
  domain: string;
  links: Link[];
}

interface Summary {
  linksEver: number;
  liveLinks: number;
  today: number;
  anonymous: number;
  ultra: { inUse: number; total: number };
  digit: { inUse: number; total: number };
}

const TYPES: { value: LinkType | "all"; label: string }[] = [
  { value: "all", label: "All types" },
  { value: "classic", label: "classic" },
  { value: "custom", label: "custom" },
  { value: "affix", label: "affix" },
  { value: "digit", label: "digit" },
  { value: "ultra", label: "ultra" },
];

const OWNERS: { value: Owners; label: string }[] = [
  { value: "all", label: "Any owner" },
  { value: "users", label: "Users" },
  { value: "anonymous", label: "Anonymous" },
];

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

const Destination: FC<{ url: string }> = ({ url }) => {
  const host = hostOf(url);
  const at = host ? url.indexOf(host) : -1;

  return (
    <span className="admin__destination" title={url}>
      {at >= 0 ? (
        <>
          <strong>{host}</strong>
          <span className="admin__muted">{url.slice(at + host.length)}</span>
        </>
      ) : (
        url
      )}
    </span>
  );
};

const Links: FC<{ initialSearch: string; onOpenUser: (id: number) => void }> = ({ initialSearch, onOpenUser }) => {
  const [search, setSearch] = useState(initialSearch);
  const [type, setType] = useState<LinkType | "all">("all");
  const [owner, setOwner] = useState<Owners>("all");
  const [unlisted, setUnlisted] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<LinksData | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);
  const query = useDebounced(search.trim());

  useEffect(() => setSearch(initialSearch), [initialSearch]);
  useEffect(() => setPage(1), [query, type, owner, unlisted]);

  useEffect(() => {
    axios
      .get<Summary>("/admin/links/summary", { params: { tz: timeZone() } })
      .then((res) => setSummary(res.data))
      .catch(lib.handleErr);
  }, []);

  const params = {
    ...(query ? { search: query } : {}),
    type,
    owner,
    ...(unlisted ? { unlisted: "true" } : {}),
    tz: timeZone(),
  };

  useEffect(() => {
    let current = true;
    axios
      .get<LinksData>("/admin/links", { params: { ...params, page } })
      .then((res) => current && setData(res.data))
      .catch((error) => {
        setFailed(true);
        lib.handleErr(error);
      });
    return () => {
      current = false;
    };
  }, [query, type, owner, unlisted, page]);

  return (
    <>
      {summary && (
        <div className="ai-dashboard__kpis admin__kpis--six">
          <Kpi label="Shortened, ever" value={formatNumber(summary.linksEver)} note="deleted links too" />
          <Kpi label="Live now" value={formatNumber(summary.liveLinks)} note="links that still exist" />
          <Kpi label="Made today" value={formatNumber(summary.today)} />
          <Kpi label="Anonymous" value={percent(summary.anonymous, summary.liveLinks)} note={`${formatNumber(summary.anonymous)} live links`} />
          <Kpi label="Ultra codes in use" value={formatNumber(summary.ultra.inUse)} note={`of ${formatNumber(summary.ultra.total)} · ${percent(summary.ultra.inUse, summary.ultra.total)}`} />
          <Kpi label="Digit codes in use" value={formatNumber(summary.digit.inUse)} note={`of ${formatNumber(summary.digit.total)}`} />
        </div>
      )}

      <div className="admin__toolbar">
        <label className="admin__search">
          <i className="fa-solid fa-magnifying-glass"></i>
          <input
            type="search"
            placeholder="Search code, destination, owner email or IP"
            aria-label="Search links"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <Chips label="Type" options={TYPES} value={type} onChange={setType} />
        <Chips label="Owner" options={OWNERS} value={owner} onChange={setOwner} />
        <button type="button" className="button-reset admin__chip" aria-pressed={unlisted} onClick={() => setUnlisted(!unlisted)}>
          <i className="fa-solid fa-shield-halved"></i> Not on the allowlist
        </button>
        <a className="admin__button" href={`/admin/export/links?${new URLSearchParams(params)}`}>
          <i className="fa-solid fa-download"></i> CSV
        </a>
      </div>

      <section className="ai-dashboard__card admin__table-card">
        {!data ? (
          <Loading failed={failed} />
        ) : (
          <>
            <div className="admin__scroll">
              <table className="ai-dashboard__table">
                <thead>
                  <tr>
                    <th>Short link</th>
                    <th>Destination</th>
                    <th>Type</th>
                    <th>Owner</th>
                    <th className="ai-dashboard__num">Clicks</th>
                    <th>Last 7 days</th>
                    <th className="ai-dashboard__num">QR</th>
                    <th>Created</th>
                    <th>Expires</th>
                  </tr>
                </thead>
                <tbody>
                  {data.links.map((link) => (
                    <tr key={link.id}>
                      <td>
                        {link.path ? (
                          <span className="admin__code">{shortLink(data.domain, link.path)}</span>
                        ) : (
                          <span className="admin__muted">(no code)</span>
                        )}
                      </td>
                      <td>
                        <Destination url={link.realUrl} />
                      </td>
                      <td>
                        <TypePill type={link.type} />
                      </td>
                      <td className="admin__small">
                        <Owner owner={link.owner} onOpenUser={onOpenUser} />
                      </td>
                      <td className="ai-dashboard__num">
                        <strong>{formatNumber(link.clicks)}</strong>
                      </td>
                      <td>{link.last7Days && <Sparkline values={link.last7Days} />}</td>
                      <td className="ai-dashboard__num admin__small">{link.clicks ? percent(link.qrClicks ?? 0, link.clicks) : "—"}</td>
                      <td className="admin__small admin__nowrap">{shortDate(link.createdAt)}</td>
                      <td className="admin__small admin__nowrap">
                        <Expires link={link} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.links.length === 0 && <p className="ai-dashboard__note">No links match.</p>}
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </section>
    </>
  );
};

export default Links;
