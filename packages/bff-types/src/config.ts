// Configuration types - Single Source of Truth
export interface KVStore {
    get(key: string): Promise<string | null>;
    set(key: string, value: string, ttlSeconds?: number): Promise<void>;
    del(key: string): Promise<void>;
    increment(key: string, ttlSeconds?: number): Promise<number>;
}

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

export interface SecurityConfig {
    allowedResources: Set<string>;
    allowedMethods: Set<string>;
    maxQueryParams: number;
    maxPayloadSize: number;
    trustedOrigins: string[];
}

export interface ResilienceConfig {
    circuitBreaker: Record<string, CircuitBreakerConfig>;
    rateLimit: Record<string, RateLimitConfig>;
    bulkhead: Record<string, BulkheadConfig>;
    retry: RetryConfig;
}

export interface CircuitBreakerConfig {
    failureThreshold: number;      // Number of failures to trigger opening
    recoveryTimeout: number;       // Time in ms before attempting half-open
    monitoringPeriod: number;      // Time window for failure counting
    minimumRequestThreshold: number; // Minimum requests before evaluation
}

export interface RateLimitConfig {
    capacity: number;              // Maximum tokens in bucket
    refillRate: number;           // Tokens added per second
    keyGenerator: (req: Request) => string;
}

export interface BulkheadConfig {
    maxConcurrent: number;         // Maximum concurrent requests
    maxQueue: number;              // Maximum queued requests
    timeout: number;               // Timeout for acquiring slot
}

export interface RetryConfig {
    maxAttempts: number;           // Maximum retry attempts
    baseDelay: number;             // Base delay in ms
    maxDelay: number;              // Maximum delay in ms
    jitter: boolean;               // Add jitter to delays
}

export interface ObservabilityConfig {
    logging: {
        level: string;
        format: 'json' | 'pretty';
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
        baseUrl?: string;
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
