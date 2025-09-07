export { WebSocketService, defaultWebSocketAuthenticator, defaultWebSocketAuthorize } from './websocketService.js';
import { AuditService } from '../services/audit.service.js';

let globalWs: any = null;

export function registerGlobalWebSocketService(service: any) {
    globalWs = service;
}

export function getGlobalWebSocketService(): any {
    return globalWs;
}

export type AdapterEvent = {
    adapter: string;
    type: 'sync.started' | 'sync.completed' | 'data.changed' | 'error';
    resource?: string;
    id?: string;
    details?: Record<string, unknown>;
};

export type AggregationEvent = {
    pipeline: string;
    status: 'started' | 'partial' | 'done' | 'error';
    meta?: Record<string, unknown>;
};

export const RealTimeSync = {
    publishToChannel(channel: string, payload: unknown) {
        const svc = getGlobalWebSocketService();
        if (!svc) return;
        svc.broadcastToChannel(channel, JSON.stringify(payload));
    },
    publishToTenant(tenantId: string, payload: unknown) {
        this.publishToChannel(`tenant:${tenantId}`, payload);
    },
    publishToUser(userId: string, payload: unknown) {
        this.publishToChannel(`user:${userId}`, payload);
    },
    publishAdapterEvent(tenantId: string, evt: AdapterEvent) {
        void AuditService.logEvent({
            tenantId,
            action: 'adapter.event',
            resource: 'adapter',
            details: evt,
            success: true
        });
        this.publishToTenant(tenantId, { kind: 'adapter.event', ...evt });
    },
    publishAggregationUpdate(tenantId: string, evt: AggregationEvent) {
        void AuditService.logEvent({
            tenantId,
            action: 'aggregation.event',
            resource: 'aggregation',
            details: evt,
            success: evt.status !== 'error'
        });
        this.publishToTenant(tenantId, { kind: 'aggregation.event', ...evt });
    }
};
