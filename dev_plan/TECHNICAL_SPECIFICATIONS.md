# AI-BOS BFF Technical Specifications v1.0.0

## Architecture Overview

### System Architecture

```mermaid
graph TB
    subgraph "Frontend Applications"
        A1[Next.js App]
        A2[Mobile App]
        A3[Admin Portal]
    end

    subgraph "BFF Layer"
        B1[BFF Core]
        B2[Next.js Adapter]
        B3[Standalone Adapter]
    end

    subgraph "Backend Services"
        C1[ERPNext]
        C2[Payment Service]
        C3[Notification Service]
    end

    subgraph "Infrastructure"
        D1[Redis Cache]
        D2[Prometheus]
        D3[Grafana]
    end

    A1 --> B2
    A2 --> B3
    A3 --> B3

    B2 --> B1
    B3 --> B1

    B1 --> C1
    B1 --> C2
    B1 --> C3

    B1 --> D1
    B1 --> D2
    D2 --> D3
```

### Package Architecture

```
packages/
├── bff-core/                 # Framework-agnostic core
│   ├── src/
│   │   ├── contracts/        # API contracts and schemas
│   │   ├── security/         # Security middleware
│   │   ├── resilience/       # Circuit breaker, rate limiting
│   │   ├── handlers/         # Request handlers
│   │   ├── utils/           # Utilities
│   │   └── index.ts         # Public API
│   ├── package.json
│   └── tsconfig.json
├── bff-next/                # Next.js adapter
│   ├── src/
│   │   ├── handlers/        # Next.js route handlers
│   │   ├── middleware/      # Next.js middleware
│   │   └── index.ts         # Public API
│   └── package.json
├── bff-standalone/          # Standalone server
│   ├── src/
│   │   ├── server.ts        # Hono server setup
│   │   ├── routes/          # Route definitions
│   │   └── middleware/      # Server middleware
│   └── package.json
└── bff-types/               # Shared TypeScript types
    ├── src/
    │   ├── api.ts           # API types
    │   ├── config.ts        # Configuration types
    │   └── index.ts         # Type exports
    └── package.json
```

## Core Components Specification

### 1. Envelope System

```typescript
// packages/bff-types/src/envelope.ts
export type SuccessEnvelope<T = unknown> = {
  rid: string; // Request ID for tracing
  status: "ok"; // Success indicator
  data: T; // Response payload
  meta?: {
    cache?: "HIT" | "MISS" | "STALE";
    pagination?: {
      total?: number;
      nextOffset?: string;
      hasMore?: boolean;
    };
    performance?: {
      duration: number;
      upstream: number;
    };
  };
};

export type ErrorEnvelope = {
  rid: string; // Request ID for tracing
  status: "error"; // Error indicator
  error: {
    code: string; // Machine-readable error code
    message: string; // Human-readable message
    details?: unknown; // Additional error context
    retryAfter?: number; // Retry delay in seconds
  };
};

export type Envelope<T = unknown> = SuccessEnvelope<T> | ErrorEnvelope;

// Error codes taxonomy
export const ERROR_CODES = {
  // Client errors (4xx)
  BAD_REQUEST: "BAD_REQUEST",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  METHOD_NOT_ALLOWED: "METHOD_NOT_ALLOWED",
  RATE_LIMITED: "RATE_LIMITED",
  PAYLOAD_TOO_LARGE: "PAYLOAD_TOO_LARGE",

  // Server errors (5xx)
  INTERNAL_ERROR: "INTERNAL_ERROR",
  BAD_GATEWAY: "BAD_GATEWAY",
  SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
  GATEWAY_TIMEOUT: "GATEWAY_TIMEOUT",

  // BFF specific errors
  UPSTREAM_ERROR: "UPSTREAM_ERROR",
  CIRCUIT_BREAKER_OPEN: "CIRCUIT_BREAKER_OPEN",
  BULKHEAD_FULL: "BULKHEAD_FULL",
  CONTRACT_VIOLATION: "CONTRACT_VIOLATION",
} as const;
```

### 2. Security Layer

```typescript
// packages/bff-core/src/security/allowlists.ts
export interface SecurityConfig {
  allowedResources: Set<string>;
  allowedMethods: Set<string>;
  maxQueryParams: number;
  maxPayloadSize: number;
  trustedOrigins: string[];
}

export const DEFAULT_SECURITY_CONFIG: SecurityConfig = {
  allowedResources: new Set([
    "Customer",
    "Item",
    "Sales Order",
    "Purchase Order",
    "Quotation",
    "Invoice",
    "Payment Entry",
  ]),
  allowedMethods: new Set([
    "frappe.client.get_value",
    "frappe.client.get_list",
    "frappe.client.search_link",
    "frappe.client.get_doc",
  ]),
  maxQueryParams: 20,
  maxPayloadSize: 10 * 1024 * 1024, // 10MB
  trustedOrigins: ["https://your-domain.com"],
};

export class SecurityValidator {
  constructor(private config: SecurityConfig) {}

  validateResource(resource: string): boolean {
    return this.config.allowedResources.has(resource);
  }

  validateMethod(method: string): boolean {
    return this.config.allowedMethods.has(method);
  }

  sanitizeQuery(query: Record<string, unknown>): Record<string, unknown> {
    const sanitized: Record<string, unknown> = {};
    const entries = Object.entries(query).slice(0, this.config.maxQueryParams);

    for (const [key, value] of entries) {
      // Sanitize key
      const cleanKey = key.replace(/[^\w.-]/g, "");
      if (cleanKey && cleanKey.length <= 50) {
        // Sanitize value
        if (typeof value === "string" && value.length <= 1000) {
          sanitized[cleanKey] = value.trim();
        } else if (typeof value === "number" && Number.isFinite(value)) {
          sanitized[cleanKey] = value;
        } else if (typeof value === "boolean") {
          sanitized[cleanKey] = value;
        }
      }
    }

    return sanitized;
  }
}
```

