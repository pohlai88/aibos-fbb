import type { KVStore } from '@aibos/bff-types';
import { now } from '../utils/monotonicTime.js';

export enum CircuitBreakerState {
    CLOSED = 'CLOSED',
    OPEN = 'OPEN',
    HALF_OPEN = 'HALF_OPEN'
}

export interface CircuitBreakerConfig {
    failureThreshold: number;
    recoveryTimeout: number;
    monitoringPeriod: number;
    minimumRequestThreshold: number;
}

export interface CircuitBreakerMetrics {
    state: CircuitBreakerState;
    failures: number;
    requests: number;
    lastFailureTime: number;
}

export class CircuitBreaker {
    private serviceName: string;
    private config: CircuitBreakerConfig;
    private kv: KVStore;

    constructor(serviceName: string, config: CircuitBreakerConfig, kv: KVStore) {
        this.serviceName = serviceName;
        this.config = config;
        this.kv = kv;
    }

    async execute<T>(operation: () => Promise<T> | T): Promise<T> {
        const state = await this.getState();
        const currentTime = now();

        // Check if circuit should transition from OPEN to HALF_OPEN
        if (state === CircuitBreakerState.OPEN) {
            const lastFailureTime = await this.getLastFailureTime();
            if (currentTime - lastFailureTime >= this.config.recoveryTimeout) {
                await this.setState(CircuitBreakerState.HALF_OPEN);
            } else {
                throw new Error('Circuit breaker is OPEN');
            }
        }

        // If OPEN, reject immediately
        if (state === CircuitBreakerState.OPEN) {
            throw new Error('Circuit breaker is OPEN');
        }

        try {
            // Execute the operation
            const result = await Promise.resolve(operation());

            // On success in HALF_OPEN, transition to CLOSED
            if (state === CircuitBreakerState.HALF_OPEN) {
                await this.setState(CircuitBreakerState.CLOSED);
                await this.resetFailures();
            }

            return result;
        } catch (error) {
            await this.recordFailure();

            // Check if we should trip the circuit
            const failures = await this.getFailureCount();
            const requests = await this.getRequestCount();

            if (failures >= this.config.failureThreshold &&
                requests >= this.config.minimumRequestThreshold) {
                await this.setState(CircuitBreakerState.OPEN);
                await this.setLastFailureTime(currentTime);
            }

            throw error;
        }
    }

    async getState(): Promise<CircuitBreakerState> {
        try {
            const state = await this.kv.get(`breaker:${this.serviceName}:state`);
            return state as CircuitBreakerState || CircuitBreakerState.CLOSED;
        } catch {
            return CircuitBreakerState.CLOSED;
        }
    }

    async getMetrics(): Promise<CircuitBreakerMetrics> {
        const state = await this.getState();
        const failures = await this.getFailureCount();
        const requests = await this.getRequestCount();
        const lastFailureTime = await this.getLastFailureTime();

        return {
            state,
            failures,
            requests,
            lastFailureTime
        };
    }

    private async setState(state: CircuitBreakerState): Promise<void> {
        try {
            await this.kv.set(`breaker:${this.serviceName}:state`, state, 3600);
        } catch (error) {
            console.warn('Failed to set circuit breaker state:', error);
        }
    }

    private async recordFailure(): Promise<void> {
        try {
            await this.kv.increment(`breaker:${this.serviceName}:failures`);
            await this.kv.increment(`breaker:${this.serviceName}:requests`);
        } catch (error) {
            console.warn('Failed to record circuit breaker failure:', error);
        }
    }

    private async getFailureCount(): Promise<number> {
        try {
            const count = await this.kv.get(`breaker:${this.serviceName}:failures`);
            return count ? parseInt(count, 10) : 0;
        } catch {
            return 0;
        }
    }

    private async getRequestCount(): Promise<number> {
        try {
            const count = await this.kv.get(`breaker:${this.serviceName}:requests`);
            return count ? parseInt(count, 10) : 0;
        } catch {
            return 0;
        }
    }

    private async resetFailures(): Promise<void> {
        try {
            await this.kv.del(`breaker:${this.serviceName}:failures`);
            await this.kv.del(`breaker:${this.serviceName}:requests`);
        } catch (error) {
            console.warn('Failed to reset circuit breaker failures:', error);
        }
    }

    private async getLastFailureTime(): Promise<number> {
        try {
            const time = await this.kv.get(`breaker:${this.serviceName}:lastFailure`);
            return time ? parseInt(time, 10) : 0;
        } catch {
            return 0;
        }
    }

    private async setLastFailureTime(time: number): Promise<void> {
        try {
            await this.kv.set(`breaker:${this.serviceName}:lastFailure`, time.toString(), 3600);
        } catch (error) {
            console.warn('Failed to set circuit breaker last failure time:', error);
        }
    }
}
