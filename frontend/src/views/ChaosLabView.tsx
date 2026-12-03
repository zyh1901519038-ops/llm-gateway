import React, { useEffect, useState } from "react";
import {
  Flame,
  Play,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import type {
  ChatExecutionResult,
  LoadTestResult,
  LoadTestScenario,
  ProviderSnapshot,
} from "../types";
import {
  resetProviderCircuit,
  runLoadTest,
  sendChatCompletion,
  updateProviderChaos,
} from "../api";
import { formatMs, formatPct } from "../utils/format";
import {
  CacheBadge,
  CircuitBadge,
  HttpStatusBadge,
} from "../components/StatusPill";

interface ChaosLabViewProps {
  providers: ProviderSnapshot[];
  onDataChanged: () => Promise<void> | void;
}

const DEMO_KEYS = [
  { label: "sk-gw-demo-prod（生产环境 · 120 RPM）", value: "sk-gw-demo-prod" },
  { label: "sk-gw-demo-dev（开发环境 · 60 RPM）", value: "sk-gw-demo-dev" },
  { label: "sk-gw-demo-tight（限流演示 · 5 RPM）", value: "sk-gw-demo-tight" },
];

const LOAD_SCENARIO_LABELS: Record<LoadTestScenario, string> = {
  mixed_cache: "混合缓存压测 (mixed_cache)",
  failover: "故障转移压测 (failover)",
  rate_limit: "限流拦截压测 (rate_limit)",
};

const MODEL_ROUTES = [
  "gpt-4o-route",
  "deepseek-route",
  "fast-route",
  "primary-gpt4o",
  "backup-deepseek",
  "fast-mini",
];

interface ScenarioChip {
  id: string;
  label: string;
  apiKey: string;
  model: string;
  prompt: string;
  bypassCache: boolean;
  stream: boolean;
  injectPrimary502?: boolean;
}

const SCENARIO_CHIPS: ScenarioChip[] = [
  {
    id: "standard",
    label: "标准问答请求",
    apiKey: "sk-gw-demo-prod",
    model: "gpt-4o-route",
    prompt: "请解释一下上游故障后熔断器是如何恢复的？",
    bypassCache: false,
    stream: false,
  },
  {
    id: "semantic",
    label: "语义缓存命中（改写提问）",
    apiKey: "sk-gw-demo-prod",
    model: "gpt-4o-route",
    prompt: "能否详细说明一下上游故障后熔断器是如何恢复的？",
    bypassCache: false,
    stream: false,
  },
  {
    id: "tight-429",
    label: "窄配额限流触发（429）",
    apiKey: "sk-gw-demo-tight",
    model: "gpt-4o-route",
    prompt: "请解释令牌桶限流算法如何保护 API 请求配额？",
    bypassCache: true,
    stream: false,
  },
  {
    id: "failover",
    label: "主节点宕机故障转移",
    apiKey: "sk-gw-demo-prod",
    model: "gpt-4o-route",
    prompt: "请介绍加权多上游路由与自动 Fallback 故障转移机制。",
    bypassCache: true,
    stream: false,
    injectPrimary502: true,
  },
];

export const ChaosLabView: React.FC<ChaosLabViewProps> = ({
  providers,
  onDataChanged,
}) => {
  // Chat tester state
  const [apiKey, setApiKey] = useState("sk-gw-demo-prod");
  const [model, setModel] = useState("gpt-4o-route");
  const [stream, setStream] = useState(false);
  const [bypassCache, setBypassCache] = useState(false);
  const [prompt, setPrompt] = useState(
    "请解释一下上游故障后熔断器是如何恢复的？"
  );
  const [sending, setSending] = useState(false);
  const [streamPreview, setStreamPreview] = useState("");
  const [chatResult, setChatResult] = useState<ChatExecutionResult | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);

  // Chaos controls state
  const [selectedProvider, setSelectedProvider] = useState(
    providers[0]?.name ?? "primary-gpt4o"
  );
  const [forceStatus, setForceStatus] = useState<string>("none");
  const [extraLatencyMs, setExtraLatencyMs] = useState<number>(0);
  const [errorRate, setErrorRate] = useState<number>(0);
  const [chaosBusy, setChaosBusy] = useState(false);
  const [chaosMessage, setChaosMessage] = useState<string | null>(null);

  // Load test state
  const [scenario, setScenario] = useState<LoadTestScenario>("mixed_cache");
  const [totalRequests, setTotalRequests] = useState(20);
  const [concurrency, setConcurrency] = useState(5);
  const [loadRunning, setLoadRunning] = useState(false);
  const [loadResult, setLoadResult] = useState<LoadTestResult | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const activeProvider = providers.find((p) => p.name === selectedProvider);

  useEffect(() => {
    if (!activeProvider) return;
    setForceStatus(
      activeProvider.chaos.force_status
        ? String(activeProvider.chaos.force_status)
        : "none"
    );
    setExtraLatencyMs(activeProvider.chaos.extra_latency_ms);
    setErrorRate(activeProvider.chaos.error_rate);
  }, [selectedProvider, activeProvider]);

  const handleSendChat = async (override?: {
    apiKey?: string;
    model?: string;
    prompt?: string;
    stream?: boolean;
    bypassCache?: boolean;
  }) => {
    const reqKey = override?.apiKey ?? apiKey;
    const reqModel = override?.model ?? model;
    const reqPrompt = override?.prompt ?? prompt;
    const reqStream = override?.stream ?? stream;
    const reqBypass = override?.bypassCache ?? bypassCache;

    if (!reqPrompt.trim()) return;
    setSending(true);
    setChatError(null);
    setStreamPreview("");
    try {
      const result = await sendChatCompletion({
        apiKey: reqKey,
        model: reqModel,
        prompt: reqPrompt,
        stream: reqStream,
        bypassCache: reqBypass,
        onChunk: (text) => setStreamPreview(text),
      });
      setChatResult(result);
      await onDataChanged();
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "对话请求失败");
    } finally {
      setSending(false);
    }
  };

  const applyScenarioChip = async (chip: ScenarioChip) => {
    setApiKey(chip.apiKey);
    setModel(chip.model);
    setPrompt(chip.prompt);
    setBypassCache(chip.bypassCache);
    setStream(chip.stream);
    if (chip.injectPrimary502) {
      setChaosBusy(true);
      try {
        await updateProviderChaos("primary-gpt4o", {
          force_status: 502,
          enabled: true,
        });
        await onDataChanged();
      } finally {
        setChaosBusy(false);
      }
    }
    await handleSendChat({
      apiKey: chip.apiKey,
      model: chip.model,
      prompt: chip.prompt,
      stream: chip.stream,
      bypassCache: chip.bypassCache,
    });
  };

  const handleApplyChaos = async () => {
    setChaosBusy(true);
    setChaosMessage(null);
    try {
      await updateProviderChaos(selectedProvider, {
        force_status: forceStatus === "none" ? null : Number(forceStatus),
        extra_latency_ms: Number(extraLatencyMs) || 0,
        error_rate: Number(errorRate) || 0,
        enabled: true,
      });
      setChaosMessage(`已更新 ${selectedProvider} 的混沌故障配置`);
      await onDataChanged();
    } catch (err) {
      setChaosMessage(
        err instanceof Error ? err.message : "更新混沌故障配置失败"
      );
    } finally {
      setChaosBusy(false);
    }
  };

  const handleResetCircuit = async () => {
    setChaosBusy(true);
    setChaosMessage(null);
    try {
      await resetProviderCircuit(selectedProvider);
      setChaosMessage(`已将 ${selectedProvider} 的熔断器重置为正常闭合状态`);
      await onDataChanged();
    } catch (err) {
      setChaosMessage(
        err instanceof Error ? err.message : "重置熔断器失败"
      );
    } finally {
      setChaosBusy(false);
    }
  };

  const handleRunLoadTest = async () => {
    setLoadRunning(true);
    setLoadError(null);
    try {
      const result = await runLoadTest({
        scenario,
        total_requests: totalRequests,
        concurrency,
        model,
        api_key: scenario === "rate_limit" ? "sk-gw-demo-tight" : apiKey,
      });
      setLoadResult(result);
      await onDataChanged();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "异步压测执行失败");
    } finally {
      setLoadRunning(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left Panel: Live OpenAI Chat Tester */}
      <div className="space-y-4 lg:col-span-7">
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">
                在线 OpenAI 对话测试台
              </h3>
              <p className="text-xs text-[#64748B]">
                向 <code className="font-mono">/v1/chat/completions</code>{" "}
                发送实时请求并检视网关路由与缓存诊断头
              </p>
            </div>
            <Sparkles className="h-4 w-4 text-[#4F46E5]" />
          </div>

          {/* 4 One-Click Scenario Chips */}
          <div className="mb-3 flex flex-wrap gap-1.5">
            {SCENARIO_CHIPS.map((chip) => (
              <button
                key={chip.id}
                type="button"
                disabled={sending}
                onClick={() => applyScenarioChip(chip)}
                className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-[11px] font-medium text-[#0F172A] hover:border-[#4F46E5] hover:text-[#4F46E5] disabled:opacity-50"
              >
                {chip.label}
              </button>
            ))}
          </div>

          {/* Controls */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                虚拟 API Key
              </span>
              <select
                aria-label="虚拟 API Key"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs text-[#0F172A] focus:border-[#4F46E5] focus:outline-none"
              >
                {DEMO_KEYS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                模型路由
              </span>
              <select
                aria-label="模型路由"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs text-[#0F172A] focus:border-[#4F46E5] focus:outline-none"
              >
                {MODEL_ROUTES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-5 text-xs text-[#475569]">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={stream}
                onChange={(e) => setStream(e.target.checked)}
                className="rounded border-[#CBD5E1] text-[#4F46E5] focus:ring-[#4F46E5]"
              />
              流式输出（SSE）
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={bypassCache}
                onChange={(e) => setBypassCache(e.target.checked)}
                className="rounded border-[#CBD5E1] text-[#4F46E5] focus:ring-[#4F46E5]"
              />
              跳过缓存（<code className="font-mono">X-Cache-Bypass</code>）
            </label>
          </div>

          <div className="mt-3">
            <label
              htmlFor="chat-prompt-input"
              className="mb-1 block text-[11px] font-medium text-[#475569]"
            >
              提示词（Prompt）
            </label>
            <textarea
              id="chat-prompt-input"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="输入提示词以测试路由调度、语义缓存或自动故障转移..."
              className="w-full rounded border border-[#E2E8F0] bg-white p-2.5 text-xs text-[#0F172A] focus:border-[#4F46E5] focus:outline-none"
            />
          </div>

          <div className="mt-3 flex items-center justify-end">
            <button
              type="button"
              disabled={sending || !prompt.trim()}
              onClick={() => handleSendChat()}
              className="inline-flex items-center gap-1.5 rounded bg-[#4F46E5] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#4338CA] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {sending ? "发送中..." : "发送对话请求"}
            </button>
          </div>
        </div>

        {/* Chat Response & Gateway Headers */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="text-xs font-semibold text-[#64748B]">
              响应内容与网关诊断响应头
            </h4>
            {chatResult && <HttpStatusBadge code={chatResult.status} />}
          </div>

          {chatError && (
            <div className="mb-3 rounded border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
              {chatError}
            </div>
          )}

          {chatResult && (
            <div className="mb-3 grid grid-cols-2 gap-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 sm:grid-cols-3">
              <HeaderReadout
                label="X-Cache"
                value={<CacheBadge status={chatResult.headers.cache || "—"} />}
              />
              <HeaderReadout
                label="X-Gateway-Provider"
                value={chatResult.headers.provider || "—"}
              />
              <HeaderReadout
                label="X-Gateway-Model"
                value={chatResult.headers.model || "—"}
              />
              <HeaderReadout
                label="X-Gateway-Latency-Ms"
                value={
                  chatResult.headers.latencyMs
                    ? `${Number(chatResult.headers.latencyMs).toFixed(1)} ms`
                    : "—"
                }
              />
              <HeaderReadout
                label="X-Gateway-Fallback-Count"
                value={chatResult.headers.fallbackCount || "0"}
              />
              <HeaderReadout
                label="Token 用量"
                value={
                  chatResult.usage
                    ? `${chatResult.usage.total_tokens} tok`
                    : "—"
                }
              />
            </div>
          )}

          <div className="min-h-[96px] rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-xs leading-relaxed text-[#0F172A] whitespace-pre-wrap">
            {sending && streamPreview
              ? streamPreview
              : chatResult?.errorMessage
              ? `错误：${chatResult.errorMessage}`
              : chatResult?.content
              ? chatResult.content
              : "暂无响应。请点击上方一键演练场景或输入提示词发送请求。"}
          </div>
        </div>
      </div>

      {/* Right Panel: Chaos Fault Injection + Async Load Test Runner */}
      <div className="space-y-4 lg:col-span-5">
        {/* Chaos Fault Injection Controls */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">
                混沌故障注入
              </h3>
              <p className="text-xs text-[#64748B]">
                向上游节点注入 HTTP 状态码错误、延迟抖动或随机错误率
              </p>
            </div>
            <SlidersHorizontal className="h-4 w-4 text-amber-600" />
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="flex-1">
                <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                  目标上游节点
                </span>
                <select
                  aria-label="目标上游节点"
                  value={selectedProvider}
                  onChange={(e) => setSelectedProvider(e.target.value)}
                  className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs text-[#0F172A]"
                >
                  {providers.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name} ({p.model})
                    </option>
                  ))}
                </select>
              </label>
              {activeProvider && (
                <div className="pt-5">
                  <CircuitBadge state={activeProvider.circuit_state} />
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                  强制状态码
                </span>
                <select
                  aria-label="强制状态码"
                  value={forceStatus}
                  onChange={(e) => setForceStatus(e.target.value)}
                  className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs text-[#0F172A]"
                >
                  <option value="none">无</option>
                  <option value="429">429</option>
                  <option value="502">502</option>
                  <option value="503">503</option>
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                  额外延迟 (ms)
                </span>
                <input
                  type="number"
                  min={0}
                  max={60000}
                  step={50}
                  value={extraLatencyMs}
                  onChange={(e) => setExtraLatencyMs(Number(e.target.value))}
                  className="w-full rounded border border-[#E2E8F0] px-2 py-1.5 font-mono text-xs tabular-nums text-[#0F172A]"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                  错误率 (0–1)
                </span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.1}
                  value={errorRate}
                  onChange={(e) => setErrorRate(Number(e.target.value))}
                  className="w-full rounded border border-[#E2E8F0] px-2 py-1.5 font-mono text-xs tabular-nums text-[#0F172A]"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={chaosBusy}
                onClick={handleApplyChaos}
                className="inline-flex items-center gap-1.5 rounded bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50"
              >
                <Flame className="h-3.5 w-3.5" />
                应用故障配置
              </button>
              <button
                type="button"
                disabled={chaosBusy}
                onClick={handleResetCircuit}
                className="inline-flex items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                重置熔断
              </button>
            </div>

            {chaosMessage && (
              <p className="text-[11px] text-[#475569]">{chaosMessage}</p>
            )}
          </div>
        </div>

        {/* One-Click Async Load Test Runner */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">
                异步并发压测引擎
              </h3>
              <p className="text-xs text-[#64748B]">
                通过{" "}
                <code className="font-mono">POST /api/lab/load-test</code>{" "}
                执行并发流量压测
              </p>
            </div>
            <Play className="h-4 w-4 text-[#4F46E5]" />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="col-span-3 block sm:col-span-1">
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                压测场景
              </span>
              <select
                aria-label="压测场景"
                value={scenario}
                onChange={(e) =>
                  setScenario(e.target.value as LoadTestScenario)
                }
                className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5 text-xs text-[#0F172A]"
              >
                <option value="mixed_cache">混合缓存</option>
                <option value="failover">故障转移</option>
                <option value="rate_limit">限流拦截</option>
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                总请求数
              </span>
              <input
                aria-label="总请求数"
                type="number"
                min={1}
                max={100}
                value={totalRequests}
                onChange={(e) => setTotalRequests(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] px-2 py-1.5 font-mono text-xs tabular-nums text-[#0F172A]"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                并发数
              </span>
              <input
                aria-label="并发数"
                type="number"
                min={1}
                max={20}
                value={concurrency}
                onChange={(e) => setConcurrency(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] px-2 py-1.5 font-mono text-xs tabular-nums text-[#0F172A]"
              />
            </label>
          </div>

          <button
            type="button"
            disabled={loadRunning}
            onClick={handleRunLoadTest}
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded bg-[#4F46E5] px-3 py-2 text-xs font-medium text-white hover:bg-[#4338CA] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {loadRunning ? "异步压测执行中..." : "运行异步压测"}
          </button>

          {loadError && (
            <div className="mt-3 rounded border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
              {loadError}
            </div>
          )}

          {loadResult && (
            <div className="mt-3 space-y-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#64748B]">
                <span>
                  压测结果 ·{" "}
                  {LOAD_SCENARIO_LABELS[loadResult.scenario] ??
                    loadResult.scenario}
                </span>
                <span className="font-mono tabular-nums text-[#0F172A]">
                  {loadResult.requests_per_second.toFixed(1)} QPS
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                <StatCell
                  label="成功数"
                  value={`${loadResult.successful_requests}/${loadResult.total_requests}`}
                />
                <StatCell
                  label="P50 / P95 延迟"
                  value={`${formatMs(loadResult.p50_latency_ms)} / ${formatMs(
                    loadResult.p95_latency_ms
                  )}`}
                />
                <StatCell
                  label="精确 / 语义命中"
                  value={`${loadResult.cache_counts["HIT-EXACT"] ?? 0} / ${
                    loadResult.cache_counts["HIT-SEMANTIC"] ?? 0
                  } (${formatPct(loadResult.cache_hit_rate)})`}
                />
                <StatCell
                  label="故障转移"
                  value={`${loadResult.fallback_count} (${formatPct(
                    loadResult.fallback_recovery_rate
                  )})`}
                />
                <StatCell
                  label="429 限流拦截"
                  value={String(loadResult.status_429_count)}
                />
                <StatCell
                  label="总耗时"
                  value={`${loadResult.duration_sec.toFixed(2)}s`}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const HeaderReadout: React.FC<{ label: string; value: React.ReactNode }> = ({
  label,
  value,
}) => (
  <div>
    <div className="text-[10px] font-medium uppercase tracking-wider text-[#64748B]">
      {label}
    </div>
    <div className="mt-0.5 truncate font-mono text-xs tabular-nums text-[#0F172A]">
      {value}
    </div>
  </div>
);

const StatCell: React.FC<{ label: string; value: string }> = ({
  label,
  value,
}) => (
  <div className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5">
    <div className="font-sans text-[10px] text-[#64748B]">{label}</div>
    <div className="mt-0.5 font-semibold text-[#0F172A]">{value}</div>
  </div>
);