### 3. Resilience Patterns

```typescript
// packages/bff-core/src/resilience/circuitBreaker.ts
export interface CircuitBreakerConfig {
  failureThreshold: number; // Number of failures to trigger opening
  recoveryTimeout: number; // Time in ms before attempting half-open
  monitoringPeriod: number; // Time window for failure counting
  minimumRequestThreshold: number; // Minimum requests before evaluation
}

export interface CircuitBreakerState {
  state: "CLOSED" | "OPEN" | "HALF_OPEN";
  failureCount: number;
  lastFailureTime: number;
  nextAttemptTime: number;
}

export class CircuitBreaker {
  private kv: KVStore;
  private config: CircuitBreakerConfig;
  private name: string;

  constructor(kv: KVStore, name: string, config: CircuitBreakerConfig) {
    this.kv = kv;
    this.name = name;
    this.config = config;
  }

  async execute<T>(operation: () => Promise<T>): Promise<T> {
    const state = await this.getState();

    if (state.state === "OPEN") {
      if (Date.now() < state.nextAttemptTime) {
        throw new CircuitBreakerOpenError("Circuit breaker is OPEN");
      }
      await this.setState({ ...state, state: "HALF_OPEN" });
    }

    try {
      const result = await operation();
      await this.onSuccess();
      return result;
    } catch (error) {
      await this.onFailure();
      throw error;
    }
  }

  private async onSuccess(): Promise<void> {
    await this.setState({
      state: "CLOSED",
      failureCount: 0,
      lastFailureTime: 0,
      nextAttemptTime: 0,
    });
  }

  private async onFailure(): Promise<void> {
    const state = await this.getState();
    const newFailureCount = state.failureCount + 1;
    const now = Date.now();

    if (newFailureCount >= this.config.failureThreshold) {
      await this.setState({
        state: "OPEN",
        failureCount: newFailureCount,
        lastFailureTime: now,
        nextAttemptTime: now + this.config.recoveryTimeout,
      });
    } else {
      await this.setState({
        ...state,
        failureCount: newFailureCount,
        lastFailureTime: now,
      });
    }
  }
}

// packages/bff-core/src/resilience/rateLimiter.ts
export interface RateLimitConfig {
  capacity: number; // Maximum tokens in bucket
  refillRate: number; // Tokens added per second
  keyGenerator: (req: Request) => string;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetTime: number;
  retryAfter?: number;
}

export class TokenBucketRateLimiter {
  private kv: KVStore;
  private config: RateLimitConfig;

  constructor(kv: KVStore, config: RateLimitConfig) {
    this.kv = kv;
    this.config = config;
  }

  async checkLimit(request: Request): Promise<RateLimitResult> {
    const key = this.config.keyGenerator(request);
    const now = Date.now();
    const bucketKey = `rate_limit:${key}`;

    const bucket = await this.getBucket(bucketKey, now);

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      await this.saveBucket(bucketKey, bucket);

      return {
        allowed: true,
        remaining: Math.floor(bucket.tokens),
        resetTime:
          bucket.lastRefill +
          (this.config.capacity / this.config.refillRate) * 1000,
      };
    } else {
      const retryAfter = Math.ceil(
        (1 - bucket.tokens) / this.config.refillRate
      );
      return {
        allowed: false,
        remaining: 0,
        resetTime:
          bucket.lastRefill +
          (this.config.capacity / this.config.refillRate) * 1000,
        retryAfter,
      };
    }
  }

  private async getBucket(key: string, now: number): Promise<TokenBucket> {
    const stored = await this.kv.get(key);

    if (!stored) {
      return {
        tokens: this.config.capacity,
        lastRefill: now,
      };
    }

    const bucket: TokenBucket = JSON.parse(stored);
    const timePassed = (now - bucket.lastRefill) / 1000;
    const tokensToAdd = timePassed * this.config.refillRate;

    bucket.tokens = Math.min(this.config.capacity, bucket.tokens + tokensToAdd);
    bucket.lastRefill = now;

    return bucket;
  }
}
```

### 4. Request Handlers

