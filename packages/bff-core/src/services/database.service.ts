import type { Pool, PoolClient, QueryResult } from 'pg';

/**
 * DatabaseService
 * Minimal PostgreSQL service with connection pooling.
 * Reads DATABASE_URL from environment (works with Supabase).
 */
export class DatabaseService {
    private static pool: Pool | null = null;
    private static initialized = false;

    static async initialize(): Promise<void> {
        if (this.initialized) return;

        const { Pool: PgPool } = await import('pg');
        const databaseUrl = process.env['DATABASE_URL'];

        if (!databaseUrl) {
            throw new Error('DATABASE_URL is not set');
        }

        // Supabase requires SSL; allow env override via DATABASE_SSL=false
        const sslEnabled = (process.env['DATABASE_SSL'] || 'true').toLowerCase() !== 'false';

        this.pool = new PgPool({
            connectionString: databaseUrl,
            max: Number.parseInt(process.env['DATABASE_POOL_SIZE'] || '10', 10),
            idleTimeoutMillis: Number.parseInt(process.env['DATABASE_IDLE_TIMEOUT_MS'] || '30000', 10),
            connectionTimeoutMillis: Number.parseInt(process.env['DATABASE_CONNECT_TIMEOUT_MS'] || '5000', 10),
            ssl: sslEnabled ? { rejectUnauthorized: false } : undefined
        }) as unknown as Pool;

        // Smoke test
        const client = await this.pool.connect();
        await client.query('select 1');
        client.release();

        this.initialized = true;
    }

    static async query(text: string, params?: any[]): Promise<QueryResult> {
        if (!this.initialized) {
            await this.initialize();
        }
        const start = Date.now();
        try {
            const result = await (this.pool as Pool).query(text, params);
            const duration = Date.now() - start;
            if (duration > 1000) {
                // Basic slow query logging to stderr (structured logger can be integrated later)
                console.warn(JSON.stringify({ level: 'warn', msg: 'Slow DB query', durationMs: duration, text: text.slice(0, 80) }));
            }
            // Metrics
            try {
                const { getProductionMetrics } = await import('../observability/productionMetrics.js');
                getProductionMetrics().recordDbQuery('default', true, duration);
            } catch { }
            return result;
        } catch (error: any) {
            const duration = Date.now() - start;
            console.error(JSON.stringify({ level: 'error', msg: 'DB query failed', durationMs: duration, text: text.slice(0, 80), error: error?.message }));
            try {
                const { getProductionMetrics } = await import('../observability/productionMetrics.js');
                getProductionMetrics().recordDbQuery('default', false, duration);
            } catch { }
            throw error;
        }
    }

    static async getClient(): Promise<PoolClient> {
        if (!this.initialized) {
            await this.initialize();
        }
        return (this.pool as Pool).connect();
    }

    static async close(): Promise<void> {
        if (this.pool) {
            await (this.pool as Pool).end();
            this.pool = null;
            this.initialized = false;
        }
    }
}


