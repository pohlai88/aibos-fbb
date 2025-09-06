/**
 * CORS and Security Headers Management
 * Comprehensive security header implementation
 */

export interface CORSConfig {
    origins: string[];
    methods: string[];
    headers: string[];
    credentials: boolean;
    maxAge: number;
    optionsSuccessStatus: number;
}

export interface SecurityHeadersConfig {
    contentTypeOptions: boolean;
    frameOptions: 'DENY' | 'SAMEORIGIN' | 'ALLOW-FROM';
    xssProtection: boolean;
    strictTransportSecurity: {
        enabled: boolean;
        maxAge: number;
        includeSubDomains: boolean;
        preload: boolean;
    };
    contentSecurityPolicy: {
        enabled: boolean;
        directives: Record<string, string[]>;
    };
    referrerPolicy: string;
    permissionsPolicy: Record<string, string[]>;
}

/**
 * CORS Handler
 */
export class CORSHandler {
    private config: CORSConfig;

    constructor(config: CORSConfig) {
        this.config = config;
    }

    /**
     * Check if origin is allowed
     */
    isOriginAllowed(origin: string): boolean {
        if (this.config.origins.includes('*')) return true;
        return this.config.origins.includes(origin);
    }

    /**
     * Handle preflight OPTIONS request
     */
    handlePreflight(request: Request): Response | null {
        if (request.method !== 'OPTIONS') return null;

        const origin = request.headers.get('Origin');
        const requestMethod = request.headers.get('Access-Control-Request-Method');
        const requestHeaders = request.headers.get('Access-Control-Request-Headers');

        // Validate origin
        if (origin && !this.isOriginAllowed(origin)) {
            return new Response(null, { status: 403 });
        }

        // Validate method
        if (requestMethod && !this.config.methods.includes(requestMethod)) {
            return new Response(null, { status: 405 });
        }

        const headers = new Headers();

        if (origin) {
            headers.set('Access-Control-Allow-Origin', origin);
        }

        headers.set('Access-Control-Allow-Methods', this.config.methods.join(', '));
        headers.set('Access-Control-Allow-Headers', this.config.headers.join(', '));

        if (this.config.credentials) {
            headers.set('Access-Control-Allow-Credentials', 'true');
        }

        headers.set('Access-Control-Max-Age', this.config.maxAge.toString());

        return new Response(null, {
            status: this.config.optionsSuccessStatus,
            headers
        });
    }

    /**
     * Add CORS headers to response
     */
    addCORSHeaders(request: Request, response: Response): Response {
        const origin = request.headers.get('Origin');

        if (!origin || !this.isOriginAllowed(origin)) {
            return response;
        }

        const headers = new Headers(response.headers);
        headers.set('Access-Control-Allow-Origin', origin);

        if (this.config.credentials) {
            headers.set('Access-Control-Allow-Credentials', 'true');
        }

        // Expose custom headers
        const exposedHeaders = [
            'X-Request-ID',
            'X-Rate-Limit-Remaining',
            'X-Rate-Limit-Reset',
            'ETag',
            'Cache-Control'
        ];
        headers.set('Access-Control-Expose-Headers', exposedHeaders.join(', '));

        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers
        });
    }

    /**
     * CORS middleware
     */
    middleware() {
        return async (request: Request, next: () => Promise<Response>): Promise<Response> => {
            // Handle preflight
            const preflightResponse = this.handlePreflight(request);
            if (preflightResponse) return preflightResponse;

            // Process request and add CORS headers
            const response = await next();
            return this.addCORSHeaders(request, response);
        };
    }
}

/**
 * Security Headers Handler
 */
export class SecurityHeadersHandler {
    private config: SecurityHeadersConfig;

    constructor(config: SecurityHeadersConfig) {
        this.config = config;
    }

