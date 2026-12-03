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
        err instanceof Error ? err.message : "Failed to create key"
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
        err instanceof Error ? err.message : "Failed to update key"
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
        err instanceof Error ? err.message : "Failed to toggle key"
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
        err instanceof Error ? err.message : "Failed to delete key"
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
      setRoutingMsg("Routing & circuit breaker policy saved.");
      await onRefresh();
    } catch (err) {
      setRoutingMsg(
        err instanceof Error ? err.message : "Failed to save routing policy"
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
      setCacheMsg("Cache configuration updated.");
      await onRefresh();
    } catch (err) {
      setCacheMsg(
        err instanceof Error ? err.message : "Failed to update cache config"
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
      setCacheMsg("Cache entries cleared.");
      await onRefresh();
    } catch (err) {
      setCacheMsg(
        err instanceof Error ? err.message : "Failed to clear cache"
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
                Virtual API Keys &amp; Quotas
              </h3>
              <p className="text-xs text-[#64748B]">
                Manage per-tenant RPM/TPM token buckets, spend budgets, and key
                lifecycle
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded bg-[#4F46E5] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#4338CA]"
          >
            <Plus className="h-3.5 w-3.5" />
            New Virtual Key
          </button>
        </div>

        {createdSecret && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
            <div>
              <span className="font-semibold">New API Key Created:</span>{" "}
              <code className="ml-1 rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A] border border-emerald-200">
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
                  <Check className="h-3 w-3" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" /> Copy Secret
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
                Key Name
              </span>
              <input
                type="text"
                required
                aria-label="Key Name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Staging Service"
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
              />
            </label>
            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                RPM Limit
              </span>
              <input
                type="number"
                min={1}
                aria-label="RPM Limit"
                value={newRpm}
                onChange={(e) => setNewRpm(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>
            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                TPM Limit
              </span>
              <input
                type="number"
                min={1}
                aria-label="TPM Limit"
                value={newTpm}
                onChange={(e) => setNewTpm(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>
            <div className="flex items-end gap-2">
              <label className="flex-1">
                <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                  Budget ($)
                </span>
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  aria-label="Budget USD"
                  value={newBudget}
                  onChange={(e) => setNewBudget(Number(e.target.value))}
                  className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
              </label>
              <button
                type="submit"
                disabled={creatingKey}
                className="rounded bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50"
              >
                Create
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
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                <th className="px-4 py-2.5">Name / Prefix</th>
                <th className="px-3 py-2.5">RPM</th>
                <th className="px-3 py-2.5">TPM</th>
                <th className="px-3 py-2.5">Spend / Budget</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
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
                          title="Copy key prefix"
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
                          aria-label={`Edit RPM for ${k.name}`}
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
                          aria-label={`Edit TPM for ${k.name}`}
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
                          aria-label={`Edit budget for ${k.name}`}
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
                        className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${
                          k.active
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : "border-slate-200 bg-slate-100 text-slate-600"
                        }`}
                      >
                        {k.active ? "ACTIVE" : "DISABLED"}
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
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingKeyId(null)}
                              className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] text-[#475569]"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => startEdit(k)}
                            className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                          >
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Delete ${k.name}`}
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
                  Routing &amp; Circuit Breaker Policy
                </h3>
                <p className="text-xs text-[#64748B]">
                  Live configuration via <code className="font-mono">PUT /api/routing</code>
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="col-span-2">
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                Routing Strategy
              </span>
              <select
                aria-label="Routing Strategy"
                value={policy}
                onChange={(e) => setPolicy(e.target.value as RoutingPolicy)}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs text-[#0F172A]"
              >
                <option value="priority">priority (Ordered Failover)</option>
                <option value="weighted">weighted (Traffic Split)</option>
                <option value="lowest_latency">
                  lowest_latency (EWMA Adaptive)
                </option>
              </select>
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                Failure Threshold
              </span>
              <input
                type="number"
                min={1}
                aria-label="Failure Threshold"
                value={failureThreshold}
                onChange={(e) => setFailureThreshold(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                Recovery Timeout (sec)
              </span>
              <input
                type="number"
                min={0}
                step={1}
                aria-label="Recovery Timeout"
                value={recoveryTimeout}
                onChange={(e) => setRecoveryTimeout(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>

            <label className="col-span-2">
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                Half-Open Probe Max Calls
              </span>
              <input
                type="number"
                min={1}
                aria-label="Half-Open Probe Max Calls"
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
              Save Routing Policy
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
                  Dual-Layer Cache Configuration
                </h3>
                <p className="text-xs text-[#64748B]">
                  Exact SHA-256 + Semantic Vector Similarity Cache
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={savingCache}
              onClick={handleClearCache}
              className="rounded border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
            >
              Clear Cache
            </button>
          </div>

          {cacheStats && (
            <div className="grid grid-cols-4 gap-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 font-mono text-xs tabular-nums">
              <div>
                <div className="font-sans text-[10px] text-[#64748B]">
                  Entries
                </div>
                <div className="font-semibold text-[#0F172A]">
                  {cacheStats.entries}
                </div>
              </div>
              <div>
                <div className="font-sans text-[10px] text-[#64748B]">
                  Exact Hits
                </div>
                <div className="font-semibold text-emerald-700">
                  {cacheStats.exact_hits}
                </div>
              </div>
              <div>
                <div className="font-sans text-[10px] text-[#64748B]">
                  Semantic
                </div>
                <div className="font-semibold text-[#4F46E5]">
                  {cacheStats.semantic_hits}
                </div>
              </div>
              <div>
                <div className="font-sans text-[10px] text-[#64748B]">
                  Hit Rate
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
              Enable Dual-Layer Response Cache
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                Similarity (0–1)
              </span>
              <input
                type="number"
                min={0}
                max={1}
                step={0.01}
                aria-label="Similarity Threshold"
                value={similarityThreshold}
                onChange={(e) => setSimilarityThreshold(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                TTL (sec)
              </span>
              <input
                type="number"
                min={1}
                aria-label="Cache TTL"
                value={ttlSeconds}
                onChange={(e) => setTtlSeconds(Number(e.target.value))}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[#475569]">
                Max Entries
              </span>
              <input
                type="number"
                min={1}
                aria-label="Max Entries"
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
              Save Cache Config
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