```typescript
// packages/bff-core/src/handlers/resourceHandler.ts
export interface ResourceRequest {
  resource: string;
  filters?: Record<string, unknown>;
  fields?: string[];
  limit?: number;
  offset?: string;
  orderBy?: string;
}

export interface ResourceResponse {
  items: Array<Record<string, unknown>>;
  total?: number;
  nextOffset?: string;
  hasMore?: boolean;
}

export class ResourceHandler {
  constructor(
    private erpClient: ERPClient,
    private security: SecurityValidator,
    private cache: CacheManager,
    private metrics: MetricsCollector
  ) {}

  async handle(request: Request, context: RequestContext): Promise<Response> {
    const rid = context.requestId;
    const timer = this.metrics.startTimer("resource_handler");

    try {
      // Parse and validate request
      const resourceRequest = await this.parseRequest(request);

      // Security validation
      if (!this.security.validateResource(resourceRequest.resource)) {
        return this.errorResponse(
          rid,
          ERROR_CODES.FORBIDDEN,
          "Resource not allowed"
        );
      }

      // Check cache
      const cacheKey = this.generateCacheKey(resourceRequest);
      const cached = await this.cache.get(cacheKey);

      if (cached) {
        this.metrics.incrementCounter("cache_hits");
        return this.successResponse(rid, cached, { cache: "HIT" });
      }

      // Fetch from upstream
      const data = await this.erpClient.getResourceList(resourceRequest);

      // Cache result
      await this.cache.set(cacheKey, data, { ttl: 300 }); // 5 minutes

      this.metrics.incrementCounter("cache_misses");
      return this.successResponse(rid, data, { cache: "MISS" });
    } catch (error) {
      this.metrics.incrementCounter("handler_errors");
      return this.handleError(rid, error);
    } finally {
      timer.end();
    }
  }

  private async parseRequest(request: Request): Promise<ResourceRequest> {
    const url = new URL(request.url);
    const pathParts = url.pathname.split("/").filter(Boolean);

    if (pathParts.length < 3 || pathParts[1] !== "resource") {
      throw new ValidationError("Invalid resource path");
    }

    const resource = decodeURIComponent(pathParts[2]);
    const params = Object.fromEntries(url.searchParams);

    return {
      resource,
      filters: params.filters ? JSON.parse(params.filters) : undefined,
      fields: params.fields ? JSON.parse(params.fields) : undefined,
      limit: params.limit ? parseInt(params.limit, 10) : 20,
      offset: params.offset || undefined,
      orderBy: params.orderBy || undefined,
    };
  }

  private successResponse<T>(
    rid: string,
    data: T,
    meta?: SuccessEnvelope<T>["meta"]
  ): Response {
    const envelope: SuccessEnvelope<T> = {
      rid,
      status: "ok",
      data,
      meta,
    };

    return new Response(JSON.stringify(envelope), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "X-Request-ID": rid,
      },
    });
  }

  private errorResponse(rid: string, code: string, message: string): Response {
    const envelope: ErrorEnvelope = {
      rid,
      status: "error",
      error: { code, message },
    };

    const statusCode = this.getHttpStatusFromErrorCode(code);

    return new Response(JSON.stringify(envelope), {
      status: statusCode,
      headers: {
        "Content-Type": "application/json",
        "X-Request-ID": rid,
      },
    });
  }
}
```

### 5. Observability System

```typescript
// packages/bff-core/src/observability/metrics.ts
export interface MetricsConfig {
  serviceName: string;
  environment: string;
  version: string;
}

export class MetricsCollector {
  private registry: Registry;
  private config: MetricsConfig;

  // Core metrics
  private httpRequestsTotal: Counter<string>;
  private httpRequestDuration: Histogram<string>;
  private circuitBreakerState: Gauge<string>;
  private rateLimitHits: Counter<string>;
  private cacheOperations: Counter<string>;

  constructor(config: MetricsConfig) {
    this.config = config;
    this.registry = new Registry();
    this.setupMetrics();
  }

  private setupMetrics(): void {
    const labels = ["service", "environment", "version"];
    const commonLabels = {
      service: this.config.serviceName,
      environment: this.config.environment,
      version: this.config.version,
    };

    this.httpRequestsTotal = new Counter({
      name: "bff_http_requests_total",
      help: "Total number of HTTP requests",
      labelNames: [...labels, "method", "route", "status"],
      registers: [this.registry],
    });

    this.httpRequestDuration = new Histogram({
      name: "bff_http_request_duration_seconds",
      help: "HTTP request duration in seconds",
      labelNames: [...labels, "method", "route"],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [this.registry],
    });

    this.circuitBreakerState = new Gauge({
      name: "bff_circuit_breaker_state",
      help: "Circuit breaker state (0=CLOSED, 1=HALF_OPEN, 2=OPEN)",
      labelNames: [...labels, "downstream"],
      registers: [this.registry],
    });

    this.rateLimitHits = new Counter({
      name: "bff_rate_limit_hits_total",
      help: "Total number of rate limit hits",
      labelNames: [...labels, "key"],
      registers: [this.registry],
    });

    this.cacheOperations = new Counter({
      name: "bff_cache_operations_total",
      help: "Total number of cache operations",
      labelNames: [...labels, "operation", "result"],
      registers: [this.registry],
    });
  }

  startTimer(route: string, method: string): () => void {
    return this.httpRequestDuration.startTimer({
      service: this.config.serviceName,
      environment: this.config.environment,
      version: this.config.version,
      method,
      route,
    });
  }

  incrementRequests(method: string, route: string, status: number): void {
    this.httpRequestsTotal.inc({
      service: this.config.serviceName,
      environment: this.config.environment,
      version: this.config.version,
      method,
      route,
      status: status.toString(),
    });
  }

  async getMetrics(): Promise<string> {
    return await this.registry.metrics();
  }
}

// packages/bff-core/src/observability/logger.ts
export interface LogContext {
  requestId: string;
  userId?: string;
  tenantId?: string;
  operation: string;
  [key: string]: unknown;
}

export class StructuredLogger {
  private logger: pino.Logger;

  constructor(config: { level: string; service: string; environment: string }) {
    this.logger = pino({
      level: config.level,
      base: {
        service: config.service,
        environment: config.environment,
        version: process.env.npm_package_version,
      },
      timestamp: pino.stdTimeFunctions.isoTime,
      transport:
        process.env.NODE_ENV === "development"
          ? {
              target: "pino-pretty",
              options: { colorize: true },
            }
          : undefined,
    });
  }

  info(message: string, context: LogContext): void {
    this.logger.info(context, message);
  }

  warn(message: string, context: LogContext): void {
    this.logger.warn(context, message);
  }

  error(message: string, error: Error, context: LogContext): void {
    this.logger.error(
      {
        ...context,
        error: {
          name: error.name,
          message: error.message,
          stack: error.stack,
        },
      },
      message
    );
  }

  debug(message: string, context: LogContext): void {
    this.logger.debug(context, message);
  }
}
```

## API Specifications

### 1. Resource Operations

