// Minimal WebSocket types to avoid tying core to specific WS implementation
type WebSocket = {
    send(data: string | Buffer): void;
    close(code?: number, reason?: string): void;
    ping?: () => void;
    terminate?: () => void;
    on(event: 'message', listener: (data: Buffer) => void): void;
    on(event: 'pong', listener: () => void): void;
    on(event: 'close', listener: () => void): void;
    on(event: 'error', listener: (err: unknown) => void): void;
};
type WebSocketServer = {
    on(event: 'connection', listener: (socket: WebSocket, request: any) => void): void;
    on(event: 'error', listener: (err: unknown) => void): void;
};
import { AuditService } from '../services/audit.service.js';
import { getProductionMetrics } from '../observability/productionMetrics.js';

export interface WebSocketAuthResult {
    ok: boolean;
    userId?: string;
    tenantId?: string;
    reason?: string;
}

export type WebSocketAuthFn = (req: Request) => Promise<WebSocketAuthResult>;

export interface WebSocketServiceOptions {
    maxConnections?: number;
    heartbeatIntervalMs?: number;
    messageMaxBytes?: number;
    authenticate?: WebSocketAuthFn;
    authorizeSubscription?: (client: { userId?: string; tenantId?: string }, channel: string) => Promise<boolean>;
}

interface ClientInfo {
    socket: WebSocket;
    userId?: string;
    tenantId?: string;
    lastPong: number;
    // Simple token bucket per-connection
    tokens: number;
    lastRefillMs: number;
}

/**
 * WebSocketService
 * Manages WS connections, lightweight auth, heartbeat/backpressure, metrics and audit logging.
 */
export class WebSocketService {
    private wss: WebSocketServer;
    private options: Required<WebSocketServiceOptions>;
    private clients = new Set<ClientInfo>();
    private userIndex = new Map<string, Set<ClientInfo>>();
    private tenantIndex = new Map<string, Set<ClientInfo>>();
    private channelIndex = new Map<string, Set<ClientInfo>>();
    private clientSubscriptions = new WeakMap<ClientInfo, Set<string>>();
    private heartbeatTimer?: NodeJS.Timeout;

    constructor(wss: WebSocketServer, options?: WebSocketServiceOptions) {
        this.wss = wss;
        this.options = {
            maxConnections: options?.maxConnections ?? Number.parseInt(process.env['WEBSOCKET_MAX_CONNECTIONS'] || '1000', 10),
            heartbeatIntervalMs: options?.heartbeatIntervalMs ?? Number.parseInt(process.env['WEBSOCKET_HEARTBEAT_INTERVAL'] || '30000', 10),
            messageMaxBytes: options?.messageMaxBytes ?? 128 * 1024,
            authenticate: options?.authenticate ?? defaultWebSocketAuthenticator,
            authorizeSubscription: options?.authorizeSubscription ?? defaultWebSocketAuthorize
        };
        this.bindEvents();
    }

    private bindEvents() {
        this.wss.on('connection', (socket: WebSocket, request: any) => {
            // Hono/node passes IncomingMessage for request
            void this.onConnection(socket, request);
        });

        this.wss.on('error', (err: unknown) => {
            try { getProductionMetrics().dbErrorsTotal.inc({ category: 'ws_server' }); } catch { }
            console.error('WebSocket server error:', err);
        });

        // Heartbeat
        this.heartbeatTimer = setInterval(() => this.runHeartbeat(), this.options.heartbeatIntervalMs);
        this.heartbeatTimer.unref?.();
    }

    private async onConnection(socket: WebSocket, req: any) {
        if (this.clients.size >= this.options.maxConnections) {
            try { socket.close(1013, 'Try again later'); } catch { }
            return;
        }

        // Build Fetch Request from IncomingMessage for unified auth
        // Only allow /ws path
        if (!req?.url || !String(req.url).startsWith('/ws')) {
            try { socket.close(1008, 'Invalid path'); } catch { }
            return;
        }

        const url = `http://${req.headers.host}${req.url}`;
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
            if (Array.isArray(v)) headers.set(k, v.join(','));
            else if (typeof v === 'string') headers.set(k, v);
        }
        const authReq = new Request(url, { headers });

        const auth = await this.options.authenticate(authReq);
        if (!auth.ok) {
            try { socket.close(1008, auth.reason || 'Unauthorized'); } catch { }
            await AuditService.logSecurityEvent({ event: 'ws_connect_rejected', severity: 'medium', details: { reason: auth.reason } });
            return;
        }

