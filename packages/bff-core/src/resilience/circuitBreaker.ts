import type { KVStore, CircuitBreakerConfig } from '@aibos/bff-types';
import { now } from "../utils/monotonicTime.js";

export interface CircuitBreakerState {
    state: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
    failureCount: number;
    lastFailureTime: number;
    nextAttemptTime: number;
}

export class CircuitBreakerOpenError extends Error {
    constructor(message: string, public retryAfter: number) {
        super(message);
        this.name = 'CircuitBreakerOpenError';
    }
}

export class CircuitBreaker {
    private readonly stateKey: string;

    constructor(
        private kv: KVStore,
        private name: string,
        private config: CircuitBreakerConfig
    ) {
        this.stateKey = `circuit_breaker:${name}`;
    }

    async execute<T>(operation: () => Promise<T>): Promise<T> {
        const state = await this.getState();

        if (state.state === 'OPEN') {
            if (now() < state.nextAttemptTime) {
                const retryAfter = Math.ceil((state.nextAttemptTime - now()) / 1000);
                throw new CircuitBreakerOpenError(
                    `Circuit breaker is OPEN for ${this.name}`,
                    retryAfter
                );
            }
            // Move to half-open state
            await this.setState({ ...state, state: 'HALF_OPEN' });
        }

        try {
            const result = await operation();
            await this.onSuccess();
            return result;
        } catch (error) {
            await this.onFailure();
            throw error;
        }
    }

    async getState(): Promise<CircuitBreakerState> {
        const stored = await this.kv.get(this.stateKey);

        if (!stored) {
            return {
                state: 'CLOSED',
                failureCount: 0,
                lastFailureTime: 0,
                nextAttemptTime: 0,
            };
        }

        return JSON.parse(stored);
    }

    private async setState(state: CircuitBreakerState): Promise<void> {
        await this.kv.set(this.stateKey, JSON.stringify(state), 3600); // 1 hour TTL
    }

    private async onSuccess(): Promise<void> {
        await this.setState({
            state: 'CLOSED',
            failureCount: 0,
            lastFailureTime: 0,
            nextAttemptTime: 0,
        });
    }

    private async onFailure(): Promise<void> {
        const state = await this.getState();
        const newFailureCount = state.failureCount + 1;
        const currentTime = now();

        if (newFailureCount >= this.config.failureThreshold) {
            await this.setState({
                state: 'OPEN',
                failureCount: newFailureCount,
                lastFailureTime: currentTime,
                nextAttemptTime: currentTime + this.config.recoveryTimeout,
            });
        } else {
            await this.setState({
                ...state,
                failureCount: newFailureCount,
                lastFailureTime: currentTime,
            });
        }
    }
}
