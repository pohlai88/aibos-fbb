/**
 * Production Configuration Loader
 * Loads and validates production environment configuration
 */

import type { BFFConfig } from '@aibos/bff-types';

export interface ProductionEnv {
    // Server
    NODE_ENV: string;
    PORT: string;
    HOST: string;

    // ERP Integration
    ERP_BASE_URL: string;
    ERP_API_KEY: string;
    ERP_API_SECRET: string;
    ERP_TIMEOUT_MS?: string;
    ERP_MAX_RETRIES?: string;
    ERP_RETRY_DELAY_MS?: string;

    // Redis
    REDIS_URL?: string;
    REDIS_CONNECT_TIMEOUT?: string;
    REDIS_COMMAND_TIMEOUT?: string;
    REDIS_MAX_RETRIES?: string;

    // Resilience
    RATE_LIMIT_WINDOW_MS?: string;
    RATE_LIMIT_MAX_REQUESTS?: string;
    CIRCUIT_BREAKER_THRESHOLD?: string;
    CIRCUIT_BREAKER_TIMEOUT_MS?: string;
    CIRCUIT_BREAKER_MONITORING_PERIOD_MS?: string;
    CIRCUIT_BREAKER_MIN_REQUESTS?: string;
    IDEMPOTENCY_TTL_SEC?: string;

    // Security
    ALLOWED_RESOURCES?: string;
    ALLOWED_METHODS?: string;
    MAX_QUERY_PARAMS?: string;
    MAX_PAYLOAD_SIZE?: string;
    CORS_ORIGINS?: string;
    CORS_CREDENTIALS?: string;

    // Monitoring
    METRICS_ENABLED?: string;
    METRICS_PATH?: string;
    METRICS_PREFIX?: string;
    LOG_LEVEL?: string;
    LOG_FORMAT?: string;
    LOG_REDACT_SENSITIVE?: string;
    HEALTH_CHECK_TIMEOUT?: string;
    HEALTH_CHECK_ERP_ENABLED?: string;
    HEALTH_CHECK_REDIS_ENABLED?: string;

    // Tracing
    TRACING_ENABLED?: string;
    TRACING_SERVICE_NAME?: string;
    TRACING_ENDPOINT?: string;

    // Performance
    CACHE_TTL_DEFAULT?: string;
    CACHE_TTL_RESOURCES?: string;
    CACHE_TTL_METHODS?: string;
    REQUEST_TIMEOUT?: string;
    COMPRESSION_ENABLED?: string;
}

/**
 * Load production configuration from environment variables
 */