        const now = Date.now();
        const info: ClientInfo = { socket, userId: auth.userId, tenantId: auth.tenantId, lastPong: now, tokens: 20, lastRefillMs: now };
        this.clients.add(info);
        if (auth.userId) this.indexAdd(this.userIndex, auth.userId, info);
        if (auth.tenantId) this.indexAdd(this.tenantIndex, auth.tenantId, info);
        this.clientSubscriptions.set(info, new Set());

        try { getProductionMetrics().recordWsConnection(info.tenantId || 'unknown', true); } catch { }
        await AuditService.logEvent({ action: 'ws.connect', resource: 'ws', details: { userId: auth.userId, tenantId: auth.tenantId }, success: true });

        socket.on('message', async (data: Buffer) => {
            if (data.byteLength > this.options.messageMaxBytes) {
                try { socket.close(1009, 'Message too big'); } catch { }
                return;
            }

            // Rate limit per-connection: 20 msg/sec
            const now2 = Date.now();
            const elapsed = (now2 - info.lastRefillMs) / 1000;
            const refill = Math.floor(elapsed * 20);
            if (refill > 0) {
                info.tokens = Math.min(20, info.tokens + refill);
                info.lastRefillMs = now2;
            }
            if (info.tokens <= 0) {
                // Silently drop or close on sustained abuse
                return;
            }
            info.tokens -= 1;

            let msg: any;
            try {
                msg = JSON.parse(data.toString('utf8'));
            } catch {
                return;
            }

            if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

            // Metrics: inbound message
            try { getProductionMetrics().recordWsMessage('in', 'client'); } catch { }

            switch (msg.type) {
                case 'ping':
                    try { socket.send(JSON.stringify({ type: 'pong', t: Date.now() })); } catch { }
                    break;
                case 'subscribe': {
                    const channel = String(msg.channel || '');
                    if (!channel) return;
                    const allowed = await this.options.authorizeSubscription({ userId: info.userId, tenantId: info.tenantId }, channel);
                    if (!allowed) {
                        try { socket.send(JSON.stringify({ type: 'error', code: 'FORBIDDEN', message: 'Subscription not allowed', channel })); } catch { }
                        await AuditService.logSecurityEvent({ event: 'ws_subscribe_forbidden', severity: 'low', details: { channel } });
                        return;
                    }
                    this.channelAdd(channel, info);
                    try { socket.send(JSON.stringify({ type: 'ack', op: 'subscribe', channel })); try { getProductionMetrics().recordWsMessage('out', 'control'); } catch { } } catch { }
                    break;
                }
                case 'unsubscribe': {
                    const channel = String(msg.channel || '');
                    if (!channel) return;
                    this.channelRemove(channel, info);
                    try { socket.send(JSON.stringify({ type: 'ack', op: 'unsubscribe', channel })); try { getProductionMetrics().recordWsMessage('out', 'control'); } catch { } } catch { }
                    break;
                }
                default:
                    // Ignore unknown
                    break;
            }
        });

        socket.on('pong', () => {
            info.lastPong = Date.now();
        });

        socket.on('close', async () => {
            this.clients.delete(info);
            if (auth.userId) this.indexDelete(this.userIndex, auth.userId, info);
            if (auth.tenantId) this.indexDelete(this.tenantIndex, auth.tenantId, info);
            // Remove from channels
            const subs = this.clientSubscriptions.get(info);
            if (subs) {
                for (const ch of subs) this.channelRemove(ch, info);
                this.clientSubscriptions.delete(info);
            }
            await AuditService.logEvent({ action: 'ws.disconnect', resource: 'ws', details: { userId: auth.userId, tenantId: auth.tenantId }, success: true });
        });

