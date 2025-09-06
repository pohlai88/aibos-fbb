/**
 * Threat Detection and Advanced Security
 * Real-time threat detection and mitigation
 */

import type { KVStore } from '@aibos/bff-types';

export interface ThreatDetectionConfig {
    enableBruteForceProtection: boolean;
    enableAnomalyDetection: boolean;
    enableIPBlocking: boolean;
    bruteForceThreshold: number;
    bruteForceWindowMs: number;
    anomalyThreshold: number;
    blockDurationMs: number;
}

export interface ThreatEvent {
    type: 'brute_force' | 'anomaly' | 'suspicious_pattern' | 'rate_abuse';
    severity: 'low' | 'medium' | 'high' | 'critical';
    source: string; // IP address or user ID
    timestamp: number;
    details: Record<string, any>;
    action: 'log' | 'block' | 'rate_limit' | 'challenge';
}

export interface SecurityMetrics {
    authenticationFailures: number;
    blockedIPs: number;
    suspiciousRequests: number;
    threatEvents: number;
}

/**
 * Threat Detection Engine
 */
export class ThreatDetectionEngine {
    private config: ThreatDetectionConfig;
    private kvStore: KVStore;
    private blockedIPs = new Set<string>();
    private suspiciousPatterns = new Map<string, number>();

    constructor(config: ThreatDetectionConfig, kvStore: KVStore) {
        this.config = config;
        this.kvStore = kvStore;
    }

    /**
     * Analyze request for threats
     */
    async analyzeRequest(request: Request): Promise<ThreatEvent[]> {
        const threats: ThreatEvent[] = [];
        const clientIP = this.extractClientIP(request);
        const userAgent = request.headers.get('User-Agent') || 'unknown';

        // Check if IP is blocked
        if (this.config.enableIPBlocking && await this.isIPBlocked(clientIP)) {
            threats.push({
                type: 'brute_force',
                severity: 'critical',
                source: clientIP,
                timestamp: Date.now(),
                details: { reason: 'blocked_ip', userAgent },
                action: 'block'
            });
        }

        // Check for brute force attacks
        if (this.config.enableBruteForceProtection) {
            const bruteForceCheck = await this.checkBruteForce(clientIP, request);
            if (bruteForceCheck) threats.push(bruteForceCheck);
        }

        // Check for anomalous behavior
        if (this.config.enableAnomalyDetection) {
            const anomalyCheck = await this.checkAnomalies(request);
            if (anomalyCheck) threats.push(anomalyCheck);
        }

        // Check for suspicious patterns
        const patternCheck = this.checkSuspiciousPatterns(request);
        if (patternCheck) threats.push(patternCheck);

        return threats;
    }

    /**
     * Extract client IP from request
     */
    private extractClientIP(request: Request): string {
        const forwarded = request.headers.get('X-Forwarded-For');
        if (forwarded) {
            return forwarded.split(',')[0]?.trim() || 'unknown';
        }

        return request.headers.get('X-Real-IP') ||
            request.headers.get('CF-Connecting-IP') ||
            'unknown';
    }

    /**
     * Check if IP is blocked
     */
    private async isIPBlocked(ip: string): Promise<boolean> {
        if (this.blockedIPs.has(ip)) return true;

        try {
            const blocked = await this.kvStore.get(`threat:blocked:${ip}`);
            return blocked !== null;
        } catch {
            return false;
        }
    }

    /**
     * Block IP address
     */
    async blockIP(ip: string, reason: string, durationMs: number = this.config.blockDurationMs): Promise<void> {
        this.blockedIPs.add(ip);

        try {
            await this.kvStore.set(`threat:blocked:${ip}`, reason, durationMs);
            console.warn(`🚫 Blocked IP ${ip} for ${reason} (duration: ${durationMs}ms)`);
        } catch (error) {
            console.error('Failed to persist IP block:', error);
        }
    }

