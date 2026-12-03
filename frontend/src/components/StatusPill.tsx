import React from "react";
import type { CacheStatus, CircuitState } from "../types";

export const CircuitBadge: React.FC<{ state: CircuitState | string }> = ({
  state,
}) => {
  const styles: Record<string, string> = {
    CLOSED: "bg-emerald-50 text-emerald-700 border-emerald-200",
    HALF_OPEN: "bg-amber-50 text-amber-700 border-amber-200",
    OPEN: "bg-rose-50 text-rose-700 border-rose-200",
  };
  const dot: Record<string, string> = {
    CLOSED: "bg-emerald-500",
    HALF_OPEN: "bg-amber-500",
    OPEN: "bg-rose-500",
  };
  const labels: Record<string, string> = {
    CLOSED: "正常闭合",
    HALF_OPEN: "半开探测",
    OPEN: "熔断打开",
  };
  return (
    <span
      title={state}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-medium tracking-tight ${
        styles[state] ?? "bg-slate-100 text-slate-700 border-slate-200"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot[state] ?? "bg-slate-400"}`}
      />
      {labels[state] ?? state}
    </span>
  );
};

export const CacheBadge: React.FC<{ status: CacheStatus | string }> = ({
  status,
}) => {
  const styles: Record<string, string> = {
    "HIT-EXACT": "bg-emerald-50 text-emerald-700 border-emerald-200",
    "HIT-SEMANTIC": "bg-indigo-50 text-indigo-700 border-indigo-200",
    MISS: "bg-slate-100 text-slate-600 border-slate-200",
    BYPASS: "bg-amber-50 text-amber-700 border-amber-200",
  };
  const labels: Record<string, string> = {
    "HIT-EXACT": "精确命中",
    "HIT-SEMANTIC": "语义命中",
    MISS: "未命中",
    BYPASS: "跳过缓存",
  };
  return (
    <span
      title={status || undefined}
      className={`inline-flex items-center whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-medium tracking-tight ${
        styles[status] ?? "bg-slate-100 text-slate-600 border-slate-200"
      }`}
    >
      {labels[status] ?? (status || "—")}
    </span>
  );
};

export const HttpStatusBadge: React.FC<{ code: number }> = ({ code }) => {
  let cls = "bg-slate-100 text-slate-700 border-slate-200";
  if (code >= 200 && code < 300) {
    cls = "bg-emerald-50 text-emerald-700 border-emerald-200";
  } else if (code === 429 || code === 402) {
    cls = "bg-amber-50 text-amber-700 border-amber-200";
  } else if (code >= 400) {
    cls = "bg-rose-50 text-rose-700 border-rose-200";
  }
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold font-mono tabular-nums ${cls}`}
    >
      {code}
    </span>
  );
};
