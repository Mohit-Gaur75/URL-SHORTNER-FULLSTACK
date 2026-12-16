# Scalable Production URL Shortener Platform

An enterprise-grade, production-ready, full-stack URL shortening and analytics platform engineered with Node.js, Express, MongoDB, Redis, BullMQ, React 19, Vite, and Docker.

---

## Architecture Overview

```mermaid
flowchart TD
    Client["Clients / Browsers / Mobile"] --> Ingress["Reverse Proxy (Nginx / ALB)"]
    
    subgraph Frontend["Presentation Layer"]
        Ingress -->|Static Assets :3000| SPA["React 19 + Vite (Nginx Alpine)"]
    end

    subgraph Backend["Core API Service :5000"]
        Ingress -->|API Requests :5000| App["Express 5 REST API"]
        
        App --> Mid1["1. Request ID & Structured Logging (Pino)"]
        Mid1 --> Mid2["2. Security (Helmet, CORS, NoSQL Sanitizer, HPP)"]
        Mid2 --> Mid3["3. Distributed Rate Limiter (RedisStore)"]
        Mid3 --> Router{"Express Router"}
        
        Router -->|/api/health/*| Health["Health Controller (Live / Ready)"]
        Router -->|/api/auth/*| Auth["Auth Controller (JWT + Refresh Tokens)"]
        Router -->|/api/urls/*| UrlCtrl["URL Management Controller"]
        Router -->|/:code| Redir["Redirect Engine (302 Found)"]
    end

    subgraph Persistence["Storage & Caching Layer"]
        Redir -->|1. Cache-Aside Query| RedisCache[("Redis 7.4 Cache")]
        Redir -->|2. Buffer Click| RedisBuffer[("Redis Atomic Hash Buffer")]
        
        UrlCtrl -->|CRUD / Indexes| MongoDB[("MongoDB 7.0")]
        Auth -->|Users & Tokens| MongoDB
        RedisCache -.->|On Cache Miss| MongoDB
    end

    subgraph Background["Worker & Queue Subsystem"]
        Worker["BullMQ Worker Service"] -->|Scheduled Flush| RedisBuffer
        Worker -->|Atomic bulkWrite| MongoDB
    end
```

---

## Key Engineering Highlights

1. **Modular Monolith Architecture**: Strict separation of concerns across Routes, Controllers, Services, Repositories, and Mongoose Models.
2. **High-Throughput Redirect Engine**:
   - `302 Found` non-permanent redirection preserves real-time click tracking while preventing aggressive browser caching.
   - Redis **Cache-Aside** architecture delivers sub-5ms link resolution.
   - **Single-Flight Cache Stampede Protection**: Coalesces concurrent cache misses for the same key into a single MongoDB lookup.
3. **Asynchronous Click Batching**:
   - Direct database writes on high-traffic redirects cause write-lock bottlenecks. Clicks are buffered into Redis hashes (`HINCRBY`) and flushed asynchronously in batches by a dedicated **BullMQ** worker via `Url.bulkWrite()`.
4. **Resilient Dual-Token Authentication**:
   - Short-lived Access Tokens (15 min) verified statelessly in memory.
   - Secure, `HttpOnly`, `SameSite` Refresh Tokens stored hashed (SHA-256) in MongoDB with **Family-Based Rotation & Automatic Theft Reuse Detection**.
5. **Defense-in-Depth Security**:
   - **NoSQL Injection Defense**: Recursive query sanitization stripping `$gt`, `$ne`, and `$where` operators.
   - **Prototype Pollution Prevention**: Strips `__proto__` and `constructor` keys from all JSON payloads.
   - **HTTP Parameter Pollution (HPP)**: Normalizes duplicated query parameters.
   - **Content Security Policy & Headers**: Powered by Helmet with strict script, frame, and transport directives.
   - **Custom CSRF Header Validation**: Enforces `X-Requested-With: XMLHttpRequest` for all cookie-authenticated state mutations.
   - **Distributed Rate Limiting**: Redis-backed sliding-window rate limiting with graceful fallback to memory.
6. **Observability & Health Checks**:
   - **Structured JSON Logging (Pino)**: High-resolution monotonic timers (`process.hrtime.bigint()`) and automated credential/PII redaction.
   - **Kubernetes-Grade Health Probes & Metrics**:
     - `GET /api/health/live`: Fast process liveness probe.
     - `GET /api/health/ready`: Downstream dependency readiness check (MongoDB & Redis active pings with 2s timeouts).
     - `GET /api/health`: Diagnostic status reporting memory (`rssMb`, `heapUsedMb`) and service latency.
     - `GET /metrics`: Prometheus metrics endpoint (protected via `METRICS_TOKEN`, or restricted to loopback socket requests in production when unset).
