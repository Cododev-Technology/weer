import React, { FC, useEffect, useState } from "react";
import { formatNumber } from "../../lib/stats";

export type Range = "24h" | "7d" | "30d" | "90d";
export type LinkType = "classic" | "custom" | "affix" | "ultra" | "digit";

export const RANGES: { value: Range; label: string; long: string }[] = [
  { value: "24h", label: "24h", long: "last 24 hours" },
  { value: "7d", label: "7d", long: "last 7 days" },
  { value: "30d", label: "30d", long: "last 30 days" },
  { value: "90d", label: "90d", long: "last 90 days" },
];

export const rangeLabel = (range: Range) => RANGES.find((r) => r.value === range)!.long;

export interface Amount {
  currency: string;
  amount: number;
}

export interface Owner {
  userId?: number;
  email?: string | null;
  ip?: string | null;
}

export interface Link {
  id: number;
  realUrl: string;
  type: LinkType;
  path: string | null;
  createdAt: string;
  expiresAt: string | null;
  expired: boolean;
  owner: Owner;
  clicks: number;
  qrClicks?: number;
  last7Days?: number[];
}

export const money = ({ amount, currency }: Amount) => {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).format(amount / 100);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency}`;
  }
};

export const moneyList = (amounts: Amount[], empty = "—") =>
  amounts.length ? amounts.map(money).join(" · ") : empty;

export const comparedTo = (now: number, before: number, what: string) => {
  if (before === 0) return `nothing in the previous ${what}`;
  const change = Math.round(((now - before) / before) * 100);
  return `${change >= 0 ? "+" : ""}${change}% vs the previous ${what}`;
};

export const percent = (part: number, total: number) =>
  total > 0 ? `${Number(((part / total) * 100).toFixed(1))}%` : "0%";

export const shortDate = (iso: string) =>
  new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(new Date(iso));

export const shortLink = (domain: string, path: string) => `${domain.replace(/^https?:\/\//, "")}/${path}`;

export const useDebounced = <T,>(value: T, delay = 300): T => {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debounced;
};

export const Kpi: FC<{ label: string; value: string; note?: React.ReactNode }> = ({ label, value, note }) => (
  <div className="ai-dashboard__kpi">
    <span className="ai-dashboard__kpi-label">{label}</span>
    <span className="ai-dashboard__kpi-value">{value}</span>
    {note && <span className="ai-dashboard__kpi-note">{note}</span>}
  </div>
);

export const TypePill: FC<{ type: LinkType }> = ({ type }) => (
  <span className={`admin__pill admin__pill--${type}`}>{type}</span>
);

export const Sparkline: FC<{ values: number[] }> = ({ values }) => {
  const max = Math.max(1, ...values);
  const step = 60 / Math.max(1, values.length - 1);
  const d = values.map((value, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)},${(22 - (20 * value) / max).toFixed(1)}`).join(" ");

  return (
    <svg className="admin__spark" width="62" height="24" role="img" aria-label={`Clicks per day: ${values.join(", ")}`}>
      <path d={d} />
    </svg>
  );
};

export const Pager: FC<{ page: number; pageSize: number; total: number; onPage: (page: number) => void }> = ({
  page,
  pageSize,
  total,
  onPage,
}) => {
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);

  return (
    <div className="admin__pager">
      <span>
        {formatNumber(first)}–{formatNumber(last)} of {total.toLocaleString("en")}
      </span>
      <span className="admin__pager-buttons">
        <button type="button" className="button-reset admin__button" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </button>
        <button type="button" className="button-reset admin__button" disabled={last >= total} onClick={() => onPage(page + 1)}>
          Next
        </button>
      </span>
    </div>
  );
};

export const Chips = <T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
}) => (
  <div className="admin__chips" role="group" aria-label={label}>
    {options.map((option) => (
      <button
        key={option.value}
        type="button"
        className="button-reset admin__chip"
        aria-pressed={value === option.value}
        onClick={() => onChange(option.value)}
      >
        {option.label}
        {option.count !== undefined && <span className="admin__chip-count">{option.count.toLocaleString("en")}</span>}
      </button>
    ))}
  </div>
);

export const Owner: FC<{ owner: Owner; onOpenUser: (id: number) => void }> = ({ owner, onOpenUser }) =>
  owner.userId ? (
    <button type="button" className="button-reset admin__text-button" onClick={() => onOpenUser(owner.userId!)}>
      {owner.email}
    </button>
  ) : (
    <span className="admin__muted">Anonymous{owner.ip ? ` · ${owner.ip}` : ""}</span>
  );

export const Expires: FC<{ link: Link }> = ({ link }) => {
  if (link.type !== "ultra" && link.type !== "digit") return <span className="admin__muted">never</span>;
  if (link.expired) return <span className="admin__muted">expired</span>;
  return <span className="admin__warn">{shortDateTime(link.expiresAt!)}</span>;
};

export const shortDateTime = (iso: string) =>
  new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export const Loading: FC<{ failed: boolean }> = ({ failed }) => (
  <p className="ai-dashboard__note">{failed ? "This couldn't be loaded." : "Loading…"}</p>
);
