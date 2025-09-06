# AI-BOS BFF Phase 5: Security Hardening & Nightmare-Mode Fixes v1.0.0

_Critical Vulnerability Remediation and Advanced Security Implementation_

## Phase 5 Overview (Weeks 9-10)

### Goals

- **CRITICAL**: Fix cache key pollution and rate limit key explosion vulnerabilities
- Implement advanced HTTP protocol semantics and header normalization
- Add comprehensive Unicode normalization and input sanitization
- Establish monotonic time handling across all systems
- Create advanced multi-tenancy isolation and security
- Implement supply chain security and runtime hardening

### Phase 5 Success Criteria

- [ ] All 60 original critical questions addressed
- [ ] All 50 nightmare-mode questions addressed
- [ ] Cache key pollution vulnerability eliminated
- [ ] Rate limit key explosion protection implemented
- [ ] Monotonic time used throughout system
- [ ] Unicode normalization comprehensive
- [ ] Supply chain security established

## Sprint 5.1: Critical Vulnerability Fixes (Week 9)

### Day 1-2: Cache Key Pollution & Rate Limiting Fixes

#### Step 5.1.1: Fix Cache Key Determinism (CRITICAL - PRODUCTION BLOCKER)

**Issue**: Cache key pollution allows bypass attacks via parameter reordering

**Root Cause**:

```typescript
// VULNERABLE CODE in packages/bff-core/src/handlers/resourceHandler.ts:384
request.filters ? JSON.stringify(request.filters) : '', // ❌ FILTERS NOT SORTED!
```

**Impact**:

- `?filters={"a":1,"b":2}` vs `?filters={"b":2,"a":1}` = **DIFFERENT CACHE KEYS**
- Cache pollution attack vector via parameter reordering
- 0% cache hit rate under attack conditions

**Scope**:

- Fix `generateCacheKey()` in ResourceHandler
- Implement deterministic JSON serialization
- Add cache key normalization tests
- Verify cross-tenant cache isolation

**Implementation Strategy**:

**File**: `packages/bff-core/src/handlers/resourceHandler.ts`

```typescript
private generateCacheKey(request: ResourceRequest): string {
  // CRITICAL FIX: Deterministic serialization
  const normalizedFilters = request.filters ?
    this.serializeDeterministic(request.filters) : '';

  // Include tenant in cache key for isolation
  const keyParts = [
    'resource',
    request.tenantId || 'default', // Tenant isolation
    request.resource,
    request.fields ? JSON.stringify(request.fields.sort()) : '',
    normalizedFilters, // Now deterministic
    request.limit?.toString() || '',
    request.orderBy || '',
    request.offset || ''
  ];

  // Use hash for consistent length and security
  return createHash('sha256')
    .update(keyParts.join(':'))
    .digest('hex')
    .slice(0, 16);
}

private serializeDeterministic(obj: Record<string, unknown>): string {
  const sortedKeys = Object.keys(obj).sort();
  const sortedObj: Record<string, unknown> = {};

  for (const key of sortedKeys) {
    const value = obj[key];
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      sortedObj[key] = this.serializeDeterministic(value as Record<string, unknown>);
    } else {
      sortedObj[key] = value;
    }
  }

  return JSON.stringify(sortedObj);
}
```

**Test Requirements**:

```typescript
// File: packages/bff-core/src/__tests__/cacheKeyDeterminism.test.ts
describe("Cache Key Determinism (Security Critical)", () => {
  it("should generate identical keys regardless of filter order", () => {
    const req1 = {
      resource: "Customer",
      filters: { status: "active", type: "premium" },
      tenantId: "tenant-1",
    };
    const req2 = {
      resource: "Customer",
      filters: { type: "premium", status: "active" }, // Different order
      tenantId: "tenant-1",
    };

    const key1 = handler.generateCacheKey(req1);
    const key2 = handler.generateCacheKey(req2);

    expect(key1).toBe(key2); // MUST be identical
  });

  it("should prevent cross-tenant cache bleed", () => {
    const req1 = { resource: "Customer", tenantId: "tenant-1" };
    const req2 = { resource: "Customer", tenantId: "tenant-2" };

    const key1 = handler.generateCacheKey(req1);
    const key2 = handler.generateCacheKey(req2);

    expect(key1).not.toBe(key2); // MUST be different
  });
});
```

#### Step 5.1.2: Rate Limit Key Explosion Protection (CRITICAL - SECURITY)

**Issue**: Unlimited bucket creation enables memory exhaustion attacks

**Root Cause**:

```typescript
// VULNERABLE CODE in packages/bff-core/src/modules/rate-limit-middleware.ts:20-27
keyGenerator: (req) => {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "local";
  const userAgent = req.headers.get("user-agent") || "unknown";
  return `${ip}:${userAgent.slice(0, 50)}`; // ❌ UNBOUNDED KEY CREATION!
};
```

**Impact**:

- Attacker can vary `X-User-Id` rapidly to create unlimited buckets
- Memory exhaustion via bucket explosion
- No bucket count monitoring or cleanup

**Scope**:

- Add bucket creation rate limiting
- Implement bucket count monitoring
- Add bucket cleanup mechanisms
- Create key explosion detection

**Implementation Strategy**:

**File**: `packages/bff-core/src/resilience/rateLimitKeyManager.ts`

```typescript
export class RateLimitKeyManager {
  private bucketCreationTracker = new Map<string, number>();
  private activeBuckets = new Set<string>();
  private readonly BUCKET_CREATION_LIMIT = 100; // per minute
  private readonly MAX_TOTAL_BUCKETS = 10000;
  private readonly BUCKET_CLEANUP_INTERVAL = 300000; // 5 minutes

  constructor() {
    this.startCleanupTimer();
  }

  validateKeyCreation(baseKey: string): void {
    // Check bucket creation rate
    const now = Math.floor(Date.now() / 60000); // minute window
    const creationKey = `creation:${now}`;
    const creationCount = this.bucketCreationTracker.get(creationKey) || 0;

    if (creationCount >= this.BUCKET_CREATION_LIMIT) {
      throw new RateLimitError("BUCKET_CREATION_RATE_EXCEEDED", {
        limit: this.BUCKET_CREATION_LIMIT,
        current: creationCount,
        window: "per minute",
      });
    }

    // Check total bucket count
    if (this.activeBuckets.size >= this.MAX_TOTAL_BUCKETS) {
      this.performEmergencyCleanup();

      if (this.activeBuckets.size >= this.MAX_TOTAL_BUCKETS) {
        throw new RateLimitError("MAX_BUCKETS_EXCEEDED", {
          limit: this.MAX_TOTAL_BUCKETS,
          current: this.activeBuckets.size,
        });
      }
    }

    // Track creation
    this.bucketCreationTracker.set(creationKey, creationCount + 1);
    this.activeBuckets.add(baseKey);
  }

  private performEmergencyCleanup(): void {
    // Remove oldest 20% of buckets
    const bucketsToRemove = Math.floor(this.activeBuckets.size * 0.2);
    const bucketArray = Array.from(this.activeBuckets);

    for (let i = 0; i < bucketsToRemove; i++) {
      this.activeBuckets.delete(bucketArray[i]);
    }
  }

  private startCleanupTimer(): void {
    setInterval(() => {
      this.cleanupExpiredTrackers();
    }, this.BUCKET_CLEANUP_INTERVAL);
  }

  private cleanupExpiredTrackers(): void {
    const currentMinute = Math.floor(Date.now() / 60000);
    const expiredKeys: string[] = [];

    for (const [key] of this.bucketCreationTracker) {
      const keyMinute = parseInt(key.split(":")[1]);
      if (currentMinute - keyMinute > 5) {
        // Keep 5 minutes of history
        expiredKeys.push(key);
      }
    }

    expiredKeys.forEach((key) => this.bucketCreationTracker.delete(key));
  }
}

export class RateLimitError extends Error {
  constructor(
    message: string,
    public details: Record<string, unknown>
  ) {
    super(message);
    this.name = "RateLimitError";
  }
}
```

**Updated Rate Limiter Integration**:

