/**
 * Production Authentication System
 * JWT validation, API key management, and user context
 */

export interface AuthConfig {
    jwtSecret: string;
    jwtIssuer: string;
    jwtAudience: string;
    jwtExpirationTime: string;
    apiKeyHeader: string;
    enableApiKeys: boolean;
    enableJWT: boolean;
}

export interface UserContext {
    userId: string;
    email?: string;
    roles: string[];
    permissions: string[];
    tenantId?: string;
    sessionId: string;
    issuedAt: number;
    expiresAt: number;
}

export interface AuthResult {
    success: boolean;
    user?: UserContext;
    error?: string;
    errorCode?: string;
}

/**
 * JWT Authentication Handler
 */
export class JWTAuthenticator {
    private config: AuthConfig;

    constructor(config: AuthConfig) {
        this.config = config;
    }

    /**
     * Validate JWT token
     */
    async validateJWT(token: string): Promise<AuthResult> {
        try {
            // Remove Bearer prefix if present
            const cleanToken = token.replace(/^Bearer\s+/i, '');

            // Parse JWT header and payload (simplified implementation)
            const [header, payload, signature] = cleanToken.split('.');

            if (!header || !payload || !signature) {
                return {
                    success: false,
                    error: 'Invalid token format',
                    errorCode: 'INVALID_TOKEN_FORMAT'
                };
            }

            // Decode payload (in production, use a proper JWT library)
            const decodedPayload = JSON.parse(
                Buffer.from(payload, 'base64url').toString('utf8')
            );

            // Validate token structure
            if (!decodedPayload.sub || !decodedPayload.iat || !decodedPayload.exp) {
                return {
                    success: false,
                    error: 'Invalid token structure',
                    errorCode: 'INVALID_TOKEN_STRUCTURE'
                };
            }

            // Check expiration
            const now = Math.floor(Date.now() / 1000);
            if (decodedPayload.exp <= now) {
                return {
                    success: false,
                    error: 'Token expired',
                    errorCode: 'TOKEN_EXPIRED'
                };
            }

            // Check issuer
            if (decodedPayload.iss !== this.config.jwtIssuer) {
                return {
                    success: false,
                    error: 'Invalid token issuer',
                    errorCode: 'INVALID_ISSUER'
                };
            }

            // Check audience
            if (decodedPayload.aud !== this.config.jwtAudience) {
                return {
                    success: false,
                    error: 'Invalid token audience',
                    errorCode: 'INVALID_AUDIENCE'
                };
            }

            // Create user context
            const userContext: UserContext = {
                userId: decodedPayload.sub,
                email: decodedPayload.email,
                roles: decodedPayload.roles || [],
                permissions: decodedPayload.permissions || [],
                tenantId: decodedPayload.tenant_id,
                sessionId: decodedPayload.session_id || 'unknown',
                issuedAt: decodedPayload.iat,
                expiresAt: decodedPayload.exp
            };

            return {
                success: true,
                user: userContext
            };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Token validation failed',
                errorCode: 'TOKEN_VALIDATION_ERROR'
            };
        }
    }

    /**
     * Extract token from request headers
     */
    extractToken(request: Request): string | null {
        const authHeader = request.headers.get('Authorization');
        if (!authHeader) return null;

        // Support both "Bearer token" and "token" formats
        const match = authHeader.match(/^(?:Bearer\s+)?(.+)$/i);
        return match?.[1] || null;
    }
}

/**
 * API Key Authentication Handler
 */
export class APIKeyAuthenticator {
    private validApiKeys: Map<string, UserContext>;
    private config: AuthConfig;

    constructor(config: AuthConfig, apiKeys: Record<string, Partial<UserContext>> = {}) {
        this.config = config;
        this.validApiKeys = new Map();

        // Initialize API keys
        Object.entries(apiKeys).forEach(([key, context]) => {
            this.validApiKeys.set(key, {
                userId: context.userId || 'api-user',
                roles: context.roles || ['api'],
                permissions: context.permissions || ['read'],
                sessionId: `api-${Date.now()}`,
                issuedAt: Math.floor(Date.now() / 1000),
                expiresAt: Math.floor(Date.now() / 1000) + (365 * 24 * 60 * 60), // 1 year
                ...context
            });
        });
    }

    /**
     * Validate API key
     */
    async validateAPIKey(apiKey: string): Promise<AuthResult> {
        const userContext = this.validApiKeys.get(apiKey);

        if (!userContext) {
            return {
                success: false,
                error: 'Invalid API key',
                errorCode: 'INVALID_API_KEY'
            };
        }

        // Check if API key is expired
        const now = Math.floor(Date.now() / 1000);
        if (userContext.expiresAt <= now) {
            return {
                success: false,
                error: 'API key expired',
                errorCode: 'API_KEY_EXPIRED'
            };
        }

        return {
            success: true,
            user: userContext
        };
    }

    /**
     * Extract API key from request headers
     */
    extractAPIKey(request: Request): string | null {
        return request.headers.get(this.config.apiKeyHeader) ||
            request.headers.get('X-API-Key') ||
            request.headers.get('Authorization')?.replace(/^ApiKey\s+/i, '') ||
            null;
    }

