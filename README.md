# Aegis 大模型 API 网关（Aegis LLM Gateway）

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Render%20%E5%9C%A8%E7%BA%BF%E4%BD%93%E9%AA%8C-10B981?logo=render&logoColor=white)](https://aegis-llm-gateway-m7kg.onrender.com)
[![CI](https://github.com/zyh1901519038-ops/llm-gateway/actions/workflows/ci.yml/badge.svg)](https://github.com/zyh1901519038-ops/llm-gateway/actions/workflows/ci.yml)
[![Python 3.11+](https://img.shields.io/badge/python-3.11%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=0F172A)](https://react.dev/)
[![License: MIT](https://img.shields.io/badge/license-MIT-4F46E5.svg)](LICENSE)

> **公网在线体验（无需 API Key，开箱即用）**：[https://aegis-llm-gateway-m7kg.onrender.com](https://aegis-llm-gateway-m7kg.onrender.com)（Render Free 实例空闲休眠后首次访问约需 15~30 秒冷启动）

**Aegis LLM Gateway** 是一款面向生产场景的 OpenAI 兼容大模型流量控制平面，基于 **FastAPI**、**纯 NumPy 双层语义缓存**、**SQLite（WAL 模式）** 与 **React 18 + TypeScript** 可观测控制台构建。它部署在业务应用与多家上游 LLM 服务商之间，提供多租户配额管控、毫秒级重复与近似提问缓存吸收、三态熔断器故障隔离与自动 Fallback 转移，以及全链路实时路由决策审计。

---

## 系统架构

```mermaid
flowchart LR
    Client["业务客户端 / OpenAI SDK"] --> Edge["FastAPI 接入层 (/v1/chat/completions)"]
    Edge --> Auth["虚拟 API Key 鉴权与预算校验"]
    Auth --> Limiter["RPM / TPM 双令牌桶限流器"]
    Limiter --> Cache["双层缓存 (SHA-256 精确 + NumPy 余弦语义)"]
    Cache -- "HIT-EXACT / HIT-SEMANTIC" --> Response["SSE 流式或 JSON 响应 + X-Gateway-* 诊断头"]
    Cache -- "MISS / BYPASS" --> Router["多策略智能路由器 (priority / weighted / EWMA)"]
    Router --> CB1["主节点: primary-gpt4o (三态熔断器)"]
    Router --> CB2["备节点: backup-deepseek (三态熔断器)"]
    Router --> CB3["极速节点: fast-mini (三态熔断器)"]
    CB1 --> Response
    CB2 --> Response
    CB3 --> Response
    Response --> Store["SQLite WAL 存储 (审计日志 / 密钥 / 消费)"]
    Store --> Console["React 18 控制台 (总览大盘 / 混沌演练台 / 请求审计 / 密钥与策略)"]
```

---

## 核心工程亮点

- **开箱即用的 OpenAI 兼容 SSE 代理**：完整支持 `/v1/chat/completions`（JSON 与 Server-Sent Events 流式输出，含 `stream_options: {"include_usage": true}` 用量统计）及 `/v1/models`。每次响应均透出诊断头（`X-Cache`、`X-Gateway-Provider`、`X-Gateway-Model`、`X-Gateway-Latency-Ms`、`X-Gateway-Fallback-Count`），并支持通过 `X-Cache-Bypass: true` 跳过缓存。
- **三态熔断器与多策略路由调度**：每个上游节点独立维护 `CLOSED → OPEN → HALF_OPEN` 状态机，支持自定义连续失败阈值、冷却恢复时间与半开探测配额。支持 `priority`（优先级顺序故障转移）、`weighted`（加权流量分流）与 `lowest_latency`（EWMA 最低延迟自适应）三种路由策略，内置 `gpt-4o-route`、`deepseek-route`、`fast-route` 路由别名。
- **SHA-256 精确缓存 + 纯 NumPy 语义缓存**：结合 O(1) SHA-256 精确哈希匹配（`HIT-EXACT`）与零 PyTorch 依赖的纯 NumPy 字符/词元 n-gram 余弦相似度匹配（`HIT-SEMANTIC`），同时支持中英文改写提问命中，并提供可在线调节的相似度阈值、TTL 与 LRU 最大容量上限。
- **虚拟 API Key、RPM/TPM 双令牌桶与预算熔断**：基于 SQLite WAL 模式持久化多租户虚拟密钥，实施并发请求速率（RPM）与令牌速率（TPM）双令牌桶准入控制；支持请求前预扣估算 Token 并在流式完成后精确核销，配合美元级消费预算上限防止成本失控。
- **交互式混沌演练台与全链路可观测**：内置企业级控制台，可按节点实时注入 HTTP 错误（`429`/`502`/`503`）、人为延迟抖动与概率故障；支持一键执行高并发异步压测（`mixed_cache`、`failover`、`rate_limit`）；并在请求审计抽屉中完整还原逐次上游尝试的**路由与故障转移决策链**及熔断状态迁移。

---

## 控制台界面预览

### 1. 总览大盘（实时可观测与熔断控制）
聚合展示 6 项核心 KPI（总请求量与成功率、P50/P95/TTFT 延迟、精确+语义缓存命中率、故障转移恢复次数、累计成本与缓存节省、429 限流拦截次数）、24 小时流量与缓存吸收趋势图，以及上游节点快捷混沌注入/熔断重置表格。

![Aegis 大模型 API 网关总览大盘](docs/screenshots/01-overview.png)

### 2. 混沌演练台与异步并发压测引擎
内置 `/v1/chat/completions` 在线对话测试台与 4 个一键演练场景（标准问答、中文改写语义缓存命中、窄配额 429 限流、主节点 502 自动转移），实时展示 `X-Cache: 语义命中` 等网关诊断头，并可在右侧同步注入节点故障或发起并发压测。

![Aegis 大模型 API 网关混沌演练台](docs/screenshots/02-chaos-lab.png)

### 3. 请求审计与故障转移决策链
支持按请求 ID、提示词、上游节点、缓存状态、HTTP 状态码与虚拟密钥多维筛选；点击任意记录即可展开右侧抽屉，查看每次上游尝试的 HTTP 状态码、耗时及熔断状态流转（如 `primary-gpt4o` 触发 502 由 `正常闭合 → 熔断打开`，并自动转移至 `backup-deepseek` 返回 200）。

![Aegis 大模型 API 网关请求审计与决策链](docs/screenshots/03-traces-chain.png)

---

## 基准性能测试

通过 `python -m scripts.run_benchmark` 实测（Python 3.12.14，Windows-11，每组场景 48 次请求、并发度 12，基于 FastAPI ASGI 与隔离临时 SQLite 数据库及内置模拟上游节点）。完整报告见 [docs/benchmark_report.md](docs/benchmark_report.md) 与 [docs/benchmark_results.json](docs/benchmark_results.json)。

| 压测场景 | 2xx 成功 | 429 拦截 | P50 (ms) | P95 (ms) | 吞吐 (QPS) | 精确命中 | 语义命中 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 基线直连上游（跳过缓存） | 48 | 0 | 129.68 | 137.73 | 84.38 | 0 | 0 |
| 双层缓存预热（精确 + 语义） | 48 | 0 | 1.98 | 2.47 | 476.77 | 24 | 24 |
| 主节点 502 宕机（熔断自动转移） | 48 | 0 | 89.88 | 175.23 | 44.90 | 0 | 0 |
| 窄配额突发流量（5 RPM 令牌桶） | 5 | 43 | 141.60 | 142.55 | 326.49 | 0 | 0 |

核心结论：
- **双层缓存实现 65× P50 延迟压缩**：6 次预热请求后，在 24 次完全重复提问与 24 次中英文改写提问下，P50 延迟由 **129.68 ms** 降至 **1.98 ms**，吞吐达 **476.77 QPS**。
- **100% 故障恢复与快速熔断保护**：前 3 次主节点 `502` 故障均自动 Fallback 至 `backup-deepseek` 成功返回（熔断打开前客户端 P50 为 **218.94 ms**），随即触发 `primary-gpt4o` 熔断进入 `OPEN`，剩余 45 次请求直接路由至备节点，客户端 P50 降至 **91.86 ms**（网关追踪 P50 **89.88 ms**）。
- **边缘层精准限流保护**：5 RPM 窄配额密钥在突发并发下精确放行 **5** 次、以 HTTP `429` 拦截 **43** 次，吞吐达 **326.49 QPS**。

---

## 快速开始

### 1. 本地开发运行（Python 3.11+ & Node 20+）

```sh
# 安装后端与测试依赖
python -m pip install -e ".[test]"

# 构建 React + TypeScript 控制台静态产物
cd frontend && npm ci && npm run build && cd ..

# 启动网关与内置控制台（默认开启公共演示模式与模拟上游）
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

启动后访问 **http://127.0.0.1:8000** 打开可观测与混沌演练控制台，或访问 **http://127.0.0.1:8000/docs** 查看交互式 OpenAPI 文档。

发送一条 OpenAI 兼容对话请求：

```sh
curl http://127.0.0.1:8000/v1/chat/completions \
  -H "Authorization: Bearer sk-gw-demo-prod" \
  -H "Content-Type: application/json" \
  -d '{"model":"gpt-4o-route","messages":[{"role":"user","content":"请解释上游故障后熔断器是如何恢复的？"}]}'
```

### 2. Docker 多阶段构建与运行

```sh
docker build -t aegis-llm-gateway .
docker run --rm -p 7860:7860 aegis-llm-gateway
```

容器采用多阶段构建：在 Node 20 阶段编译 `frontend/dist`，最终基于非 root Python 3.12 镜像在 `7860` 端口（可通过 `PORT` 环境变量自定义）同时提供 API 与静态控制台服务。

### 3. 使用 Render Blueprint 一键部署

仓库已内置 [`render.yaml`](render.yaml) Docker Blueprint：

1. 将本仓库 Fork 或推送至你的 GitHub 账号。
2. 登录 Render 控制台，选择 **New → Blueprint** 并关联本仓库。
3. Render 将自动基于 [`Dockerfile`](Dockerfile) 构建镜像、配置 `/health` 健康检查，并以 `PUBLIC_DEMO_MODE=true` 和 `SEED_DEMO_DATA=true` 启动演示实例。

> **生产 / 私有部署建议**：设置 `PUBLIC_DEMO_MODE=false`，配置 `GATEWAY_ADMIN_API_KEY` 保护管理接口，将 `GATEWAY_DB_PATH` 挂载至持久化存储卷，并填入真实上游密钥（`OPENAI_API_KEY`、`DEEPSEEK_API_KEY`、`MINI_API_KEY`）。每个实例请以单 Uvicorn Worker 运行，以保证内存态熔断器、语义缓存与令牌桶状态一致。

---

## 路由别名与环境变量

| 路由别名 | 默认故障转移顺序 |
| --- | --- |
| `gpt-4o-route` | `primary-gpt4o` → `backup-deepseek` → `fast-mini` |
| `deepseek-route` | `backup-deepseek` → `primary-gpt4o` → `fast-mini` |
| `fast-route` | `fast-mini` → `backup-deepseek` → `primary-gpt4o` |

同时支持直接传入具体上游节点名（`primary-gpt4o`、`backup-deepseek`、`fast-mini`）作为 `model` 参数。

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PUBLIC_DEMO_MODE` | `true` | 未配置上游密钥时启用模拟节点，并自动初始化演示用虚拟密钥 |
| `SEED_DEMO_DATA` | 同演示模式 | 当追踪表为空时，自动灌入 60 条中文演示历史请求记录 |
| `GATEWAY_DB_PATH` | `gateway.db` | SQLite（WAL 模式）数据库文件路径 |
| `GATEWAY_ADMIN_API_KEY` | 未设置 | `/api/*` 管理接口的 Bearer 鉴权密钥（演示模式下可选） |
| `UPSTREAM_TIMEOUT_SEC` | `20` | 上游请求首包与流式读取超时时间（秒） |
| `OPENAI_API_KEY`、`DEEPSEEK_API_KEY`、`MINI_API_KEY` | 未设置 | 为对应节点启用真实 OpenAI 兼容 HTTP 上游调用 |
| `{OPENAI,DEEPSEEK,MINI}_MODEL` | `gpt-4o`、`deepseek-chat`、`gpt-4o-mini` | 覆盖对应节点的上游模型名称 |
| `{OPENAI,DEEPSEEK,MINI}_BASE_URL` | OpenAI / DeepSeek `/v1` 接口 | 覆盖对应节点的上游 API 地址 |

---

## API 接口参考

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/health` | 网关健康状态、上游节点快照、缓存命中率与累计追踪条数 |
| `GET` | `/v1/models` | OpenAI 兼容的模型与路由别名列表 |
| `POST` | `/v1/chat/completions` | OpenAI 兼容对话代理（支持 JSON/SSE 流式、双层缓存、自动故障转移、限流与预算校验） |
| `GET` | `/api/overview` | 聚合 KPI 指标、24 小时分桶时间序列与实时上游熔断状态 |
| `GET` | `/api/traces` | 分页与多条件筛选的请求审计日志（`key_id`、`provider`、`cache_status`、`status_code`、`search`） |
| `GET` | `/api/traces/{request_id}` | 单条请求完整详情，含逐次上游尝试的路由与故障转移决策链 |
| `GET` | `/api/providers` | 上游节点实时健康度、EWMA 延迟、失败计数与混沌注入配置 |
| `POST` | `/api/providers/{name}/chaos` | 为指定节点注入 `force_status`、`extra_latency_ms`、`error_rate` 或禁用节点 |
| `POST` | `/api/providers/{name}/reset-circuit` | 手动将指定节点的熔断器重置为 `CLOSED` |
| `GET` / `PUT` | `/api/routing` | 查询或动态更新路由策略（`priority`、`weighted`、`lowest_latency`）与熔断参数 |
| `GET` / `POST` | `/api/keys` | 列出虚拟 API Key 或签发新密钥（明文密钥仅在创建时返回一次） |
| `PATCH` / `DELETE` | `/api/keys/{key_id}` | 调整 RPM/TPM/预算配额、启停密钥、重置消费或删除密钥 |
| `GET` / `PUT` / `POST` | `/api/cache/stats`、`/api/cache/config`、`/api/cache/clear` | 查看缓存命中指标、在线调整相似度阈值/TTL/容量或清空缓存 |
| `POST` | `/api/lab/load-test` | 执行并发异步压测（`mixed_cache`、`failover`、`rate_limit`）并返回延迟与恢复统计 |

---

## 验证与测试

```sh
# 后端代码规范检查与单元测试（89 项用例）
ruff check .
pytest -q

# 可复现基准性能压测
python -m scripts.run_benchmark

# 前端类型检查、Vitest 单元测试（15 项用例）与生产构建
cd frontend && npx tsc --noEmit && npm test && npm run build
```
