// tests/helpers/fake-timers.ts
import { beforeAll, afterAll, afterEach, vi } from 'vitest';

export function useStableFakeTimers() {
    beforeAll(() => vi.useFakeTimers());
    afterEach(() => {
        vi.runOnlyPendingTimers();
        vi.clearAllTimers();
    });
    afterAll(() => vi.useRealTimers());
}
