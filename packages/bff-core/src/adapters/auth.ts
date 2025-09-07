/**
 * Service Adapter Authentication Framework
 * Token management and OAuth flows for service adapters
 */

export interface TokenBundle {
    accessToken: string;
    refreshToken?: string;
    expiresAt?: number; // epoch ms
    tokenType?: string; // e.g., "Bearer"
    scope?: string;
}

export interface TokenProvider {
    get(tenantId: string, service: string): Promise<TokenBundle | null>;
    set(tenantId: string, service: string, token: TokenBundle): Promise<void>;
    refresh?(tenantId: string, service: string, token: TokenBundle): Promise<TokenBundle>;
    delete?(tenantId: string, service: string): Promise<void>;
}

/**
 * Simple in-memory token provider for development and testing
 * In production, replace with Redis or database-backed implementation
 */
export class MemoryTokenProvider implements TokenProvider {
    private store = new Map<string, TokenBundle>();

    private key(tenantId: string, service: string): string {
        return `${tenantId}:${service}`;
    }

    async get(tenantId: string, service: string): Promise<TokenBundle | null> {
        const token = this.store.get(this.key(tenantId, service));

        // Check if token is expired
        if (token?.expiresAt && Date.now() > token.expiresAt) {
            await this.delete(tenantId, service);
            return null;
        }

        return token ?? null;
    }

    async set(tenantId: string, service: string, token: TokenBundle): Promise<void> {
        this.store.set(this.key(tenantId, service), token);
    }

    async delete(tenantId: string, service: string): Promise<void> {
        this.store.delete(this.key(tenantId, service));
    }

    /**
     * Get all stored tokens (for debugging/admin purposes)
     */
    getAllTokens(): Record<string, TokenBundle> {
        const result: Record<string, TokenBundle> = {};
        for (const [key, token] of this.store.entries()) {
            // Redact sensitive information
            result[key] = {
                ...token,
                accessToken: token.accessToken ? '[REDACTED]' : '',
                refreshToken: token.refreshToken ? '[REDACTED]' : undefined,
            };
        }
        return result;
    }

    /**
     * Clear all tokens (for testing)
     */
    clear(): void {
        this.store.clear();
    }
}

/**
 * Database-backed token provider implementation
 * Production-ready with PostgreSQL storage
 */
export class DatabaseTokenProvider implements TokenProvider {
    private static readonly TABLE = 'service_tokens';
    private static initialized = false;

    constructor(private databaseService: any) { }

    private async ensureTable(): Promise<void> {
        if (DatabaseTokenProvider.initialized) return;

        try {
            // Create tokens table if it doesn't exist
            await this.databaseService.query(`
                CREATE TABLE IF NOT EXISTS ${DatabaseTokenProvider.TABLE} (
                    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                    tenant_id text NOT NULL,
                    service_name text NOT NULL,
                    access_token text NOT NULL,
                    refresh_token text,
                    token_type text DEFAULT 'Bearer',
                    scope text,
                    expires_at timestamptz,
                    created_at timestamptz NOT NULL DEFAULT now(),
                    updated_at timestamptz NOT NULL DEFAULT now(),
                    UNIQUE(tenant_id, service_name)
                )
            `);

            // Create indexes for performance
            await this.databaseService.query(`
                CREATE INDEX IF NOT EXISTS idx_service_tokens_tenant_service 
                ON ${DatabaseTokenProvider.TABLE} (tenant_id, service_name)
            `);

            DatabaseTokenProvider.initialized = true;
        } catch (error) {
            console.error('Failed to initialize service tokens table:', error);
            throw error;
        }
    }

    async get(tenantId: string, service: string): Promise<TokenBundle | null> {
        try {
            await this.ensureTable();

            const result = await this.databaseService.query(
                `SELECT access_token, refresh_token, token_type, scope, expires_at 
                 FROM ${DatabaseTokenProvider.TABLE} 
                 WHERE tenant_id = $1 AND service_name = $2`,
                [tenantId, service]
            );

            if (result.rows.length === 0) {
                return null;
            }

            const row = result.rows[0];

            // Check if token is expired
            if (row.expires_at && new Date(row.expires_at) <= new Date()) {
                await this.delete(tenantId, service);
                return null;
            }

            return {
                accessToken: row.access_token,
                refreshToken: row.refresh_token,
                tokenType: row.token_type || 'Bearer',
                scope: row.scope,
                expiresAt: row.expires_at ? new Date(row.expires_at).getTime() : undefined,
            };
        } catch (error) {
            console.error('Database token get failed:', error);
            return null;
        }
    }