    /**
     * Check for brute force attacks
     */
    private async checkBruteForce(ip: string, request: Request): Promise<ThreatEvent | null> {
        const path = new URL(request.url).pathname;
        const isAuthEndpoint = ['/api/auth', '/api/login'].some(endpoint => path.startsWith(endpoint));

        if (!isAuthEndpoint) return null;

        try {
            const key = `threat:brute_force:${ip}`;
            const attempts = await this.kvStore.get(key);
            const currentAttempts = attempts ? parseInt(attempts, 10) : 0;

            if (currentAttempts >= this.config.bruteForceThreshold) {
                await this.blockIP(ip, 'brute_force_attack', this.config.blockDurationMs);

                return {
                    type: 'brute_force',
                    severity: 'critical',
                    source: ip,
                    timestamp: Date.now(),
                    details: { attempts: currentAttempts, threshold: this.config.bruteForceThreshold },
                    action: 'block'
                };
            }

            // Increment attempt counter
            await this.kvStore.set(key, (currentAttempts + 1).toString(), this.config.bruteForceWindowMs);

            return null;
        } catch (error) {
            console.error('Brute force check failed:', error);
            return null;
        }
    }

    /**
     * Check for anomalous behavior
     */
    private async checkAnomalies(request: Request): Promise<ThreatEvent | null> {
        const url = new URL(request.url);
        const suspiciousIndicators = [];

        // Check for unusual request patterns
        if (url.searchParams.toString().length > 2000) {
            suspiciousIndicators.push('excessive_query_params');
        }

        if (request.headers.get('User-Agent')?.includes('bot') && !this.isKnownGoodBot(request)) {
            suspiciousIndicators.push('suspicious_bot');
        }

        // Check for unusual request frequency
        const clientIP = this.extractClientIP(request);
        const frequencyCheck = await this.checkRequestFrequency(clientIP);
        if (frequencyCheck > this.config.anomalyThreshold) {
            suspiciousIndicators.push('high_frequency');
        }

        if (suspiciousIndicators.length > 0) {
            return {
                type: 'anomaly',
                severity: suspiciousIndicators.length > 2 ? 'high' : 'medium',
                source: clientIP,
                timestamp: Date.now(),
                details: { indicators: suspiciousIndicators },
                action: suspiciousIndicators.length > 2 ? 'rate_limit' : 'log'
            };
        }

        return null;
    }

