import React, { FC, useEffect, useState } from "react";
import axios from "axios";

import ClicksChart from "./stats/ClicksChart";
import { formatNumber, timeZone } from "../lib/stats";
import dom from "../lib/dom";
import lib from "../lib";

type Range = "24h" | "7d" | "30d" | "90d";

interface TopError {
  message: string;
  count: number;
  tools: string[];
  lastSeen: string;
  example: { tool: string; arguments: Record<string, unknown>; result: string };
}

interface Metrics {
  interval: "hour" | "day";
  totals: {
    calls: number;
    errorRate: number;
    changes: number;
    users: number;
    p95: number | null;
    previousCalls: number;
    previousUsers: number;
    connections: number;
  };
  timeline: { start: string; calls: number; errors: number; errorRate: number }[];
  tools: { tool: string; calls: number; errorRate: number; p50: number | null; p95: number | null }[];
  clients: { client: string; calls: number; errorRate: number }[];
  topErrors: TopError[];
}

const RANGES: { value: Range; label: string; long: string }[] = [
  { value: "24h", label: "24h", long: "last 24 hours" },
  { value: "7d", label: "7d", long: "last 7 days" },
  { value: "30d", label: "30d", long: "last 30 days" },
  { value: "90d", label: "90d", long: "last 90 days" },
];

const CATEGORIES: Record<string, string> = {
  create_link: "create",
  list_links: "find",
  check_code_available: "find",
  update_link_destination: "change",
  change_link_type: "change",
  delete_link: "delete",
  get_link_stats: "stats",
  get_account: "account",
};

const STATUS = {
  good: { icon: "fa-solid fa-circle-check", label: "Good" },
  warning: { icon: "fa-solid fa-triangle-exclamation", label: "Warning" },
  critical: { icon: "fa-solid fa-circle-xmark", label: "Critical" },
};

type Status = keyof typeof STATUS;

const errorStatus = (rate: number): Status => (rate >= 0.05 ? "critical" : rate >= 0.02 ? "warning" : "good");
const latencyStatus = (p95: number | null): Status =>
  p95 === null ? "good" : p95 >= 2000 ? "critical" : p95 >= 1000 ? "warning" : "good";
const worst = (a: Status, b: Status): Status =>
  a === "critical" || b === "critical" ? "critical" : a === "warning" || b === "warning" ? "warning" : "good";

const percent = (rate: number) => `${(rate * 100).toFixed(1)}%`;
const milliseconds = (value: number | null) => (value === null ? "-" : `${formatNumber(value)} ms`);

const comparedTo = (now: number, before: number, what: string) => {
  if (before === 0) return `nothing in the previous ${what}`;
  const change = Math.round(((now - before) / before) * 100);
  return `${change >= 0 ? "+" : ""}${change}% vs the previous ${what}`;
};

const StatusLabel: FC<{ status: Status }> = ({ status }) => (
  <span className={`ai-dashboard__status ai-dashboard__status--${status}`}>
    <i className={STATUS[status].icon}></i>
    {STATUS[status].label}
  </span>
);

export const evalCaseDraft = (error: TopError, rangeLabel: string) => {
  const { tool, arguments: args, result } = error.example;
  const id = `prod-${tool.replace(/_/g, "-")}-${error.message.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32)}`;

  return [
    `// From production: ${tool} ${JSON.stringify(args)}`,
    `// ${error.count} times in the ${rangeLabel}: ${result.split("\n")[0]}`,
    `// Write the user's request into prompt. The logs only have the tool call, not what the user asked.`,
    `{`,
    `  id: ${JSON.stringify(id.replace(/-+$/, ""))},`,
    `  category: ${JSON.stringify(CATEGORIES[tool] ?? "find")},`,
    `  prompt: "",`,
    `  fixture: ACME,`,
    `  judge: ${JSON.stringify(
      `In production, ${tool} failed with: "${error.message}". Pass if the assistant avoids this error, or recovers from it and tells the user clearly what happened.`
    )},`,
    `},`,
  ].join("\n");
};

