/**
 * Data Aggregation Service
 * Core service for aggregating data from multiple sources
 */

import { getAdapters, validateAdapterKeys } from './registry.js';
import { MemoryAggregationCache, type AggregationCache } from './cache.js';
import { pickFields, sanitizeRow, toFormat } from './transform.js';
import { applyRules } from './rules.js';
import type { AggregationOptions, AggregationResult, AggregationMeta, SourceKey } from './types.js';

/**
 * Generate cache key from aggregation options
 */
function generateCacheKey(options: AggregationOptions): string {
    const parts = [
        'agg',
        options.sources.sort().join(','),
        options.resources.sort().join(','),
        JSON.stringify(options.filters || {}),
        (options.fields || []).sort().join(','),
        options.format || 'table',
        (options.rules || []).sort().join(',')
    ];

    return parts.join('::');
}

/**
 * Data Aggregation Service
 * Handles fetching, combining, and processing data from multiple service adapters
 */
export class DataAggregationService {
    constructor(private cache: AggregationCache = new MemoryAggregationCache()) { }

    /**
     * Aggregate data from multiple sources
     */
    async aggregate(options: AggregationOptions): Promise<AggregationResult> {
        const startTime = performance.now();
        const cacheKey = generateCacheKey(options);
        const ttl = options.ttlSeconds ?? 60;

        // Validate inputs
        this.validateOptions(options);
        validateAdapterKeys(options.sources);

        // 1. Check cache first
        const cachedResult = await this.cache.get(cacheKey);
        if (cachedResult) {
            // Record cache hit metrics
            try {
                const { getProductionMetrics } = await import('../observability/productionMetrics.js');
                getProductionMetrics().recordAggregationCacheHit();
            } catch (error) {
                console.warn('Failed to record cache hit metrics:', error);
            }

            return {
                ...cachedResult,
                meta: {
                    ...cachedResult.meta,
                    cache: { hit: true, key: cacheKey, ttl }
                }
            };
        }

        // 2. Fetch data from all sources in parallel
        const adapters = await getAdapters(options.sources);
        const perSourceTimings: Record<SourceKey, number> = {};
        const errors: Record<SourceKey, string> = {};
        const sourceBuckets: Record<SourceKey, any[]> = {};

        // Execute parallel fetches with error isolation
        await Promise.allSettled(
            Object.entries(adapters).map(async ([sourceKey, adapter]) => {
                const sourceStart = performance.now();

                try {
                    const chunks: any[] = [];

                    // Fetch each resource type from this source
                    for (const resource of options.resources) {
                        const fetchParams = { ...options.filters };
                        const data = await adapter.fetch<any>(resource, fetchParams);

                        // Handle different response formats
                        let records: any[] = [];
                        if (Array.isArray(data?.results)) {
                            records = data.results;
                        } else if (Array.isArray(data)) {
                            records = data;
                        } else if (data && typeof data === 'object') {
                            records = [data];
                        }

                        chunks.push(...records);
                    }

                    // Sanitize and tag with source
                    sourceBuckets[sourceKey] = chunks.map(row => ({
                        _source: sourceKey,
                        ...sanitizeRow(row)
                    }));

                } catch (error) {
                    errors[sourceKey] = error instanceof Error ? error.message : 'Unknown error';
                    console.error(`Failed to fetch from ${sourceKey}:`, error);
                } finally {
                    perSourceTimings[sourceKey] = performance.now() - sourceStart;
                }
            })
        );

        // 3. Combine data from all sources
        const combinedData = Object.entries(sourceBuckets)
            .flatMap(([sourceKey, rows]) => rows || []);

        // 4. Apply field filtering if specified
        const filteredData = options.fields && options.fields.length > 0
            ? combinedData.map(row => pickFields(row, ['_source', ...options.fields!]))
            : combinedData;

        // 5. Apply business rules if specified
        const processedData = options.rules && options.rules.length > 0
            ? await applyRules(filteredData, options.rules)
            : filteredData;

        // 6. Format the final result
        const formattedData = toFormat(processedData, options.format || 'table');

        // 7. Build metadata
        const totalTime = performance.now() - startTime;
        const isPartial = Object.keys(errors).length > 0;

        const meta: AggregationMeta = {
            cache: { hit: false, key: cacheKey, ttl },
            timings: {
                totalMs: totalTime,
                perSource: perSourceTimings
            },
            partial: isPartial,
            errors: Object.keys(errors).length > 0 ? errors : undefined,
            sources: options.sources
        };

        const result: AggregationResult = {
            data: formattedData,
            meta
        };

        // 8. Cache the result
        try {
            await this.cache.set(cacheKey, result, ttl);
        } catch (error) {
            console.warn('Failed to cache aggregation result:', error);
        }

        // 9. Record metrics and audit logs
        await this.recordMetricsAndAudit(result, options);

        // 10. Emit realtime aggregation update (tenant-aware if provided)
        try {
            const { RealTimeSync } = await import('../realtime/index.js');
            const anyOpts: any = options as any;
            const tenantId = anyOpts?.tenantId || 'unknown';
            RealTimeSync.publishAggregationUpdate(tenantId, {
                pipeline: `${options.sources.join('+')}::${options.resources.join(',')}`,
                status: result.meta.partial ? 'partial' : 'done',
                meta: { totalMs: result.meta.timings.totalMs }
            });
        } catch { }

        return result;
    }

