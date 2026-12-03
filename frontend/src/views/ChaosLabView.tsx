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
  { label: "sk-gw-demo-prod (Production · 120 RPM)", value: "sk-gw-demo-prod" },
  { label: "sk-gw-demo-dev (Development · 60 RPM)", value: "sk-gw-demo-dev" },
  { label: "sk-gw-demo-tight (Rate-limit demo · 5 RPM)", value: "sk-gw-demo-tight" },
];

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
    label: "Standard Query",
    apiKey: "sk-gw-demo-prod",
    model: "gpt-4o-route",
    prompt: "Explain how a circuit breaker recovers after upstream failures.",
    bypassCache: false,
    stream: false,
  },
  {
    id: "semantic",
    label: "Paraphrased Query (Semantic Cache)",
    apiKey: "sk-gw-demo-prod",
    model: "gpt-4o-route",
    prompt:
      "Please describe how a circuit breaker recovers after repeated upstream failures.",
    bypassCache: false,
    stream: false,
  },
  {
    id: "tight-429",
    label: "Tight Key Burst (429)",
    apiKey: "sk-gw-demo-tight",
    model: "gpt-4o-route",
    prompt: "Explain token bucket rate limiting for API requests.",
    bypassCache: true,
    stream: false,
  },
  {
    id: "failover",
    label: "Outage Failover Test",
    apiKey: "sk-gw-demo-prod",
    model: "gpt-4o-route",
    prompt: "Explain weighted provider routing and automatic failover.",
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
    "Explain how a circuit breaker recovers after upstream failures."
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
      setChatError(err instanceof Error ? err.message : "Chat request failed");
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
      setChaosMessage(`Updated fault profile for ${selectedProvider}`);
      await onDataChanged();
    } catch (err) {
      setChaosMessage(
        err instanceof Error ? err.message : "Failed to update chaos"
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
      setChaosMessage(`Circuit reset to CLOSED for ${selectedProvider}`);
      await onDataChanged();
    } catch (err) {
      setChaosMessage(
        err instanceof Error ? err.message : "Failed to reset circuit"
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
      setLoadError(err instanceof Error ? err.message : "Load test failed");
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
                Live OpenAI Chat Tester
              </h3>
              <p className="text-xs text-[#64748B]">
                Send live requests to <code className="font-mono">/v1/chat/completions</code>{" "}
                and inspect gateway routing headers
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
                Virtual API Key
              </span>
              <select
                aria-label="Virtual API Key"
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
                Model Route
              </span>
              <select
                aria-label="Model Route"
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
              Stream (SSE)
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={bypassCache}
                onChange={(e) => setBypassCache(e.target.checked)}
                className="rounded border-[#CBD5E1] text-[#4F46E5] focus:ring-[#4F46E5]"
              />
              Bypass Cache (<code className="font-mono">X-Cache-Bypass</code>)
            </label>
          </div>

          <div className="mt-3">
            <label
              htmlFor="chat-prompt-input"
              className="mb-1 block text-[11px] font-medium text-[#475569]"
            >
              Prompt
            </label>
            <textarea
              id="chat-prompt-input"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Enter prompt to test routing, semantic cache, or failover..."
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
              {sending ? "Sending..." : "Send Completion"}
            </button>
          </div>
        </div>

        {/* Chat Response & Gateway Headers */}
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
              Response &amp; Gateway Headers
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
                label="Usage Tokens"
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
              ? `Error: ${chatResult.errorMessage}`
              : chatResult?.content
              ? chatResult.content
              : "No response yet. Pick a scenario chip or send a prompt above."}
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
                Chaos Fault Injection
              </h3>
              <p className="text-xs text-[#64748B]">
                Inject upstream HTTP errors, latency spikes, or probabilistic
                faults
              </p>
            </div>
            <SlidersHorizontal className="h-4 w-4 text-amber-600" />
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="flex-1">
                <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                  Target Provider
                </span>
                <select
                  aria-label="Target Provider"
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
                  Force Status
                </span>
                <select
                  aria-label="Force Status"
                  value={forceStatus}
                  onChange={(e) => setForceStatus(e.target.value)}
                  className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs text-[#0F172A]"
                >
                  <option value="none">None</option>
                  <option value="429">429</option>
                  <option value="502">502</option>
                  <option value="503">503</option>
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                  Extra Latency (ms)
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
                  Error Rate (0–1)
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
                Apply Fault
              </button>
              <button
                type="button"
                disabled={chaosBusy}
                onClick={handleResetCircuit}
                className="inline-flex items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Circuit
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
                Async Load Test Runner
              </h3>
              <p className="text-xs text-[#64748B]">
                Execute concurrent workload via{" "}
                <code className="font-mono">POST /api/lab/load-test</code>
              </p>
            </div>
            <Play className="h-4 w-4 text-[#4F46E5]" />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="col-span-3 block sm:col-span-1">
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                Scenario
              </span>
              <select
                aria-label="Load Test Scenario"
                value={scenario}
                onChange={(e) =>
                  setScenario(e.target.value as LoadTestScenario)
                }
                className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs text-[#0F172A]"
              >
                <option value="mixed_cache">mixed_cache</option>
                <option value="failover">failover</option>
                <option value="rate_limit">rate_limit</option>
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                Requests
              </span>
              <input
                aria-label="Total Requests"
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
                Concurrency
              </span>
              <input
                aria-label="Concurrency"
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
            {loadRunning ? "Running Async Load Test..." : "Run Load Test"}
          </button>

          {loadError && (
            <div className="mt-3 rounded border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
              {loadError}
            </div>
          )}

          {loadResult && (
            <div className="mt-3 space-y-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                <span>Result · {loadResult.scenario}</span>
                <span className="font-mono tabular-nums text-[#0F172A]">
                  {loadResult.requests_per_second.toFixed(1)} req/s
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                <StatCell
                  label="Success"
                  value={`${loadResult.successful_requests}/${loadResult.total_requests}`}
                />
                <StatCell
                  label="P50 / P95"
                  value={`${formatMs(loadResult.p50_latency_ms)} / ${formatMs(
                    loadResult.p95_latency_ms
                  )}`}
                />
                <StatCell
                  label="Exact / Semantic"
                  value={`${loadResult.cache_counts["HIT-EXACT"] ?? 0} / ${
                    loadResult.cache_counts["HIT-SEMANTIC"] ?? 0
                  } (${formatPct(loadResult.cache_hit_rate)})`}
                />
                <StatCell
                  label="Failovers"
                  value={`${loadResult.fallback_count} (${formatPct(
                    loadResult.fallback_recovery_rate
                  )})`}
                />
                <StatCell
                  label="429 Blocked"
                  value={String(loadResult.status_429_count)}
                />
                <StatCell
                  label="Duration"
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
