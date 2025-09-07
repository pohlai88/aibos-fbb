/**
 * Data Aggregation Service Tests
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DataAggregationService } from '../DataAggregationService.js';
import { MemoryAggregationCache } from '../cache.js';
import type { AggregationOptions } from '../types.js';

// Mock the registry module
vi.mock('../registry.js', () => ({
    getAdapters: vi.fn(),
    validateAdapterKeys: vi.fn(),
}));

// Mock the production metrics
vi.mock('../../observability/productionMetrics.js', () => ({
    getProductionMetrics: vi.fn(() => ({
        recordAggregationRequest: vi.fn(),
        recordAggregationCacheHit: vi.fn(),
        recordAggregationCacheMiss: vi.fn(),
        recordAggregationSourceLatency: vi.fn(),
    })),
}));

// Mock the audit service
vi.mock('../../services/audit.service.js', () => ({
    AuditService: {
        logEvent: vi.fn(),
        logSecurityEvent: vi.fn(),
    },
}));

// Mock adapter
class MockAdapter {
    constructor(public id: string) { }

    async init() { }

    async fetch(resource: string, params?: any) {
        if (resource === 'contacts') {
            return {
                results: [
                    { id: '1', email: 'test1@example.com', name: 'Test User 1' },
                    { id: '2', email: 'test2@example.com', name: 'Test User 2' },
                ]
            };
        }
        return { results: [] };
    }
}

describe('DataAggregationService', () => {
    let service: DataAggregationService;
    let cache: MemoryAggregationCache;

    beforeEach(() => {
        cache = new MemoryAggregationCache();
        service = new DataAggregationService(cache);
        vi.clearAllMocks();
    });

    describe('aggregate', () => {
        it('should aggregate data from multiple sources', async () => {
            const { getAdapters, validateAdapterKeys } = await import('../registry.js');

            // Mock the registry functions
            vi.mocked(validateAdapterKeys).mockImplementation(() => { });
            vi.mocked(getAdapters).mockResolvedValue({
                hubspot: new MockAdapter('hubspot'),
                salesforce: new MockAdapter('salesforce'),
            });

            const options: AggregationOptions = {
                sources: ['hubspot', 'salesforce'],
                resources: ['contacts'],
                format: 'table',
                ttlSeconds: 60,
            };

            const result = await service.aggregate(options);

            expect(result.data).toBeDefined();
            expect(Array.isArray(result.data)).toBe(true);
            expect(result.meta.sources).toEqual(['hubspot', 'salesforce']);
            expect(result.meta.cache.hit).toBe(false);
            expect(result.meta.partial).toBe(false);
        });

        it('should return cached data when available', async () => {
            const options: AggregationOptions = {
                sources: ['hubspot'],
                resources: ['contacts'],
            };

            // Pre-populate cache
            const cachedResult = {
                data: [{ id: 'cached', name: 'Cached User' }],
                meta: {
                    cache: { hit: false, key: 'test-key', ttl: 60 },
                    timings: { totalMs: 100, perSource: { hubspot: 50 } },
                    partial: false,
                    sources: ['hubspot'] as const,
                },
            };

            await cache.set('test-key', cachedResult, 60);

            const result = await service.aggregate(options);

            expect(result.meta.cache.hit).toBe(true);
            expect(result.data).toEqual(cachedResult.data);
        });

        it('should handle partial failures gracefully', async () => {
            const { getAdapters, validateAdapterKeys } = await import('../registry.js');

            // Mock one adapter to fail
            const failingAdapter = {
                async init() { },
                async fetch() {
                    throw new Error('Service unavailable');
                }
            };

            vi.mocked(validateAdapterKeys).mockImplementation(() => { });
            vi.mocked(getAdapters).mockResolvedValue({
                hubspot: new MockAdapter('hubspot'),
                failing: failingAdapter as any,
            });

            const options: AggregationOptions = {
                sources: ['hubspot', 'failing'],
                resources: ['contacts'],
            };

            const result = await service.aggregate(options);

            expect(result.meta.partial).toBe(true);
            expect(result.meta.errors).toBeDefined();
            expect(result.meta.errors!.failing).toContain('Service unavailable');
            expect(Array.isArray(result.data)).toBe(true);
        });

        it('should apply field filtering when specified', async () => {
            const { getAdapters, validateAdapterKeys } = await import('../registry.js');

            vi.mocked(validateAdapterKeys).mockImplementation(() => { });
            vi.mocked(getAdapters).mockResolvedValue({
                hubspot: new MockAdapter('hubspot'),
            });

            const options: AggregationOptions = {
                sources: ['hubspot'],
                resources: ['contacts'],
                fields: ['email'],
            };

            const result = await service.aggregate(options);

            expect(Array.isArray(result.data)).toBe(true);
            const firstRow = (result.data as any[])[0];
            expect(firstRow).toHaveProperty('_source');
            expect(firstRow).toHaveProperty('email');
            expect(firstRow).not.toHaveProperty('name');
        });

        it('should validate options and throw for invalid inputs', async () => {
            const invalidOptions: AggregationOptions = {
                sources: [],
                resources: ['contacts'],
            };

            await expect(service.aggregate(invalidOptions)).rejects.toThrow(
                'At least one source must be specified'
            );
        });
    });

    describe('cache management', () => {
        it('should invalidate source cache', async () => {
            const spy = vi.spyOn(cache, 'invalidate');

            await service.invalidateSourceCache('hubspot');

            expect(spy).toHaveBeenCalledWith('source:hubspot');
        });

        it('should refresh data by invalidating cache', async () => {
            const { getAdapters, validateAdapterKeys } = await import('../registry.js');

            vi.mocked(validateAdapterKeys).mockImplementation(() => { });
            vi.mocked(getAdapters).mockResolvedValue({
                hubspot: new MockAdapter('hubspot'),
            });

            const options: AggregationOptions = {
                sources: ['hubspot'],
                resources: ['contacts'],
            };

            // First call to populate cache
            await service.aggregate(options);

            // Refresh should invalidate and re-fetch
            const result = await service.refreshData(options);

            expect(result.meta.cache.hit).toBe(false);
        });
    });

    describe('format handling', () => {
        beforeEach(() => {
            const { getAdapters, validateAdapterKeys } = vi.hoisted(() => ({
                getAdapters: vi.fn(),
                validateAdapterKeys: vi.fn(),
            }));

            vi.mocked(validateAdapterKeys).mockImplementation(() => { });
            vi.mocked(getAdapters).mockResolvedValue({
                hubspot: new MockAdapter('hubspot'),
                salesforce: new MockAdapter('salesforce'),
            });
        });

        it('should format data as groupBySource', async () => {
            const options: AggregationOptions = {
                sources: ['hubspot', 'salesforce'],
                resources: ['contacts'],
                format: 'groupBySource',
            };

            const result = await service.aggregate(options);

            expect(typeof result.data).toBe('object');
            expect(result.data).toHaveProperty('hubspot');
            expect(result.data).toHaveProperty('salesforce');
        });

        it('should format data as table (default)', async () => {
            const options: AggregationOptions = {
                sources: ['hubspot'],
                resources: ['contacts'],
                format: 'table',
            };

            const result = await service.aggregate(options);

            expect(Array.isArray(result.data)).toBe(true);
        });
    });
});
