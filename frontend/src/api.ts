import type {
  CacheConfig,
  CacheStats,
  ChaosPatchPayload,
  ChatExecutionResult,
  GatewayChatHeaders,
  HealthResponse,
  KeyCreatePayload,
  KeyPatchPayload,
  LoadTestPayload,
  LoadTestResult,
  OverviewResponse,
  ProviderSnapshot,
  RoutingConfig,
  TraceFilters,
  TraceRecord,
  TracesResponse,
  VirtualKey,
} from "./types";

async function parseJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `Request failed with HTTP ${response.status}`;
    try {
      const payload = await response.json();
      if (typeof payload?.detail === "string") {
        message = payload.detail;
      } else if (typeof payload?.error?.message === "string") {
        message = payload.error.message;
      }
    } catch {
      // ignore non-json errors
    }
    throw new Error(message);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/health");
  return parseJson<HealthResponse>(res);
}

export async function fetchOverview(): Promise<OverviewResponse> {
  const res = await fetch("/api/overview");
  return parseJson<OverviewResponse>(res);
}

export async function fetchProviders(): Promise<ProviderSnapshot[]> {
  const res = await fetch("/api/providers");
  return parseJson<ProviderSnapshot[]>(res);
}

export async function updateProviderChaos(
  name: string,
  patch: ChaosPatchPayload
): Promise<ProviderSnapshot> {
  const res = await fetch(`/api/providers/${encodeURIComponent(name)}/chaos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return parseJson<ProviderSnapshot>(res);
}

export async function resetProviderCircuit(
  name: string
): Promise<ProviderSnapshot> {
  const res = await fetch(
    `/api/providers/${encodeURIComponent(name)}/reset-circuit`,
    { method: "POST" }
  );
  return parseJson<ProviderSnapshot>(res);
}

export async function fetchRouting(): Promise<RoutingConfig> {
  const res = await fetch("/api/routing");
  return parseJson<RoutingConfig>(res);
}

export async function updateRouting(
  patch: Partial<RoutingConfig>
): Promise<RoutingConfig> {
  const res = await fetch("/api/routing", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return parseJson<RoutingConfig>(res);
}

export async function fetchCacheStats(): Promise<CacheStats> {
  const res = await fetch("/api/cache/stats");
  return parseJson<CacheStats>(res);
}

export async function updateCacheConfig(
  patch: Partial<CacheConfig>
): Promise<CacheStats> {
  const res = await fetch("/api/cache/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return parseJson<CacheStats>(res);
}

export async function clearCache(): Promise<CacheStats> {
  const res = await fetch("/api/cache/clear", { method: "POST" });
  return parseJson<CacheStats>(res);
}

export async function fetchTraces(
  filters: TraceFilters = {}
): Promise<TracesResponse> {
  const params = new URLSearchParams();
  if (filters.key_id) params.set("key_id", filters.key_id);
  if (filters.provider) params.set("provider", filters.provider);
  if (filters.cache_status) params.set("cache_status", filters.cache_status);
  if (filters.status_code !== undefined && filters.status_code !== "") {
    params.set("status_code", String(filters.status_code));
  }
  if (filters.search) params.set("search", filters.search);
  if (filters.limit !== undefined) params.set("limit", String(filters.limit));
  if (filters.offset !== undefined) params.set("offset", String(filters.offset));
  const query = params.toString();
  const res = await fetch(`/api/traces${query ? `?${query}` : ""}`);
  return parseJson<TracesResponse>(res);
}

export async function fetchTraceDetail(
  requestId: string
): Promise<TraceRecord> {
  const res = await fetch(`/api/traces/${encodeURIComponent(requestId)}`);
  return parseJson<TraceRecord>(res);
}

export async function fetchKeys(): Promise<VirtualKey[]> {
  const res = await fetch("/api/keys");
  return parseJson<VirtualKey[]>(res);
}

export async function createKey(
  payload: KeyCreatePayload
): Promise<VirtualKey> {
  const res = await fetch("/api/keys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJson<VirtualKey>(res);
}

export async function patchKey(
  keyId: string,
  payload: KeyPatchPayload
): Promise<VirtualKey> {
  const res = await fetch(`/api/keys/${encodeURIComponent(keyId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJson<VirtualKey>(res);
}

export async function deleteKey(keyId: string): Promise<void> {
  const res = await fetch(`/api/keys/${encodeURIComponent(keyId)}`, {
    method: "DELETE",
  });
  return parseJson<void>(res);
}

export async function runLoadTest(
  payload: LoadTestPayload
): Promise<LoadTestResult> {
  const res = await fetch("/api/lab/load-test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJson<LoadTestResult>(res);
}

function extractGatewayHeaders(headers: Headers): GatewayChatHeaders {
  return {
    requestId: headers.get("X-Gateway-Request-Id") ?? "",
    provider: headers.get("X-Gateway-Provider") ?? "",
    model: headers.get("X-Gateway-Model") ?? "",
    cache: headers.get("X-Cache") ?? "",
    latencyMs: headers.get("X-Gateway-Latency-Ms") ?? "",
    fallbackCount: headers.get("X-Gateway-Fallback-Count") ?? "0",
    retryAfter: headers.get("Retry-After") ?? undefined,
  };
}

export async function sendChatCompletion(options: {
  apiKey: string;
  model: string;
  prompt: string;
  stream: boolean;
  bypassCache: boolean;
  onChunk?: (accumulatedText: string) => void;
}): Promise<ChatExecutionResult> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${options.apiKey}`,
  };
  if (options.bypassCache) {
    headers["X-Cache-Bypass"] = "true";
  }

  const res = await fetch("/v1/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: options.model,
      messages: [{ role: "user", content: options.prompt }],
      stream: options.stream,
      ...(options.stream ? { stream_options: { include_usage: true } } : {}),
    }),
  });

  const gwHeaders = extractGatewayHeaders(res.headers);

  if (!res.ok) {
    let errorMessage = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      errorMessage =
        errBody?.error?.message ?? errBody?.detail ?? `HTTP ${res.status}`;
    } catch {
      // ignore
    }
    return {
      status: res.status,
      content: "",
      errorMessage,
      headers: gwHeaders,
    };
  }

  if (!options.stream || !res.body) {
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content ?? "";
    return {
      status: res.status,
      content,
      headers: gwHeaders,
      usage: data?.usage,
    };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let accumulated = "";
  let finalUsage: ChatExecutionResult["usage"];

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload);
        const delta = parsed?.choices?.[0]?.delta?.content;
        if (typeof delta === "string") {
          accumulated += delta;
          options.onChunk?.(accumulated);
        }
        if (parsed?.usage) {
          finalUsage = parsed.usage;
        }
      } catch {
        // ignore partial chunk
      }
    }
  }

  return {
    status: res.status,
    content: accumulated,
    headers: gwHeaders,
    usage: finalUsage,
  };
}