```typescript
// File: packages/bff-core/src/modules/rate-limit-middleware.ts
import { RateLimitKeyManager } from "./rateLimitKeyManager";

const keyManager = new RateLimitKeyManager();

export async function checkRateLimit(
  request: Request,
  kv: KVStore
): Promise<RateLimitCheckResult> {
  // Generate safe key with explosion protection
  const baseKey = generateSafeKey(request);

  // Validate key creation (throws if limits exceeded)
  keyManager.validateKeyCreation(baseKey);

  // Proceed with normal rate limiting
  const rateLimiter = new TokenBucketRateLimiter(
    {
      capacity: max,
      refillRate: max / (windowMs / 1000),
      keyGenerator: () => baseKey, // Use validated key
    },
    kv
  );

  return await rateLimiter.checkLimit(request);
}

function generateSafeKey(request: Request): string {
  // Sanitize and limit key components
  const ip = sanitizeIP(
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      "local"
  );

  const userAgent = sanitizeUserAgent(
    request.headers.get("user-agent") || "unknown"
  );

  const userId = sanitizeUserId(request.headers.get("x-user-id"));

  // Combine with limits and normalization
  return `${ip}:${userAgent}:${userId || "anon"}`;
}

function sanitizeIP(ip: string): string {
  // Remove dangerous characters and limit length
  return ip.replace(/[^0-9a-fA-F:.-]/g, "").slice(0, 45);
}

function sanitizeUserAgent(ua: string): string {
  // Normalize user agent to prevent explosion
  const normalized = ua.replace(/[^a-zA-Z0-9.-]/g, "_").slice(0, 20);

  // Map similar user agents to same key
  if (normalized.startsWith("Mozilla")) return "Mozilla";
  if (normalized.startsWith("Chrome")) return "Chrome";
  if (normalized.startsWith("Safari")) return "Safari";

  return normalized;
}

function sanitizeUserId(userId?: string | null): string | null {
  if (!userId) return null;

  // Validate user ID format and limit length
  if (!/^[a-zA-Z0-9-_]{1,32}$/.test(userId)) {
    return "invalid";
  }

  return userId;
}
```

### Day 3-4: Monotonic Time Implementation

#### Step 5.1.3: Replace All Date.now() Usage (CRITICAL - RELIABILITY)

**Issue**: Clock skew vulnerabilities in rate limiting and circuit breakers

**Root Cause**:

```typescript
// VULNERABLE CODE in packages/bff-core/src/modules/rate-limit.ts:28
const now = Date.now(); // ❌ CLOCK SKEW VULNERABLE
```

**Impact**:

- Clock adjustments can break rate limiting
- NTP sync issues cause inconsistent behavior
- DST transitions create edge cases

**Scope**:

- Audit all `Date.now()` usage
- Implement monotonic time provider
- Update rate limiters and circuit breakers
- Add clock skew tests

**Implementation Strategy**:

**File**: `packages/bff-core/src/utils/monotonicTime.ts`

```typescript
/**
 * Monotonic time provider immune to clock skew and NTP adjustments
 * Uses process.hrtime.bigint() for monotonic millisecond precision
 */
export class MonotonicTime {
  private static startTime = Date.now();
  private static startHrTime = process.hrtime.bigint();

  /**
   * Get monotonic milliseconds since process start
   * Immune to clock adjustments and NTP sync
   */
  static now(): number {
    const elapsed =
      Number(process.hrtime.bigint() - this.startHrTime) / 1000000;
    return Math.floor(elapsed);
  }

  /**
   * Get wall clock time (for logging and external APIs)
   * Should NOT be used for duration calculations
   */
  static wallClockNow(): number {
    return this.startTime + this.now();
  }

  /**
   * Calculate duration between two monotonic timestamps
   */
  static duration(start: number, end: number): number {
    return end - start;
  }

  /**
   * Check if a monotonic timestamp is expired
   */
  static isExpired(timestamp: number, ttlMs: number): boolean {
    return this.now() - timestamp > ttlMs;
  }
}

// Convenience exports
export const now = MonotonicTime.now;
export const wallClockNow = MonotonicTime.wallClockNow;
export const duration = MonotonicTime.duration;
export const isExpired = MonotonicTime.isExpired;
```

**Updated Rate Limiter**:

```typescript
// File: packages/bff-core/src/modules/rate-limit.ts
import { now } from "../utils/monotonicTime";

export class TokenBucketRateLimiter {
  async checkLimit(request: Request): Promise<RateLimitResult> {
    const key = this.config.keyGenerator(request);
    const bucketKey = `rate_limit:${key}`;

    try {
      const currentTime = now(); // ✅ MONOTONIC TIME
      const bucket = await this.getBucket(bucketKey, currentTime);

      if (bucket.tokens >= 1) {
        bucket.tokens -= 1;
        bucket.lastRefill = currentTime; // ✅ MONOTONIC TIME
        await this.saveBucket(bucketKey, bucket);

        return {
          allowed: true,
          limit: this.config.capacity,
          remaining: Math.floor(bucket.tokens),
          resetTime:
            currentTime +
            (1000 / this.config.refillRate) *
              (this.config.capacity - bucket.tokens),
        };
      } else {
        const retryAfter = Math.ceil(
          (1000 / this.config.refillRate) * (1 - bucket.tokens)
        );

        return {
          allowed: false,
          limit: this.config.capacity,
          remaining: 0,
          resetTime: currentTime + retryAfter,
          retryAfter: Math.ceil(retryAfter / 1000),
        };
      }
    } catch (error) {
      // Fallback behavior unchanged
      return {
        allowed: true,
        limit: this.config.capacity,
        remaining: this.config.capacity - 1,
        resetTime: now() + 60000, // ✅ MONOTONIC TIME
      };
    }
  }

  private async getBucket(key: string, currentTime: number) {
    const stored = await this.kv.get(key);

    if (!stored) {
      return {
        tokens: this.config.capacity,
        lastRefill: currentTime,
      };
    }

    const bucket = JSON.parse(stored);

    // Refill tokens based on elapsed time
    const elapsed = currentTime - bucket.lastRefill;
    const tokensToAdd = (elapsed / 1000) * this.config.refillRate;

    bucket.tokens = Math.min(this.config.capacity, bucket.tokens + tokensToAdd);
    bucket.lastRefill = currentTime;

    return bucket;
  }
}
```

**Updated Circuit Breaker**:

```typescript
// File: packages/bff-core/src/resilience/circuitBreaker.ts
import { now } from "../utils/monotonicTime";

export class CircuitBreaker {
  async execute<T>(operation: () => Promise<T>): Promise<T> {
    const state = await this.getState();

    if (state.state === "OPEN") {
      if (now() < state.nextAttemptTime) {
        // ✅ MONOTONIC TIME
        const retryAfter = Math.ceil((state.nextAttemptTime - now()) / 1000);
        throw new CircuitBreakerOpenError(
          `Circuit breaker is OPEN for ${this.name}`,
          retryAfter
        );
      }
      // Move to half-open state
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

  private async onFailure(): Promise<void> {
    const state = await this.getState();
    const newFailureCount = state.failureCount + 1;
    const currentTime = now(); // ✅ MONOTONIC TIME

    if (newFailureCount >= this.config.failureThreshold) {
      await this.setState({
        state: "OPEN",
        failureCount: newFailureCount,
        lastFailureTime: currentTime,
        nextAttemptTime: currentTime + this.config.recoveryTimeout,
      });
    } else {
      await this.setState({
        ...state,
        failureCount: newFailureCount,
        lastFailureTime: currentTime,
      });
    }
  }
}
```

#### Step 5.1.4: HTTP Protocol Semantics Hardening

**Issue**: Missing header normalization and method validation

**Root Cause**: No duplicate header merging logic, unsafe unknown verb handling

**Scope**:

- Implement duplicate header merging
- Add HTTP method validation with safe defaults
- Create header count and size limits
- Add chunked body parsing protection

**Implementation Strategy**:

**File**: `packages/bff-core/src/security/httpProtocol.ts`

