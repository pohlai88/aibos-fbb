/**
 * Data Aggregation Types
 * Core types for the data aggregation service
 */

export type SourceKey = "hubspot" | "salesforce" | "erpnext" | string;

export interface AggregationOptions {
    sources: SourceKey[];                // e.g., ["hubspot","erpnext"]
    resources: string[];                 // e.g., ["contacts","companies"]
    filters?: Record<string, unknown>;   // canonical filters
    fields?: string[];                   // canonical field allowlist
    rules?: string[];                    // business rule IDs to apply
    format?: "table" | "nested" | "flat" | "groupBySource";
    ttlSeconds?: number;                 // cache hint
}

export interface AggregationMeta {
    cache: {
        hit: boolean;
        key: string;
        ttl?: number
    };
    timings: {
        totalMs: number;
        perSource: Record<SourceKey, number>
    };
    partial: boolean;
    errors?: Record<SourceKey, string>;
    sources: SourceKey[];
}

export interface AggregationResult {
    data: unknown;   // formatted per `format`
    meta: AggregationMeta;
}

export interface BusinessSummary {
    totalRecords: number;
    sourceBreakdown: Record<SourceKey, number>;
    lastUpdated: Date;
    completeness: number; // 0-1 ratio of successful sources
}

export interface AggregationMetadata {
    requestId: string;
    processingTime: number;
    cacheStatus: 'hit' | 'miss' | 'partial';
    dataQuality: {
        duplicates: number;
        invalid: number;
        enriched: number;
    };
}
