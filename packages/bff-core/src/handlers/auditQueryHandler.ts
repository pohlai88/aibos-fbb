import { applySecurityHeaders } from '../security/headers.js';
import { createErrorEnvelope, createSuccessEnvelope } from '../contracts/envelope.js';
import { DatabaseService } from '../services/database.service.js';
import * as metrics from '../observability/metrics.js';
import { logInfo } from '../observability/logger.js';
import { now } from '../utils/monotonicTime.js';
import { TokenBucketRateLimiter } from '../resilience/rateLimiter.js';
import { makeLimiter } from '../resilience/factory.js';
import { AuditService } from '../services/audit.service.js';

export class AuditQueryHandler {
    private rateLimiter: TokenBucketRateLimiter;

    constructor(rateLimiter?: TokenBucketRateLimiter) {
        if (rateLimiter) {
            this.rateLimiter = rateLimiter;
        } else {
            const limiter = makeLimiter();
            this.rateLimiter = {
                checkLimit: async (req: Request) => {
                    const r = await limiter.check(req);
                    return { allowed: r.ok, retryAfter: r.retryAfterMs ? Math.ceil(r.retryAfterMs / 1000) : undefined } as any;
                }
            } as any;
        }
    }

    private isAuthorized(req: Request): boolean {
        return req.headers.get('x-internal-check') === '1';
    }

    async handle(request: Request, ctx: { requestId: string; tenantId?: string; userId?: string }): Promise<Response> {
        const start = now();
        let status = 200;
        const labels = { route: 'GET /api/internal/audit', method: 'GET' };

        if (!this.isAuthorized(request)) {
            status = 403;
            const env = createErrorEnvelope(ctx.requestId, 'FORBIDDEN', 'Not authorized');
            const r = new Response(JSON.stringify(env), { status, headers: applySecurityHeaders(new Headers({ 'content-type': 'application/json' })) });
            await AuditService.logSecurityEvent?.({
                tenantId: ctx.tenantId, userId: ctx.userId, requestId: ctx.requestId,
                event: 'audit.query_forbidden', details: { path: '/api/internal/audit' }, success: false
            });
            return r;
        }

        const rl = await this.rateLimiter.checkLimit(request);
        if (!rl.allowed) {
            status = 429;
            const env = createErrorEnvelope(ctx.requestId, 'RATE_LIMITED', 'Too many requests', { retryAfter: rl.retryAfter }, rl.retryAfter);
            const hdrs = new Headers({ 'content-type': 'application/json' });
            if (rl.retryAfter) hdrs.set('Retry-After', String(rl.retryAfter));
            const r = new Response(JSON.stringify(env), { status, headers: applySecurityHeaders(hdrs) });
            await AuditService.logSecurityEvent?.({
                tenantId: ctx.tenantId, userId: ctx.userId, requestId: ctx.requestId,
                event: 'audit.query_rate_limited', details: {}, success: false
            });
            return r;
        }

        const url = new URL(request.url);
        const from = url.searchParams.get('from');
        const to = url.searchParams.get('to');
        const tenant = url.searchParams.get('tenantId') || ctx.tenantId || undefined;
        const userId = url.searchParams.get('userId') || undefined;
        const action = url.searchParams.get('action') || undefined;
        const resource = url.searchParams.get('resource') || undefined;
        const includeDetails = url.searchParams.get('includeDetails') === '1';
        const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10));
        const pageSize = Math.min(200, Math.max(1, parseInt(url.searchParams.get('pageSize') || '50', 10)));

        const params: any[] = [];
        const where: string[] = [];
        let i = 1;

        if (from) { where.push(`timestamp >= $${i++}`); params.push(new Date(from)); }
        if (to) { where.push(`timestamp <= $${i++}`); params.push(new Date(to)); }
        if (tenant) { where.push(`tenant_id = $${i++}`); params.push(tenant); }
        if (userId) { where.push(`user_id = $${i++}`); params.push(userId); }
        if (action) { where.push(`action = $${i++}`); params.push(action); }
        if (resource) { where.push(`resource = $${i++}`); params.push(resource); }

        const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

        const countSql = `SELECT count(*)::int AS c FROM audit_logs ${whereSql};`;
        const dataSql =
            `SELECT id, tenant_id, user_id, request_id, trace_id, action, resource, resource_id,
              ip_address, user_agent, timestamp, success, error_message
              ${includeDetails ? ', details' : ''}
         FROM audit_logs
         ${whereSql}
         ORDER BY timestamp DESC
         LIMIT $${i++} OFFSET $${i++};`;

        const limit = pageSize;
        const offset = (page - 1) * pageSize;

        const countRes = await DatabaseService.query(countSql, params);
        const dataRes = await DatabaseService.query(dataSql, [...params, limit, offset]);

        const total = countRes.rows[0]?.c ?? 0;
        const env = createSuccessEnvelope(ctx.requestId, {
            items: dataRes.rows,
            total,
            page,
            pageSize,
            hasMore: offset + dataRes.rows.length < total
        }, { performance: { duration: now() - start, upstream: 0 } });

        const hdrs = applySecurityHeaders(new Headers({ 'content-type': 'application/json' }));
        metrics.bffMetrics.requestsTotal.inc({ ...labels, status: '200' });
        logInfo('Audit query served', { requestId: ctx.requestId, total, page, pageSize });

        await AuditService.logSecurityEvent?.({
            tenantId: ctx.tenantId, userId: ctx.userId, requestId: ctx.requestId,
            event: 'audit.query', details: { total, page, pageSize, filters: { tenant, userId, action, resource } }, success: true
        });

        return new Response(JSON.stringify(env), { status: 200, headers: hdrs });
    }
}


