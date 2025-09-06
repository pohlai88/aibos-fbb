import { now } from "../utils/monotonicTime.js";

export class RateLimitKeyManager {
    private bucketCreationTracker = new Map<string, number>();
    private activeBuckets = new Set<string>();
    private readonly BUCKET_CREATION_LIMIT = 100; // per minute
    private readonly MAX_TOTAL_BUCKETS = 10000;
    private readonly BUCKET_CLEANUP_INTERVAL = 300000; // 5 minutes
    private cleanupTimer?: NodeJS.Timeout;

    constructor() {
        this.startCleanupTimer();
    }

    validateKeyCreation(baseKey: string): void {
        // Check bucket creation rate
        const currentMinute = Math.floor(now() / 60000); // minute window
        const creationKey = `creation:${currentMinute}`;
        const creationCount = this.bucketCreationTracker.get(creationKey) || 0;

        if (creationCount >= this.BUCKET_CREATION_LIMIT) {
            throw new RateLimitError("BUCKET_CREATION_RATE_EXCEEDED", {
                limit: this.BUCKET_CREATION_LIMIT,
                current: creationCount,
                window: "per minute",
            });
        }

        // Check total bucket count
        if (this.activeBuckets.size >= this.MAX_TOTAL_BUCKETS) {
            this.performEmergencyCleanup();

            if (this.activeBuckets.size >= this.MAX_TOTAL_BUCKETS) {
                throw new RateLimitError("MAX_BUCKETS_EXCEEDED", {
                    limit: this.MAX_TOTAL_BUCKETS,
                    current: this.activeBuckets.size,
                });
            }
        }

        // Track creation
        this.bucketCreationTracker.set(creationKey, creationCount + 1);
        this.activeBuckets.add(baseKey);
    }

    private performEmergencyCleanup(): void {
        // Remove oldest 20% of buckets
        const bucketsToRemove = Math.floor(this.activeBuckets.size * 0.2);
        const bucketArray = Array.from(this.activeBuckets);

        for (let i = 0; i < bucketsToRemove && i < bucketArray.length; i++) {
            const bucket = bucketArray[i];
            if (bucket) {
                this.activeBuckets.delete(bucket);
            }
        }
    }

    private startCleanupTimer(): void {
        this.cleanupTimer = setInterval(() => {
            this.cleanupExpiredTrackers();
        }, this.BUCKET_CLEANUP_INTERVAL);
    }

    private cleanupExpiredTrackers(): void {
        const currentMinute = Math.floor(now() / 60000);
        const expiredKeys: string[] = [];

        for (const [key] of this.bucketCreationTracker) {
            const keyParts = key.split(":");
            if (keyParts.length > 1 && keyParts[1]) {
                const keyMinute = parseInt(keyParts[1]);
                if (!isNaN(keyMinute) && currentMinute - keyMinute > 5) {
                    // Keep 5 minutes of history
                    expiredKeys.push(key);
                }
            }
        }

        expiredKeys.forEach((key) => this.bucketCreationTracker.delete(key));
    }

    destroy(): void {
        if (this.cleanupTimer) {
            clearInterval(this.cleanupTimer);
        }
    }
}

export class RateLimitError extends Error {
    constructor(
        message: string,
        public details: Record<string, unknown>
    ) {
        super(message);
        this.name = "RateLimitError";
    }
}