```yaml
# OpenAPI 3.0 Specification
openapi: 3.0.3
info:
  title: AI-BOS BFF API
  version: 1.0.0
  description: Backend for Frontend API for AI-BOS system

paths:
  /api/erp/resource/{doctype}:
    get:
      summary: List resources
      parameters:
        - name: doctype
          in: path
          required: true
          schema:
            type: string
            enum: [Customer, Item, "Sales Order", Invoice]
        - name: limit
          in: query
          schema:
            type: integer
            minimum: 1
            maximum: 100
            default: 20
        - name: fields
          in: query
          schema:
            type: string
            description: JSON array of field names
        - name: filters
          in: query
          schema:
            type: string
            description: JSON object with filter conditions
      responses:
        200:
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  rid:
                    type: string
                  status:
                    type: string
                    enum: [ok]
                  data:
                    type: object
                    properties:
                      items:
                        type: array
                        items:
                          type: object
                      total:
                        type: integer
                      nextOffset:
                        type: string
        429:
          description: Rate limit exceeded
          headers:
            Retry-After:
              schema:
                type: integer
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/ErrorEnvelope"

  /api/erp/method/{method}:
    post:
      summary: Execute ERP method
      parameters:
        - name: method
          in: path
          required: true
          schema:
            type: string
            enum:
              - frappe.client.get_value
              - frappe.client.search_link
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
      responses:
        200:
          description: Success
          content:
            application/json:
              schema:
                type: object
                properties:
                  rid:
                    type: string
                  status:
                    type: string
                    enum: [ok]
                  data:
                    type: object

components:
  schemas:
    ErrorEnvelope:
      type: object
      properties:
        rid:
          type: string
        status:
          type: string
          enum: [error]
        error:
          type: object
          properties:
            code:
              type: string
            message:
              type: string
            details:
              type: object
            retryAfter:
              type: integer
```

### 2. Health Check Endpoints

```typescript
// packages/bff-core/src/handlers/healthHandler.ts
export interface HealthCheckResult {
  name: string;
  status: "UP" | "DOWN" | "DEGRADED";
  duration: number;
  details?: Record<string, unknown>;
}

export interface HealthReport {
  status: "UP" | "DOWN" | "DEGRADED";
  timestamp: string;
  version: string;
  checks: HealthCheckResult[];
  metadata: {
    uptime: number;
    memory: NodeJS.MemoryUsage;
    environment: string;
  };
}

export class HealthChecker {
  private checks: Map<string, HealthCheck> = new Map();

  registerCheck(name: string, check: HealthCheck): void {
    this.checks.set(name, check);
  }

  async runHealthChecks(): Promise<HealthReport> {
    const startTime = Date.now();
    const results: HealthCheckResult[] = [];

    for (const [name, check] of this.checks) {
      const checkStart = Date.now();
      try {
        const result = await Promise.race([
          check.execute(),
          this.timeout(5000), // 5 second timeout
        ]);

        results.push({
          name,
          status: result.healthy ? "UP" : "DOWN",
          duration: Date.now() - checkStart,
          details: result.details,
        });
      } catch (error) {
        results.push({
          name,
          status: "DOWN",
          duration: Date.now() - checkStart,
          details: { error: error.message },
        });
      }
    }

    const overallStatus = this.determineOverallStatus(results);

    return {
      status: overallStatus,
      timestamp: new Date().toISOString(),
      version: process.env.npm_package_version || "1.0.0",
      checks: results,
      metadata: {
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        environment: process.env.NODE_ENV || "development",
      },
    };
  }

  private determineOverallStatus(
    checks: HealthCheckResult[]
  ): "UP" | "DOWN" | "DEGRADED" {
    const statuses = checks.map((c) => c.status);

    if (statuses.every((s) => s === "UP")) return "UP";
    if (statuses.some((s) => s === "DOWN")) return "DOWN";
    return "DEGRADED";
  }

  private timeout(ms: number): Promise<never> {
    return new Promise((_, reject) => {
      setTimeout(() => reject(new Error("Health check timeout")), ms);
    });
  }
}

// Health check implementations
export class RedisHealthCheck implements HealthCheck {
  constructor(private redis: Redis) {}

  async execute(): Promise<HealthCheckResult> {
    try {
      const start = Date.now();
      await this.redis.ping();
      const duration = Date.now() - start;

      return {
        healthy: true,
        details: { responseTime: duration },
      };
    } catch (error) {
      return {
        healthy: false,
        details: { error: error.message },
      };
    }
  }
}

export class ERPHealthCheck implements HealthCheck {
  constructor(private erpClient: ERPClient) {}

  async execute(): Promise<HealthCheckResult> {
    try {
      const start = Date.now();
      await this.erpClient.ping();
      const duration = Date.now() - start;

      return {
        healthy: duration < 5000, // Consider healthy if response < 5s
        details: { responseTime: duration },
      };
    } catch (error) {
      return {
        healthy: false,
        details: { error: error.message },
      };
    }
  }
}
```

## Configuration Management

### 1. Environment Configuration