    /**
     * Check for suspicious patterns in request
     */
    private checkSuspiciousPatterns(request: Request): ThreatEvent | null {
        const url = new URL(request.url);
        const suspiciousPatterns = [];

        // Check URL for suspicious patterns
        if (url.pathname.includes('..')) {
            suspiciousPatterns.push('path_traversal');
        }

        if (url.searchParams.toString().match(/[<>'"&]/)) {
            suspiciousPatterns.push('xss_attempt');
        }

        if (url.searchParams.toString().match(/(union|select|insert|delete)/i)) {
            suspiciousPatterns.push('sql_injection');
        }

        // Check headers for injection attempts
        const userAgent = request.headers.get('User-Agent') || '';
        if (userAgent.match(/[<>'"&]/)) {
            suspiciousPatterns.push('header_injection');
        }

        if (suspiciousPatterns.length > 0) {
            return {
                type: 'suspicious_pattern',
                severity: 'medium',
                source: this.extractClientIP(request),
                timestamp: Date.now(),
                details: { patterns: suspiciousPatterns, url: url.toString() },
                action: 'log'
            };
        }

        return null;
    }

    /**
     * Check request frequency for anomaly detection
     */
    private async checkRequestFrequency(ip: string): Promise<number> {
        try {
            const key = `threat:frequency:${ip}`;
            const requests = await this.kvStore.get(key);
            const currentRequests = requests ? parseInt(requests, 10) : 0;

            await this.kvStore.set(key, (currentRequests + 1).toString(), 60000); // 1 minute window

            return currentRequests + 1;
        } catch {
            return 0;
        }
    }

    /**
     * Check if it's a known good bot
     */
    private isKnownGoodBot(request: Request): boolean {
        const userAgent = request.headers.get('User-Agent')?.toLowerCase() || '';
        const goodBots = [
            'googlebot',
            'bingbot',
            'slurp',
            'duckduckbot',
            'baiduspider',
            'yandexbot'
        ];

        return goodBots.some(bot => userAgent.includes(bot));
    }

    /**
     * Get security metrics
     */
    async getSecurityMetrics(): Promise<SecurityMetrics> {
        try {
            const [authFailures, blockedIPs, suspiciousRequests, threatEvents] = await Promise.all([
                this.kvStore.get('metrics:auth_failures').then(v => v ? parseInt(v, 10) : 0),
                this.kvStore.get('metrics:blocked_ips').then(v => v ? parseInt(v, 10) : 0),
                this.kvStore.get('metrics:suspicious_requests').then(v => v ? parseInt(v, 10) : 0),
                this.kvStore.get('metrics:threat_events').then(v => v ? parseInt(v, 10) : 0)
            ]);

            return {
                authenticationFailures: authFailures,
                blockedIPs: blockedIPs,
                suspiciousRequests: suspiciousRequests,
                threatEvents: threatEvents
            };
        } catch {
            return {
                authenticationFailures: 0,
                blockedIPs: 0,
                suspiciousRequests: 0,
                threatEvents: 0
            };
        }
    }

    /**
     * Record threat event
     */
    async recordThreatEvent(event: ThreatEvent): Promise<void> {
        try {
            // Store threat event
            const eventKey = `threat:event:${event.timestamp}:${event.source}`;
            await this.kvStore.set(eventKey, JSON.stringify(event), 24 * 60 * 60 * 1000); // 24 hours

            // Update metrics
            await this.incrementMetric('threat_events');

            if (event.type === 'brute_force') {
                await this.incrementMetric('auth_failures');
            }

            if (event.action === 'block') {
                await this.incrementMetric('blocked_ips');
            }

            // Log threat event
            console.warn('🚨 Threat detected:', {
                type: event.type,
                severity: event.severity,
                source: event.source,
                action: event.action,
                details: event.details
            });
        } catch (error) {
            console.error('Failed to record threat event:', error);
        }
    }

    /**
     * Increment security metric
     */
    private async incrementMetric(metric: string): Promise<void> {
        try {
            const key = `metrics:${metric}`;
            const current = await this.kvStore.get(key);
            const value = current ? parseInt(current, 10) + 1 : 1;
            await this.kvStore.set(key, value.toString(), 24 * 60 * 60 * 1000); // 24 hours
        } catch {
            // Ignore metric errors
        }
    }

    /**
     * Threat detection middleware
     */
    middleware() {
        return async (request: Request, next: () => Promise<Response>): Promise<Response> => {
            const threats = await this.analyzeRequest(request);

            for (const threat of threats) {
                await this.recordThreatEvent(threat);

                // Take action based on threat
                if (threat.action === 'block') {
                    return new Response(JSON.stringify({
                        error: {
                            code: 'ACCESS_DENIED',
                            message: 'Access denied due to security policy'
                        },
                        status: 'error',
                        timestamp: new Date().toISOString()
                    }), {
                        status: 403,
                        headers: { 'Content-Type': 'application/json' }
                    });
                }
            }

            return next();
        };
    }
}

/**
 * Per-User Rate Limiter
 */
export class PerUserRateLimiter {
    private kvStore: KVStore;
    private config: {
        windowMs: number;
        maxRequests: number;
        blockDurationMs: number;
    };

    constructor(kvStore: KVStore, config: { windowMs: number; maxRequests: number; blockDurationMs: number }) {
        this.kvStore = kvStore;
        this.config = config;
    }

    /**
     * Check rate limit for user
     */
    async checkRateLimit(userId: string, endpoint: string): Promise<{
        allowed: boolean;
        remaining: number;
        resetTime: number;
        blocked?: boolean;
    }> {
        const key = `rate_limit:user:${userId}:${endpoint}`;
        const blockKey = `rate_limit:blocked:${userId}`;

        try {
            // Check if user is blocked
            const blocked = await this.kvStore.get(blockKey);
            if (blocked) {
                return {
                    allowed: false,
                    remaining: 0,
                    resetTime: Date.now() + this.config.blockDurationMs,
                    blocked: true
                };
            }

            // Get current request count
            const current = await this.kvStore.get(key);
            const requests = current ? parseInt(current, 10) : 0;

            if (requests >= this.config.maxRequests) {
                // Block user for repeated violations
                await this.kvStore.set(blockKey, 'rate_limit_exceeded', this.config.blockDurationMs);

                return {
                    allowed: false,
                    remaining: 0,
                    resetTime: Date.now() + this.config.windowMs,
                    blocked: true
                };
            }

            // Increment request count
            await this.kvStore.set(key, (requests + 1).toString(), this.config.windowMs);

            return {
                allowed: true,
                remaining: this.config.maxRequests - requests - 1,
                resetTime: Date.now() + this.config.windowMs
            };
        } catch (error) {
            console.error('Rate limit check failed:', error);
            // Fail open for availability
            return {
                allowed: true,
                remaining: this.config.maxRequests,
                resetTime: Date.now() + this.config.windowMs
            };
        }
    }

    /**
     * Per-user rate limiting middleware
     */
    middleware(endpoint: string) {
        return async (request: Request, next: () => Promise<Response>): Promise<Response> => {
            // Extract user ID from authentication context
            const user = (request as any).user;
            const userId = user?.userId || this.extractClientIP(request);

            const rateLimitResult = await this.checkRateLimit(userId, endpoint);

            if (!rateLimitResult.allowed) {
                return new Response(JSON.stringify({
                    error: {
                        code: rateLimitResult.blocked ? 'USER_BLOCKED' : 'RATE_LIMIT_EXCEEDED',
                        message: rateLimitResult.blocked ? 'User temporarily blocked' : 'Rate limit exceeded'
                    },
                    status: 'error',
                    timestamp: new Date().toISOString()
                }), {
                    status: 429,
                    headers: {
                        'Content-Type': 'application/json',
                        'X-RateLimit-Limit': this.config.maxRequests.toString(),
                        'X-RateLimit-Remaining': rateLimitResult.remaining.toString(),
                        'X-RateLimit-Reset': Math.ceil(rateLimitResult.resetTime / 1000).toString(),
                        'Retry-After': Math.ceil((rateLimitResult.resetTime - Date.now()) / 1000).toString()
                    }
                });
            }

            // Add rate limit headers to successful responses
            const response = await next();
            const headers = new Headers(response.headers);
            headers.set('X-RateLimit-Limit', this.config.maxRequests.toString());
            headers.set('X-RateLimit-Remaining', rateLimitResult.remaining.toString());
            headers.set('X-RateLimit-Reset', Math.ceil(rateLimitResult.resetTime / 1000).toString());

            return new Response(response.body, {
                status: response.status,
                statusText: response.statusText,
                headers
            });
        };
    }

    private extractClientIP(request: Request): string {
        const forwarded = request.headers.get('X-Forwarded-For');
        if (forwarded) return forwarded.split(',')[0]?.trim() || 'unknown';
        return request.headers.get('X-Real-IP') || 'unknown';
    }
}

/**
 * Create threat detection engine from environment
 */
export function createThreatDetectionEngine(kvStore: KVStore): ThreatDetectionEngine {
    const config: ThreatDetectionConfig = {
        enableBruteForceProtection: process.env['ENABLE_BRUTE_FORCE_PROTECTION'] !== 'false',
        enableAnomalyDetection: process.env['ENABLE_ANOMALY_DETECTION'] !== 'false',
        enableIPBlocking: process.env['ENABLE_IP_BLOCKING'] !== 'false',
        bruteForceThreshold: parseInt(process.env['BRUTE_FORCE_THRESHOLD'] || '5', 10),
        bruteForceWindowMs: parseInt(process.env['BRUTE_FORCE_WINDOW_MS'] || '300000', 10), // 5 minutes
        anomalyThreshold: parseInt(process.env['ANOMALY_THRESHOLD'] || '100', 10),
        blockDurationMs: parseInt(process.env['BLOCK_DURATION_MS'] || '3600000', 10) // 1 hour
    };

    return new ThreatDetectionEngine(config, kvStore);
}

/**
 * Create per-user rate limiter
 */
export function createPerUserRateLimiter(kvStore: KVStore): PerUserRateLimiter {
    const config = {
        windowMs: parseInt(process.env['USER_RATE_LIMIT_WINDOW_MS'] || '60000', 10), // 1 minute
        maxRequests: parseInt(process.env['USER_RATE_LIMIT_MAX_REQUESTS'] || '60', 10), // 60 per minute
        blockDurationMs: parseInt(process.env['USER_RATE_LIMIT_BLOCK_MS'] || '300000', 10) // 5 minutes
    };

    return new PerUserRateLimiter(kvStore, config);
}