    async set(tenantId: string, service: string, token: TokenBundle): Promise<void> {
        try {
            await this.ensureTable();

            const expiresAt = token.expiresAt ? new Date(token.expiresAt) : null;

            await this.databaseService.query(
                `INSERT INTO ${DatabaseTokenProvider.TABLE} 
                 (tenant_id, service_name, access_token, refresh_token, token_type, scope, expires_at, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, now())
                 ON CONFLICT (tenant_id, service_name) 
                 DO UPDATE SET 
                   access_token = EXCLUDED.access_token,
                   refresh_token = EXCLUDED.refresh_token,
                   token_type = EXCLUDED.token_type,
                   scope = EXCLUDED.scope,
                   expires_at = EXCLUDED.expires_at,
                   updated_at = now()`,
                [
                    tenantId,
                    service,
                    token.accessToken,
                    token.refreshToken || null,
                    token.tokenType || 'Bearer',
                    token.scope || null,
                    expiresAt
                ]
            );
        } catch (error) {
            console.error('Database token set failed:', error);
            throw error;
        }
    }

    async refresh(tenantId: string, service: string, token: TokenBundle): Promise<TokenBundle> {
        // Update the token and return it
        await this.set(tenantId, service, token);
        return token;
    }

    async delete(tenantId: string, service: string): Promise<void> {
        try {
            await this.ensureTable();

            await this.databaseService.query(
                `DELETE FROM ${DatabaseTokenProvider.TABLE} 
                 WHERE tenant_id = $1 AND service_name = $2`,
                [tenantId, service]
            );
        } catch (error) {
            console.error('Database token delete failed:', error);
            throw error;
        }
    }

    /**
     * Clean up expired tokens (call periodically)
     */
    async cleanupExpiredTokens(): Promise<number> {
        try {
            await this.ensureTable();

            const result = await this.databaseService.query(
                `DELETE FROM ${DatabaseTokenProvider.TABLE} 
                 WHERE expires_at IS NOT NULL AND expires_at <= now()`
            );

            return result.rowCount || 0;
        } catch (error) {
            console.error('Token cleanup failed:', error);
            return 0;
        }
    }
}

/**
 * OAuth2 utilities for service adapters
 */
export class OAuth2Utils {
    /**
     * Generate OAuth2 authorization URL
     */
    static generateAuthUrl(params: {
        authUrl: string;
        clientId: string;
        redirectUri: string;
        scope?: string;
        state?: string;
        responseType?: string;
    }): string {
        const url = new URL(params.authUrl);
        url.searchParams.set('client_id', params.clientId);
        url.searchParams.set('redirect_uri', params.redirectUri);
        url.searchParams.set('response_type', params.responseType || 'code');

        if (params.scope) {
            url.searchParams.set('scope', params.scope);
        }

        if (params.state) {
            url.searchParams.set('state', params.state);
        }

        return url.toString();
    }

    /**
     * Exchange authorization code for access token
     */
    static async exchangeCodeForToken(params: {
        tokenUrl: string;
        clientId: string;
        clientSecret: string;
        code: string;
        redirectUri: string;
        grantType?: string;
    }): Promise<TokenBundle> {
        const body = new URLSearchParams({
            grant_type: params.grantType || 'authorization_code',
            client_id: params.clientId,
            client_secret: params.clientSecret,
            code: params.code,
            redirect_uri: params.redirectUri,
        });

        const response = await fetch(params.tokenUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Accept': 'application/json',
            },
            body: body.toString(),
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Token exchange failed: ${response.status} ${errorText}`);
        }

        const data = await response.json() as any;

        return {
            accessToken: data.access_token,
            refreshToken: data.refresh_token,
            expiresAt: data.expires_in ? Date.now() + (data.expires_in * 1000) : undefined,
            tokenType: data.token_type || 'Bearer',
            scope: data.scope,
        };
    }

    /**
     * Refresh an access token using refresh token
     */
    static async refreshToken(params: {
        tokenUrl: string;
        clientId: string;
        clientSecret: string;
        refreshToken: string;
    }): Promise<TokenBundle> {
        const body = new URLSearchParams({
            grant_type: 'refresh_token',
            client_id: params.clientId,
            client_secret: params.clientSecret,
            refresh_token: params.refreshToken,
        });

        const response = await fetch(params.tokenUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Accept': 'application/json',
            },
            body: body.toString(),
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Token refresh failed: ${response.status} ${errorText}`);
        }

        const data = await response.json() as any;

        return {
            accessToken: data.access_token,
            refreshToken: data.refresh_token || params.refreshToken, // Keep old refresh token if new one not provided
            expiresAt: data.expires_in ? Date.now() + (data.expires_in * 1000) : undefined,
            tokenType: data.token_type || 'Bearer',
            scope: data.scope,
        };
    }
}