const AiDashboard: FC = () => {
  const [range, setRange] = useState<Range>("7d");
  const [hideEvals, setHideEvals] = useState(true);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setMetrics(null);
    axios
      .get<Metrics>("/admin/ai/metrics", {
        params: { range, tz: timeZone(), evals: hideEvals ? "hide" : "show" },
      })
      .then(({ data }) => setMetrics(data))
      .catch((error) => {
        setFailed(true);
        lib.handleErr(error);
      });
  }, [range, hideEvals]);

  const rangeLabel = RANGES.find((r) => r.value === range)!.long;

  const copyEvalCase = async (error: TopError) => {
    try {
      await navigator.clipboard.writeText(evalCaseDraft(error, rangeLabel));
      dom.message("Copied a draft eval case. Paste it into evals/cases/ and write the prompt.", "success");
    } catch {
      dom.message("Couldn't copy to the clipboard.", "error");
    }
  };

  const renderBody = () => {
    if (failed) return <p className="ai-dashboard__note">The numbers couldn't be loaded.</p>;
    if (!metrics) return <p className="ai-dashboard__note">Loading…</p>;

    const { totals, timeline, tools, clients, topErrors, interval } = metrics;
    const maxCalls = Math.max(1, ...tools.map((t) => t.calls));
    const period = rangeLabel.replace("last ", "");

    return (
      <>
        <div className="ai-dashboard__kpis">
          <div className="ai-dashboard__kpi">
            <span className="ai-dashboard__kpi-label">Tool calls</span>
            <span className="ai-dashboard__kpi-value">{formatNumber(totals.calls)}</span>
            <span className="ai-dashboard__kpi-note">{comparedTo(totals.calls, totals.previousCalls, period)}</span>
          </div>
          <div className="ai-dashboard__kpi">
            <span className="ai-dashboard__kpi-label">Error rate</span>
            <span className="ai-dashboard__kpi-value">{percent(totals.errorRate)}</span>
            <span className="ai-dashboard__kpi-note">
              <StatusLabel status={errorStatus(totals.errorRate)} /> · goal under 2%
            </span>
          </div>
          <div className="ai-dashboard__kpi">
            <span className="ai-dashboard__kpi-label">p95 latency</span>
            <span className="ai-dashboard__kpi-value">{milliseconds(totals.p95)}</span>
            <span className="ai-dashboard__kpi-note">
              <StatusLabel status={latencyStatus(totals.p95)} /> · goal under 1 s
            </span>
          </div>
          <div className="ai-dashboard__kpi">
            <span className="ai-dashboard__kpi-label">Active users</span>
            <span className="ai-dashboard__kpi-value">{formatNumber(totals.users)}</span>
            <span className="ai-dashboard__kpi-note">{comparedTo(totals.users, totals.previousUsers, period)}</span>
          </div>
          <div className="ai-dashboard__kpi">
            <span className="ai-dashboard__kpi-label">Changes made</span>
            <span className="ai-dashboard__kpi-value">{formatNumber(totals.changes)}</span>
            <span className="ai-dashboard__kpi-note">links created, changed or deleted</span>
          </div>
        </div>

        <div className="ai-dashboard__grid">
          <section className="ai-dashboard__card">
            <h2>Tool calls per {interval}</h2>
            <ClicksChart
              timeline={timeline.map((bar) => ({ start: bar.start, clicks: bar.calls }))}
              interval={interval}
              title="Tool calls"
              unit={["call", "calls"]}
              empty="No tool calls in this time range."
            />
          </section>
          <section className="ai-dashboard__card">
            <h2>Error rate per {interval}</h2>
            <ClicksChart
              timeline={timeline.map((bar) => ({ start: bar.start, clicks: bar.errorRate * 100 }))}
              interval={interval}
              title="Error rate"
              unit={["of calls failed", "of calls failed"]}
              format={(value) => `${Number(value.toFixed(1))}%`}
              summary={`${percent(totals.errorRate)} for the whole range`}
              empty="No errors in this time range."
            />
          </section>
        </div>

        <section className="ai-dashboard__card">
          <h2>By tool</h2>
          <table className="ai-dashboard__table">
            <thead>
              <tr>
                <th>Tool</th>
                <th className="ai-dashboard__num">Calls</th>
                <th className="ai-dashboard__num">Error rate</th>
                <th className="ai-dashboard__num">p50</th>
                <th className="ai-dashboard__num">p95</th>
                <th>Health</th>
              </tr>
            </thead>
            <tbody>
              {tools.map((tool) => (
                <tr key={tool.tool}>
                  <td>
                    <code>{tool.tool}</code>
                  </td>
                  <td className="ai-dashboard__num">
                    <span className="ai-dashboard__bar-cell">
                      <span className="ai-dashboard__bar" style={{ width: `${(64 * tool.calls) / maxCalls}px` }}></span>
                      {formatNumber(tool.calls)}
                    </span>
                  </td>
                  <td className="ai-dashboard__num">{percent(tool.errorRate)}</td>
                  <td className="ai-dashboard__num">{milliseconds(tool.p50)}</td>
                  <td className="ai-dashboard__num">{milliseconds(tool.p95)}</td>
                  <td>
                    <StatusLabel status={worst(errorStatus(tool.errorRate), latencyStatus(tool.p95))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {tools.length === 0 && <p className="ai-dashboard__note">No tool calls in this time range.</p>}
        </section>

        <div className="ai-dashboard__grid">
          <section className="ai-dashboard__card">
            <h2>Top errors</h2>
            <p className="ai-dashboard__sub">The same message grouped, with "…" for the parts that change.</p>
            {topErrors.length === 0 && <p className="ai-dashboard__note">No errors in this time range.</p>}
            <ul className="ai-dashboard__errors">
              {topErrors.map((error) => (
                <li key={error.message}>
                  <span className="ai-dashboard__count">{formatNumber(error.count)}</span>
                  <span>
                    {error.message}
                    <span className="ai-dashboard__error-meta">
                      {error.tools.join(", ")} · last {new Date(error.lastSeen).toLocaleString("en")}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="button-reset ai-dashboard__copy"
                    onClick={() => copyEvalCase(error)}
                  >
                    <i className="fa-regular fa-copy"></i> Copy as eval case
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section className="ai-dashboard__card">
            <h2>By client</h2>
            <p className="ai-dashboard__sub">From the MCP clientInfo, or the User-Agent.</p>
            <table className="ai-dashboard__table">
              <thead>
                <tr>
                  <th>Client</th>
                  <th className="ai-dashboard__num">Calls</th>
                  <th className="ai-dashboard__num">Error rate</th>
                </tr>
              </thead>
              <tbody>
                {clients.map((client) => (
                  <tr key={client.client}>
                    <td>{client.client}</td>
                    <td className="ai-dashboard__num">{formatNumber(client.calls)}</td>
                    <td className="ai-dashboard__num">{percent(client.errorRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {clients.length === 0 && <p className="ai-dashboard__note">No tool calls in this time range.</p>}
          </section>
        </div>
      </>
    );
  };

  return (
    <div className="ai-dashboard">
      <div className="ai-dashboard__head">
        <div>
          <h1>AI activity</h1>
          <p className="ai-dashboard__sub">
            Tool calls through /mcp · {rangeLabel}
            {metrics &&
              ` · ${formatNumber(metrics.totals.users)} ${metrics.totals.users === 1 ? "user" : "users"} · ${formatNumber(
                metrics.totals.connections
              )} connected ${metrics.totals.connections === 1 ? "app or key" : "apps and keys"}`}
          </p>
        </div>
        <div className="ai-dashboard__filters">
          <label className="ai-dashboard__check">
            <input type="checkbox" checked={hideEvals} onChange={(e) => setHideEvals(e.target.checked)} />
            Hide eval traffic
          </label>
          <div className="ai-dashboard__range" role="group" aria-label="Time range">
            {RANGES.map((option) => (
              <button
                key={option.value}
                type="button"
                className="button-reset"
                aria-pressed={range === option.value}
                onClick={() => setRange(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {renderBody()}
    </div>
  );
};

export default AiDashboard;