        socket.on('error', async (err: unknown) => {
            try { getProductionMetrics().dbErrorsTotal.inc({ category: 'ws_client' }); } catch { }
            await AuditService.logEvent({ action: 'ws.error', resource: 'ws', details: { error: String(err) }, success: false, errorMessage: String(err) });
        });
    }

    private runHeartbeat() {
        const now = Date.now();
        for (const info of Array.from(this.clients)) {
            try {
                if ((now - info.lastPong) > this.options.heartbeatIntervalMs * 2) {
                    info.socket.terminate && info.socket.terminate();
                    continue;
                }
                info.socket.ping && info.socket.ping();
            } catch { }
        }
    }

    private indexAdd(map: Map<string, Set<ClientInfo>>, key: string, value: ClientInfo) {
        let set = map.get(key);
        if (!set) { set = new Set(); map.set(key, set); }
        set.add(value);
    }

    private indexDelete(map: Map<string, Set<ClientInfo>>, key: string, value: ClientInfo) {
        const set = map.get(key);
        if (!set) return;
        set.delete(value);
        if (set.size === 0) map.delete(key);
    }

    // Broadcast helpers
    broadcast(data: string | Buffer) {
        const payload = typeof data === 'string' ? data : data.toString('utf8');
        for (const info of this.clients) {
            try { info.socket.send(payload); } catch { }
        }
        try { getProductionMetrics().aggregationRequestsTotal.inc({ partial: 'false' }); } catch { }
    }

    sendToUser(userId: string, data: string | Buffer) {
        const set = this.userIndex.get(userId);
        if (!set) return;
        const payload = typeof data === 'string' ? data : data.toString('utf8');
        for (const info of set) {
            try { info.socket.send(payload); } catch { }
        }
    }

    sendToTenant(tenantId: string, data: string | Buffer) {
        const set = this.tenantIndex.get(tenantId);
        if (!set) return;
        const payload = typeof data === 'string' ? data : data.toString('utf8');
        for (const info of set) {
            try { info.socket.send(payload); } catch { }
        }
    }

    broadcastToChannel(channel: string, data: string | Buffer) {
        const set = this.channelIndex.get(channel);
        const payload = typeof data === 'string' ? data : data.toString('utf8');
        if (set) {
            for (const info of set) {
                try { info.socket.send(payload); } catch { }
            }
        }
        // Fan-out via distributor if configured (cross-instance)
        try {
            const { getDistributor } = require('./distributor.js');
            const d = getDistributor?.();
            if (d) void d.publish(channel, payload);
        } catch { }
    }

    getConnectionCount(): number { return this.clients.size; }

    private channelAdd(channel: string, info: ClientInfo) {
        let set = this.channelIndex.get(channel);
        if (!set) { set = new Set(); this.channelIndex.set(channel, set); }
        set.add(info);
        let subs = this.clientSubscriptions.get(info);
        if (!subs) { subs = new Set(); this.clientSubscriptions.set(info, subs); }
        subs.add(channel);
    }

    private channelRemove(channel: string, info: ClientInfo) {
        const set = this.channelIndex.get(channel);
        if (set) {
            set.delete(info);
            if (set.size === 0) this.channelIndex.delete(channel);
        }
        const subs = this.clientSubscriptions.get(info);
        subs?.delete(channel);
    }
}

// Default token header based auth (override via options.authenticate)
// Accepts X-WS-Token or Authorization: Bearer <token>; for now, token is opaque.
// Integrators can swap with real JWT/API-key validation.
export async function defaultWebSocketAuthenticator(req: Request): Promise<WebSocketAuthResult> {
    // Prefer JWT/API key via existing authentication module when enabled
    try {
        const enableJwt = (process.env['ENABLE_JWT'] || 'true') !== 'false';
        const enableApiKeys = (process.env['ENABLE_API_KEYS'] || 'false') !== 'false';
        if (enableJwt || enableApiKeys) {
            const { createAuthenticationMiddleware } = await import('../security/authentication.js');
            const auth = createAuthenticationMiddleware();
            const result = await auth.authenticate(req);
            if (result.success && result.user) {
                return { ok: true, userId: result.user.userId, tenantId: result.user.tenantId };
            }
        }
    } catch { }

    const hdr = req.headers.get('x-ws-token') || req.headers.get('authorization');
    if (!hdr) return { ok: false, reason: 'missing token' };
    // Demo: accept any token, optionally parse user/tenant from query for dev
    const url = new URL(req.url);
    const userId = url.searchParams.get('userId') || undefined;
    const tenantId = url.searchParams.get('tenantId') || undefined;
    return { ok: true, userId, tenantId };
}

export async function defaultWebSocketAuthorize(client: { userId?: string; tenantId?: string }, channel: string): Promise<boolean> {
    // Default policy: allow channels starting with tenant:<tenantId> for that tenant, and user:<userId> for that user
    if (channel.startsWith('tenant:')) {
        const tid = channel.slice('tenant:'.length);
        return !!client.tenantId && client.tenantId === tid;
    }
    if (channel.startsWith('user:')) {
        const uid = channel.slice('user:'.length);
        return !!client.userId && client.userId === uid;
    }
    // Deny others by default
    return false;
}

// Defaults are wired via options in constructor; no prototype augmentation required.