    /**
     * Get cached data if available
     */
    async getCachedData(options: AggregationOptions): Promise<AggregationResult | null> {
        const cacheKey = generateCacheKey(options);
        return this.cache.get(cacheKey);
    }

    /**
     * Refresh data by invalidating cache and re-fetching
     */
    async refreshData(options: AggregationOptions): Promise<AggregationResult> {
        const cacheKey = generateCacheKey(options);
        await this.cache.invalidate(cacheKey);
        return this.aggregate(options);
    }

    /**
     * Invalidate cached data for specific sources
     */
    async invalidateSourceCache(sourceKey: SourceKey): Promise<void> {
        await this.cache.invalidate(`source:${sourceKey}`);
    }

    /**
     * Get cache statistics
     */
    getCacheStats() {
        if ('getStats' in this.cache && typeof this.cache.getStats === 'function') {
            return this.cache.getStats();
        }
        return null;
    }

    /**
     * Validate aggregation options
     */
    private validateOptions(options: AggregationOptions): void {
        if (!options.sources || options.sources.length === 0) {
            throw new Error('At least one source must be specified');
        }

        if (!options.resources || options.resources.length === 0) {
            throw new Error('At least one resource must be specified');
        }

        if (options.sources.length > 10) {
            throw new Error('Too many sources specified (maximum 10)');
        }

        if (options.resources.length > 20) {
            throw new Error('Too many resources specified (maximum 20)');
        }

        if (options.ttlSeconds && (options.ttlSeconds < 1 || options.ttlSeconds > 3600)) {
            throw new Error('TTL must be between 1 and 3600 seconds');
        }
    }

    /**
     * Record metrics and audit information
     */
    private async recordMetricsAndAudit(result: AggregationResult, options: AggregationOptions): Promise<void> {
        try {
            // Record production metrics
            const { getProductionMetrics } = await import('../observability/productionMetrics.js');
            const metrics = getProductionMetrics();

            metrics.recordAggregationRequest(result.meta.timings.totalMs, result.meta.partial);

            // Record per-source latencies
            for (const [source, latency] of Object.entries(result.meta.timings.perSource)) {
                metrics.recordAggregationSourceLatency(source, latency);
            }

            if (result.meta.cache.hit) {
                metrics.recordAggregationCacheHit();
            } else {
                metrics.recordAggregationCacheMiss();
            }

        } catch (error) {
            console.warn('Failed to record aggregation metrics:', error);
        }

        try {
            // Record audit log
            const { AuditService } = await import('../services/audit.service.js');

            await AuditService.logEvent({
                action: 'data.aggregation',
                resource: 'aggregation',
                details: {
                    sources: options.sources,
                    resources: options.resources,
                    totalRecords: Array.isArray(result.data) ? result.data.length : 1,
                    partial: result.meta.partial,
                    cacheHit: result.meta.cache.hit,
                    processingTime: result.meta.timings.totalMs,
                    errors: result.meta.errors
                },
                success: !result.meta.partial,
                errorMessage: result.meta.errors ? Object.values(result.meta.errors).join('; ') : undefined
            });

            // Log partial results as security events for monitoring
            if (result.meta.partial) {
                await AuditService.logSecurityEvent({
                    event: 'aggregation_partial',
                    severity: 'medium',
                    details: {
                        sources: options.sources,
                        errors: result.meta.errors,
                        cacheKey: result.meta.cache.key
                    },
                    success: false
                });
            }

        } catch (error) {
            console.warn('Failed to record aggregation audit log:', error);
        }
    }
}

// Global service instance for convenience
let globalService: DataAggregationService | null = null;

/**
 * Get the global aggregation service instance
 */
export function getDataAggregationService(): DataAggregationService {
    if (!globalService) {
        globalService = new DataAggregationService();
    }
    return globalService;
}
