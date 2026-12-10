import React, { FC, useEffect, useState } from "react";
import axios from "axios";

import ClicksChart from "../stats/ClicksChart";
import { formatDateTime, formatNumber, timeZone } from "../../lib/stats";
import lib from "../../lib";
import { Amount, Kpi, Loading, Pager, Range, comparedTo, money, moneyList, rangeLabel, shortDate } from "./shared";

interface PaymentsData {
  interval: "hour" | "day";
  totals: {
    revenue: Amount[];
    refunded: Amount[];
    purchases: number;
    previousPurchases: number;
    returningPurchases: number;
    refunds: number;
    credits: number;
    buyers: number;
    firstPayment: string | null;
    revenueEver: Amount[];
  };
  purchasesTimeline: { start: string; count: number }[];
  packs: { credits: number; price: string | null; count: number }[];
  page: number;
  pageSize: number;
  total: number;
  transactions: (Amount & {
    id: number;
    paddleId: string;
    credits: number;
    packCredits: number | null;
    refund: boolean;
    createdAt: string;
    user: { id: number; name: string | null; email: string };
  })[];
}

const Payments: FC<{ range: Range; onOpenUser: (id: number) => void }> = ({ range, onOpenUser }) => {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PaymentsData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => setPage(1), [range]);

  useEffect(() => {
    axios
      .get<PaymentsData>("/admin/payments", { params: { range, tz: timeZone(), page } })
      .then((res) => setData(res.data))
      .catch((error) => {
        setFailed(true);
        lib.handleErr(error);
      });
  }, [range, page]);

  if (!data) return <Loading failed={failed} />;

  const { totals } = data;
  const period = rangeLabel(range).replace("last ", "");
  const maxPack = Math.max(1, ...data.packs.map((pack) => pack.count));

  return (
    <>
      <div className="ai-dashboard__kpis">
        <Kpi label="Revenue" value={moneyList(totals.revenue, "$0.00")} note="tax included, refunds taken out" />
        <Kpi
          label="Purchases"
          value={formatNumber(totals.purchases)}
          note={`${comparedTo(totals.purchases, totals.previousPurchases, period)} · ${totals.returningPurchases} by returning buyers`}
        />
        <Kpi label="Refunds and chargebacks" value={formatNumber(totals.refunds)} note={moneyList(totals.refunded, "nothing refunded")} />
        <Kpi label="Credits sold" value={formatNumber(totals.credits)} note="refunded credits taken out" />
        <Kpi
          label="Revenue, ever"
          value={moneyList(totals.revenueEver, "$0.00")}
          note={`${formatNumber(totals.buyers)} buyers${totals.firstPayment ? ` since ${shortDate(totals.firstPayment)}` : ""}`}
        />
      </div>

      <div className="admin__grid-2-1">
        <section className="ai-dashboard__card">
          <h2>Purchases per {data.interval}</h2>
          <ClicksChart
            timeline={data.purchasesTimeline.map((bar) => ({ start: bar.start, clicks: bar.count }))}
            interval={data.interval}
            title="Purchases"
            unit={["purchase", "purchases"]}
            empty="No purchases in this time range."
          />
        </section>
        <section className="ai-dashboard__card">
          <h2>By pack</h2>
          <p className="ai-dashboard__sub">Purchases in the {rangeLabel(range)}</p>
          {data.packs.length === 0 && <p className="ai-dashboard__note">No purchases in this time range.</p>}
          <div className="admin__bar-list">
            {data.packs.map((pack) => (
              <div key={pack.credits} className="admin__bar-row admin__bar-row--wide">
                <span>
                  {formatNumber(pack.credits)} credits{pack.price && ` · $${pack.price}`}
                </span>
                <span className="admin__bar-track">
                  <span className="admin__bar-fill" style={{ width: `${(100 * pack.count) / maxPack}%` }} />
                </span>
                <span className="ai-dashboard__num">{formatNumber(pack.count)}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="ai-dashboard__card admin__table-card">
        <h2>Transactions</h2>
        <p className="ai-dashboard__sub">{rangeLabel(range)}, the newest first</p>
        <div className="admin__scroll">
          <table className="ai-dashboard__table">
            <thead>
              <tr>
                <th>When</th>
                <th>User</th>
                <th>Pack</th>
                <th className="ai-dashboard__num">Credits</th>
                <th className="ai-dashboard__num">Amount</th>
                <th>Paddle</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.transactions.map((row) => (
                <tr key={row.id}>
                  <td className="admin__nowrap">{formatDateTime(row.createdAt)}</td>
                  <td>
                    <button type="button" className="button-reset admin__name" onClick={() => onOpenUser(row.user.id)}>
                      {row.user.name || row.user.email}
                    </button>
                    <span className="admin__dest">{row.user.email}</span>
                  </td>
                  <td>{row.packCredits ? formatNumber(row.packCredits) : "—"}</td>
                  <td className={`ai-dashboard__num${row.refund ? " admin__bad" : ""}`}>
                    {row.credits > 0 ? "+" : ""}
                    {row.credits.toLocaleString("en")}
                  </td>
                  <td className={`ai-dashboard__num${row.refund ? " admin__bad" : ""}`}>
                    {row.refund ? "−" : ""}
                    {money(row)} {row.currency}
                  </td>
                  <td className="admin__muted admin__small">{row.paddleId}</td>
                  <td>
                    {row.refund ? (
                      <span className="admin__bad">
                        <i className="fa-solid fa-rotate-left"></i> Refund or chargeback
                      </span>
                    ) : (
                      <span className="admin__ok">
                        <i className="fa-solid fa-circle-check"></i> Paid
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data.transactions.length === 0 && <p className="ai-dashboard__note">No payments in this time range.</p>}
        <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
      </section>
    </>
  );
};

export default Payments;