export function loadProductionConfig(env: ProductionEnv = process.env as any): BFFConfig {
    // Validate required environment variables
    const required = ['ERP_BASE_URL', 'ERP_API_KEY', 'ERP_API_SECRET'];
    const missing = required.filter(key => !env[key as keyof ProductionEnv]);

    if (missing.length > 0) {
        throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
    }

    // Parse comma-separated values
    const parseList = (value?: string): string[] =>
        value ? value.split(',').map(s => s.trim()).filter(Boolean) : [];

    const parseSet = (value?: string): Set<string> =>
        new Set(parseList(value));

    // Parse boolean values
    const parseBool = (value?: string, defaultValue = false): boolean => {
        if (!value) return defaultValue;
        return ['true', '1', 'yes', 'on'].includes(value.toLowerCase());
    };

    // Parse integer values
    const parseInt = (value?: string, defaultValue = 0): number => {
        if (!value) return defaultValue;
        const parsed = Number.parseInt(value, 10);
        return Number.isNaN(parsed) ? defaultValue : parsed;
    };

    return {
        server: {
            port: parseInt(env.PORT, 3000),
            host: env.HOST || '0.0.0.0',
            cors: {
                origins: parseList(env.CORS_ORIGINS || '*'),
                credentials: parseBool(env.CORS_CREDENTIALS, false)
            },
            compression: parseBool(env.COMPRESSION_ENABLED, true),
            requestTimeout: parseInt(env.REQUEST_TIMEOUT, 30000)
        },

        security: {
            allowedResources: parseSet(env.ALLOWED_RESOURCES || 'Customer,Item,Address,Contact'),
            allowedMethods: parseSet(env.ALLOWED_METHODS || 'frappe.client.get_value,frappe.client.get_list'),
            maxQueryParams: parseInt(env.MAX_QUERY_PARAMS, 50),
            maxPayloadSize: parseInt(env.MAX_PAYLOAD_SIZE, 10 * 1024 * 1024),
            trustedOrigins: parseList(env.CORS_ORIGINS || '*')
        },

        resilience: {
            circuitBreaker: {
                erp: {
                    failureThreshold: parseInt(env.CIRCUIT_BREAKER_THRESHOLD, 5),
                    recoveryTimeout: parseInt(env.CIRCUIT_BREAKER_TIMEOUT_MS, 30000),
                    monitoringPeriod: parseInt(env.CIRCUIT_BREAKER_MONITORING_PERIOD_MS || '60000', 60000),
                    minimumRequestThreshold: parseInt(env.CIRCUIT_BREAKER_MIN_REQUESTS, 10)
                }
            },
            rateLimit: {
                'api/erp/resource': {
                    capacity: parseInt(env.RATE_LIMIT_MAX_REQUESTS, 100),
                    refillRate: Math.ceil(parseInt(env.RATE_LIMIT_MAX_REQUESTS, 100) / 60), // per second
                    keyGenerator: (req) => req.headers.get('x-user-id') || req.headers.get('x-forwarded-for') || 'anonymous'
                },
                'api/erp/method': {
                    capacity: parseInt(env.RATE_LIMIT_MAX_REQUESTS, 100),
                    refillRate: Math.ceil(parseInt(env.RATE_LIMIT_MAX_REQUESTS, 100) / 60),
                    keyGenerator: (req) => req.headers.get('x-user-id') || req.headers.get('x-forwarded-for') || 'anonymous'
                }
            },
            bulkhead: {
                erp: {
                    maxConcurrent: 50,
                    maxQueue: 100,
                    timeout: parseInt(env.REQUEST_TIMEOUT, 30000)
                }
            },
            retry: {
                maxAttempts: parseInt(env.ERP_MAX_RETRIES, 3),
                baseDelay: parseInt(env.ERP_RETRY_DELAY_MS, 1000),
                maxDelay: 10000,
                jitter: true
            }
        },

        observability: {
            logging: {
                level: (env.LOG_LEVEL || 'info') as 'debug' | 'info' | 'warn' | 'error',
                format: (env.LOG_FORMAT || 'json') as 'json' | 'pretty'
            },
            metrics: {
                enabled: parseBool(env.METRICS_ENABLED, true),
                path: env.METRICS_PATH || '/metrics',
                defaultLabels: {
                    service: 'bff-core',
                    environment: env['NODE_ENV'] || 'production',
                    version: process.env['npm_package_version'] || '1.0.0'
                }
            },
            tracing: {
                enabled: parseBool(env.TRACING_ENABLED, false),
                serviceName: env.TRACING_SERVICE_NAME || 'bff-core',
                endpoint: env.TRACING_ENDPOINT
            }
        },

        integrations: {
            erp: {
                baseUrl: env.ERP_BASE_URL,
                apiKey: env.ERP_API_KEY,
                apiSecret: env.ERP_API_SECRET,
                timeout: parseInt(env.ERP_TIMEOUT_MS, 30000)
            },
            redis: env.REDIS_URL ? {
                url: env.REDIS_URL
            } : {}
        }
    };
}

/**
 * Validate production configuration
 */
export function validateProductionConfig(config: BFFConfig): void {
    const errors: string[] = [];

    // Server validation
    if (config.server.port < 1 || config.server.port > 65535) {
        errors.push('Invalid server port: must be between 1 and 65535');
    }

    // ERP validation
    if (config.integrations.erp.baseUrl && !config.integrations.erp.baseUrl.startsWith('http')) {
        errors.push('Invalid ERP base URL: must start with http:// or https://');
    }

    // Security validation
    if (config.security.allowedResources.size === 0) {
        errors.push('No allowed resources configured: this would block all resource requests');
    }

    if (config.security.allowedMethods.size === 0) {
        errors.push('No allowed methods configured: this would block all method requests');
    }

    // Performance validation
    if (config.server.requestTimeout < 1000) {
        errors.push('Request timeout too low: minimum 1000ms recommended');
    }

    if (config.resilience.circuitBreaker['erp']?.failureThreshold && config.resilience.circuitBreaker['erp'].failureThreshold < 1) {
        errors.push('Circuit breaker threshold too low: minimum 1 failure required');
    }

    if (errors.length > 0) {
        throw new Error(`Production configuration validation failed:\n${errors.map(e => `  - ${e}`).join('\n')}`);
    }
}

/**
 * Get environment-specific configuration
 */
export function getEnvironmentConfig(): BFFConfig {
    const config = loadProductionConfig();
    validateProductionConfig(config);
    return config;
}

/**
 * Check if running in production mode
 */
export function isProduction(): boolean {
    return process.env['NODE_ENV'] === 'production';
}

/**
 * Check if Redis is configured
 */
export function isRedisConfigured(): boolean {
    return Boolean(process.env['REDIS_URL']);
}

/**
 * Get Redis configuration or null
 */
export function getRedisConfig() {
    if (!isRedisConfigured()) return null;

    return {
        url: process.env['REDIS_URL']!,
        connectTimeout: parseInt(process.env['REDIS_CONNECT_TIMEOUT'] || '5000', 10),
        commandTimeout: parseInt(process.env['REDIS_COMMAND_TIMEOUT'] || '3000', 10),
        maxRetries: parseInt(process.env['REDIS_MAX_RETRIES'] || '3', 10)
    };
}