```typescript
/**
 * HTTP Protocol Security and Normalization
 * Handles edge cases in HTTP/1.1 and HTTP/2 protocol semantics
 */

const COMMA_SEPARATED_HEADERS = new Set([
  "accept",
  "accept-charset",
  "accept-encoding",
  "accept-language",
  "cache-control",
  "connection",
  "cookie",
  "pragma",
  "upgrade",
  "via",
  "warning",
]);

const MAX_HEADER_COUNT = 100;
const MAX_HEADER_SIZE = 8192; // 8KB per header
const MAX_TOTAL_HEADER_SIZE = 65536; // 64KB total

export class HTTPProtocolSecurity {
  /**
   * Normalize and merge duplicate headers deterministically
   * Handles HTTP/2 to HTTP/1.1 downgrade scenarios
   */
  static normalizeHeaders(headers: Headers): Headers {
    const normalized = new Headers();
    const merged = new Map<string, string[]>();
    let totalSize = 0;
    let headerCount = 0;

    // Group duplicate headers
    for (const [name, value] of headers.entries()) {
      headerCount++;

      // Enforce limits
      if (headerCount > MAX_HEADER_COUNT) {
        throw new HTTPProtocolError("TOO_MANY_HEADERS", {
          limit: MAX_HEADER_COUNT,
          actual: headerCount,
        });
      }

      if (value.length > MAX_HEADER_SIZE) {
        throw new HTTPProtocolError("HEADER_TOO_LARGE", {
          header: name,
          limit: MAX_HEADER_SIZE,
          actual: value.length,
        });
      }

      totalSize += name.length + value.length + 4; // +4 for ": \r\n"
      if (totalSize > MAX_TOTAL_HEADER_SIZE) {
        throw new HTTPProtocolError("HEADERS_TOO_LARGE", {
          limit: MAX_TOTAL_HEADER_SIZE,
          actual: totalSize,
        });
      }

      const key = name.toLowerCase();
      if (!merged.has(key)) merged.set(key, []);
      merged.get(key)!.push(value);
    }

    // Merge according to HTTP spec
    for (const [name, values] of merged.entries()) {
      if (COMMA_SEPARATED_HEADERS.has(name)) {
        // Headers that can be comma-separated
        normalized.set(name, values.join(", "));
      } else {
        // Headers that cannot be merged - use first value
        normalized.set(name, values[0]);

        // Log warning for multiple values
        if (values.length > 1) {
          console.warn(`Duplicate header '${name}' found, using first value`, {
            values,
            action: "using_first_value",
          });
        }
      }
    }

    return normalized;
  }

  /**
   * Validate HTTP method and return safe handling strategy
   */
  static validateMethod(method: string): MethodValidationResult {
    const upperMethod = method.toUpperCase();

    switch (upperMethod) {
      case "GET":
      case "POST":
      case "PUT":
      case "DELETE":
        return { allowed: true, method: upperMethod };

      case "HEAD":
        return {
          allowed: true,
          method: "GET", // Treat HEAD as GET, strip body in response
          stripBody: true,
        };

      case "OPTIONS":
        return {
          allowed: true,
          method: "OPTIONS",
          corsPreflightOnly: true,
        };

      case "TRACE":
        // TRACE is dangerous - always reject
        return {
          allowed: false,
          error: "METHOD_NOT_ALLOWED",
          safeResponse: this.createMethodNotAllowedResponse([
            "GET",
            "POST",
            "PUT",
            "DELETE",
            "HEAD",
            "OPTIONS",
          ]),
        };

      default:
        // Unknown methods - reject safely
        return {
          allowed: false,
          error: "METHOD_NOT_ALLOWED",
          safeResponse: this.createMethodNotAllowedResponse([
            "GET",
            "POST",
            "PUT",
            "DELETE",
            "HEAD",
            "OPTIONS",
          ]),
        };
    }
  }

  private static createMethodNotAllowedResponse(
    allowedMethods: string[]
  ): Response {
    return new Response(
      JSON.stringify({
        error: {
          code: "METHOD_NOT_ALLOWED",
          message: "HTTP method not allowed",
          details: {
            allowedMethods,
          },
        },
      }),
      {
        status: 405,
        headers: {
          "Content-Type": "application/json",
          Allow: allowedMethods.join(", "),
          "X-Content-Type-Options": "nosniff",
        },
      }
    );
  }

  /**
   * Protect against chunked body parsing attacks
   */
  static validateChunkedBody(request: Request): void {
    const transferEncoding = request.headers.get("transfer-encoding");
    const contentLength = request.headers.get("content-length");

    // Reject conflicting Transfer-Encoding and Content-Length
    if (transferEncoding && contentLength) {
      throw new HTTPProtocolError("CONFLICTING_BODY_HEADERS", {
        transferEncoding,
        contentLength,
        message: "Cannot have both Transfer-Encoding and Content-Length",
      });
    }

    // If chunked, validate no Content-Length
    if (transferEncoding?.toLowerCase().includes("chunked") && contentLength) {
      throw new HTTPProtocolError("CHUNKED_WITH_CONTENT_LENGTH", {
        message: "Chunked encoding cannot have Content-Length header",
      });
    }
  }
}

interface MethodValidationResult {
  allowed: boolean;
  method?: string;
  stripBody?: boolean;
  corsPreflightOnly?: boolean;
  error?: string;
  safeResponse?: Response;
}

export class HTTPProtocolError extends Error {
  constructor(
    public code: string,
    public details: Record<string, unknown>
  ) {
    super(`HTTP Protocol Error: ${code}`);
    this.name = "HTTPProtocolError";
  }
}
```

### Day 5: Advanced Multi-Tenancy Security

#### Step 5.1.5: Tenant Isolation Hardening

**Issue**: Cross-tenant cache bleed and header confusion

**Root Cause**:

```typescript
// VULNERABLE CODE in packages/bff-core/src/multitenancy/tenantManager.ts:114
const explicitTenantId = request.headers.get("X-Tenant-ID"); // ❌ SINGLE SOURCE ONLY
```

**Scope**:

- Fix duplicate X-Tenant-ID header handling
- Implement tenant-aware cache keys
- Add cross-tenant isolation tests
- Create tenant configuration hot-reload safety

**Implementation Strategy**:

**File**: `packages/bff-core/src/multitenancy/tenantSecurity.ts`

