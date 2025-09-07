/**
 * Service Adapter Factory Tests
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
    registerAdapter,
    createAdapter,
    getRegisteredAdapters,
    isAdapterRegistered,
    clearAdapterRegistry,
    ServiceAdapterFactory
} from '../factory.js';
import { BaseServiceAdapter } from '../base-adapter.js';
import type { AdapterHealth } from '../types.js';

// Mock adapter for testing
class MockAdapter extends BaseServiceAdapter {
    constructor(config: any) {
        super('mock', 'Mock Adapter', config);
    }

    async health(): Promise<AdapterHealth> {
        return { ok: true };
    }

    async fetch<T>(resource: string, params?: Record<string, unknown>): Promise<T> {
        return { resource, params } as T;
    }
}

describe('ServiceAdapterFactory', () => {
    beforeEach(() => {
        clearAdapterRegistry();
    });

    describe('registerAdapter', () => {
        it('should register an adapter successfully', () => {
            expect(() => registerAdapter('mock', MockAdapter)).not.toThrow();
            expect(isAdapterRegistered('mock')).toBe(true);
        });

        it('should throw error when registering duplicate adapter', () => {
            registerAdapter('mock', MockAdapter);
            expect(() => registerAdapter('mock', MockAdapter)).toThrow('Adapter "mock" is already registered');
        });
    });

    describe('createAdapter', () => {
        beforeEach(() => {
            registerAdapter('mock', MockAdapter);
        });

        it('should create adapter instance successfully', () => {
            const config = { test: 'value' };
            const adapter = createAdapter('mock', config);

            expect(adapter).toBeInstanceOf(MockAdapter);
            expect(adapter.id).toBe('mock');
            expect(adapter.displayName).toBe('Mock Adapter');
        });

        it('should throw error for unknown adapter', () => {
            expect(() => createAdapter('unknown', {})).toThrow('Unknown adapter "unknown"');
        });
    });

    describe('getRegisteredAdapters', () => {
        it('should return empty array when no adapters registered', () => {
            expect(getRegisteredAdapters()).toEqual([]);
        });

        it('should return list of registered adapters', () => {
            registerAdapter('mock1', MockAdapter);
            registerAdapter('mock2', MockAdapter);

            const adapters = getRegisteredAdapters();
            expect(adapters).toEqual(['mock1', 'mock2']);
        });
    });

    describe('ServiceAdapterFactory class', () => {
        it('should work independently of global registry', () => {
            const factory = new ServiceAdapterFactory();

            // Register in factory
            factory.register('mock', MockAdapter);

            // Should not be in global registry
            expect(isAdapterRegistered('mock')).toBe(false);

            // Should be in factory registry
            expect(factory.isRegistered('mock')).toBe(true);

            // Should be able to create from factory
            const adapter = factory.create('mock', {});
            expect(adapter).toBeInstanceOf(MockAdapter);
        });
    });
});
