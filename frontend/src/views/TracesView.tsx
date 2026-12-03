import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from "lucide-react";
import type {
  CacheStatus,
  ProviderSnapshot,
  TraceRecord,
  VirtualKey,
} from "../types";
import { fetchTraceDetail, fetchTraces } from "../api";
import {
  formatDateTime,
  formatMs,
  formatNumber,
  formatTimestamp,
  formatUsd,
} from "../utils/format";
import {
  CacheBadge,
  CircuitBadge,
  HttpStatusBadge,
} from "../components/StatusPill";

interface TracesViewProps {
  providers: ProviderSnapshot[];
  keys: VirtualKey[];
  refreshToken: number;
}

const PAGE_SIZE = 20;

export const TracesView: React.FC<TracesViewProps> = ({
  providers,
  keys,
  refreshToken,
}) => {
  const [search, setSearch] = useState("");
  const [provider, setProvider] = useState("");
  const [cacheStatus, setCacheStatus] = useState<CacheStatus | "">("");
  const [statusCode, setStatusCode] = useState<string>("");
  const [keyId, setKeyId] = useState("");
  const [offset, setOffset] = useState(0);

  const [items, setItems] = useState<TraceRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedTrace, setSelectedTrace] = useState<TraceRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadTraces = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchTraces({
        search: search.trim() || undefined,
        provider: provider || undefined,
        cache_status: cacheStatus || undefined,
        status_code: statusCode ? Number(statusCode) : undefined,
        key_id: keyId || undefined,
        limit: PAGE_SIZE,
        offset,
      });
      setItems(data.items);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load traces");
    } finally {
      setLoading(false);
    }
  }, [search, provider, cacheStatus, statusCode, keyId, offset]);

  useEffect(() => {
    void loadTraces();
  }, [loadTraces, refreshToken]);

  const handleRowClick = async (trace: TraceRecord) => {
    setSelectedTrace(trace);
    setDetailLoading(true);
    try {
      const fresh = await fetchTraceDetail(trace.request_id);
      setSelectedTrace(fresh);
    } catch {
      // keep row data if detail refresh fails
    } finally {
      setDetailLoading(false);
    }
  };

  const resetFilters = () => {
    setSearch("");
    setProvider("");
    setCacheStatus("");
    setStatusCode("");
    setKeyId("");
    setOffset(0);
  };

  const hasFilters = Boolean(
    search || provider || cacheStatus || statusCode || keyId
  );

  return (
    <div className="relative space-y-4">
      {/* Filter Toolbar */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#64748B]" />
            <input
              type="text"
              aria-label="Search traces"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setOffset(0);
              }}
              placeholder="Search request ID, prompt, model..."
              className="w-full rounded border border-[#E2E8F0] bg-white py-1.5 pl-8 pr-2.5 text-xs text-[#0F172A] focus:border-[#4F46E5] focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by provider"
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value);
              setOffset(0);
            }}
            className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs text-[#0F172A]"
          >
            <option value="">All Providers</option>
            {providers.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by cache status"
            value={cacheStatus}
            onChange={(e) => {
              setCacheStatus(e.target.value as CacheStatus | "");
              setOffset(0);
            }}
            className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs text-[#0F172A]"
          >
            <option value="">All Cache States</option>
            <option value="HIT-EXACT">HIT-EXACT</option>
            <option value="HIT-SEMANTIC">HIT-SEMANTIC</option>
            <option value="MISS">MISS</option>
            <option value="BYPASS">BYPASS</option>
          </select>

          <select
            aria-label="Filter by HTTP status"
            value={statusCode}
            onChange={(e) => {
              setStatusCode(e.target.value);
              setOffset(0);
            }}
            className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs text-[#0F172A]"
          >
            <option value="">All Status Codes</option>
            <option value="200">200 OK</option>
            <option value="402">402 Budget</option>
            <option value="429">429 Rate Limit</option>
            <option value="502">502 Bad Gateway</option>
            <option value="503">503 Unavailable</option>
          </select>

          <select
            aria-label="Filter by virtual key"
            value={keyId}
            onChange={(e) => {
              setKeyId(e.target.value);
              setOffset(0);
            }}
            className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs text-[#0F172A]"
          >
            <option value="">All Virtual Keys</option>
            {keys.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name} ({k.id.slice(0, 10)})
              </option>
            ))}
          </select>
        </div>

        <div className="mt-2 flex items-center justify-between text-[11px] text-[#64748B]">
          <span className="font-mono tabular-nums">
            Showing {items.length} of {formatNumber(total)} traces
          </span>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="font-medium text-[#4F46E5] hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Dense Traces Table */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <th className="px-3 py-2.5">Request ID</th>
                <th className="px-3 py-2.5">Time</th>
                <th className="px-3 py-2.5">Key</th>
                <th className="px-3 py-2.5">Provider / Model</th>
                <th className="px-3 py-2.5">Cache</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Latency / TTFT</th>
                <th className="px-3 py-2.5 text-right">Tokens</th>
                <th className="px-3 py-2.5 text-right">Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {loading && items.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-4 py-8 text-center text-xs text-[#64748B]"
                  >
                    Loading request traces...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-4 py-8 text-center text-xs text-[#64748B]"
                  >
                    No traces match the current filters.
                  </td>
                </tr>
              ) : (
                items.map((trace) => {
                  const isSelected =
                    selectedTrace?.request_id === trace.request_id;
                  return (
                    <tr
                      key={trace.request_id}
                      onClick={() => handleRowClick(trace)}
                      className={`cursor-pointer transition-colors hover:bg-[#F8FAFC] ${
                        isSelected ? "bg-indigo-50/50" : ""
                      }`}
                    >
                      <td className="px-3 py-2.5 font-mono text-[11px] text-[#0F172A]">
                        <div className="flex items-center gap-1.5">
                          <span>{trace.request_id.slice(0, 12)}</span>
                          {trace.fallback_count > 0 && (
                            <span className="rounded bg-amber-50 px-1 py-0.5 text-[10px] font-medium text-amber-700 border border-amber-200">
                              +{trace.fallback_count}fb
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-[#64748B]">
                        {formatTimestamp(trace.created_at)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-[#475569]">
                        {trace.key_id ? trace.key_id.slice(0, 12) : "—"}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-mono text-[11px] font-medium text-[#0F172A]">
                          {trace.provider ?? "—"}
                        </div>
                        <div className="font-mono text-[10px] text-[#64748B]">
                          {trace.upstream_model ?? trace.model}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <CacheBadge status={trace.cache_status} />
                      </td>
                      <td className="px-3 py-2.5">
                        <HttpStatusBadge code={trace.status_code} />
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums text-[#0F172A]">
                        <div>{formatMs(trace.latency_ms)}</div>
                        <div className="text-[10px] text-[#64748B]">
                          TTFT {formatMs(trace.ttft_ms)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums text-[#475569]">
                        {formatNumber(trace.total_tokens)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums text-[#0F172A]">
                        {formatUsd(trace.cost_usd)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-[#E2E8F0] px-4 py-2.5 text-xs text-[#475569]">
          <span className="font-mono tabular-nums">
            Page {Math.floor(offset / PAGE_SIZE) + 1} of{" "}
            {Math.max(1, Math.ceil(total / PAGE_SIZE))}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </button>
            <button
              type="button"
              disabled={offset + PAGE_SIZE >= total}
              onClick={() => setOffset(offset + PAGE_SIZE)}
              className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Trace Detail Slide-over Drawer */}
      {selectedTrace && (
        <div
          role="dialog"
          aria-label="Trace Detail Drawer"
          className="fixed top-12 bottom-0 right-0 z-40 flex w-full max-w-lg flex-col border-l border-[#E2E8F0] bg-white shadow-lg"
        >
          <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5">
            <div>
              <h3 className="font-mono text-sm font-semibold text-[#0F172A]">
                Trace {selectedTrace.request_id}
              </h3>
              <p className="font-mono text-[11px] text-[#64748B]">
                {formatDateTime(selectedTrace.created_at)} ·{" "}
                {selectedTrace.stream ? "SSE Stream" : "Non-Stream"}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close trace detail"
              onClick={() => setSelectedTrace(null)}
              className="rounded border border-[#E2E8F0] p-1 text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
            {/* Summary grid */}
            <div className="grid grid-cols-3 gap-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div>
                <div className="text-[10px] uppercase text-[#64748B]">
                  Status
                </div>
                <div className="mt-1">
                  <HttpStatusBadge code={selectedTrace.status_code} />
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-[#64748B]">
                  Cache
                </div>
                <div className="mt-1 flex items-center gap-1.5">
                  <CacheBadge status={selectedTrace.cache_status} />
                  {selectedTrace.similarity !== null && (
                    <span className="font-mono text-[10px] text-[#4F46E5]">
                      {(selectedTrace.similarity * 100).toFixed(0)}%
                    </span>
                  )}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-[#64748B]">
                  Latency / Cost
                </div>
                <div className="mt-1 font-mono tabular-nums text-[#0F172A]">
                  {formatMs(selectedTrace.latency_ms)} ·{" "}
                  {formatUsd(selectedTrace.cost_usd)}
                </div>
              </div>
            </div>

            {/* Routing & Failover Decision Chain (attempts) */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[#475569]">
                  Routing &amp; Failover Decision Chain (
                  {selectedTrace.attempts.length} attempt
                  {selectedTrace.attempts.length === 1 ? "" : "s"})
                </h4>
                {detailLoading && (
                  <span className="text-[11px] text-[#64748B]">
                    Syncing...
                  </span>
                )}
              </div>

              {selectedTrace.attempts.length === 0 ? (
                <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs text-[#64748B]">
                  {selectedTrace.cache_status.startsWith("HIT")
                    ? "Served directly from gateway cache — zero upstream calls."
                    : selectedTrace.error_code
                    ? `Blocked at gateway edge (${selectedTrace.error_code}) before upstream dispatch.`
                    : "No upstream attempts recorded."}
                </div>
              ) : (
                <ol className="space-y-2">
                  {selectedTrace.attempts.map((attempt, idx) => {
                    const code = attempt.status_code ?? attempt.status ?? 0;
                    const isErr = code >= 400;
                    return (
                      <li
                        key={`${attempt.provider}-${idx}`}
                        className={`rounded border p-3 ${
                          isErr
                            ? "border-rose-200 bg-rose-50/40"
                            : "border-emerald-200 bg-emerald-50/30"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] font-semibold text-[#64748B]">
                              #{idx + 1}
                            </span>
                            <span className="font-mono font-semibold text-[#0F172A]">
                              {attempt.provider}
                            </span>
                            <span className="font-mono text-[11px] text-[#64748B]">
                              ({attempt.model})
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            {code > 0 && <HttpStatusBadge code={code} />}
                            <span className="font-mono text-[11px] tabular-nums text-[#0F172A]">
                              {formatMs(attempt.latency_ms)}
                            </span>
                          </div>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="text-[#64748B]">Circuit:</span>
                          <CircuitBadge state={attempt.circuit_state} />
                          {attempt.circuit_state_after && (
                            <>
                              <ArrowRight className="h-3 w-3 text-[#64748B]" />
                              <CircuitBadge
                                state={attempt.circuit_state_after}
                              />
                            </>
                          )}
                        </div>
                        {attempt.error && (
                          <div className="mt-1.5 font-mono text-[11px] text-rose-700">
                            Error: {attempt.error}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            {/* Prompt & Response Previews */}
            <div className="space-y-3">
              <div>
                <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Request Preview
                </h4>
                <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-xs text-[#0F172A] whitespace-pre-wrap">
                  {selectedTrace.request_preview || "—"}
                </div>
              </div>
              <div>
                <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Response Preview
                </h4>
                <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-xs text-[#0F172A] whitespace-pre-wrap">
                  {selectedTrace.response_preview || "—"}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