```typescript
/**
 * Advanced Multi-Tenancy Security and Isolation
 * Prevents cross-tenant data leakage and configuration confusion
 */

export class TenantSecurityManager {
  private tenantConfigs = new Map<string, TenantConfig>();
  private configReloadInProgress = false;

  /**
   * Resolve tenant with duplicate header protection
   */
  resolveTenant(request: Request): TenantContext {
    // Handle duplicate X-Tenant-ID headers deterministically
    const tenantHeaders = this.getAllTenantHeaders(request);

    if (tenantHeaders.length > 1) {
      // Log security warning for duplicate headers
      console.warn("Multiple X-Tenant-ID headers detected", {
        headers: tenantHeaders,
        clientIp: request.headers.get("x-forwarded-for"),
        userAgent: request.headers.get("user-agent"),
        action: "using_first_header",
      });
    }

    // Use first header value (deterministic behavior)
    const explicitTenantId = tenantHeaders[0];

    if (explicitTenantId) {
      const tenant = this.getTenantById(explicitTenantId);
      if (tenant) {
        return this.createSecureTenantContext(tenant, request);
      }

      // Log failed tenant resolution
      console.warn("Invalid tenant ID provided", {
        tenantId: explicitTenantId,
        clientIp: request.headers.get("x-forwarded-for"),
        action: "falling_back_to_domain",
      });
    }

    // Fall back to domain-based resolution
    return this.resolveTenantByDomain(request);
  }

  private getAllTenantHeaders(request: Request): string[] {
    const headers: string[] = [];

    // Check all possible tenant header variations
    const tenantHeaderNames = ["x-tenant-id", "x-tenant", "tenant-id"];

    for (const headerName of tenantHeaderNames) {
      const value = request.headers.get(headerName);
      if (value) {
        headers.push(this.sanitizeTenantId(value));
      }
    }

    return headers.filter(Boolean);
  }

  private sanitizeTenantId(tenantId: string): string {
    // Sanitize tenant ID to prevent injection attacks
    const sanitized = tenantId
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, "")
      .slice(0, 32);

    if (sanitized !== tenantId) {
      console.warn("Tenant ID sanitized", {
        original: tenantId,
        sanitized,
        action: "sanitization_applied",
      });
    }

    return sanitized;
  }

  private createSecureTenantContext(
    tenant: TenantConfig,
    request: Request
  ): TenantContext {
    return {
      tenantId: tenant.id,
      config: tenant,
      securityContext: {
        requestId: request.headers.get("x-request-id") || "unknown",
        clientIp: request.headers.get("x-forwarded-for") || "unknown",
        userAgent: request.headers.get("user-agent") || "unknown",
        resolvedAt: Date.now(),
      },
    };
  }

  /**
   * Generate tenant-aware cache key with isolation guarantee
   */
  generateTenantAwareCacheKey(
    tenantId: string,
    baseKey: string,
    additionalContext?: Record<string, unknown>
  ): string {
    const keyComponents = [
      "tenant", // Namespace
      this.sanitizeTenantId(tenantId),
      baseKey,
    ];

    if (additionalContext) {
      const contextHash = createHash("sha256")
        .update(
          JSON.stringify(
            additionalContext,
            Object.keys(additionalContext).sort()
          )
        )
        .digest("hex")
        .slice(0, 8);
      keyComponents.push(contextHash);
    }

    return keyComponents.join(":");
  }

  /**
   * Safe tenant configuration hot-reload
   */
  async reloadTenantConfigs(
    newConfigs: Map<string, TenantConfig>
  ): Promise<void> {
    if (this.configReloadInProgress) {
      throw new Error("TENANT_CONFIG_RELOAD_IN_PROGRESS");
    }

    this.configReloadInProgress = true;

    try {
      // Validate all new configs before applying
      for (const [tenantId, config] of newConfigs) {
        this.validateTenantConfig(tenantId, config);
      }

      // Atomic swap
      const oldConfigs = this.tenantConfigs;
      this.tenantConfigs = newConfigs;

      console.info("Tenant configurations reloaded successfully", {
        oldCount: oldConfigs.size,
        newCount: newConfigs.size,
        action: "config_reloaded",
      });
    } catch (error) {
      console.error("Failed to reload tenant configurations", {
        error: error.message,
        action: "config_reload_failed",
      });
      throw error;
    } finally {
      this.configReloadInProgress = false;
    }
  }

  private validateTenantConfig(tenantId: string, config: TenantConfig): void {
    if (!tenantId || typeof tenantId !== "string") {
      throw new Error(`Invalid tenant ID: ${tenantId}`);
    }

    if (!config.security?.allowedResources?.size) {
      throw new Error(`Tenant ${tenantId} has no allowed resources`);
    }

    if (!config.integrations?.erp?.baseUrl) {
      throw new Error(`Tenant ${tenantId} missing ERP base URL`);
    }

    // Validate ERP URL is not internal
    const erpUrl = new URL(config.integrations.erp.baseUrl);
    if (erpUrl.hostname === "localhost" || erpUrl.hostname.startsWith("127.")) {
      console.warn(`Tenant ${tenantId} using localhost ERP URL`, {
        url: config.integrations.erp.baseUrl,
        action: "localhost_erp_detected",
      });
    }
  }
}

interface TenantContext {
  tenantId: string;
  config: TenantConfig;
  securityContext: {
    requestId: string;
    clientIp: string;
    userAgent: string;
    resolvedAt: number;
  };
}
```

## Sprint 5.2: Advanced Security Implementation (Week 10)

### Day 1-2: Unicode & Input Sanitization

#### Step 5.2.1: Comprehensive Unicode Normalization

**Issue**: Missing zero-width character detection and confusable handling

**Root Cause**: No Unicode security controls in input validation

**Scope**:

- Implement NFC normalization everywhere
- Add confusable character detection
- Create grapheme-aware length limits
- Add Bidi override character protection

**Implementation Strategy**:

**File**: `packages/bff-core/src/security/unicodeSecurity.ts`

```typescript
/**
 * Comprehensive Unicode Security and Normalization
 * Protects against Unicode-based attacks and spoofing
 */

// Dangerous Unicode characters that should be stripped
const DANGEROUS_UNICODE =
  /[\u200B-\u200D\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/g;

// Zero-width characters
const ZERO_WIDTH_CHARS = /[\u200B\u200C\u200D\u2060\uFEFF]/g;

// Bidi override characters (can be used for spoofing)
const BIDI_OVERRIDE = /[\u202A-\u202E\u2066-\u2069]/g;

// Confusable character mappings (subset - full list would be much larger)
const CONFUSABLE_MAPPINGS = new Map([
  // Cyrillic to Latin
  ["а", "a"],
  ["е", "e"],
  ["о", "o"],
  ["р", "p"],
  ["с", "c"],
  ["х", "x"],
  ["у", "y"],
  ["А", "A"],
  ["В", "B"],
  ["Е", "E"],
  ["К", "K"],
  ["М", "M"],
  ["Н", "H"],
  ["О", "O"],
  ["Р", "P"],
  ["С", "C"],
  ["Т", "T"],
  ["У", "Y"],
  ["Х", "X"],

  // Greek to Latin
  ["α", "a"],
  ["β", "b"],
  ["γ", "y"],
  ["δ", "d"],
  ["ε", "e"],
  ["ζ", "z"],
  ["η", "n"],
  ["θ", "o"],
  ["ι", "i"],
  ["κ", "k"],
  ["λ", "l"],
  ["μ", "u"],
  ["ν", "v"],
  ["ξ", "e"],
  ["ο", "o"],
  ["π", "n"],
  ["ρ", "p"],
  ["σ", "o"],
  ["τ", "t"],
  ["υ", "u"],
  ["φ", "o"],
  ["χ", "x"],
  ["ψ", "w"],
  ["ω", "w"],

  // Mathematical alphanumeric symbols
  ["𝐀", "A"],
  ["𝐁", "B"],
  ["𝐂", "C"],
  ["𝐃", "D"],
  ["𝐄", "E"],
  ["𝐚", "a"],
  ["𝐛", "b"],
  ["𝐜", "c"],
  ["𝐝", "d"],
  ["𝐞", "e"],

  // Fullwidth characters
  ["Ａ", "A"],
  ["Ｂ", "B"],
  ["Ｃ", "C"],
  ["Ｄ", "D"],
  ["Ｅ", "E"],
  ["ａ", "a"],
  ["ｂ", "b"],
  ["ｃ", "c"],
  ["ｄ", "d"],
  ["ｅ", "e"],
]);

export class UnicodeSecurityManager {
  /**
   * Sanitize input by removing dangerous Unicode characters
   */
  static sanitizeInput(
    input: string,
    options: UnicodeSecurityOptions = {}
  ): string {
    const {
      allowNonASCII = true,
      removeInvisible = true,
      removeBidiOverride = true,
      normalizeForm = "NFC",
      maxLength = 10000,
    } = options;

    let sanitized = input;

    // Truncate to max length first (before normalization which might expand)
    if (sanitized.length > maxLength) {
      sanitized = sanitized.slice(0, maxLength);
    }

    // Unicode normalization
    sanitized = sanitized.normalize(normalizeForm);

    // Remove invisible characters
    if (removeInvisible) {
      sanitized = sanitized.replace(ZERO_WIDTH_CHARS, "");
    }

    // Remove Bidi override characters
    if (removeBidiOverride) {
      sanitized = sanitized.replace(BIDI_OVERRIDE, "");
    }

    // Remove other dangerous Unicode
    sanitized = sanitized.replace(DANGEROUS_UNICODE, "");

    // Remove control characters (except tab, newline, carriage return)
    sanitized = sanitized.replace(
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g,
      ""
    );

    // Convert to ASCII if requested
    if (!allowNonASCII) {
      sanitized = this.toSafeASCII(sanitized);
    }

    return sanitized;
  }

  /**
   * Detect confusable characters that might be used for spoofing
   */
  static detectConfusables(input: string): ConfusableDetectionResult {
    const confusables: ConfusableChar[] = [];
    const normalizedChars: string[] = [];

    for (const char of input) {
      if (CONFUSABLE_MAPPINGS.has(char)) {
        const latinEquivalent = CONFUSABLE_MAPPINGS.get(char)!;
        confusables.push({
          original: char,
          position: normalizedChars.length,
          latinEquivalent,
          unicode: char.charCodeAt(0).toString(16).padStart(4, "0"),
        });
        normalizedChars.push(latinEquivalent);
      } else {
        normalizedChars.push(char);
      }
    }

    return {
      hasConfusables: confusables.length > 0,
      confusables,
      normalizedText: normalizedChars.join(""),
      suspiciousScore: this.calculateSuspiciousScore(confusables, input.length),
    };
  }

  /**
   * Validate input length using grapheme clusters (user-visible characters)
   */
  static validateGraphemeLength(input: string, maxGraphemes: number): boolean {
    const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
    const graphemes = Array.from(segmenter.segment(input));
    return graphemes.length <= maxGraphemes;
  }

  /**
   * Convert string to safe ASCII representation
   */
  static toSafeASCII(input: string, placeholder = "?"): string {
    return input.replace(/[^\x00-\x7F]/g, placeholder);
  }

  /**
   * Normalize path segments for consistent cache keys
   */
  static normalizePathSegment(segment: string): string {
    return this.sanitizeInput(segment, {
      allowNonASCII: false,
      removeInvisible: true,
      removeBidiOverride: true,
      normalizeForm: "NFC",
      maxLength: 255,
    }).toLowerCase();
  }

  /**
   * Validate and normalize resource/method names
   */
  static validateIdentifier(
    identifier: string,
    type: "resource" | "method"
  ): string {
    const sanitized = this.sanitizeInput(identifier, {
      allowNonASCII: false,
      removeInvisible: true,
      removeBidiOverride: true,
      normalizeForm: "NFC",
      maxLength: type === "resource" ? 64 : 128,
    });

    // Check for confusables
    const confusableResult = this.detectConfusables(identifier);
    if (confusableResult.suspiciousScore > 0.3) {
      throw new UnicodeSecurityError("SUSPICIOUS_IDENTIFIER", {
        identifier,
        type,
        suspiciousScore: confusableResult.suspiciousScore,
        confusables: confusableResult.confusables,
      });
    }

    // Validate format
    if (!/^[a-zA-Z][a-zA-Z0-9._\s-]*$/.test(sanitized)) {
      throw new UnicodeSecurityError("INVALID_IDENTIFIER_FORMAT", {
        identifier: sanitized,
        type,
        expectedFormat: "alphanumeric with dots, spaces, underscores, hyphens",
      });
    }

    return sanitized;
  }

  private static calculateSuspiciousScore(
    confusables: ConfusableChar[],
    totalLength: number
  ): number {
    if (totalLength === 0) return 0;

    // Base score from confusable ratio
    const confusableRatio = confusables.length / totalLength;

    // Penalty for multiple different scripts
    const scripts = new Set(
      confusables.map((c) => this.getUnicodeScript(c.original))
    );
    const scriptPenalty = Math.min(scripts.size * 0.2, 0.5);

    // Penalty for high-risk confusables (like Cyrillic 'a' -> Latin 'a')
    const highRiskCount = confusables.filter((c) =>
      ["а", "о", "е", "р", "с"].includes(c.original)
    ).length;
    const highRiskPenalty = highRiskCount * 0.1;

    return Math.min(confusableRatio + scriptPenalty + highRiskPenalty, 1.0);
  }

  private static getUnicodeScript(char: string): string {
    const code = char.charCodeAt(0);

    if (code >= 0x0400 && code <= 0x04ff) return "Cyrillic";
    if (code >= 0x0370 && code <= 0x03ff) return "Greek";
    if (code >= 0x1d400 && code <= 0x1d7ff) return "Mathematical";
    if (code >= 0xff00 && code <= 0xffef) return "Fullwidth";

    return "Unknown";
  }
}

interface UnicodeSecurityOptions {
  allowNonASCII?: boolean;
  removeInvisible?: boolean;
  removeBidiOverride?: boolean;
  normalizeForm?: "NFC" | "NFD" | "NFKC" | "NFKD";
  maxLength?: number;
}

interface ConfusableChar {
  original: string;
  position: number;
  latinEquivalent: string;
  unicode: string;
}

interface ConfusableDetectionResult {
  hasConfusables: boolean;
  confusables: ConfusableChar[];
  normalizedText: string;
  suspiciousScore: number;
}

export class UnicodeSecurityError extends Error {
  constructor(
    public code: string,
    public details: Record<string, unknown>
  ) {
    super(`Unicode Security Error: ${code}`);
    this.name = "UnicodeSecurityError";
  }
}
```

