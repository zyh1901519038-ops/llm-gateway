import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  FlaskConical,
  KeyRound,
  ListTree,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type {
  CacheStats,
  HealthResponse,
  NavTab,
  OverviewResponse,
  RoutingConfig,
  VirtualKey,
} from "./types";
import {
  fetchCacheStats,
  fetchHealth,
  fetchKeys,
  fetchOverview,
  fetchRouting,
} from "./api";
import { OverviewView } from "./views/OverviewView";
import { ChaosLabView } from "./views/ChaosLabView";
import { TracesView } from "./views/TracesView";
import { KeysPoliciesView } from "./views/KeysPoliciesView";

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "overview", label: "总览大盘", icon: Activity },
  { id: "chaos-lab", label: "混沌演练台", icon: FlaskConical },
  { id: "traces", label: "请求审计", icon: ListTree },
  { id: "keys-policies", label: "密钥与策略", icon: KeyRound },
];

const POLICY_LABELS: Record<string, string> = {
  priority: "优先级 (priority)",
  weighted: "权重分流 (weighted)",
  lowest_latency: "最低延迟 (EWMA)",
};

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<NavTab>("overview");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [routing, setRouting] = useState<RoutingConfig | null>(null);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [keys, setKeys] = useState<VirtualKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  const loadAll = useCallback(async (isInitial = false) => {
    if (isInitial) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    try {
      const [h, ov, rt, cs, ks] = await Promise.all([
        fetchHealth(),
        fetchOverview(),
        fetchRouting(),
        fetchCacheStats(),
        fetchKeys(),
      ]);
      setHealth(h);
      setOverview(ov);
      setRouting(rt);
      setCacheStats(cs);
      setKeys(ks);
      setRefreshToken((n) => n + 1);
    } catch {
      // keep previous state if a transient refresh fails
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(true);
  }, [loadAll]);

  const providers = overview?.providers ?? health?.providers ?? [];

  return (
    <div className="flex min-h-screen flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Compact Top Header Bar */}
      <header className="sticky top-0 z-30 flex h-12 items-center justify-between border-b border-[#E2E8F0] bg-white px-4">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#4F46E5]" />
            <span className="text-sm font-semibold tracking-tight text-[#0F172A]">
              Aegis 大模型 API 网关
            </span>
          </div>

          <span className="h-4 w-px bg-[#E2E8F0]" />

          {/* Live Health Dot */}
          <span
            className="inline-flex items-center gap-1.5 text-xs text-[#475569]"
            title="网关健康状态"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                health?.status === "ok"
                  ? "bg-emerald-500"
                  : health?.status === "degraded"
                  ? "bg-amber-500"
                  : "bg-slate-300"
              }`}
            />
            <span className="text-[11px] font-medium">
              {health?.status === "ok"
                ? "运行正常"
                : health?.status === "degraded"
                ? "服务降级"
                : "连接中"}
            </span>
          </span>

          {health?.public_demo_mode && (
            <span className="hidden rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-[#4F46E5] sm:inline-flex">
              公共演示模式
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          {routing && (
            <span className="hidden items-center gap-1 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[11px] text-[#475569] md:inline-flex">
              路由策略：
              <strong className="font-mono font-semibold text-[#0F172A]">
                {POLICY_LABELS[routing.policy] ?? routing.policy}
              </strong>
            </span>
          )}

          <button
            type="button"
            onClick={() => loadAll(false)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-[#475569] ${
                refreshing ? "animate-spin" : ""
              }`}
            />
            刷新
          </button>
        </div>
      </header>

      {/* Body: Fixed Left Sidebar + Main Content */}
      <div className="flex flex-1">
        <aside className="w-52 shrink-0 border-r border-[#E2E8F0] bg-white px-2.5 py-4">
          <nav aria-label="主导航" className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-medium transition-colors ${
                    isActive
                      ? "bg-indigo-50 text-[#4F46E5]"
                      : "text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 ${
                      isActive ? "text-[#4F46E5]" : "text-[#64748B]"
                    }`}
                  />
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="mt-6 border-t border-[#E2E8F0] px-3 pt-4 text-[11px] text-[#64748B]">
            <div className="font-medium text-[#475569]">控制平面</div>
            <div className="mt-1 font-mono tabular-nums">
              {providers.length} 个上游 · {keys.length} 个密钥
            </div>
          </div>
        </aside>

        <main className="flex-1 overflow-x-hidden p-5">
          <div className="mx-auto max-w-7xl">
            {activeTab === "overview" && (
              <OverviewView
                overview={overview}
                loading={loading}
                onRefresh={() => loadAll(false)}
              />
            )}
            {activeTab === "chaos-lab" && (
              <ChaosLabView
                providers={providers}
                onDataChanged={() => loadAll(false)}
              />
            )}
            {activeTab === "traces" && (
              <TracesView
                providers={providers}
                keys={keys}
                refreshToken={refreshToken}
              />
            )}
            {activeTab === "keys-policies" && (
              <KeysPoliciesView
                keys={keys}
                routing={routing}
                cacheStats={cacheStats}
                onRefresh={() => loadAll(false)}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
};

export default App;
