/**
 * Token Provider Factory
 * Creates appropriate token provider based on configuration
 */

import { MemoryTokenProvider, DatabaseTokenProvider, type TokenProvider } from './auth.js';
import { DatabaseService } from '../services/database.service.js';

/**
 * Create token provider based on configuration
 */
export function createTokenProvider(type: 'memory' | 'database' = 'memory'): TokenProvider {
    switch (type) {
        case 'memory':
            return new MemoryTokenProvider();
        case 'database':
            return new DatabaseTokenProvider(DatabaseService);
        default:
            throw new Error(`Unknown token provider type: ${type}`);
    }
}

/**
 * Create production token provider with fallback
 */
export function createProductionTokenProvider(): TokenProvider {
    const providerType = process.env['KERNEL_ADAPTERS_TOKEN_PROVIDER'] as 'memory' | 'database' || 'memory';

    try {
        return createTokenProvider(providerType);
    } catch (error) {
        console.warn(`Failed to create ${providerType} token provider, falling back to memory:`, error);
        return new MemoryTokenProvider();
    }
}