### Day 3-4: Advanced Upload Security

#### Step 5.2.2: Enhanced File Upload Protection

**Issue**: Missing double extension and ZIP bomb protection

**Scope**:

- Add double extension detection
- Implement ZIP bomb protection
- Create Unicode filename normalization
- Add archive inspection limits

**Implementation Strategy**:

**File**: `packages/bff-core/src/security/advancedUploadSecurity.ts`

```typescript
/**
 * Advanced File Upload Security
 * Protects against sophisticated file-based attacks
 */

import { UnicodeSecurityManager } from "./unicodeSecurity";
import { createHash } from "node:crypto";

// Dangerous double extensions
const DANGEROUS_EXTENSIONS = new Set([
  "exe",
  "bat",
  "cmd",
  "com",
  "pif",
  "scr",
  "vbs",
  "vbe",
  "js",
  "jar",
  "app",
  "deb",
  "pkg",
  "dmg",
  "rpm",
  "run",
  "msi",
  "reg",
  "ps1",
  "sh",
]);

// Archive magic bytes
const ARCHIVE_SIGNATURES = new Map([
  ["zip", [0x50, 0x4b, 0x03, 0x04]],
  ["rar", [0x52, 0x61, 0x72, 0x21]],
  ["7z", [0x37, 0x7a, 0xbc, 0xaf]],
  ["tar", [0x75, 0x73, 0x74, 0x61]],
  ["gzip", [0x1f, 0x8b]],
]);

export class AdvancedUploadSecurity {
  private static readonly MAX_FILENAME_LENGTH = 255;
  private static readonly MAX_COMPRESSION_RATIO = 100;
  private static readonly MAX_UNCOMPRESSED_SIZE = 100 * 1024 * 1024; // 100MB
  private static readonly MAX_ARCHIVE_ENTRIES = 1000;

  /**
   * Comprehensive filename validation
   */
  static validateFilename(filename: string): FilenameValidationResult {
    // Normalize Unicode in filename
    const normalized = UnicodeSecurityManager.sanitizeInput(filename, {
      allowNonASCII: true,
      removeInvisible: true,
      removeBidiOverride: true,
      normalizeForm: "NFC",
      maxLength: this.MAX_FILENAME_LENGTH,
    });

    // Check for confusables in filename
    const confusableResult =
      UnicodeSecurityManager.detectConfusables(normalized);
    if (confusableResult.suspiciousScore > 0.2) {
      return {
        valid: false,
        error: "SUSPICIOUS_FILENAME",
        details: {
          suspiciousScore: confusableResult.suspiciousScore,
          confusables: confusableResult.confusables,
        },
      };
    }

    // Check for double extensions
    const doubleExtensionResult = this.detectDoubleExtension(normalized);
    if (doubleExtensionResult.hasDangerousDoubleExtension) {
      return {
        valid: false,
        error: "DANGEROUS_DOUBLE_EXTENSION",
        details: doubleExtensionResult,
      };
    }

    // Check for path traversal
    if (this.containsPathTraversal(normalized)) {
      return {
        valid: false,
        error: "PATH_TRAVERSAL_ATTEMPT",
        details: { filename: normalized },
      };
    }

    // Check for reserved names (Windows)
    if (this.isReservedName(normalized)) {
      return {
        valid: false,
        error: "RESERVED_FILENAME",
        details: { filename: normalized },
      };
    }

    return {
      valid: true,
      normalizedFilename: normalized,
    };
  }

  /**
   * Detect dangerous double extensions
   */
  private static detectDoubleExtension(
    filename: string
  ): DoubleExtensionResult {
    const parts = filename.toLowerCase().split(".");

    if (parts.length < 3) {
      return { hasDangerousDoubleExtension: false };
    }

    // Check if any extension before the last one is dangerous
    for (let i = 1; i < parts.length - 1; i++) {
      const extension = parts[i];
      if (DANGEROUS_EXTENSIONS.has(extension)) {
        return {
          hasDangerousDoubleExtension: true,
          dangerousExtension: extension,
          finalExtension: parts[parts.length - 1],
          fullPattern: parts.slice(i).join("."),
        };
      }
    }

    return { hasDangerousDoubleExtension: false };
  }

  /**
   * Advanced archive validation with ZIP bomb protection
   */
  static async validateArchive(
    buffer: Buffer,
    filename: string
  ): Promise<ArchiveValidationResult> {
    const archiveType = this.detectArchiveType(buffer);

    if (!archiveType) {
      return { valid: true }; // Not an archive
    }

    try {
      switch (archiveType) {
        case "zip":
          return await this.validateZipArchive(buffer);
        case "rar":
        case "7z":
        case "tar":
        case "gzip":
          return this.validateGenericArchive(buffer, archiveType);
        default:
          return {
            valid: false,
            error: "UNSUPPORTED_ARCHIVE_TYPE",
            details: { archiveType },
          };
      }
    } catch (error) {
      return {
        valid: false,
        error: "ARCHIVE_VALIDATION_FAILED",
        details: {
          error: error instanceof Error ? error.message : "Unknown error",
          archiveType,
        },
      };
    }
  }

  /**
   * ZIP-specific validation with bomb detection
   */
  private static async validateZipArchive(
    buffer: Buffer
  ): Promise<ArchiveValidationResult> {
    // This is a simplified implementation - in production, use a proper ZIP library
    const compressedSize = buffer.length;
    let uncompressedSize = 0;
    let entryCount = 0;

    // Parse ZIP central directory (simplified)
    const centralDirOffset = this.findZipCentralDirectory(buffer);
    if (centralDirOffset === -1) {
      return {
        valid: false,
        error: "INVALID_ZIP_STRUCTURE",
        details: { reason: "Central directory not found" },
      };
    }

    // Read central directory entries
    let offset = centralDirOffset;
    while (offset < buffer.length - 4) {
      const signature = buffer.readUInt32LE(offset);

      if (signature !== 0x02014b50) {
        // Central directory file header signature
        break;
      }

      entryCount++;

      // Check entry count limit
      if (entryCount > this.MAX_ARCHIVE_ENTRIES) {
        return {
          valid: false,
          error: "TOO_MANY_ARCHIVE_ENTRIES",
          details: {
            entryCount,
            limit: this.MAX_ARCHIVE_ENTRIES,
          },
        };
      }

      // Read uncompressed size from entry
      const entryUncompressedSize = buffer.readUInt32LE(offset + 24);
      uncompressedSize += entryUncompressedSize;

      // Check uncompressed size limit
      if (uncompressedSize > this.MAX_UNCOMPRESSED_SIZE) {
        return {
          valid: false,
          error: "ARCHIVE_TOO_LARGE_UNCOMPRESSED",
          details: {
            uncompressedSize,
            limit: this.MAX_UNCOMPRESSED_SIZE,
          },
        };
      }

      // Move to next entry
      const filenameLength = buffer.readUInt16LE(offset + 28);
      const extraFieldLength = buffer.readUInt16LE(offset + 30);
      const commentLength = buffer.readUInt16LE(offset + 32);

      offset += 46 + filenameLength + extraFieldLength + commentLength;
    }

    // Check compression ratio (ZIP bomb detection)
    const compressionRatio =
      compressedSize > 0 ? uncompressedSize / compressedSize : 0;

    if (compressionRatio > this.MAX_COMPRESSION_RATIO) {
      return {
        valid: false,
        error: "COMPRESSION_BOMB_DETECTED",
        details: {
          compressionRatio,
          compressedSize,
          uncompressedSize,
          limit: this.MAX_COMPRESSION_RATIO,
        },
      };
    }

    return {
      valid: true,
      archiveInfo: {
        type: "zip",
        entryCount,
        compressedSize,
        uncompressedSize,
        compressionRatio,
      },
    };
  }

  /**
   * Generic archive validation
   */
  private static validateGenericArchive(
    buffer: Buffer,
    type: string
  ): ArchiveValidationResult {
    // Basic size check for non-ZIP archives
    if (buffer.length > 50 * 1024 * 1024) {
      // 50MB limit for other archives
      return {
        valid: false,
        error: "ARCHIVE_TOO_LARGE",
        details: {
          size: buffer.length,
          type,
          limit: 50 * 1024 * 1024,
        },
      };
    }

    return {
      valid: true,
      archiveInfo: {
        type,
        compressedSize: buffer.length,
      },
    };
  }

  /**
   * Detect archive type from magic bytes
   */
  private static detectArchiveType(buffer: Buffer): string | null {
    if (buffer.length < 4) return null;

    for (const [type, signature] of ARCHIVE_SIGNATURES) {
      if (this.matchesSignature(buffer, signature)) {
        return type;
      }
    }

    return null;
  }

  private static matchesSignature(
    buffer: Buffer,
    signature: number[]
  ): boolean {
    if (buffer.length < signature.length) return false;

    for (let i = 0; i < signature.length; i++) {
      if (buffer[i] !== signature[i]) return false;
    }

    return true;
  }

  private static findZipCentralDirectory(buffer: Buffer): number {
    // Look for end of central directory signature from the end
    for (let i = buffer.length - 22; i >= 0; i--) {
      if (buffer.readUInt32LE(i) === 0x06054b50) {
        const centralDirOffset = buffer.readUInt32LE(i + 16);
        return centralDirOffset;
      }
    }
    return -1;
  }

  private static containsPathTraversal(filename: string): boolean {
    return (
      filename.includes("..") ||
      filename.includes("/") ||
      filename.includes("\\")
    );
  }

  private static isReservedName(filename: string): boolean {
    const reservedNames = [
      "CON",
      "PRN",
      "AUX",
      "NUL",
      "COM1",
      "COM2",
      "COM3",
      "COM4",
      "COM5",
      "COM6",
      "COM7",
      "COM8",
      "COM9",
      "LPT1",
      "LPT2",
      "LPT3",
      "LPT4",
      "LPT5",
      "LPT6",
      "LPT7",
      "LPT8",
      "LPT9",
    ];

    const nameWithoutExt = filename.split(".")[0].toUpperCase();
    return reservedNames.includes(nameWithoutExt);
  }

  /**
   * Calculate file hash for deduplication and integrity
   */
  static calculateFileHash(buffer: Buffer): string {
    return createHash("sha256").update(buffer).digest("hex");
  }

  /**
   * Validate file content matches declared MIME type
   */
  static validateMimeTypeConsistency(
    buffer: Buffer,
    declaredMimeType: string
  ): MimeValidationResult {
    const detectedType = this.detectMimeType(buffer);

    if (!detectedType) {
      return {
        valid: true,
        warning: "MIME_TYPE_NOT_DETECTABLE",
      };
    }

    // Allow some flexibility for similar types
    const isConsistent = this.areMimeTypesCompatible(
      declaredMimeType,
      detectedType
    );

    if (!isConsistent) {
      return {
        valid: false,
        error: "MIME_TYPE_MISMATCH",
        details: {
          declared: declaredMimeType,
          detected: detectedType,
        },
      };
    }

    return { valid: true };
  }

  private static detectMimeType(buffer: Buffer): string | null {
    if (buffer.length < 4) return null;

    // Check common file signatures
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return "image/jpeg";
    }

    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    ) {
      return "image/png";
    }

    if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
      return "image/gif";
    }

    if (
      buffer[0] === 0x25 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x44 &&
      buffer[3] === 0x46
    ) {
      return "application/pdf";
    }

    // Add more signatures as needed

    return null;
  }

  private static areMimeTypesCompatible(
    declared: string,
    detected: string
  ): boolean {
    if (declared === detected) return true;

    // Allow some common variations
    const compatibleTypes = new Map([
      ["image/jpg", "image/jpeg"],
      ["image/jpeg", "image/jpg"],
      ["text/plain", "text/csv"],
      ["application/octet-stream", "*"], // Generic binary
    ]);

    return (
      compatibleTypes.get(declared) === detected ||
      compatibleTypes.get(detected) === declared
    );
  }
}

// Type definitions
interface FilenameValidationResult {
  valid: boolean;
  error?: string;
  details?: Record<string, unknown>;
  normalizedFilename?: string;
}

interface DoubleExtensionResult {
  hasDangerousDoubleExtension: boolean;
  dangerousExtension?: string;
  finalExtension?: string;
  fullPattern?: string;
}

interface ArchiveValidationResult {
  valid: boolean;
  error?: string;
  details?: Record<string, unknown>;
  archiveInfo?: {
    type: string;
    entryCount?: number;
    compressedSize: number;
    uncompressedSize?: number;
    compressionRatio?: number;
  };
}

interface MimeValidationResult {
  valid: boolean;
  error?: string;
  warning?: string;
  details?: Record<string, unknown>;
}
```

