/**
 * Unified Request Context Interface
 * Standardized context structure for all BFF operations
 */

export interface StandardRequestContext {
    // Identity
    tenantId?: string;
    userId?: string;
    scopes: string[];

    // Request tracking
    requestId: string;
    correlationId?: string;

    // Client information
    clientIp?: string;
    userAgent?: string;

    // Feature flags
    featureFlags: Record<string, boolean>;

    // Resilience state
    circuitBreakerState: Record<string, 'closed' | 'open' | 'half-open'>;

    // Metrics labels
    labels: {
        tenant: string;
        user_type: string;
        client_type: string;
        route_template?: string;
    };

    // Timing
    startTime: number;
}

/**
 * Build standardized request context from Request
 */
export function buildContext(
    request: Request,
    options: {
        route?: string;
        deep?: boolean;
        featureFlags?: Record<string, boolean>;
    } = {}
): StandardRequestContext {
    // Extract headers
    const tenantId = request.headers.get('X-Tenant-ID') || undefined;
    const userId = request.headers.get('X-User-ID') || undefined;
    const requestId = request.headers.get('X-Request-ID') ||
        request.headers.get('x-request-id') ||
        crypto.randomUUID();
    const correlationId = request.headers.get('X-Correlation-ID') || undefined;
    const clientIp = request.headers.get('X-Forwarded-For') ||
        request.headers.get('X-Real-IP') ||
        request.headers.get('x-forwarded-for') ||
        undefined;
    const userAgent = request.headers.get('User-Agent') || undefined;

    // Extract scopes from Authorization header or default
    const authHeader = request.headers.get('Authorization');
    let scopes: string[] = [];
    if (authHeader?.startsWith('Bearer ')) {
        // In a real implementation, you'd decode the JWT to get scopes
        // For now, provide defaults based on headers
        scopes = tenantId ? ['tenant:read', 'tenant:write'] : ['public'];
    } else if (request.headers.get('X-API-Key')) {
        scopes = ['api:read', 'api:write'];
    } else {
        scopes = ['public'];
    }

    // Determine client type
    let clientType = 'unknown';
    if (userAgent?.includes('Next.js')) {
        clientType = 'nextjs';
    } else if (userAgent?.includes('curl') || userAgent?.includes('wget')) {
        clientType = 'cli';
    } else if (userAgent?.includes('Mozilla')) {
        clientType = 'browser';
    } else if (request.headers.get('X-API-Key')) {
        clientType = 'api';
    }

    // Determine user type
    let userType = 'anonymous';
    if (userId) {
        if (scopes.includes('admin')) {
            userType = 'admin';
        } else if (tenantId) {
            userType = 'tenant_user';
        } else {
            userType = 'authenticated';
        }
    }

    return {
        // Identity
        tenantId,
        userId,
        scopes,

        // Request tracking
        requestId,
        correlationId,

        // Client information
        clientIp,
        userAgent,

        // Feature flags (defaults + overrides)
        featureFlags: {
            // Default feature flags
            metrics_enabled: true,
            audit_enabled: true,
            cache_enabled: true,
            circuit_breaker_enabled: true,
            rate_limiting_enabled: true,
            // Override with provided flags
            ...options.featureFlags
        },

        // Resilience state (would be populated by actual circuit breakers)
        circuitBreakerState: {
            erp: 'closed',
            redis: 'closed',
            database: 'closed'
        },

        // Metrics labels
        labels: {
            tenant: tenantId || 'unknown',
            user_type: userType,
            client_type: clientType,
            route_template: options.route
        },

        // Timing
        startTime: Date.now()
    };
}

/**
 * Legacy context interfaces for backward compatibility
 */
export interface ResourceRequestContext {
    requestId: string;
    userId?: string;
    tenantId?: string;
    userAgent?: string;
    clientIp?: string;
}

export interface MethodRequestContext {
    requestId: string;
    userId?: string;
    tenantId?: string;
    userAgent?: string;
    clientIp?: string;
}

export interface UploadRequestContext {
    requestId: string;
    userId?: string;
    tenantId?: string;
    userAgent?: string;
    clientIp?: string;
}

export interface HealthRequestContext {
    requestId: string;
    deep?: boolean;
}

/**
 * Convert StandardRequestContext to legacy context interfaces
 */
export function toLegacyResourceContext(ctx: StandardRequestContext): ResourceRequestContext {
    return {
        requestId: ctx.requestId,
        userId: ctx.userId,
        tenantId: ctx.tenantId,
        userAgent: ctx.userAgent,
        clientIp: ctx.clientIp
    };
}

export function toLegacyMethodContext(ctx: StandardRequestContext): MethodRequestContext {
    return {
        requestId: ctx.requestId,
        userId: ctx.userId,
        tenantId: ctx.tenantId,
        userAgent: ctx.userAgent,
        clientIp: ctx.clientIp
    };
}

export function toLegacyUploadContext(ctx: StandardRequestContext): UploadRequestContext {
    return {
        requestId: ctx.requestId,
        userId: ctx.userId,
        tenantId: ctx.tenantId,
        userAgent: ctx.userAgent,
        clientIp: ctx.clientIp
    };
}

export function toLegacyHealthContext(ctx: StandardRequestContext, deep?: boolean): HealthRequestContext {
    return {
        requestId: ctx.requestId,
        deep
    };
}