    /**
     * Add security headers to response
     */
    addSecurityHeaders(response: Response): Response {
        const headers = new Headers(response.headers);

        // X-Content-Type-Options
        if (this.config.contentTypeOptions) {
            headers.set('X-Content-Type-Options', 'nosniff');
        }

        // X-Frame-Options
        headers.set('X-Frame-Options', this.config.frameOptions);

        // X-XSS-Protection
        if (this.config.xssProtection) {
            headers.set('X-XSS-Protection', '1; mode=block');
        }

        // Strict-Transport-Security
        if (this.config.strictTransportSecurity.enabled) {
            let stsValue = `max-age=${this.config.strictTransportSecurity.maxAge}`;
            if (this.config.strictTransportSecurity.includeSubDomains) {
                stsValue += '; includeSubDomains';
            }
            if (this.config.strictTransportSecurity.preload) {
                stsValue += '; preload';
            }
            headers.set('Strict-Transport-Security', stsValue);
        }

        // Content-Security-Policy
        if (this.config.contentSecurityPolicy.enabled) {
            const cspDirectives = Object.entries(this.config.contentSecurityPolicy.directives)
                .map(([directive, values]) => `${directive} ${values.join(' ')}`)
                .join('; ');
            headers.set('Content-Security-Policy', cspDirectives);
        }

        // Referrer-Policy
        headers.set('Referrer-Policy', this.config.referrerPolicy);

        // Permissions-Policy
        const permissionsDirectives = Object.entries(this.config.permissionsPolicy)
            .map(([feature, allowlist]) => `${feature}=(${allowlist.join(' ')})`)
            .join(', ');
        if (permissionsDirectives) {
            headers.set('Permissions-Policy', permissionsDirectives);
        }

        // Additional security headers
        headers.set('X-Powered-By', 'AI-BOS-BFF');
        headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        headers.set('Pragma', 'no-cache');
        headers.set('Expires', '0');

        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers
        });
    }

    /**
     * Security headers middleware
     */
    middleware() {
        return async (request: Request, next: () => Promise<Response>): Promise<Response> => {
            const response = await next();
            return this.addSecurityHeaders(response);
        };
    }
}

/**
 * Create CORS handler from environment
 */
export function createCORSHandler(): CORSHandler {
    const config: CORSConfig = {
        origins: (process.env['CORS_ORIGINS'] || '*').split(',').map(s => s.trim()),
        methods: (process.env['CORS_METHODS'] || 'GET,POST,PUT,DELETE,OPTIONS').split(',').map(s => s.trim()),
        headers: (process.env['CORS_HEADERS'] || 'Content-Type,Authorization,X-API-Key,X-Request-ID').split(',').map(s => s.trim()),
        credentials: process.env['CORS_CREDENTIALS'] === 'true',
        maxAge: parseInt(process.env['CORS_MAX_AGE'] || '86400', 10),
        optionsSuccessStatus: parseInt(process.env['CORS_OPTIONS_STATUS'] || '204', 10)
    };

    return new CORSHandler(config);
}

/**
 * Create security headers handler from environment
 */
export function createSecurityHeadersHandler(): SecurityHeadersHandler {
    const config: SecurityHeadersConfig = {
        contentTypeOptions: process.env['SECURITY_CONTENT_TYPE_OPTIONS'] !== 'false',
        frameOptions: (process.env['SECURITY_FRAME_OPTIONS'] as any) || 'DENY',
        xssProtection: process.env['SECURITY_XSS_PROTECTION'] !== 'false',
        strictTransportSecurity: {
            enabled: process.env['SECURITY_HSTS_ENABLED'] !== 'false',
            maxAge: parseInt(process.env['SECURITY_HSTS_MAX_AGE'] || '31536000', 10),
            includeSubDomains: process.env['SECURITY_HSTS_INCLUDE_SUBDOMAINS'] !== 'false',
            preload: process.env['SECURITY_HSTS_PRELOAD'] === 'true'
        },
        contentSecurityPolicy: {
            enabled: process.env['SECURITY_CSP_ENABLED'] !== 'false',
            directives: {
                'default-src': ["'self'"],
                'script-src': ["'self'", "'unsafe-inline'"],
                'style-src': ["'self'", "'unsafe-inline'"],
                'img-src': ["'self'", 'data:', 'https:'],
                'connect-src': ["'self'"],
                'font-src': ["'self'"],
                'object-src': ["'none'"],
                'media-src': ["'self'"],
                'frame-src': ["'none'"]
            }
        },
        referrerPolicy: process.env['SECURITY_REFERRER_POLICY'] || 'strict-origin-when-cross-origin',
        permissionsPolicy: {
            camera: ['()'],
            microphone: ['()'],
            geolocation: ['()'],
            payment: ['()']
        }
    };

    return new SecurityHeadersHandler(config);
}

/**
 * Combined security middleware
 */
export async function createSecurityMiddleware() {
    const corsHandler = createCORSHandler();
    const securityHeaders = createSecurityHeadersHandler();
    const { createAuthenticationMiddleware } = await import('./authentication');
    const authMiddleware = createAuthenticationMiddleware();

    return {
        cors: corsHandler.middleware(),
        security: securityHeaders.middleware(),
        auth: authMiddleware.middleware()
    };
}
