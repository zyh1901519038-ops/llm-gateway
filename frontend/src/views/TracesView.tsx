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
      setError(err instanceof Error ? err.message : "加载请求审计日志失败");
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
              aria-label="搜索请求记录"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setOffset(0);
              }}
              placeholder="搜索请求 ID、提示词、模型..."
              className="w-full rounded border border-[#E2E8F0] bg-white py-1.5 pl-8 pr-2.5 text-xs text-[#0F172A] focus:border-[#4F46E5] focus:outline-none"
            />
          </div>

          <select
            aria-label="按上游节点筛选"
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value);
              setOffset(0);
            }}
            className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs text-[#0F172A]"
          >
            <option value="">全部上游节点</option>
            {providers.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="按缓存状态筛选"
            value={cacheStatus}
            onChange={(e) => {
              setCacheStatus(e.target.value as CacheStatus | "");
              setOffset(0);
            }}
            className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
          >
            <option value="">全部缓存状态</option>
            <option value="HIT-EXACT">精确命中 (HIT-EXACT)</option>
            <option value="HIT-SEMANTIC">语义命中 (HIT-SEMANTIC)</option>
            <option value="MISS">未命中 (MISS)</option>
            <option value="BYPASS">跳过缓存 (BYPASS)</option>
          </select>

          <select
            aria-label="按状态码筛选"
            value={statusCode}
            onChange={(e) => {
              setStatusCode(e.target.value);
              setOffset(0);
            }}
            className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
          >
            <option value="">全部状态码</option>
            <option value="200">200 成功</option>
            <option value="402">402 预算超限</option>
            <option value="429">429 触发限流</option>
            <option value="502">502 上游网关错误</option>
            <option value="503">503 服务不可用</option>
          </select>

          <select
            aria-label="按虚拟密钥筛选"
            value={keyId}
            onChange={(e) => {
              setKeyId(e.target.value);
              setOffset(0);
            }}
            className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
          >
            <option value="">全部虚拟密钥</option>
            {keys.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name} ({k.id.slice(0, 10)})
              </option>
            ))}
          </select>
        </div>

        <div className="mt-2 flex items-center justify-between text-[11px] text-[#64748B]">
          <span className="font-mono tabular-nums">
            当前显示 {items.length} 条，共 {formatNumber(total)} 条请求记录
          </span>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="font-medium text-[#4F46E5] hover:underline"
            >
              清除筛选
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
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-medium text-[#64748B]">
                <th className="px-3 py-2.5">请求 ID</th>
                <th className="px-3 py-2.5">时间</th>
                <th className="px-3 py-2.5">密钥</th>
                <th className="px-3 py-2.5">上游节点 / 模型</th>
                <th className="px-3 py-2.5">缓存</th>
                <th className="px-3 py-2.5">状态</th>
                <th className="px-3 py-2.5 text-right">延迟 / TTFT</th>
                <th className="px-3 py-2.5 text-right">Tokens</th>
                <th className="px-3 py-2.5 text-right">费用</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {loading && items.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-4 py-8 text-center text-xs text-[#64748B]"
                  >
                    正在加载请求审计日志...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-4 py-8 text-center text-xs text-[#64748B]"
                  >
                    当前筛选条件下无匹配记录。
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
                            <span className="whitespace-nowrap rounded border border-amber-200 bg-amber-50 px-1 py-0.5 text-[10px] font-medium text-amber-700">
                              +{trace.fallback_count} 转移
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
            第 {Math.floor(offset / PAGE_SIZE) + 1} /{" "}
            {Math.max(1, Math.ceil(total / PAGE_SIZE))} 页
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              上一页
            </button>
            <button
              type="button"
              disabled={offset + PAGE_SIZE >= total}
              onClick={() => setOffset(offset + PAGE_SIZE)}
              className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-40"
            >
              下一页
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Trace Detail Slide-over Drawer */}
      {selectedTrace && (
        <div
          role="dialog"
          aria-label="请求详情抽屉"
          className="fixed top-12 bottom-0 right-0 z-40 flex w-full max-w-lg flex-col border-l border-[#E2E8F0] bg-white shadow-lg"
        >
          <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5">
            <div>
              <h3 className="font-mono text-sm font-semibold text-[#0F172A]">
                请求详情 {selectedTrace.request_id}
              </h3>
              <p className="font-mono text-[11px] text-[#64748B]">
                {formatDateTime(selectedTrace.created_at)} ·{" "}
                {selectedTrace.stream ? "SSE 流式" : "非流式"}
              </p>
            </div>
            <button
              type="button"
              aria-label="关闭请求详情"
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
                <div className="text-[10px] text-[#64748B]">状态码</div>
                <div className="mt-1">
                  <HttpStatusBadge code={selectedTrace.status_code} />
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#64748B]">缓存状态</div>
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
                <div className="text-[10px] text-[#64748B]">延迟 / 费用</div>
                <div className="mt-1 font-mono tabular-nums text-[#0F172A]">
                  {formatMs(selectedTrace.latency_ms)} ·{" "}
                  {formatUsd(selectedTrace.cost_usd)}
                </div>
              </div>
            </div>

            {/* Routing & Failover Decision Chain (attempts) */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-xs font-semibold text-[#475569]">
                  路由与故障转移决策链（{selectedTrace.attempts.length} 次上游尝试）
                </h4>
                {detailLoading && (
                  <span className="text-[11px] text-[#64748B]">同步中...</span>
                )}
              </div>

              {selectedTrace.attempts.length === 0 ? (
                <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs text-[#64748B]">
                  {selectedTrace.cache_status.startsWith("HIT")
                    ? "由网关双层缓存直接响应，零上游调用。"
                    : selectedTrace.error_code
                    ? `已在网关边缘层拦截（${selectedTrace.error_code}），未分发至上游节点。`
                    : "暂无上游尝试记录。"}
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
                          <span className="text-[#64748B]">熔断状态：</span>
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
                            错误：{attempt.error}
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
                <h4 className="mb-1 text-[11px] font-semibold text-[#64748B]">
                  请求提示词预览
                </h4>
                <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-xs text-[#0F172A] whitespace-pre-wrap">
                  {selectedTrace.request_preview || "—"}
                </div>
              </div>
              <div>
                <h4 className="mb-1 text-[11px] font-semibold text-[#64748B]">
                  响应内容预览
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
