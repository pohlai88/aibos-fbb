import { RateLimitKeyManager, RateLimitError } from "../resilience/rateLimitKeyManager.js";
import { createRateLimiter } from "../resilience/rateLimiter.js";
import type { KVStore } from "@aibos/bff-types";
import { now } from "../utils/monotonicTime.js";

const keyManager = new RateLimitKeyManager();

export interface RateLimitCheckResult {
    allowed: boolean;
    limit: number;
    remaining: number;
    resetTime: number;
    retryAfter?: number;
}

export async function checkRateLimit(
    request: Request,
    kv: KVStore,
    options: {
        capacity: number;
        refillRate: number;
        windowMs?: number;
    }
): Promise<RateLimitCheckResult> {
    try {
        // Generate safe key with explosion protection
        const baseKey = generateSafeKey(request);

        // Validate key creation (throws if limits exceeded)
        keyManager.validateKeyCreation(baseKey);

        // Proceed with normal rate limiting
        const rateLimiter = createRateLimiter({
            capacity: options.capacity,
            refillRate: options.refillRate,
            windowMs: options.windowMs || 60000,
            keyGenerator: () => baseKey, // Use validated key
            storage: {
                get: (key: string) => kv.get(key).then((v: string | null) =>
                    v ? JSON.parse(v) : undefined
                ),
                set: (key: string, state: any) =>
                    kv.set(key, JSON.stringify(state), 3600)
            }
        });

        const result = await rateLimiter.check(request);

        return {
            allowed: result.ok,
            limit: options.capacity,
            remaining: parseInt(result.headers['x-ratelimit-remaining'] || '0'),
            resetTime: now() + (result.retryAfterMs || 0),
            ...(result.retryAfterMs && {
                retryAfter: Math.ceil(result.retryAfterMs / 1000)
            })
        };
    } catch (error) {
        if (error instanceof RateLimitError) {
            // Rate limit key explosion detected
            return {
                allowed: false,
                limit: options.capacity,
                remaining: 0,
                resetTime: now() + 60000, // 1 minute retry
                retryAfter: 60
            };
        }
        throw error;
    }
}

function generateSafeKey(request: Request): string {
    // Sanitize and limit key components
    const ip = sanitizeIP(
        request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
        request.headers.get("x-real-ip") ||
        "local"
    );

    const userAgent = sanitizeUserAgent(
        request.headers.get("user-agent") || "unknown"
    );

    const userId = sanitizeUserId(request.headers.get("x-user-id"));

    // Combine with limits and normalization
    return `${ip}:${userAgent}:${userId || "anon"}`;
}

function sanitizeIP(ip: string): string {
    // Remove dangerous characters and limit length
    return ip.replace(/[^0-9a-fA-F:.-]/g, "").slice(0, 45);
}

function sanitizeUserAgent(ua: string): string {
    // Normalize user agent to prevent explosion
    const normalized = ua.replace(/[^a-zA-Z0-9.-]/g, "_").slice(0, 20);

    // Map similar user agents to same key
    if (normalized.startsWith("Mozilla")) return "Mozilla";
    if (normalized.startsWith("Chrome")) return "Chrome";
    if (normalized.startsWith("Safari")) return "Safari";
    if (normalized.startsWith("Edge")) return "Edge";
    if (normalized.startsWith("Firefox")) return "Firefox";

    return normalized;
}

function sanitizeUserId(userId?: string | null): string | null {
    if (!userId) return null;

    // Validate user ID format and limit length
    if (!/^[a-zA-Z0-9-_]{1,32}$/.test(userId)) {
        return "invalid";
    }

    return userId;
}