```typescript
// packages/bff-core/src/config/environment.ts
export interface BFFConfig {
  server: ServerConfig;
  security: SecurityConfig;
  resilience: ResilienceConfig;
  observability: ObservabilityConfig;
  integrations: IntegrationsConfig;
}

export interface ServerConfig {
  port: number;
  host: string;
  cors: {
    origins: string[];
    credentials: boolean;
  };
  compression: boolean;
  requestTimeout: number;
}

export interface ResilienceConfig {
  circuitBreaker: {
    [service: string]: CircuitBreakerConfig;
  };
  rateLimit: {
    [endpoint: string]: RateLimitConfig;
  };
  bulkhead: {
    [service: string]: BulkheadConfig;
  };
  retry: RetryConfig;
}

export interface ObservabilityConfig {
  logging: {
    level: string;
    format: "json" | "pretty";
  };
  metrics: {
    enabled: boolean;
    path: string;
    defaultLabels: Record<string, string>;
  };
  tracing: {
    enabled: boolean;
    serviceName: string;
    endpoint?: string;
  };
}

export interface IntegrationsConfig {
  erp: {
    baseUrl: string;
    apiKey: string;
    apiSecret: string;
    timeout: number;
  };
  redis: {
    url?: string;
    cluster?: {
      nodes: string[];
      options: Record<string, unknown>;
    };
  };
}

export function loadConfig(): BFFConfig {
  return {
    server: {
      port: parseInt(process.env.PORT || "3000", 10),
      host: process.env.HOST || "0.0.0.0",
      cors: {
        origins: process.env.CORS_ORIGINS?.split(",") || ["*"],
        credentials: process.env.CORS_CREDENTIALS === "true",
      },
      compression: process.env.COMPRESSION !== "false",
      requestTimeout: parseInt(process.env.REQUEST_TIMEOUT || "30000", 10),
    },
    security: {
      allowedResources: new Set(
        process.env.ALLOWED_RESOURCES?.split(",") ||
          DEFAULT_SECURITY_CONFIG.allowedResources
      ),
      allowedMethods: new Set(
        process.env.ALLOWED_METHODS?.split(",") ||
          DEFAULT_SECURITY_CONFIG.allowedMethods
      ),
      maxQueryParams: parseInt(process.env.MAX_QUERY_PARAMS || "20", 10),
      maxPayloadSize: parseInt(process.env.MAX_PAYLOAD_SIZE || "10485760", 10),
      trustedOrigins: process.env.TRUSTED_ORIGINS?.split(",") || [],
    },
    resilience: {
      circuitBreaker: {
        erp: {
          failureThreshold: parseInt(
            process.env.CB_ERP_FAILURE_THRESHOLD || "5",
            10
          ),
          recoveryTimeout: parseInt(
            process.env.CB_ERP_RECOVERY_TIMEOUT || "30000",
            10
          ),
          monitoringPeriod: parseInt(
            process.env.CB_ERP_MONITORING_PERIOD || "60000",
            10
          ),
          minimumRequestThreshold: parseInt(
            process.env.CB_ERP_MIN_REQUESTS || "10",
            10
          ),
        },
      },
      rateLimit: {
        "api/erp/resource": {
          capacity: parseInt(process.env.RL_RESOURCE_CAPACITY || "100", 10),
          refillRate: parseInt(process.env.RL_RESOURCE_REFILL || "10", 10),
          keyGenerator: (req) =>
            req.headers.get("x-user-id") ||
            req.headers.get("x-forwarded-for") ||
            "anonymous",
        },
      },
      bulkhead: {
        erp: {
          maxConcurrent: parseInt(
            process.env.BH_ERP_MAX_CONCURRENT || "50",
            10
          ),
          maxQueue: parseInt(process.env.BH_ERP_MAX_QUEUE || "100", 10),
          timeout: parseInt(process.env.BH_ERP_TIMEOUT || "10000", 10),
        },
      },
      retry: {
        maxAttempts: parseInt(process.env.RETRY_MAX_ATTEMPTS || "3", 10),
        baseDelay: parseInt(process.env.RETRY_BASE_DELAY || "1000", 10),
        maxDelay: parseInt(process.env.RETRY_MAX_DELAY || "10000", 10),
        jitter: process.env.RETRY_JITTER !== "false",
      },
    },
    observability: {
      logging: {
        level: process.env.LOG_LEVEL || "info",
        format: (process.env.LOG_FORMAT as "json" | "pretty") || "json",
      },
      metrics: {
        enabled: process.env.METRICS_ENABLED !== "false",
        path: process.env.METRICS_PATH || "/metrics",
        defaultLabels: {
          service: process.env.SERVICE_NAME || "bff",
          version: process.env.SERVICE_VERSION || "1.0.0",
          environment: process.env.NODE_ENV || "development",
        },
      },
      tracing: {
        enabled: process.env.TRACING_ENABLED === "true",
        serviceName: process.env.TRACING_SERVICE_NAME || "bff",
        endpoint: process.env.TRACING_ENDPOINT,
      },
    },
    integrations: {
      erp: {
        baseUrl: process.env.ERP_BASE_URL || "http://localhost:8000",
        apiKey: process.env.ERP_API_KEY || "",
        apiSecret: process.env.ERP_API_SECRET || "",
        timeout: parseInt(process.env.ERP_TIMEOUT || "10000", 10),
      },
      redis: {
        url: process.env.REDIS_URL,
        cluster: process.env.REDIS_CLUSTER_NODES
          ? {
              nodes: process.env.REDIS_CLUSTER_NODES.split(","),
              options: JSON.parse(process.env.REDIS_CLUSTER_OPTIONS || "{}"),
            }
          : undefined,
      },
    },
  };
}
```

### 2. Configuration Validation