    /**
     * Add API key
     */
    addAPIKey(key: string, context: Partial<UserContext>): void {
        this.validApiKeys.set(key, {
            userId: context.userId || 'api-user',
            roles: context.roles || ['api'],
            permissions: context.permissions || ['read'],
            sessionId: `api-${Date.now()}`,
            issuedAt: Math.floor(Date.now() / 1000),
            expiresAt: Math.floor(Date.now() / 1000) + (365 * 24 * 60 * 60),
            ...context
        });
    }

    /**
     * Remove API key
     */
    removeAPIKey(key: string): void {
        this.validApiKeys.delete(key);
    }
}

/**
 * Unified Authentication Middleware
 */
export class AuthenticationMiddleware {
    private jwtAuth: JWTAuthenticator;
    private apiKeyAuth: APIKeyAuthenticator;
    private config: AuthConfig;

    constructor(config: AuthConfig, apiKeys: Record<string, Partial<UserContext>> = {}) {
        this.config = config;
        this.jwtAuth = new JWTAuthenticator(config);
        this.apiKeyAuth = new APIKeyAuthenticator(config, apiKeys);
    }

    /**
     * Authenticate request
     */
    async authenticate(request: Request): Promise<AuthResult> {
        // Try JWT authentication first
        if (this.config.enableJWT) {
            const jwtToken = this.jwtAuth.extractToken(request);
            if (jwtToken) {
                const jwtResult = await this.jwtAuth.validateJWT(jwtToken);
                if (jwtResult.success) {
                    return jwtResult;
                }
            }
        }

        // Try API key authentication
        if (this.config.enableApiKeys) {
            const apiKey = this.apiKeyAuth.extractAPIKey(request);
            if (apiKey) {
                return await this.apiKeyAuth.validateAPIKey(apiKey);
            }
        }

        // No valid authentication found
        return {
            success: false,
            error: 'No valid authentication provided',
            errorCode: 'AUTHENTICATION_REQUIRED'
        };
    }

    /**
     * Create authentication middleware function
     */
    middleware() {
        return async (request: Request, next: () => Promise<Response>): Promise<Response> => {
            const authResult = await this.authenticate(request);

            if (!authResult.success) {
                return new Response(JSON.stringify({
                    error: {
                        code: authResult.errorCode,
                        message: authResult.error
                    },
                    status: 'error',
                    timestamp: new Date().toISOString()
                }), {
                    status: 401,
                    headers: {
                        'Content-Type': 'application/json',
                        'WWW-Authenticate': 'Bearer realm="BFF API"'
                    }
                });
            }

            // Add user context to request (in a real implementation, you'd use a context system)
            (request as any).user = authResult.user;

            return next();
        };
    }

    /**
     * Check if user has required permission
     */
    hasPermission(user: UserContext, permission: string): boolean {
        return user.permissions.includes(permission) || user.roles.includes('admin');
    }

    /**
     * Check if user has required role
     */
    hasRole(user: UserContext, role: string): boolean {
        return user.roles.includes(role);
    }

    /**
     * Create authorization middleware
     */
    requirePermission(permission: string) {
        return async (request: Request, next: () => Promise<Response>): Promise<Response> => {
            const user = (request as any).user as UserContext;

            if (!user) {
                return new Response(JSON.stringify({
                    error: {
                        code: 'AUTHENTICATION_REQUIRED',
                        message: 'Authentication required'
                    }
                }), { status: 401, headers: { 'Content-Type': 'application/json' } });
            }

            if (!this.hasPermission(user, permission)) {
                return new Response(JSON.stringify({
                    error: {
                        code: 'INSUFFICIENT_PERMISSIONS',
                        message: `Permission '${permission}' required`
                    }
                }), { status: 403, headers: { 'Content-Type': 'application/json' } });
            }

            return next();
        };
    }
}

/**
 * Create authentication middleware from environment
 */
export function createAuthenticationMiddleware(): AuthenticationMiddleware {
    const config: AuthConfig = {
        jwtSecret: process.env['JWT_SECRET'] || 'your-secret-key',
        jwtIssuer: process.env['JWT_ISSUER'] || 'bff-core',
        jwtAudience: process.env['JWT_AUDIENCE'] || 'bff-api',
        jwtExpirationTime: process.env['JWT_EXPIRATION'] || '24h',
        apiKeyHeader: process.env['API_KEY_HEADER'] || 'X-API-Key',
        enableApiKeys: process.env['ENABLE_API_KEYS'] !== 'false',
        enableJWT: process.env['ENABLE_JWT'] !== 'false'
    };

    // Load API keys from environment
    const apiKeys: Record<string, Partial<UserContext>> = {};

    // Parse API keys from environment (format: API_KEY_name=key:userId:roles)
    Object.entries(process.env).forEach(([key, value]) => {
        if (key.startsWith('API_KEY_') && value) {
            const [apiKey, userId, rolesStr] = value.split(':');
            const roles = rolesStr ? rolesStr.split(',') : ['api'];

            if (apiKey) {
                apiKeys[apiKey] = {
                    userId: userId || 'api-user',
                    roles,
                    permissions: roles.includes('admin') ? ['read', 'write', 'admin'] : ['read']
                };
            }
        }
    });

    return new AuthenticationMiddleware(config, apiKeys);
}