7. **Graceful Shutdown Coordinator**:
   - Listens for `SIGTERM` and `SIGINT`.
   - Fails readiness probes immediately to divert load balancer traffic.
   - Drains active keep-alive HTTP sockets, stops BullMQ queue consumers (maintenance + webhooks), and gracefully disconnects Redis and MongoDB pools with a 10s watchdog fallback.
8. **Advanced Link & Developer Features**:
   - **API Keys (`slk_live_`)**: Personal access tokens stored as SHA-256 hashes with expiry and revocation.
   - **Outbound Webhooks (`hook_sec_`)**: HMAC-SHA256 signed event dispatch (`link.clicked`, `link.quota_reached`, deduplicated one-time `link.expired`) with BullMQ exponential-backoff retries.
   - **Password-Protected Links & Dynamic Targeting**: Interstitial unlock flow via `POST /api/urls/verify-password/:code` (and `x-link-password` header; `?pwd=` disabled), click-quota/expiry enforcement, and device/geo routing rules.
   - **OpenGraph Pre-Rendering & Link Health Checks**: Crawler-aware OG/Twitter meta tags (cached in Redis) plus manual and scheduled SSRF-safe destination probing (`linkHealthCheck.job.js`).
   - **Bulk Operations & Admin Console**: Multi-select archive/unarchive/status/restore/delete/CSV export, deleted-link recovery tab, and cross-tenant admin overview + paginated audit logs.
9. **Containerization & Orchestration**:
   - Multi-stage Docker builds utilizing lightweight Alpine/Slim images and non-root users (`USER node`).
   - `docker-compose.yml` orchestrating 5 isolated services: `mongo`, `redis`, `api`, `worker`, and `client` (requires `JWT_SECRET` via `.env` or environment; see root `.env.example`).

---

## Tech Stack

| Layer | Technology | Version | Purpose |
|---|---|---|---|
| **Runtime** | Node.js | v22 LTS | Fast, modern asynchronous JavaScript execution |
| **Framework** | Express | v5.2 | Web framework with native async error handling |
| **Database** | MongoDB | v7.0 | Primary document datastore with compound indexes |
| **ODM** | Mongoose | v9.1 | Schema modeling, validation, and middleware |
| **Cache & Queue**| Redis & BullMQ | v7.4 / v6.7 | In-memory cache-aside, click buffering, and worker queues |
| **Logging** | Pino | v10.4 | Ultra-low overhead structured NDJSON logging |
| **Security** | Helmet, bcrypt, rate-limit-redis | Latest | Headers, password hashing, distributed throttling |
| **Frontend** | React, Vite, Nginx | v19 / Alpine | Reactive dashboard served via reverse proxy |
| **Testing** | Node Test Runner (`node:test`) | Built-in | Fast, zero-dependency unit, integration, and E2E tests |

---

## Directory Structure

```text
URL-SHORTNER-FULLSTACK/
├── client/                     # Frontend Single Page Application
│   ├── src/                    # React components, pages, hooks, API client
│   ├── nginx.conf              # SPA routing, gzip, and security headers
│   ├── Dockerfile              # Multi-stage build (Vite build -> Nginx Alpine)
│   └── package.json
├── server/                     # Backend API & Worker Service
│   ├── config/                 # Environment validation, logger, DB, Redis config
│   ├── controllers/            # Request handlers & response formatting
│   ├── middleware/             # Rate limiters, sanitize, HPP, auth, logging
│   ├── models/                 # Mongoose schemas (User, Url, RefreshToken)
│   ├── routes/                 # Express route definitions
│   ├── services/               # Core business logic (auth, url, cache, jobs)
│   ├── jobs/                   # BullMQ queue processors and schedulers
│   ├── utils/                  # Cryptography, tokens, errors, graceful shutdown
│   ├── validators/             # Request payload schemas
│   ├── tests/                  # 195 automated unit, integration, and E2E tests
│   ├── Dockerfile              # Node 22 slim image with dumb-init & non-root user
│   ├── app.js                  # Express app setup and middleware pipeline
│   ├── server.js               # HTTP server entry point with shutdown handler
│   └── worker.js               # Standalone queue worker entrypoint
├── docker-compose.yml          # Full multi-container orchestration (5 services)
├── ARCHITECTURE_AUDIT.md       # Initial legacy codebase audit & roadmap
├── ARCHITECTURE.md             # Deep-dive system architecture specification
└── README.md                   # Platform documentation & operational runbook
```

---

## Quickstart Guide

### Option 1: Running with Docker Compose (Recommended)

To launch the complete platform (Database, Cache, API, Queue Worker, and Frontend) in production-ready containers:

```powershell
Copy-Item .env.example .env   # then set a strong JWT_SECRET (>=32 chars)
docker compose up --build -d
```

Verify the stack health:
```powershell
docker compose ps
```

Access the services:
- **Frontend UI**: [http://localhost:3000](http://localhost:3000)
- **REST API & Health**: [http://localhost:5000/api/health](http://localhost:5000/api/health)
- **MongoDB**: `localhost:27017`
- **Redis**: `localhost:6379`

To view consolidated structured logs:
```powershell
docker compose logs -f api worker
```

To stop the containers gracefully:
```powershell
docker compose down
```

---

### Option 2: Running Locally for Development

#### 1. Prerequisites
- Node.js 20+ installed
- MongoDB and Redis running locally (or via Docker)

#### 2. Start Backend API
```powershell
cd server
npm install
npm run dev
```

#### 3. Start Backend Worker (in a separate terminal)
```powershell
cd server
npm run worker
```

#### 4. Start Frontend Client (in a separate terminal)
```powershell
cd client
npm install
npm run dev
```

---

## Environment Variables Configuration

Create a `.env` file in `server/` (or configure in `docker-compose.yml`):

| Variable | Type | Default | Description |
|---|---|---|---|
| `PORT` | Number | `5000` | Port for the Express HTTP server |
| `NODE_ENV` | String | `development` | Environment mode (`development`, `production`, `test`) |
| `MONGO_URI` | String | *Required* | MongoDB connection URI (`mongodb://localhost:27017/url-shortener`) |
| `REDIS_URL` | String | Optional | Redis connection URL (`redis://localhost:6379`). If omitted, caching is gracefully disabled |
| `BASE_URL` | String | `http://localhost:5000` | Fully-qualified public domain prefix for generated short links |
| `CLIENT_URL` | String | `http://localhost:3000` | Allowed CORS origin for frontend single page application |
| `JWT_SECRET` | String | *Required* | Secret key for signing Access Tokens (minimum 32 characters) |
| `ACCESS_TOKEN_EXPIRES_IN`| String | `15m` | Lifetime of stateless Access Tokens |
| `REFRESH_TOKEN_DAYS` | Number | `30` | Expiration window for refresh tokens in days |
| `CACHE_TTL_SECONDS` | Number | `300` | Redis link cache TTL in seconds (5 minutes) |
| `CLICK_FLUSH_INTERVAL_SECONDS`| Number | `10` | Frequency in seconds at which buffered clicks flush to MongoDB |
| `LINK_HEALTH_CHECK_INTERVAL_MINUTES` | Number | `60` | Frequency in minutes for scheduled SSRF-safe destination health checks (`0` disables) |
| `METRICS_TOKEN` | String | Optional | Bearer token protecting `GET /metrics` (when unset, production restricts access to loopback sockets) |
| `JOBS_MODE` | String | `inline` | `inline` (run jobs inside server process) or `off` (run in dedicated worker process) |
| `TRUST_PROXY` | Number/Bool | `1` | Reverse proxy hop count for accurate IP extraction |

---

## API Reference Guide

### 1. Health & Probes
- `GET /api/health/live`: Fast process liveness probe. Returns `200 OK`.
- `GET /api/health/ready`: Dependency readiness probe. Returns `200 OK` when MongoDB is connected; `503 Service Unavailable` when downstream dependencies fail.
- `GET /api/health`: Diagnostic report containing system uptime, memory allocation, and database latencies.

### 2. Authentication
- `POST /api/auth/register`: Register account (`name`, `email`, `password`). Returns access token and sets `refreshToken` cookie.
- `POST /api/auth/login`: Authenticate credentials (`email`, `password`). Returns access token and sets `refreshToken` cookie.
- `GET /api/auth/me`: Fetch authenticated user profile (`Authorization: Bearer <token>`).
- `POST /api/auth/refresh`: Rotate refresh token and obtain a new access token (Requires `Cookie` and `X-Requested-With: XMLHttpRequest`).
- `POST /api/auth/logout`: Revoke active session and clear cookie.
- `POST /api/auth/logout-all`: Invalidate all active user sessions globally by incrementing `tokenVersion`.

### 3. URL Management
- `POST /api/urls`: Create a shortened URL. Accepts `originalUrl`, optional `customCode`, and optional `expiresAt`.
- `GET /api/urls`: List user's links with pagination (`?page=1&limit=10&sort=createdAt&order=desc&search=term`).
- `GET /api/urls/:id`: Retrieve details and metrics for an individual link.
- `PATCH /api/urls/:id`: Update destination URL, expiration date, or status (`active` / `disabled`). Automatically purges Redis cache.
- `DELETE /api/urls/:id`: Soft-delete short link (`status: "deleted"`). Immediately renders code `410 Gone`.

### 4. Public Redirection Engine
- `GET /:code`: Public resolution endpoint.
  - Returns `302 Found` with target in `Location` header.
  - Sets `Cache-Control: no-store, no-cache, must-revalidate`.
  - Automatically records visitor analytics and buffers click increments.
  - Returns `410 Gone` if expired or deleted; returns `404 Not Found` if nonexistent.

### 5. Webhooks, API Keys, Domains, Workspaces, Billing & Admin
- `POST /api/auth/request-verification`, `POST /api/auth/verify-email`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`: Email verification & password reset using hashed single-use `ActionToken` records and pluggable transport (`EMAIL_PROVIDER=log|resend|webhook`).
- `GET/POST /api/domains`, `POST /api/domains/:id/verify`, `DELETE /api/domains/:id`: Custom branded domains with DNS TXT verification and multi-domain `Host` enforcement.
- `GET/POST /api/workspaces`, `GET/PATCH/DELETE /api/workspaces/:id`, `POST/PATCH/DELETE /api/workspaces/:id/members`: Team workspaces with shared links and granular `owner` / `admin` / `editor` / `viewer` RBAC.
- `GET /api/billing/plans`, `GET /api/billing/summary`, `POST /api/billing/checkout`, `POST /api/billing/cancel`: SaaS plan quotas (`free` / `pro` / `enterprise`) enforced across links, domains, workspaces, API keys, and webhooks (`BILLING_PROVIDER=sandbox|stripe`).
- `GET/POST /api/webhooks`, `GET/PATCH/DELETE /api/webhooks/:id`, `POST /api/webhooks/:id/test`: Manage HMAC-SHA256 signed outbound webhooks (`hook_sec_`) with SSRF validation and BullMQ retry delivery.
- `GET/POST /api/auth/api-keys`, `DELETE /api/auth/api-keys/:id`: Manage personal access tokens (`slk_live_`) accepted via `Authorization: Bearer` or `x-api-key`.
- `POST /api/urls/:id/health`: Trigger an SSRF-safe destination health check on demand.
- `POST /api/urls/verify-password/:code`: Verify passcode for password-protected links (enforces expiry, click caps, and targeting rules).
- `POST /api/urls/bulk/action`: Atomic bulk link action endpoint (`archive`, `unarchive`, `enable`, `disable`, `restore`, `delete`) for up to 50 IDs with cache invalidation and `URL_BULK_UPDATE` audit logging.
- `GET /api/admin/overview`, `GET /api/admin/audit`: Admin-only platform metrics and paginated cross-tenant audit logs.

---

## Automated Test Suite

The platform includes **195 backend tests** and **7 frontend tests** executed via the native Node.js test runner (`node:test`):

```powershell
npm --prefix server test
npm --prefix client test
```

Test coverage includes:
- **Unit Validation**: Schemas, custom code rules, regex sanitization, reserved word blacklists.
- **Security Tests**: NoSQL injection operator stripping, prototype pollution resistance, HPP prevention, payload size limits.
- **Database & Cache**: Compound index explain plans, cache-aside populate/invalidate, stampede coalescing.
- **Background Jobs**: Atomic Redis hash click buffering, BullMQ schedulers, bulk write updates.
- **Graceful Teardown**: Signal trapping (`SIGTERM`/`SIGINT`), readiness probe draining, socket teardown.
- **End-to-End User Flow**: Full HTTP integration from registration, authentication, link creation, redirection, updating, token refreshing, to deletion.

---

## Production Deployment Runbook

### Pre-Deployment Checklist
1. Generate a cryptographically secure `JWT_SECRET` (≥ 32 characters).
2. Set `NODE_ENV=production`.
3. Set `COOKIE_SECURE=true` (requires HTTPS).
4. Configure `JOBS_MODE=off` in API containers, and run `worker.js` in a dedicated container.
5. Set `TRUST_PROXY=1` (or your load balancer hop count) to ensure accurate client IP rate limiting.
6. Set `METRICS_TOKEN` to protect `GET /metrics` (if unset, production allows loopback socket requests only).

### Continuous Delivery (GHCR)
- [`.github/workflows/cd.yml`](./.github/workflows/cd.yml) verifies backend tests, frontend lint, and frontend tests, then builds and publishes `ghcr.io/<owner>/<repo>-server` and `ghcr.io/<owner>/<repo>-client` on pushes to `main`, `v*.*.*` tags, or manual `workflow_dispatch` (set repository variable `VITE_API_URL` for your production API origin).

---

## License

This project is licensed under the ISC License.