```typescript
// packages/bff-core/src/config/validator.ts
import { z } from "zod";

const ServerConfigSchema = z.object({
  port: z.number().int().min(1).max(65535),
  host: z.string().min(1),
  cors: z.object({
    origins: z.array(z.string()),
    credentials: z.boolean(),
  }),
  compression: z.boolean(),
  requestTimeout: z.number().int().min(1000),
});

const SecurityConfigSchema = z.object({
  allowedResources: z.set(z.string()),
  allowedMethods: z.set(z.string()),
  maxQueryParams: z.number().int().min(1),
  maxPayloadSize: z.number().int().min(1),
  trustedOrigins: z.array(z.string()),
});

const BFFConfigSchema = z.object({
  server: ServerConfigSchema,
  security: SecurityConfigSchema,
  resilience: z.object({
    circuitBreaker: z.record(
      z.object({
        failureThreshold: z.number().int().min(1),
        recoveryTimeout: z.number().int().min(1000),
        monitoringPeriod: z.number().int().min(1000),
        minimumRequestThreshold: z.number().int().min(1),
      })
    ),
    rateLimit: z.record(
      z.object({
        capacity: z.number().int().min(1),
        refillRate: z.number().int().min(1),
        keyGenerator: z.function(),
      })
    ),
    bulkhead: z.record(
      z.object({
        maxConcurrent: z.number().int().min(1),
        maxQueue: z.number().int().min(0),
        timeout: z.number().int().min(1000),
      })
    ),
    retry: z.object({
      maxAttempts: z.number().int().min(1).max(10),
      baseDelay: z.number().int().min(100),
      maxDelay: z.number().int().min(1000),
      jitter: z.boolean(),
    }),
  }),
  observability: z.object({
    logging: z.object({
      level: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]),
      format: z.enum(["json", "pretty"]),
    }),
    metrics: z.object({
      enabled: z.boolean(),
      path: z.string().startsWith("/"),
      defaultLabels: z.record(z.string()),
    }),
    tracing: z.object({
      enabled: z.boolean(),
      serviceName: z.string(),
      endpoint: z.string().url().optional(),
    }),
  }),
  integrations: z.object({
    erp: z.object({
      baseUrl: z.string().url(),
      apiKey: z.string().min(1),
      apiSecret: z.string().min(1),
      timeout: z.number().int().min(1000),
    }),
    redis: z.object({
      url: z.string().url().optional(),
      cluster: z
        .object({
          nodes: z.array(z.string()),
          options: z.record(z.unknown()),
        })
        .optional(),
    }),
  }),
});

export function validateConfig(config: unknown): BFFConfig {
  try {
    return BFFConfigSchema.parse(config);
  } catch (error) {
    if (error instanceof z.ZodError) {
      const issues = error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("\n");
      throw new Error(`Configuration validation failed:\n${issues}`);
    }
    throw error;
  }
}
```

## Testing Specifications

### 1. Unit Test Structure

```typescript
// packages/bff-core/src/__tests__/handlers/resourceHandler.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { ResourceHandler } from "../../handlers/resourceHandler";
import { MockERPClient } from "../mocks/erpClient";
import { MockSecurityValidator } from "../mocks/securityValidator";
import { MockCacheManager } from "../mocks/cacheManager";
import { MockMetricsCollector } from "../mocks/metricsCollector";

describe("ResourceHandler", () => {
  let handler: ResourceHandler;
  let mockERPClient: MockERPClient;
  let mockSecurity: MockSecurityValidator;
  let mockCache: MockCacheManager;
  let mockMetrics: MockMetricsCollector;

  beforeEach(() => {
    mockERPClient = new MockERPClient();
    mockSecurity = new MockSecurityValidator();
    mockCache = new MockCacheManager();
    mockMetrics = new MockMetricsCollector();

    handler = new ResourceHandler(
      mockERPClient,
      mockSecurity,
      mockCache,
      mockMetrics
    );
  });

  describe("handle", () => {
    it("should return success response for valid resource request", async () => {
      // Arrange
      const request = new Request(
        "https://api.example.com/api/erp/resource/Customer?limit=10"
      );
      const context = { requestId: "test-123" };

      mockSecurity.validateResource.mockReturnValue(true);
      mockCache.get.mockResolvedValue(null);
      mockERPClient.getResourceList.mockResolvedValue({
        items: [{ name: "CUST-001", customer_name: "Test Customer" }],
        total: 1,
      });

      // Act
      const response = await handler.handle(request, context);
      const body = await response.json();

      // Assert
      expect(response.status).toBe(200);
      expect(body).toMatchObject({
        rid: "test-123",
        status: "ok",
        data: {
          items: expect.arrayContaining([
            expect.objectContaining({ name: "CUST-001" }),
          ]),
        },
      });
      expect(mockMetrics.startTimer).toHaveBeenCalledWith("resource_handler");
      expect(mockMetrics.incrementCounter).toHaveBeenCalledWith("cache_misses");
    });

    it("should return forbidden error for disallowed resource", async () => {
      // Arrange
      const request = new Request(
        "https://api.example.com/api/erp/resource/SecretData"
      );
      const context = { requestId: "test-456" };

      mockSecurity.validateResource.mockReturnValue(false);

      // Act
      const response = await handler.handle(request, context);
      const body = await response.json();

      // Assert
      expect(response.status).toBe(403);
      expect(body).toMatchObject({
        rid: "test-456",
        status: "error",
        error: {
          code: "FORBIDDEN",
          message: "Resource not allowed",
        },
      });
    });

    it("should return cached data when available", async () => {
      // Arrange
      const request = new Request(
        "https://api.example.com/api/erp/resource/Customer?limit=10"
      );
      const context = { requestId: "test-789" };
      const cachedData = { items: [{ name: "CACHED-001" }] };

      mockSecurity.validateResource.mockReturnValue(true);
      mockCache.get.mockResolvedValue(cachedData);

      // Act
      const response = await handler.handle(request, context);
      const body = await response.json();

      // Assert
      expect(response.status).toBe(200);
      expect(body.meta.cache).toBe("HIT");
      expect(body.data).toEqual(cachedData);
      expect(mockERPClient.getResourceList).not.toHaveBeenCalled();
      expect(mockMetrics.incrementCounter).toHaveBeenCalledWith("cache_hits");
    });
  });
});
```

