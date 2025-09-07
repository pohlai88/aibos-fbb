/**
 * Service Adapter Types
 * Core interfaces for the kernel service adapter pattern
 */

export type AdapterHealth = {
    ok: boolean;
    details?: Record<string, unknown>
};

export type AdapterMetric = {
    name: string;
    value: number;
    labels?: Record<string, string>
};

export interface ServiceAdapter {
    readonly id: string;              // e.g., "hubspot"
    readonly displayName: string;     // e.g., "HubSpot CRM"

    init(): Promise<void>;            // warm-up, token fetch, schema load
    health(): Promise<AdapterHealth>; // self-check (auth + trivial API call)
    fetch<T = unknown>(resource: string, params?: Record<string, unknown>): Promise<T>;

    // Optional writes for later phases:
    // create(resource: string, body: unknown): Promise<unknown>;
    // update(resource: string, id: string, body: unknown): Promise<unknown>;
    // delete(resource: string, id: string): Promise<void>;
}

export interface ServiceInfo {
    id: string;
    displayName: string;
    version: string;
    enabled: boolean;
    lastHealthCheck?: {
        timestamp: Date;
        result: AdapterHealth;
    };
}

export interface ServiceHealthStatus {
    service: string;
    ok: boolean;
    details: Record<string, unknown>;
    timestamp: Date;
}
