import React, { FC, useEffect, useState } from "react";
import axios from "axios";

import { formatNumber, timeAgo, timeZone } from "../../lib/stats";
import lib from "../../lib";
import { Amount, Link, LinkType, Loading, TypePill, money, moneyList, shortDate, shortLink } from "./shared";

interface UserDetails {
  id: number;
  name: string | null;
  email: string;
  google: boolean;
  emailLogin: boolean;
  verified: boolean;
  credits: number;
  linksMade: number;
  createdAt: string;
  lastLinkAt: string | null;
  lastAi: { client: string | null; at: string } | null;
  usernames: { username: string; active: boolean; createdAt: string; expiresAt: string | null }[];
  liveLinks: number;
  liveByType: { type: LinkType; count: number }[];
  clicks: { total: number; last30Days: number };
  payments: (Amount & { paddleId: string; credits: number; refund: boolean; createdAt: string })[];
  connections: { name: string; keyPrefix: string; oauth: boolean; scopes: string[]; lastUsedAt: string | null; createdAt: string }[];
  latestLinks: Link[];
  domain: string;
}

const net = (payments: UserDetails["payments"]) => {
  const totals = new Map<string, number>();
  for (const payment of payments) {
    totals.set(payment.currency, (totals.get(payment.currency) ?? 0) + (payment.refund ? -payment.amount : payment.amount));
  }
  return Array.from(totals, ([currency, amount]) => ({ currency, amount }));
};

const UserPanel: FC<{ userId: number; onClose: () => void; onSearchLinks: (search: string) => void }> = ({
  userId,
  onClose,
  onSearchLinks,
}) => {
  const [user, setUser] = useState<UserDetails | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setUser(null);
    setFailed(false);
    axios
      .get<UserDetails>(`/admin/users/${userId}`, { params: { tz: timeZone() } })
      .then((res) => setUser(res.data))
      .catch((error) => {
        setFailed(true);
        lib.handleErr(error);
      });
  }, [userId]);

  const purchases = user?.payments.filter((payment) => !payment.refund).length ?? 0;
  const otherUsernames = user?.usernames.filter((row) => !row.active) ?? [];
  const activeUsername = user?.usernames.find((row) => row.active);

  return (
    <aside className="admin__panel" aria-label="User details">
      <button type="button" className="button-reset admin__close" aria-label="Close" onClick={onClose}>
        <i className="fa-solid fa-xmark"></i>
      </button>

      {!user ? (
        <Loading failed={failed} />
      ) : (
        <>
          <h3>{user.name || user.email}</h3>
          <p className="admin__panel-meta">
            {user.email} · user #{user.id} ·{" "}
            {[user.google && "Google", user.emailLogin && "email and password"].filter(Boolean).join(" and ") || "no sign-in"}
            {user.verified ? " · verified" : " · not verified"}
          </p>

          <div className="admin__mini">
            <div>
              <strong>{formatNumber(user.credits)}</strong>
              <span>credits left</span>
            </div>
            <div>
              <strong>{formatNumber(user.linksMade)}</strong>
              <span>links made</span>
            </div>
            <div>
              <strong>{moneyList(net(user.payments), "$0")}</strong>
              <span>
                paid, {purchases} {purchases === 1 ? "purchase" : "purchases"}
              </span>
            </div>
          </div>

          <dl className="admin__facts">
            <dt>Username</dt>
            <dd>
              {activeUsername ? <strong>{activeUsername.username}</strong> : <span className="admin__muted">none</span>}
              {otherUsernames.map((row) => (
                <span key={row.username} className="admin__muted admin__small">
                  {" "}
                  · was <s>{row.username}</s>
                  {row.expiresAt && `, free on ${shortDate(row.expiresAt)}`}
                </span>
              ))}
            </dd>
            <dt>Live links</dt>
            <dd>
              {formatNumber(user.liveLinks)}
              {user.liveByType.length > 0 && (
                <span className="admin__muted admin__small">
                  {" "}
                  ({user.liveByType.map((row) => `${row.type} ${formatNumber(row.count)}`).join(", ")})
                </span>
              )}
            </dd>
            <dt>Clicks</dt>
            <dd>
              {formatNumber(user.clicks.last30Days)} in 30 days · {formatNumber(user.clicks.total)} ever
            </dd>
            <dt>Joined</dt>
            <dd>{shortDate(user.createdAt)}</dd>
            <dt>Last link</dt>
            <dd>{user.lastLinkAt ? timeAgo(user.lastLinkAt) : <span className="admin__muted">never</span>}</dd>
            <dt>Last AI call</dt>
            <dd>
              {user.lastAi ? (
                <>
                  {timeAgo(user.lastAi.at)}
                  {user.lastAi.client && <span className="admin__muted admin__small"> · {user.lastAi.client}</span>}
                </>
              ) : (
                <span className="admin__muted">never</span>
              )}
            </dd>
          </dl>

          <h4>Payments</h4>
          {user.payments.length === 0 ? (
            <p className="ai-dashboard__note">No payments.</p>
          ) : (
            <table className="ai-dashboard__table">
              <tbody>
                {user.payments.map((payment) => (
                  <tr key={payment.paddleId}>
                    <td>{shortDate(payment.createdAt)}</td>
                    <td className={payment.refund ? "admin__bad" : ""}>
                      {payment.refund ? "Refund" : `${formatNumber(payment.credits)} credits`}
                    </td>
                    <td className={`ai-dashboard__num${payment.refund ? " admin__bad" : ""}`}>
                      {payment.refund ? "−" : ""}
                      {money(payment)}
                    </td>
                    <td className="admin__muted admin__small">{payment.paddleId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h4>Connected AI apps</h4>
          {user.connections.length === 0 ? (
            <p className="ai-dashboard__note">None.</p>
          ) : (
            <table className="ai-dashboard__table">
              <tbody>
                {user.connections.map((connection) => (
                  <tr key={connection.keyPrefix + connection.createdAt}>
                    <td>{connection.name}</td>
                    <td className="admin__muted admin__small">
                      {connection.oauth ? "OAuth" : connection.keyPrefix + "…"} · {connection.scopes.join(", ")}
                    </td>
                    <td className="admin__small">
                      {connection.lastUsedAt ? `used ${timeAgo(connection.lastUsedAt)}` : "never used"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h4>Latest links</h4>
          {user.latestLinks.length === 0 ? (
            <p className="ai-dashboard__note">No links.</p>
          ) : (
            <table className="ai-dashboard__table">
              <tbody>
                {user.latestLinks.map((link) => (
                  <tr key={link.id}>
                    <td>
                      <span className="admin__code">{link.path ? shortLink(user.domain, link.path) : "(no code)"}</span>
                      <span className="admin__dest">{link.realUrl}</span>
                    </td>
                    <td>
                      <TypePill type={link.type} />
                    </td>
                    <td className="ai-dashboard__num">{formatNumber(link.clicks)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {user.liveLinks > 0 && (
            <button type="button" className="button-reset admin__text-button admin__more" onClick={() => onSearchLinks(user.email)}>
              See all {formatNumber(user.liveLinks)} links <i className="fa-solid fa-arrow-right"></i>
            </button>
          )}
        </>
      )}
    </aside>
  );
};

export default UserPanel;
