import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';
import { WebSocketService } from '../../realtime/websocketService.js';
import { registerGlobalWebSocketService } from '../../realtime/index.js';

const TENANT_ID = 't-test';

let server: http.Server;
let wss: WebSocketServer;
let svc: WebSocketService;
let port: number;

beforeAll(async () => {
    server = http.createServer();
    wss = new WebSocketServer({ noServer: true });

    // Minimal permissive auth for test
    svc = new WebSocketService(wss, {
        authenticate: async (req) => {
            const url = new URL(req.url);
            const ok = url.searchParams.get('ok') === '1';
            return ok ? { ok: true, userId: 'u-test', tenantId: TENANT_ID } : { ok: false, reason: 'no token' };
        }
    });

    registerGlobalWebSocketService(svc as any);

    server.on('upgrade', (req, socket, head) => {
        if (req.url?.startsWith('/ws')) {
            wss.handleUpgrade(req, socket as any, head, (ws) => {
                wss.emit('connection', ws, req);
            });
        } else {
            socket.destroy();
        }
    });

    await new Promise<void>((res) => server.listen(0, res));
    port = (server.address() as any).port;
});

afterAll(async () => {
    await new Promise<void>((res) => server.close(() => res()));
    wss.close();
});

it('rejects unauthenticated connection', async () => {
    await new Promise<void>((resolve) => {
        const ws = new WebSocket(`ws://localhost:${port}/ws`);
        ws.on('close', () => resolve());
    });
});

it('authenticates, subscribes, and receives tenant broadcast', async () => {
    const ws = new WebSocket(`ws://localhost:${port}/ws?ok=1`);

    await new Promise<void>((resolve) => ws.once('open', () => resolve()));

    // Subscribe to a tenant channel
    ws.send(JSON.stringify({ type: 'subscribe', channel: `tenant:${TENANT_ID}` }));

    // Broadcast from server
    const payload = { kind: 'test', hello: 'world' };
    (svc as any).broadcastToChannel(`tenant:${TENANT_ID}`, JSON.stringify(payload));

    const msg = await new Promise<string>((resolve) => ws.once('message', (data) => resolve(String(data))));
    const parsed = JSON.parse(msg);
    expect(parsed).toMatchObject(payload);

    ws.close();
});