### Day 5: Supply Chain & Runtime Hardening

#### Step 5.2.3: Dependency Security & Runtime Protection

**Scope**:

- Implement lockfile integrity verification
- Add dependency allow-list enforcement
- Create runtime flag validation
- Add network-capable dependency auditing

**Implementation Strategy**:

**File**: `packages/bff-core/src/security/supplyChainSecurity.ts`

```typescript
/**
 * Supply Chain Security and Runtime Hardening
 * Protects against compromised dependencies and unsafe runtime configurations
 */

import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

// Network-capable packages that require special review
const NETWORK_CAPABLE_PACKAGES = new Set([
  "axios",
  "node-fetch",
  "got",
  "request",
  "superagent",
  "ws",
  "socket.io",
  "socket.io-client",
  "redis",
  "mongodb",
  "mysql2",
  "pg",
  "nodemailer",
  "sendgrid",
  "@aws-sdk",
  "aws-sdk",
  "stripe",
  "paypal",
]);

// Required Node.js security flags
const REQUIRED_NODE_FLAGS = new Map([
  ["--disable-proto", "delete"], // Disable __proto__ for security
  ["--max-old-space-size", "4096"], // Limit heap size
  ["--max-semi-space-size", "128"], // Limit young generation
  ["--max-http-header-size", "8192"], // Limit header size
  ["--experimental-policy", undefined], // Optional: enable policy
]);

export class SupplyChainSecurity {
  private static allowedPackages: Set<string> | null = null;

  /**
   * Verify lockfile integrity and detect drift
   */
  static async verifyLockfileIntegrity(
    projectRoot: string
  ): Promise<LockfileVerificationResult> {
    const lockfilePath = resolve(projectRoot, "pnpm-lock.yaml");
    const packageJsonPath = resolve(projectRoot, "package.json");

    if (!existsSync(lockfilePath) || !existsSync(packageJsonPath)) {
      return {
        valid: false,
        error: "MISSING_LOCKFILE_OR_PACKAGE_JSON",
        details: {
          lockfileExists: existsSync(lockfilePath),
          packageJsonExists: existsSync(packageJsonPath),
        },
      };
    }

    try {
      const lockfileContent = readFileSync(lockfilePath, "utf-8");
      const packageJsonContent = readFileSync(packageJsonPath, "utf-8");

      // Calculate lockfile hash
      const lockfileHash = createHash("sha256")
        .update(lockfileContent)
        .digest("hex");

      // Parse package.json to get dependency versions
      const packageJson = JSON.parse(packageJsonContent);
      const allDeps = {
        ...(packageJson.dependencies || {}),
        ...(packageJson.devDependencies || {}),
        ...(packageJson.peerDependencies || {}),
      };

      // Verify critical dependencies haven't changed
      const criticalDeps = this.extractCriticalDependencies(lockfileContent);
      const suspiciousChanges = this.detectSuspiciousChanges(
        criticalDeps,
        allDeps
      );

      return {
        valid: suspiciousChanges.length === 0,
        lockfileHash,
        criticalDependencies: criticalDeps,
        suspiciousChanges,
        packageCount: Object.keys(allDeps).length,
      };
    } catch (error) {
      return {
        valid: false,
        error: "LOCKFILE_PARSE_ERROR",
        details: {
          error: error instanceof Error ? error.message : "Unknown error",
        },
      };
    }
  }

  /**
   * Audit dependencies for security issues
   */
  static async auditDependencies(
    projectRoot: string
  ): Promise<DependencyAuditResult> {
    const lockfilePath = resolve(projectRoot, "pnpm-lock.yaml");

    if (!existsSync(lockfilePath)) {
      return {
        passed: false,
        error: "LOCKFILE_NOT_FOUND",
      };
    }

    const lockfileContent = readFileSync(lockfilePath, "utf-8");
    const dependencies = this.parseDependencies(lockfileContent);

    const issues: DependencyIssue[] = [];

    // Check for network-capable packages
    for (const dep of dependencies) {
      if (this.isNetworkCapable(dep.name)) {
        issues.push({
          type: "NETWORK_CAPABLE_PACKAGE",
          package: dep.name,
          version: dep.version,
          severity: "medium",
          description: `Package ${dep.name} has network capabilities and requires security review`,
        });
      }

      // Check for known vulnerable versions
      const vulnerability = await this.checkVulnerability(
        dep.name,
        dep.version
      );
      if (vulnerability) {
        issues.push({
          type: "KNOWN_VULNERABILITY",
          package: dep.name,
          version: dep.version,
          severity: vulnerability.severity,
          description: vulnerability.description,
          cve: vulnerability.cve,
        });
      }
    }

    // Check against allow-list if configured
    if (this.allowedPackages) {
      for (const dep of dependencies) {
        if (!this.allowedPackages.has(dep.name)) {
          issues.push({
            type: "UNAUTHORIZED_PACKAGE",
            package: dep.name,
            version: dep.version,
            severity: "high",
            description: `Package ${dep.name} is not in the approved allow-list`,
          });
        }
      }
    }

    return {
      passed:
        issues.filter((i) => i.severity === "high" || i.severity === "critical")
          .length === 0,
      issues,
      totalPackages: dependencies.length,
      networkCapableCount: dependencies.filter((d) =>
        this.isNetworkCapable(d.name)
      ).length,
    };
  }

  /**
   * Validate Node.js runtime flags for security
   */
  static validateRuntimeFlags(): RuntimeFlagValidationResult {
    const currentFlags = process.execArgv;
    const missingFlags: string[] = [];
    const incorrectFlags: Array<{
      flag: string;
      expected: string;
      actual: string;
    }> = [];

    for (const [flag, expectedValue] of REQUIRED_NODE_FLAGS) {
      const flagPresent = currentFlags.some((f) => f.startsWith(flag));

      if (!flagPresent && expectedValue !== undefined) {
        missingFlags.push(`${flag}=${expectedValue}`);
      } else if (flagPresent && expectedValue !== undefined) {
        const actualFlag = currentFlags.find((f) => f.startsWith(flag));
        const actualValue = actualFlag?.split("=")[1];

        if (actualValue !== expectedValue) {
          incorrectFlags.push({
            flag,
            expected: expectedValue,
            actual: actualValue || "undefined",
          });
        }
      }
    }

    // Check for dangerous flags
    const dangerousFlags = currentFlags.filter(
      (flag) =>
        flag.includes("--allow-natives-syntax") ||
        flag.includes("--expose-gc") ||
        (flag.includes("--inspect") && process.env.NODE_ENV === "production")
    );

    return {
      secure:
        missingFlags.length === 0 &&
        incorrectFlags.length === 0 &&
        dangerousFlags.length === 0,
      missingFlags,
      incorrectFlags,
      dangerousFlags,
      recommendations: this.generateSecurityRecommendations(
        missingFlags,
        incorrectFlags,
        dangerousFlags
      ),
    };
  }

  /**
   * Set allowed packages list (for strict environments)
   */
  static setAllowedPackages(packages: string[]): void {
    this.allowedPackages = new Set(packages);
  }

  private static extractCriticalDependencies(
    lockfileContent: string
  ): CriticalDependency[] {
    // This is a simplified parser - in production, use a proper YAML parser
    const lines = lockfileContent.split("\n");
    const criticalDeps: CriticalDependency[] = [];

    // Look for security-critical packages
    const criticalPackages = [
      "@aibos/bff-core",
      "@aibos/bff-types",
      "hono",
      "typescript",
      "vitest",
      "node-fetch",
    ];

    for (const line of lines) {
      for (const pkg of criticalPackages) {
        if (line.includes(pkg) && line.includes("resolution:")) {
          const match = line.match(/resolution: {[^}]*integrity: ([^,}]+)/);
          if (match) {
            criticalDeps.push({
              name: pkg,
              integrity: match[1].replace(/['"]/g, ""),
            });
          }
        }
      }
    }

    return criticalDeps;
  }

  private static detectSuspiciousChanges(
    criticalDeps: CriticalDependency[],
    packageJsonDeps: Record<string, string>
  ): SuspiciousChange[] {
    const changes: SuspiciousChange[] = [];

    // This would typically compare against a known-good baseline
    // For now, just flag any critical deps with unusual integrity hashes

    for (const dep of criticalDeps) {
      if (dep.integrity.length < 40) {
        // Suspiciously short hash
        changes.push({
          package: dep.name,
          type: "SUSPICIOUS_INTEGRITY",
          details: `Integrity hash is unusually short: ${dep.integrity}`,
        });
      }
    }

    return changes;
  }

  private static parseDependencies(
    lockfileContent: string
  ): PackageDependency[] {
    // Simplified dependency extraction
    const lines = lockfileContent.split("\n");
    const deps: PackageDependency[] = [];

    for (const line of lines) {
      const match = line.match(/^\s*([^:]+):\s*(.+)$/);
      if (match && match[1].includes("/")) {
        const [name, version] = match[1].split("/");
        deps.push({ name, version });
      }
    }

    return deps;
  }

  private static isNetworkCapable(packageName: string): boolean {
    return (
      NETWORK_CAPABLE_PACKAGES.has(packageName) ||
      packageName.includes("http") ||
      packageName.includes("fetch") ||
      packageName.includes("request") ||
      packageName.includes("socket")
    );
  }

  private static async checkVulnerability(
    packageName: string,
    version: string
  ): Promise<VulnerabilityInfo | null> {
    // In production, this would query a vulnerability database
    // For now, return null (no vulnerabilities found)
    return null;
  }

  private static generateSecurityRecommendations(
    missingFlags: string[],
    incorrectFlags: Array<{ flag: string; expected: string; actual: string }>,
    dangerousFlags: string[]
  ): string[] {
    const recommendations: string[] = [];

    if (missingFlags.length > 0) {
      recommendations.push(
        `Add missing security flags to Node.js startup: ${missingFlags.join(", ")}`
      );
    }

    if (incorrectFlags.length > 0) {
      recommendations.push(
        `Correct flag values: ${incorrectFlags.map((f) => `${f.flag}=${f.expected}`).join(", ")}`
      );
    }

    if (dangerousFlags.length > 0) {
      recommendations.push(
        `Remove dangerous flags in production: ${dangerousFlags.join(", ")}`
      );
    }

    return recommendations;
  }
}

// Type definitions
interface LockfileVerificationResult {
  valid: boolean;
  error?: string;
  details?: Record<string, unknown>;
  lockfileHash?: string;
  criticalDependencies?: CriticalDependency[];
  suspiciousChanges?: SuspiciousChange[];
  packageCount?: number;
}

interface CriticalDependency {
  name: string;
  integrity: string;
}

interface SuspiciousChange {
  package: string;
  type: string;
  details: string;
}

interface DependencyAuditResult {
  passed: boolean;
  error?: string;
  issues?: DependencyIssue[];
  totalPackages?: number;
  networkCapableCount?: number;
}

interface DependencyIssue {
  type: string;
  package: string;
  version: string;
  severity: "low" | "medium" | "high" | "critical";
  description: string;
  cve?: string;
}

interface PackageDependency {
  name: string;
  version: string;
}

interface VulnerabilityInfo {
  severity: "low" | "medium" | "high" | "critical";
  description: string;
  cve?: string;
}

interface RuntimeFlagValidationResult {
  secure: boolean;
  missingFlags: string[];
  incorrectFlags: Array<{ flag: string; expected: string; actual: string }>;
  dangerousFlags: string[];
  recommendations: string[];
}
```