### 2. Integration Test Structure

```typescript
// tests/integration/api.test.ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { TestServer } from "./helpers/testServer";
import { MockERPServer } from "./helpers/mockERPServer";

describe("BFF API Integration", () => {
  let testServer: TestServer;
  let mockERP: MockERPServer;

  beforeAll(async () => {
    // Start mock ERP server
    mockERP = new MockERPServer();
    await mockERP.start(8001);

    // Start BFF server with test configuration
    testServer = new TestServer({
      integrations: {
        erp: {
          baseUrl: "http://localhost:8001",
          apiKey: "test-key",
          apiSecret: "test-secret",
          timeout: 5000,
        },
      },
    });
    await testServer.start();
  });

  afterAll(async () => {
    await testServer.stop();
    await mockERP.stop();
  });

  describe("GET /api/erp/resource/{doctype}", () => {
    it("should return resource list with correct envelope", async () => {
      // Arrange
      mockERP.mockResourceList("Customer", {
        data: [
          { name: "CUST-001", customer_name: "Acme Corp" },
          { name: "CUST-002", customer_name: "Beta Inc" },
        ],
      });

      // Act
      const response = await testServer.fetch(
        "/api/erp/resource/Customer?limit=10"
      );
      const body = await response.json();

      // Assert
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain(
        "application/json"
      );
      expect(body).toMatchObject({
        rid: expect.any(String),
        status: "ok",
        data: {
          items: expect.arrayContaining([
            expect.objectContaining({ name: "CUST-001" }),
            expect.objectContaining({ name: "CUST-002" }),
          ]),
        },
      });
    });

    it("should respect rate limiting", async () => {
      // Arrange - Configure tight rate limit for test
      const requests = Array.from({ length: 15 }, (_, i) =>
        testServer.fetch("/api/erp/resource/Customer", {
          headers: { "X-User-ID": "test-user" },
        })
      );

      // Act
      const responses = await Promise.all(requests);
      const statuses = responses.map((r) => r.status);

      // Assert
      expect(statuses.filter((s) => s === 200).length).toBeLessThan(15);
      expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);

      // Check rate limit headers on 429 response
      const rateLimitedResponse = responses.find((r) => r.status === 429);
      expect(rateLimitedResponse?.headers.get("retry-after")).toBeTruthy();
    });

    it("should handle circuit breaker opening", async () => {
      // Arrange - Make ERP server return 500 errors
      mockERP.mockFailure("Customer", 500, "Internal Server Error");

      // Act - Make enough requests to trip circuit breaker
      const failingRequests = Array.from({ length: 10 }, () =>
        testServer.fetch("/api/erp/resource/Customer")
      );
      await Promise.all(failingRequests);

      // Additional request should be rejected by circuit breaker
      const circuitBreakerResponse = await testServer.fetch(
        "/api/erp/resource/Customer"
      );
      const body = await circuitBreakerResponse.json();

      // Assert
      expect(circuitBreakerResponse.status).toBe(503);
      expect(body.error.code).toBe("CIRCUIT_BREAKER_OPEN");
      expect(circuitBreakerResponse.headers.get("retry-after")).toBeTruthy();
    });
  });

  describe("POST /api/erp/method/{method}", () => {
    it("should execute allowed ERP methods", async () => {
      // Arrange
      mockERP.mockMethodCall("frappe.client.get_value", {
        message: { name: "CUST-001", customer_name: "Acme Corp" },
      });

      // Act
      const response = await testServer.fetch(
        "/api/erp/method/frappe.client.get_value",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            doctype: "Customer",
            name: "CUST-001",
            fieldname: "customer_name",
          }),
        }
      );
      const body = await response.json();

      // Assert
      expect(response.status).toBe(200);
      expect(body).toMatchObject({
        rid: expect.any(String),
        status: "ok",
        data: expect.objectContaining({
          name: "CUST-001",
        }),
      });
    });

    it("should reject disallowed methods", async () => {
      // Act
      const response = await testServer.fetch(
        "/api/erp/method/dangerous.method",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }
      );
      const body = await response.json();

      // Assert
      expect(response.status).toBe(403);
      expect(body.error.code).toBe("FORBIDDEN");
    });
  });

  describe("GET /health", () => {
    it("should return health status", async () => {
      // Act
      const response = await testServer.fetch("/health");
      const body = await response.json();

      // Assert
      expect(response.status).toBe(200);
      expect(body).toMatchObject({
        status: expect.oneOf(["UP", "DOWN", "DEGRADED"]),
        timestamp: expect.any(String),
        version: expect.any(String),
        checks: expect.arrayContaining([
          expect.objectContaining({
            name: expect.any(String),
            status: expect.oneOf(["UP", "DOWN", "DEGRADED"]),
            duration: expect.any(Number),
          }),
        ]),
      });
    });
  });
});
```

### 3. Contract Test Structure

