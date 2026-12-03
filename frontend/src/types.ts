export type RoutingPolicy = "priority" | "weighted" | "lowest_latency";
export type CacheStatus = "HIT-EXACT" | "HIT-SEMANTIC" | "MISS" | "BYPASS";
export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";
export type LoadTestScenario = "mixed_cache" | "failover" | "rate_limit";
export type NavTab = "overview" | "chaos-lab" | "traces" | "keys-policies";

export interface ChaosConfig {
  extra_latency_ms: number;
  error_rate: number;
  force_status: number | null;
  enabled: boolean;
}

export interface ProviderSnapshot {
  name: string;
  model: string;
  priority: number;
  weight: number;
  base_latency_ms: number;
  input_per_million: number;
  output_per_million: number;
  env_prefix: string;
  base_url: string;
  mode: "mock" | "http" | "unconfigured";
  healthy: boolean;
  chaos: ChaosConfig;
  attempts: number;
  successes: number;
  failures: number;
  circuit_state: CircuitState;
  consecutive_failures: number;
  last_failure_reason: string | null;
  opened_at: number | null;
  transitioned_at: number;
  ewma_latency_ms: number | null;
  failure_threshold: number;
  recovery_timeout_sec: number;
  half_open_max_calls: number;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  public_demo_mode: boolean;
  providers: ProviderSnapshot[];
  cache_hit_rate: number;
  total_traces: number;
}

export interface TimeSeriesBucket {
  timestamp: number;
  requests: number;
  successes: number;
  cache_hits: number;
  cost_usd: number;
}

export interface OverviewResponse {
  total_requests: number;
  successes: number;
  exact_cache_hits: number;
  semantic_cache_hits: number;
  fallback_requests: number;
  recovered_requests: number;
  fallback_count: number;
  total_cost_usd: number;
  total_saved_cost_usd: number;
  rate_limited_count: number;
  success_rate: number;
  exact_cache_hit_rate: number;
  semantic_cache_hit_rate: number;
  cache_hit_rate: number;
  fallback_recovery_rate: number;
  p50_latency_ms: number | null;
  p95_latency_ms: number | null;
  p50_ttft_ms: number | null;
  p95_ttft_ms: number | null;
  time_series: TimeSeriesBucket[];
  providers: ProviderSnapshot[];
}

export interface TraceAttempt {
  provider: string;
  model: string;
  status?: number;
  status_code?: number;
  latency_ms?: number;
  error?: string | null;
  circuit_state: string;
  circuit_state_after?: string;
}

export interface TraceRecord {
  request_id: string;
  created_at: number;
  key_id: string | null;
  model: string;
  provider: string | null;
  upstream_model: string | null;
  status_code: number;
  cache_status: CacheStatus;
  similarity: number | null;
  stream: boolean;
  latency_ms: number;
  ttft_ms: number | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_usd: number;
  saved_cost_usd: number;
  fallback_count: number;
  attempts: TraceAttempt[];
  request_preview: string;
  response_preview: string;
  error_code: string | null;
}

export interface TracesResponse {
  items: TraceRecord[];
  total: number;
  limit: number;
  offset: number;
}

export interface TraceFilters {
  key_id?: string;
  provider?: string;
  cache_status?: CacheStatus | "";
  status_code?: number | "";
  search?: string;
  limit?: number;
  offset?: number;
}

export interface VirtualKey {
  id: string;
  prefix: string;
  name: string;
  rpm: number;
  tpm: number;
  budget_usd: number;
  spent_usd: number;
  active: boolean;
  api_key?: string;
}

export interface KeyCreatePayload {
  name: string;
  rpm: number;
  tpm: number;
  budget_usd: number;
  active: boolean;
}

export interface KeyPatchPayload {
  name?: string;
  rpm?: number;
  tpm?: number;
  budget_usd?: number;
  active?: boolean;
  reset_spend?: boolean;
}

export interface RoutingConfig {
  policy: RoutingPolicy;
  failure_threshold: number;
  recovery_timeout_sec: number;
  half_open_max_calls: number;
}

export interface CacheConfig {
  enabled: boolean;
  similarity_threshold: number;
  ttl_seconds: number;
  max_entries: number;
}

export interface CacheStats {
  entries: number;
  exact_hits: number;
  semantic_hits: number;
  misses: number;
  bypasses: number;
  hit_rate: number;
  config: CacheConfig;
}

export interface ChaosPatchPayload {
  extra_latency_ms?: number;
  error_rate?: number;
  force_status?: number | null;
  enabled?: boolean;
}

export interface LoadTestPayload {
  total_requests: number;
  concurrency: number;
  scenario: LoadTestScenario;
  api_key?: string;
  model: string;
}

export interface LoadTestResult {
  scenario: LoadTestScenario;
  concurrency: number;
  total_requests: number;
  successful_requests: number;
  status_counts: Record<string, number>;
  cache_counts: Record<string, number>;
  provider_counts: Record<string, number>;
  cache_hit_rate: number;
  fallback_count: number;
  fallback_requests: number;
  fallback_recovery_rate: number;
  status_429_count: number;
  rate_limited_count: number;
  p50_latency_ms: number | null;
  p95_latency_ms: number | null;
  duration_sec: number;
  requests_per_second: number;
}

export interface GatewayChatHeaders {
  requestId: string;
  provider: string;
  model: string;
  cache: string;
  latencyMs: string;
  fallbackCount: string;
  retryAfter?: string;
}

export interface ChatExecutionResult {
  status: number;
  content: string;
  errorMessage?: string;
  headers: GatewayChatHeaders;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}
