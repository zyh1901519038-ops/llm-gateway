import React, { useState } from "react";
import {
  Activity,
  Clock,
  Database,
  DollarSign,
  RotateCcw,
  ShieldAlert,
  Shuffle,
  ZapOff,
} from "lucide-react";
import type { OverviewResponse, ProviderSnapshot } from "../types";
import { resetProviderCircuit, updateProviderChaos } from "../api";
import {
  formatMs,
  formatNumber,
  formatPct,
  formatUsd,
} from "../utils/format";
import { CircuitBadge } from "../components/StatusPill";
import { TimeSeriesChart } from "../components/TimeSeriesChart";

interface OverviewViewProps {
  overview: OverviewResponse | null;
  loading: boolean;
  onRefresh: () => Promise<void> | void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  overview,
  loading,
  onRefresh,
}) => {
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleInject502 = async (name: string) => {
    setBusyProvider(name);
    setActionError(null);
    try {
      await updateProviderChaos(name, { force_status: 502, enabled: true });
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to inject fault");
    } finally {
      setBusyProvider(null);
    }
  };

  const handleClearChaos = async (name: string) => {
    setBusyProvider(name);
    setActionError(null);
    try {
      await updateProviderChaos(name, {
        force_status: null,
        error_rate: 0,
        extra_latency_ms: 0,
        enabled: true,
      });
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to clear chaos");
    } finally {
      setBusyProvider(null);
    }
  };

  const handleResetCircuit = async (name: string) => {
    setBusyProvider(name);
    setActionError(null);
    try {
      await resetProviderCircuit(name);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to reset circuit");
    } finally {
      setBusyProvider(null);
    }
  };

  if (loading && !overview) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-24 animate-pulse rounded-lg border border-[#E2E8F0] bg-white"
            />
          ))}
        </div>
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-6 text-sm text-[#475569]">
        Unable to load gateway telemetry. Check backend connectivity and refresh.
      </div>
    );
  }

  const hasChaos = (p: ProviderSnapshot) =>
    p.chaos.force_status !== null ||
    p.chaos.error_rate > 0 ||
    p.chaos.extra_latency_ms > 0 ||
    !p.chaos.enabled;

  return (
    <div className="space-y-4">
      {/* 6 Compact KPI Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <KpiCard
          label="Total Requests & Success Rate"
          icon={<Activity className="h-4 w-4 text-[#4F46E5]" />}
          primary={formatNumber(overview.total_requests)}
          secondary={`${formatPct(overview.success_rate)} OK (${formatNumber(
            overview.successes
          )} succeeded)`}
        />
        <KpiCard
          label="Latency (P50 / P95 / TTFT)"
          icon={<Clock className="h-4 w-4 text-[#4F46E5]" />}
          primary={`${formatMs(overview.p50_latency_ms)} / ${formatMs(
            overview.p95_latency_ms
          )}`}
          secondary={`TTFT P50 ${formatMs(
            overview.p50_ttft_ms
          )} · P95 ${formatMs(overview.p95_ttft_ms)}`}
        />
        <KpiCard
          label="Cache Hit Rate (Exact + Semantic)"
          icon={<Database className="h-4 w-4 text-emerald-600" />}
          primary={formatPct(overview.cache_hit_rate)}
          secondary={`Exact ${overview.exact_cache_hits} (${formatPct(
            overview.exact_cache_hit_rate
          )}) · Semantic ${overview.semantic_cache_hits} (${formatPct(
            overview.semantic_cache_hit_rate
          )})`}
        />
        <KpiCard
          label="Failover Recovery Count"
          icon={<Shuffle className="h-4 w-4 text-amber-600" />}
          primary={`${formatNumber(overview.recovered_requests)} / ${formatNumber(
            overview.fallback_requests
          )}`}
          secondary={`${formatPct(
            overview.fallback_recovery_rate
          )} recovery · ${formatNumber(overview.fallback_count)} total retries`}
        />
        <KpiCard
          label="Total Cost & Cache Savings"
          icon={<DollarSign className="h-4 w-4 text-emerald-600" />}
          primary={formatUsd(overview.total_cost_usd)}
          secondary={`Saved ${formatUsd(
            overview.total_saved_cost_usd
          )} via dual-layer cache`}
        />
        <KpiCard
          label="Rate-Limited / Budget Blocked"
          icon={<ShieldAlert className="h-4 w-4 text-rose-600" />}
          primary={formatNumber(overview.rate_limited_count)}
          secondary="HTTP 429 RPM/TPM quota enforcements"
        />
      </div>

      {/* Time-Series SVG Chart */}
      <TimeSeriesChart
        buckets={overview.time_series}
        p50LatencyMs={overview.p50_latency_ms}
        p95LatencyMs={overview.p95_latency_ms}
      />

      {/* Upstream Providers & Circuit Breakers Table */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-[#0F172A]">
              Upstream Providers &amp; Circuit Breakers
            </h3>
            <p className="text-xs text-[#64748B]">
              Live provider health, EWMA latency, failure counters, and inline
              chaos/circuit controls
            </p>
          </div>
          {actionError && (
            <span className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs text-rose-700">
              {actionError}
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <th className="px-4 py-2.5">Provider / Model</th>
                <th className="px-3 py-2.5">Priority / Weight</th>
                <th className="px-3 py-2.5">Circuit State</th>
                <th className="px-3 py-2.5">EWMA Latency</th>
                <th className="px-3 py-2.5">Failures / Attempts</th>
                <th className="px-3 py-2.5">Chaos Status</th>
                <th className="px-4 py-2.5 text-right">Quick Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {overview.providers.map((provider) => {
                const chaosActive = hasChaos(provider);
                const isBusy = busyProvider === provider.name;
                return (
                  <tr
                    key={provider.name}
                    className="transition-colors hover:bg-[#F8FAFC]"
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-mono font-medium text-[#0F172A]">
                        {provider.name}
                      </div>
                      <div className="font-mono text-[11px] text-[#64748B]">
                        {provider.model} ·{" "}
                        <span className="uppercase">{provider.mode}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-[#475569]">
                      P{provider.priority} / W{provider.weight}
                    </td>
                    <td className="px-3 py-2.5">
                      <CircuitBadge state={provider.circuit_state} />
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-[#0F172A]">
                      {provider.ewma_latency_ms !== null
                        ? formatMs(provider.ewma_latency_ms)
                        : `${provider.base_latency_ms} ms (base)`}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-[#475569]">
                      <span
                        className={
                          provider.failures > 0
                            ? "font-semibold text-rose-600"
                            : "text-[#0F172A]"
                        }
                      >
                        {provider.failures}
                      </span>{" "}
                      / {provider.attempts}
                      {provider.consecutive_failures > 0 && (
                        <span className="ml-1.5 text-[11px] text-rose-600">
                          ({provider.consecutive_failures} consec)
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      {chaosActive ? (
                        <span className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 font-mono text-[11px] text-rose-700">
                          {provider.chaos.force_status
                            ? `HTTP ${provider.chaos.force_status}`
                            : null}
                          {provider.chaos.extra_latency_ms > 0
                            ? `+${provider.chaos.extra_latency_ms}ms`
                            : null}
                          {provider.chaos.error_rate > 0
                            ? `${Math.round(provider.chaos.error_rate * 100)}% err`
                            : null}
                          {!provider.chaos.enabled ? "DISABLED" : null}
                        </span>
                      ) : (
                        <span className="font-mono text-[11px] text-[#64748B]">
                          Clean
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleInject502(provider.name)}
                          className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                        >
                          <ZapOff className="h-3 w-3" />
                          Inject 502
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || !chaosActive}
                          onClick={() => handleClearChaos(provider.name)}
                          className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-[#475569] hover:bg-[#F8FAFC] disabled:opacity-40"
                        >
                          Clear Chaos
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleResetCircuit(provider.name)}
                          className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Reset Circuit
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

interface KpiCardProps {
  label: string;
  icon: React.ReactNode;
  primary: string;
  secondary: string;
}

const KpiCard: React.FC<KpiCardProps> = ({
  label,
  icon,
  primary,
  secondary,
}) => (
  <div className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-3.5">
    <div className="flex items-center justify-between">
      <span className="text-xs font-medium text-[#475569]">{label}</span>
      {icon}
    </div>
    <div className="mt-2 font-mono text-xl font-semibold tracking-tight tabular-nums text-[#0F172A]">
      {primary}
    </div>
    <div className="mt-1 truncate font-mono text-[11px] tabular-nums text-[#64748B]">
      {secondary}
    </div>
  </div>
);
