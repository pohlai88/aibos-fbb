import { DatabaseService } from './database.service.js';

export interface AuditEvent {
    id?: string;
    userId?: string;
    tenantId?: string;
    requestId?: string;
    traceId?: string;
    action: string;
    resource: string;
    resourceId?: string;
    details?: any;
    ipAddress?: string;
    userAgent?: string;
    timestamp?: Date;
    success: boolean;
    errorMessage?: string;
}

/**
 * AuditService
 * Lightweight audit logging backed by PostgreSQL.
 * Fails safe (never throws in main flow).
 */
export class AuditService {
    private static readonly TABLE = 'audit_logs';
    // Runtime DDL removed. Schema must be managed via migrations.

    private static safeJson(input: unknown, maxBytes = 64000): string | null {
        if (input == null) return null;
        try {
            const seen = new WeakSet<object>();
            const str = JSON.stringify(input, (_k, v) => {
                if (typeof v === 'bigint') return v.toString();
                if (v && typeof v === 'object') {
                    if (seen.has(v as object)) return '[Circular]';
                    seen.add(v as object);
                }
                return v;
            });
            return str.length <= maxBytes ? str : null;
        } catch {
            return null;
        }
    }

    static async logEvent(event: AuditEvent): Promise<void> {
        try {
            const payload = {
                ...event,
                timestamp: event.timestamp ?? new Date()
            };
            const detailsJson = this.safeJson(payload.details);

            // Build insert relying on DEFAULT id if not provided
            const baseCols = [
                'tenant_id', 'user_id', 'request_id', 'trace_id', 'action', 'resource', 'resource_id', 'details', 'ip_address', 'user_agent', 'timestamp', 'success', 'error_message'
            ];
            const params: any[] = [
                payload.tenantId ?? null,
                payload.userId ?? null,
                payload.requestId ?? null,
                payload.traceId ?? null,
                payload.action,
                payload.resource,
                payload.resourceId ?? null,
                detailsJson,
                payload.ipAddress ?? null,
                payload.userAgent ?? null,
                payload.timestamp,
                payload.success,
                payload.errorMessage ?? null
            ];
            if (payload.id) {
                baseCols.unshift('id');
                params.unshift(payload.id);
            }
            const placeholders = baseCols.map((_, i) => `$${i + 1}`).join(',');
            const sql = `INSERT INTO ${this.TABLE} (${baseCols.join(',')}) VALUES (${placeholders})`;
            await DatabaseService.query(sql, params);
        } catch (err) {
            // Never throw to main flow
            console.error(JSON.stringify({ level: 'error', msg: 'Audit log failed', error: (err as any)?.message }));
        }
    }

    static async logApiAccess(params: {
        userId?: string;
        tenantId?: string;
        requestId?: string;
        traceId?: string;
        endpoint: string;
        method: string;
        statusCode: number;
        responseTimeMs: number;
        ipAddress?: string;
        userAgent?: string;
        details?: any;
    }): Promise<void> {
        await this.logEvent({
            tenantId: params.tenantId,
            userId: params.userId,
            requestId: params.requestId,
            traceId: params.traceId,
            action: 'api.access',
            resource: 'api',
            details: {
                endpoint: params.endpoint,
                method: params.method,
                statusCode: params.statusCode,
                responseTimeMs: params.responseTimeMs,
                ...(params.details || {})
            },
            ipAddress: params.ipAddress,
            userAgent: params.userAgent,
            success: params.statusCode < 400
        });
    }

    /**
     * Log security events (rate limit, forbidden, validation failures, etc.)
     */
    static async logSecurityEvent(params: {
        userId?: string;
        tenantId?: string;
        requestId?: string;
        traceId?: string;
        event: string; // e.g., 'rate_limited', 'forbidden', 'upload_magic_mismatch'
        severity?: 'low' | 'medium' | 'high';
        ipAddress?: string;
        userAgent?: string;
        details?: any;
        success?: boolean;
    }): Promise<void> {
        await this.logEvent({
            tenantId: params.tenantId,
            userId: params.userId,
            requestId: params.requestId,
            traceId: params.traceId,
            action: `security.${params.event}`,
            resource: 'security',
            details: {
                severity: params.severity || 'low',
                ...(params.details || {})
            },
            ipAddress: params.ipAddress,
            userAgent: params.userAgent,
            success: params.success ?? false
        });
    }

    /**
     * Query recent audit events with simple filters
     */
    static async getRecentEvents(filters: {
        tenantId?: string;
        userId?: string;
        actionPrefix?: string; // e.g., 'api.' or 'security.'
        limit?: number;
        sinceIso?: string;
    }): Promise<any[]> {
        const clauses: string[] = [];
        const params: any[] = [];
        if (filters.tenantId) { clauses.push('tenant_id = $' + (params.push(filters.tenantId))); }
        if (filters.userId) { clauses.push('user_id = $' + (params.push(filters.userId))); }
        if (filters.actionPrefix) { clauses.push('action LIKE $' + (params.push(filters.actionPrefix + '%'))); }
        if (filters.sinceIso) { clauses.push('timestamp >= $' + (params.push(new Date(filters.sinceIso)))); }
        const where = clauses.length ? ('WHERE ' + clauses.join(' AND ')) : '';
        const limit = Math.max(1, Math.min(1000, filters.limit ?? 100));
        const sql = `SELECT id, tenant_id, user_id, request_id, trace_id, action, resource, resource_id, details, ip_address, user_agent, timestamp, success, error_message
                     FROM ${this.TABLE}
                     ${where}
                     ORDER BY timestamp DESC
                     LIMIT ${limit}`;
        try {
            const res = await DatabaseService.query(sql, params);
            return res.rows || [];
        } catch (e) {
            console.error(JSON.stringify({ level: 'error', msg: 'Audit getRecentEvents failed', error: (e as any)?.message }));
            return [];
        }
    }

    /**
     * Enforce simple retention: delete events older than N days
     */
    static async enforceRetention(days: number): Promise<number> {
        const d = Math.max(1, days);
        try {
            const res = await DatabaseService.query(
                `DELETE FROM ${this.TABLE} WHERE timestamp < (now() - ($1 || ' days')::interval)`,
                [String(d)]
            );
            return res.rowCount ?? 0;
        } catch (e) {
            console.error(JSON.stringify({ level: 'error', msg: 'Audit retention failed', error: (e as any)?.message }));
            return 0;
        }
    }
}


