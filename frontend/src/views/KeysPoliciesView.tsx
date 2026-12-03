import React, { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Database,
  KeyRound,
  Plus,
  Route,
  Save,
  Trash2,
} from "lucide-react";
import type {
  CacheStats,
  RoutingConfig,
  RoutingPolicy,
  VirtualKey,
} from "../types";
import {
  clearCache,
  createKey,
  deleteKey,
  patchKey,
  updateCacheConfig,
  updateRouting,
} from "../api";
import { formatNumber, formatPct, formatUsd } from "../utils/format";

interface KeysPoliciesViewProps {
  keys: VirtualKey[];
  routing: RoutingConfig | null;
  cacheStats: CacheStats | null;
  onRefresh: () => Promise<void> | void;
}

export const KeysPoliciesView: React.FC<KeysPoliciesViewProps> = ({
  keys,
  routing,
  cacheStats,
  onRefresh,
}) => {
  // Create key modal / form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState("");
  const [newRpm, setNewRpm] = useState(60);
  const [newTpm, setNewTpm] = useState(40000);
  const [newBudget, setNewBudget] = useState(15);
  const [creatingKey, setCreatingKey] = useState(false);
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Inline key editing
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [editRpm, setEditRpm] = useState(60);
  const [editTpm, setEditTpm] = useState(40000);
  const [editBudget, setEditBudget] = useState(15);
  const [keyActionError, setKeyActionError] = useState<string | null>(null);

  // Routing form
  const [policy, setPolicy] = useState<RoutingPolicy>(
    routing?.policy ?? "priority"
  );
  const [failureThreshold, setFailureThreshold] = useState(
    routing?.failure_threshold ?? 3
  );
  const [recoveryTimeout, setRecoveryTimeout] = useState(
    routing?.recovery_timeout_sec ?? 15
  );
  const [halfOpenMax, setHalfOpenMax] = useState(
    routing?.half_open_max_calls ?? 2
  );
  const [savingRouting, setSavingRouting] = useState(false);
  const [routingMsg, setRoutingMsg] = useState<string | null>(null);

  // Cache form
  const [cacheEnabled, setCacheEnabled] = useState(
    cacheStats?.config.enabled ?? true
  );
  const [similarityThreshold, setSimilarityThreshold] = useState(
    cacheStats?.config.similarity_threshold ?? 0.85
  );
  const [ttlSeconds, setTtlSeconds] = useState(
    cacheStats?.config.ttl_seconds ?? 300
  );
  const [maxEntries, setMaxEntries] = useState(
    cacheStats?.config.max_entries ?? 500
  );
  const [savingCache, setSavingCache] = useState(false);
  const [cacheMsg, setCacheMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!routing) return;
    setPolicy(routing.policy);
    setFailureThreshold(routing.failure_threshold);
    setRecoveryTimeout(routing.recovery_timeout_sec);
    setHalfOpenMax(routing.half_open_max_calls);
  }, [routing]);

  useEffect(() => {
    if (!cacheStats) return;
    setCacheEnabled(cacheStats.config.enabled);
    setSimilarityThreshold(cacheStats.config.similarity_threshold);
    setTtlSeconds(cacheStats.config.ttl_seconds);
    setMaxEntries(cacheStats.config.max_entries);
  }, [cacheStats]);

  const copyText = async (text: string, markerId: string) => {
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      // ignore clipboard errors in restricted contexts
    }
    setCopiedId(markerId);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreatingKey(true);
    setKeyActionError(null);
    try {
      const created = await createKey({
        name: newName.trim(),
        rpm: Number(newRpm),
        tpm: Number(newTpm),
        budget_usd: Number(newBudget),
        active: true,
      });
      setCreatedSecret(created.api_key ?? null);
      setNewName("");
      setShowCreateForm(false);
      await onRefresh();
    } catch (err) {
      setKeyActionError(
        err instanceof Error ? err.message : "创建虚拟密钥失败"
      );
    } finally {
      setCreatingKey(false);
    }
  };

  const startEdit = (k: VirtualKey) => {
    setEditingKeyId(k.id);
    setEditRpm(k.rpm);
    setEditTpm(k.tpm);
    setEditBudget(k.budget_usd);
  };

  const saveEdit = async (keyId: string) => {
    setKeyActionError(null);
    try {
      await patchKey(keyId, {
        rpm: Number(editRpm),
        tpm: Number(editTpm),
        budget_usd: Number(editBudget),
      });
      setEditingKeyId(null);
      await onRefresh();
    } catch (err) {
      setKeyActionError(
        err instanceof Error ? err.message : "更新密钥配额失败"
      );
    }
  };

  const toggleActive = async (k: VirtualKey) => {
    setKeyActionError(null);
    try {
      await patchKey(k.id, { active: !k.active });
      await onRefresh();
    } catch (err) {
      setKeyActionError(
        err instanceof Error ? err.message : "切换密钥状态失败"
      );
    }
  };

  const handleDeleteKey = async (keyId: string) => {
    setKeyActionError(null);
    try {
      await deleteKey(keyId);
      await onRefresh();
    } catch (err) {
      setKeyActionError(
        err instanceof Error ? err.message : "删除虚拟密钥失败"
      );
    }
  };

  const handleSaveRouting = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRouting(true);
    setRoutingMsg(null);
    try {
      await updateRouting({
        policy,
        failure_threshold: Number(failureThreshold),
        recovery_timeout_sec: Number(recoveryTimeout),
        half_open_max_calls: Number(halfOpenMax),
      });
      setRoutingMsg("路由与熔断策略已保存。");
      await onRefresh();
    } catch (err) {
      setRoutingMsg(
        err instanceof Error ? err.message : "保存路由策略失败"
      );
    } finally {
      setSavingRouting(false);
    }
  };

  const handleSaveCache = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCache(true);
    setCacheMsg(null);
    try {
      await updateCacheConfig({
        enabled: cacheEnabled,
        similarity_threshold: Number(similarityThreshold),
        ttl_seconds: Number(ttlSeconds),
        max_entries: Number(maxEntries),
      });
      setCacheMsg("双层缓存配置已更新。");
      await onRefresh();
    } catch (err) {
      setCacheMsg(
        err instanceof Error ? err.message : "更新缓存配置失败"
      );
    } finally {
      setSavingCache(false);
    }
  };

  const handleClearCache = async () => {
    setSavingCache(true);
    setCacheMsg(null);
    try {
      await clearCache();
      setCacheMsg("缓存条目已清空。");
      await onRefresh();
    } catch (err) {
      setCacheMsg(
        err instanceof Error ? err.message : "清空缓存失败"
      );
    } finally {
      setSavingCache(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Virtual API Keys Section */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] px-4 py-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#4F46E5]" />
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">
                虚拟 API Key 与配额管理
              </h3>
              <p className="text-xs text-[#64748B]">
                管理多租户 RPM/TPM 令牌桶配额、消费预算上限与密钥生命周期
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded bg-[#4F46E5] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#4338CA]"
          >
            <Plus className="h-3.5 w-3.5" />
            新建虚拟密钥
          </button>
        </div>

        {createdSecret && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
            <div>
              <span className="font-semibold">新虚拟密钥已生成：</span>{" "}
              <code className="ml-1 rounded border border-emerald-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A]">
                {createdSecret}
              </code>
            </div>
            <button
              type="button"
              onClick={() => copyText(createdSecret, "created-secret")}
              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
            >
              {copiedId === "created-secret" ? (
                <>
                  <Check className="h-3 w-3" /> 已复制
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" /> 复制密钥
                </>
              )}
            </button>
          </div>
        )}

        {showCreateForm && (
          <form
            onSubmit={handleCreateKey}
            className="grid grid-cols-1 gap-3 border-b border-[#E2E8F0] bg-[#F8FAFC] p-4 sm:grid-cols-5"
          >
            <label className="sm:col-span-2">
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                密钥名称
              </span>
              <input
                type="text"
                required
                aria-label="密钥名称"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="例如：预发环境服务"
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
              />
            </label>
            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                RPM 上限
              </span>
              <input
                type="number"
                min={1}
                aria-label="RPM 上限"
                value={newRpm}
                onChange={(e) => setNewRpm(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>
            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                TPM 上限
              </span>
              <input
                type="number"
                min={1}
                aria-label="TPM 上限"
                value={newTpm}
                onChange={(e) => setNewTpm(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>
            <div className="flex items-end gap-2">
              <label className="flex-1">
                <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                  预算上限 ($)
                </span>
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  aria-label="预算上限"
                  value={newBudget}
                  onChange={(e) => setNewBudget(Number(e.target.value))}
                  className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
              </label>
              <button
                type="submit"
                disabled={creatingKey}
                className="whitespace-nowrap rounded bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50"
              >
                创建
              </button>
            </div>
          </form>
        )}

        {keyActionError && (
          <div className="border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">
            {keyActionError}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-medium text-[#64748B]">
                <th className="px-4 py-2.5">名称 / 前缀</th>
                <th className="px-3 py-2.5">RPM</th>
                <th className="px-3 py-2.5">TPM</th>
                <th className="px-3 py-2.5">已用 / 预算</th>
                <th className="px-3 py-2.5">状态</th>
                <th className="px-4 py-2.5 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {keys.map((k) => {
                const isEditing = editingKeyId === k.id;
                return (
                  <tr key={k.id} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#0F172A]">{k.name}</div>
                      <div className="flex items-center gap-1.5 font-mono text-[11px] text-[#64748B]">
                        <span>{k.prefix}•••</span>
                        <button
                          type="button"
                          title="复制密钥前缀"
                          onClick={() => copyText(k.prefix, k.id)}
                          className="text-[#64748B] hover:text-[#0F172A]"
                        >
                          {copiedId === k.id ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="number"
                          min={1}
                          aria-label={`编辑 ${k.name} 的 RPM`}
                          value={editRpm}
                          onChange={(e) => setEditRpm(Number(e.target.value))}
                          className="w-20 rounded border border-[#CBD5E1] px-1.5 py-0.5 text-xs"
                        />
                      ) : (
                        formatNumber(k.rpm)
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="number"
                          min={1}
                          aria-label={`编辑 ${k.name} 的 TPM`}
                          value={editTpm}
                          onChange={(e) => setEditTpm(Number(e.target.value))}
                          className="w-24 rounded border border-[#CBD5E1] px-1.5 py-0.5 text-xs"
                        />
                      ) : (
                        formatNumber(k.tpm)
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="number"
                          min={0}
                          step={0.5}
                          aria-label={`编辑 ${k.name} 的预算`}
                          value={editBudget}
                          onChange={(e) =>
                            setEditBudget(Number(e.target.value))
                          }
                          className="w-20 rounded border border-[#CBD5E1] px-1.5 py-0.5 text-xs"
                        />
                      ) : (
                        <span>
                          {formatUsd(k.spent_usd)} / {formatUsd(k.budget_usd)}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleActive(k)}
                        className={`whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-medium ${
                          k.active
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : "border-slate-200 bg-slate-100 text-slate-600"
                        }`}
                      >
                        {k.active ? "已启用" : "已禁用"}
                      </button>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              onClick={() => saveEdit(k.id)}
                              className="rounded bg-[#4F46E5] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#4338CA]"
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingKeyId(null)}
                              className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] text-[#475569]"
                            >
                              取消
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => startEdit(k)}
                            className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                          >
                            编辑
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`删除 ${k.name}`}
                          onClick={() => handleDeleteKey(k.id)}
                          className="rounded border border-rose-200 bg-white p-1 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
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

      {/* Bottom 2-Column Policy Editors */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Routing & Circuit Breaker Policy Editor */}
        <form
          onSubmit={handleSaveRouting}
          className="rounded-lg border border-[#E2E8F0] bg-white p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Route className="h-4 w-4 text-[#4F46E5]" />
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  路由与熔断策略配置
                </h3>
                <p className="text-xs text-[#64748B]">
                  通过 <code className="font-mono">PUT /api/routing</code> 实时生效
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="col-span-2">
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                路由策略
              </span>
              <select
                aria-label="路由策略"
                value={policy}
                onChange={(e) => setPolicy(e.target.value as RoutingPolicy)}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs text-[#0F172A]"
              >
                <option value="priority">priority（优先级顺序故障转移）</option>
                <option value="weighted">weighted（加权流量分流）</option>
                <option value="lowest_latency">
                  lowest_latency（EWMA 最低延迟自适应）
                </option>
              </select>
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                熔断失败阈值
              </span>
              <input
                type="number"
                min={1}
                aria-label="熔断失败阈值"
                value={failureThreshold}
                onChange={(e) => setFailureThreshold(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                熔断恢复冷却（秒）
              </span>
              <input
                type="number"
                min={0}
                step={1}
                aria-label="熔断恢复冷却"
                value={recoveryTimeout}
                onChange={(e) => setRecoveryTimeout(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>

            <label className="col-span-2">
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                半开探测最大请求数
              </span>
              <input
                type="number"
                min={1}
                aria-label="半开探测最大请求数"
                value={halfOpenMax}
                onChange={(e) => setHalfOpenMax(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-[#475569]">
              {routingMsg ?? ""}
            </span>
            <button
              type="submit"
              disabled={savingRouting}
              className="inline-flex items-center gap-1.5 rounded bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              保存路由策略
            </button>
          </div>
        </form>

        {/* Dual-Layer Cache Configuration & Stats */}
        <form
          onSubmit={handleSaveCache}
          className="rounded-lg border border-[#E2E8F0] bg-white p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-emerald-600" />
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  双层缓存配置与统计
                </h3>
                <p className="text-xs text-[#64748B]">
                  SHA-256 精确缓存 + 纯 NumPy 语义向量相似度缓存
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={savingCache}
              onClick={handleClearCache}
              className="rounded border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
            >
              清空缓存
            </button>
          </div>

          {cacheStats && (
            <div className="grid grid-cols-4 gap-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 font-mono text-xs tabular-nums">
              <div>
                <div className="font-sans text-[10px] text-[#64748B]">
                  缓存条目
                </div>
                <div className="font-semibold text-[#0F172A]">
                  {cacheStats.entries}
                </div>
              </div>
              <div>
                <div className="font-sans text-[10px] text-[#64748B]">
                  精确命中
                </div>
                <div className="font-semibold text-emerald-700">
                  {cacheStats.exact_hits}
                </div>
              </div>
              <div>
                <div className="font-sans text-[10px] text-[#64748B]">
                  语义命中
                </div>
                <div className="font-semibold text-[#4F46E5]">
                  {cacheStats.semantic_hits}
                </div>
              </div>
              <div>
                <div className="font-sans text-[10px] text-[#64748B]">
                  总命中率
                </div>
                <div className="font-semibold text-[#0F172A]">
                  {formatPct(cacheStats.hit_rate)}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <label className="col-span-3 inline-flex cursor-pointer items-center gap-2 text-xs text-[#0F172A]">
              <input
                type="checkbox"
                checked={cacheEnabled}
                onChange={(e) => setCacheEnabled(e.target.checked)}
                className="rounded border-[#CBD5E1] text-[#4F46E5]"
              />
              启用双层响应缓存
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                相似度阈值 (0–1)
              </span>
              <input
                type="number"
                min={0}
                max={1}
                step={0.01}
                aria-label="语义相似度阈值"
                value={similarityThreshold}
                onChange={(e) => setSimilarityThreshold(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                TTL（秒）
              </span>
              <input
                type="number"
                min={1}
                aria-label="缓存过期时间"
                value={ttlSeconds}
                onChange={(e) => setTtlSeconds(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                最大条目数
              </span>
              <input
                type="number"
                min={1}
                aria-label="最大缓存条目数"
                value={maxEntries}
                onChange={(e) => setMaxEntries(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-[#475569]">
              {cacheMsg ?? ""}
            </span>
            <button
              type="submit"
              disabled={savingCache}
              className="inline-flex items-center gap-1.5 rounded bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              保存缓存配置
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