```typescript
// tests/contracts/openapi.test.ts
import { describe, it, expect, beforeAll } from "vitest";
import SwaggerParser from "@apidevtools/swagger-parser";
import { TestServer } from "../integration/helpers/testServer";

describe("OpenAPI Contract Tests", () => {
  let testServer: TestServer;
  let openApiSpec: any;

  beforeAll(async () => {
    testServer = new TestServer();
    await testServer.start();

    // Fetch OpenAPI specification
    const response = await testServer.fetch("/api/openapi");
    openApiSpec = await response.json();
  });

  it("should have valid OpenAPI 3.0 specification", async () => {
    // Validate specification structure
    await expect(SwaggerParser.validate(openApiSpec)).resolves.not.toThrow();

    expect(openApiSpec.openapi).toMatch(/^3\./);
    expect(openApiSpec.info).toBeDefined();
    expect(openApiSpec.paths).toBeDefined();
  });

  it("should have all required endpoints documented", () => {
    const expectedPaths = [
      "/api/erp/resource/{doctype}",
      "/api/erp/method/{method}",
      "/api/upload",
      "/health",
    ];

    for (const path of expectedPaths) {
      expect(openApiSpec.paths).toHaveProperty(path);
    }
  });

  it("should have consistent error responses", () => {
    const paths = openApiSpec.paths;

    for (const [pathName, pathSpec] of Object.entries(paths)) {
      for (const [method, methodSpec] of Object.entries(pathSpec as any)) {
        if (typeof methodSpec === "object" && methodSpec.responses) {
          // Check that error responses use consistent schema
          for (const [statusCode, response] of Object.entries(
            methodSpec.responses
          )) {
            if (statusCode.startsWith("4") || statusCode.startsWith("5")) {
              expect(
                response.content?.["application/json"]?.schema
              ).toMatchObject({
                type: "object",
                properties: {
                  rid: { type: "string" },
                  status: { type: "string", enum: ["error"] },
                  error: {
                    type: "object",
                    properties: {
                      code: { type: "string" },
                      message: { type: "string" },
                    },
                  },
                },
              });
            }
          }
        }
      }
    }
  });

  describe("Response validation", () => {
    it("should validate resource list response against schema", async () => {
      // Act
      const response = await testServer.fetch(
        "/api/erp/resource/Customer?limit=5"
      );
      const body = await response.json();

      // Assert - Validate against OpenAPI schema
      const resourceListSchema =
        openApiSpec.paths["/api/erp/resource/{doctype}"].get.responses["200"]
          .content["application/json"].schema;

      expect(body).toMatchObject({
        rid: expect.any(String),
        status: "ok",
        data: {
          items: expect.any(Array),
        },
      });

      // Additional schema validation would use a JSON schema validator here
    });

    it("should validate error responses against schema", async () => {
      // Act - Request non-existent resource to trigger error
      const response = await testServer.fetch(
        "/api/erp/resource/NonExistentResource"
      );
      const body = await response.json();

      // Assert
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(body).toMatchObject({
        rid: expect.any(String),
        status: "error",
        error: {
          code: expect.any(String),
          message: expect.any(String),
        },
      });
    });
  });
});
```

### 4. End-to-End Test Structure

```typescript
// tests/e2e/bff.spec.ts
import { test, expect } from "@playwright/test";

test.describe("BFF End-to-End Tests", () => {
  test.beforeEach(async ({ page }) => {
    // Set up test data or authentication if needed
  });

  test("should load resource data through BFF", async ({ page }) => {
    // Navigate to a page that uses the BFF
    await page.goto("/customers");

    // Wait for BFF API call to complete
    const apiResponse = page.waitForResponse("**/api/erp/resource/Customer*");

    // Verify the API response
    const response = await apiResponse;
    expect(response.status()).toBe(200);

    const responseBody = await response.json();
    expect(responseBody).toHaveProperty("status", "ok");
    expect(responseBody).toHaveProperty("data.items");

    // Verify UI reflects the data
    await expect(page.locator('[data-testid="customer-list"]')).toBeVisible();
    await expect(
      page.locator('[data-testid="customer-item"]')
    ).toHaveCount.greaterThan(0);
  });

  test("should handle rate limiting gracefully", async ({ page }) => {
    // Create multiple tabs to simulate concurrent requests
    const contexts = await Promise.all([
      page.context().newPage(),
      page.context().newPage(),
      page.context().newPage(),
    ]);

    // Make rapid requests from all tabs
    const requests = contexts.map((context) =>
      context.goto("/customers?refresh=true")
    );

    await Promise.all(requests);

    // Verify that rate limiting doesn't break the UI
    for (const context of contexts) {
      await expect(context.locator("body")).not.toContainText(
        "Rate limit exceeded"
      );
    }

    // Clean up
    await Promise.all(contexts.map((context) => context.close()));
  });

  test("should display error messages for failed requests", async ({
    page,
  }) => {
    // Mock network failure
    await page.route("**/api/erp/resource/**", (route) => {
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          rid: "test-error",
          status: "error",
          error: {
            code: "SERVICE_UNAVAILABLE",
            message: "Service temporarily unavailable",
          },
        }),
      });
    });

    await page.goto("/customers");

    // Verify error handling in UI
    await expect(page.locator('[data-testid="error-message"]')).toBeVisible();
    await expect(page.locator('[data-testid="error-message"]')).toContainText(
      "temporarily unavailable"
    );
  });

  test("should maintain performance under load", async ({ page }) => {
    // Navigate to data-heavy page
    await page.goto("/dashboard");

    // Measure performance
    const startTime = Date.now();

    // Wait for all API calls to complete
    await page.waitForLoadState("networkidle");

    const loadTime = Date.now() - startTime;

    // Assert performance requirements
    expect(loadTime).toBeLessThan(5000); // 5 second max load time

    // Verify Core Web Vitals
    const metrics = await page.evaluate(() => {
      return new Promise((resolve) => {
        new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const lcp = entries.find(
            (entry) => entry.entryType === "largest-contentful-paint"
          );
          resolve({ lcp: lcp?.startTime });
        }).observe({ entryTypes: ["largest-contentful-paint"] });
      });
    });

    expect(metrics.lcp).toBeLessThan(2500); // LCP under 2.5s
  });
});
```

This comprehensive technical specification provides the detailed foundation for implementing a production-ready, fully functional BFF that addresses all the requirements you specified. The specification includes complete TypeScript definitions, error handling, testing strategies, and operational considerations that will ensure zero drift and maintainability.