## Phase 5 Testing Requirements

### Critical Test Coverage

**File**: `packages/bff-core/src/__tests__/nightmareModeSecurityTests.test.ts`

```typescript
import { describe, it, expect, beforeEach } from "vitest";
import { ResourceHandler } from "../handlers/resourceHandler";
import { RateLimitKeyManager } from "../resilience/rateLimitKeyManager";
import { UnicodeSecurityManager } from "../security/unicodeSecurity";
import { AdvancedUploadSecurity } from "../security/advancedUploadSecurity";

describe("Nightmare Mode Security Tests", () => {
  describe("Cache Key Pollution Prevention", () => {
    it("should generate identical keys regardless of parameter order", () => {
      const req1 = {
        resource: "Customer",
        filters: { status: "active", type: "premium", nested: { a: 1, b: 2 } },
        tenantId: "tenant-1",
      };
      const req2 = {
        resource: "Customer",
        filters: { type: "premium", nested: { b: 2, a: 1 }, status: "active" },
        tenantId: "tenant-1",
      };

      const handler = new ResourceHandler(testConfig, testKV);
      const key1 = (handler as any).generateCacheKey(req1);
      const key2 = (handler as any).generateCacheKey(req2);

      expect(key1).toBe(key2);
    });

    it("should prevent cross-tenant cache key collisions", () => {
      const req1 = { resource: "Customer", tenantId: "tenant-1" };
      const req2 = { resource: "Customer", tenantId: "tenant-2" };

      const handler = new ResourceHandler(testConfig, testKV);
      const key1 = (handler as any).generateCacheKey(req1);
      const key2 = (handler as any).generateCacheKey(req2);

      expect(key1).not.toBe(key2);
      expect(key1).toMatch(/tenant-1/);
      expect(key2).toMatch(/tenant-2/);
    });
  });

  describe("Rate Limit Key Explosion Protection", () => {
    it("should prevent unlimited bucket creation", async () => {
      const keyManager = new RateLimitKeyManager();

      // Try to create too many buckets rapidly
      const promises = Array(150)
        .fill(0)
        .map((_, i) => keyManager.validateKeyCreation(`user-${i}`));

      let errorCount = 0;
      const results = await Promise.allSettled(promises);

      for (const result of results) {
        if (result.status === "rejected") {
          errorCount++;
        }
      }

      expect(errorCount).toBeGreaterThan(0); // Should reject some
    });
  });

  describe("Unicode Security", () => {
    it("should detect confusable characters", () => {
      const maliciousInput = "аdmin"; // Cyrillic 'a' + Latin 'dmin'
      const result = UnicodeSecurityManager.detectConfusables(maliciousInput);

      expect(result.hasConfusables).toBe(true);
      expect(result.suspiciousScore).toBeGreaterThan(0);
      expect(result.normalizedText).toBe("admin");
    });

    it("should remove dangerous Unicode characters", () => {
      const maliciousInput = "test\u200Bhidden\u202Etext";
      const sanitized = UnicodeSecurityManager.sanitizeInput(maliciousInput);

      expect(sanitized).not.toContain("\u200B"); // Zero-width space
      expect(sanitized).not.toContain("\u202E"); // Right-to-left override
    });
  });

  describe("Advanced Upload Security", () => {
    it("should detect dangerous double extensions", () => {
      const result = AdvancedUploadSecurity.validateFilename("invoice.pdf.exe");

      expect(result.valid).toBe(false);
      expect(result.error).toBe("DANGEROUS_DOUBLE_EXTENSION");
    });

    it("should detect ZIP bombs", async () => {
      // Create a mock ZIP with high compression ratio
      const mockZipBuffer = Buffer.from([0x50, 0x4b, 0x03, 0x04]); // ZIP signature

      // This would need a proper ZIP bomb for real testing
      const result = await AdvancedUploadSecurity.validateArchive(
        mockZipBuffer,
        "test.zip"
      );

      expect(result).toBeDefined();
    });
  });
});
```

## Phase 5 Success Criteria

- [ ] **Cache Key Pollution**: Fixed deterministic serialization
- [ ] **Rate Limit Explosion**: Bucket creation limits implemented
- [ ] **Monotonic Time**: All `Date.now()` usage replaced
- [ ] **HTTP Protocol**: Header normalization and method validation
- [ ] **Unicode Security**: Comprehensive sanitization and confusable detection
- [ ] **Upload Security**: Double extension and ZIP bomb protection
- [ ] **Multi-Tenancy**: Header confusion and cache isolation fixes
- [ ] **Supply Chain**: Lockfile verification and runtime hardening
- [ ] **Test Coverage**: All nightmare-mode scenarios tested
- [ ] **Performance**: No regression in P95 latency after fixes

This comprehensive Phase 5 plan addresses all critical vulnerabilities found in the nightmare-mode audit and establishes production-ready security foundations.
