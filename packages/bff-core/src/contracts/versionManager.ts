/**
 * Multi-Version API Support with Deprecation Pipeline and Breaking Change Detection
 * Provides concurrent version support, deprecation headers, and migration assistance
 */

import { intelligentLogger } from "../observability/intelligentLogger.js";
import { now } from "../utils/monotonicTime.js";

interface APIVersion {
    version: string;
    status: "active" | "deprecated" | "sunset";
    supportedUntil?: number; // timestamp
    deprecatedSince?: number; // timestamp
    sunsetDate?: number; // timestamp
    migrationGuide?: string;
    breakingChanges?: string[];
}

interface VersionedRequest {
    version: string;
    originalRequest: Request;
    normalizedRequest: Request;
    deprecationWarnings?: string[];
}

interface VersionedResponse {
    response: Response;
    version: string;
    deprecationHeaders?: Record<string, string>;
    migrationHints?: string[];
}

interface BreakingChange {
    version: string;
    change: string;
    impact: "high" | "medium" | "low";
    migrationPath: string;
    detectedAt: number;
}

export class APIVersionManager {
    private supportedVersions = new Map<string, APIVersion>();
    private breakingChanges: BreakingChange[] = [];
    private versionUsageStats = new Map<string, {
        requestCount: number;
        lastUsed: number;
        uniqueClients: Set<string>;
    }>();

    constructor() {
        this.initializeVersions();
    }

    /**
     * Initialize supported API versions
     */
    private initializeVersions(): void {
        const currentTime = now();

        // v1.0 - Current stable version
        this.supportedVersions.set("1.0", {
            version: "1.0",
            status: "active",
        });

        // v1.1 - New features with backward compatibility
        this.supportedVersions.set("1.1", {
            version: "1.1",
            status: "active",
        });

        // v0.9 - Legacy version with deprecation
        this.supportedVersions.set("0.9", {
            version: "0.9",
            status: "deprecated",
            deprecatedSince: currentTime - (30 * 24 * 60 * 60 * 1000), // 30 days ago
            sunsetDate: currentTime + (60 * 24 * 60 * 60 * 1000), // 60 days from now
            migrationGuide: "https://docs.example.com/migration/v0.9-to-v1.0",
            breakingChanges: [
                "Resource field 'customer_name' renamed to 'customerName'",
                "Date format changed from 'DD/MM/YYYY' to ISO 8601",
                "Error response structure updated to use envelope format",
            ],
        });

        intelligentLogger.info("API version manager initialized", {
            supportedVersions: Array.from(this.supportedVersions.keys()),
            activeVersions: Array.from(this.supportedVersions.values())
                .filter(v => v.status === "active")
                .map(v => v.version),
            deprecatedVersions: Array.from(this.supportedVersions.values())
                .filter(v => v.status === "deprecated")
                .map(v => v.version),
        });
    }

    /**
     * Process incoming request and determine version
     */
    processVersionedRequest(request: Request): VersionedRequest {
        const version = this.extractVersion(request);
        const versionInfo = this.supportedVersions.get(version);

        if (!versionInfo) {
            throw new APIVersionError("UNSUPPORTED_VERSION", {
                requestedVersion: version,
                supportedVersions: Array.from(this.supportedVersions.keys()),
            });
        }

        // Check if version is sunset
        if (versionInfo.status === "sunset") {
            throw new APIVersionError("VERSION_SUNSET", {
                version,
                sunsetDate: versionInfo.sunsetDate,
                migrationGuide: versionInfo.migrationGuide,
            });
        }

        // Track version usage
        this.trackVersionUsage(version, request);

        // Normalize request for internal processing
        const normalizedRequest = this.normalizeRequest(request, version);

        // Generate deprecation warnings if applicable
        const deprecationWarnings = this.generateDeprecationWarnings(versionInfo);

        return {
            version,
            originalRequest: request,
            normalizedRequest,
            deprecationWarnings,
        };
    }

    /**
     * Process outgoing response and apply version-specific formatting
     */
    processVersionedResponse(response: Response, version: string): VersionedResponse {
        const versionInfo = this.supportedVersions.get(version);

        if (!versionInfo) {
            return { response, version };
        }

        // Apply deprecation headers
        const deprecationHeaders = this.generateDeprecationHeaders(versionInfo);

        // Apply version-specific response transformations
        const transformedResponse = this.transformResponse(response, version);

        // Generate migration hints
        const migrationHints = this.generateMigrationHints(versionInfo);

        return {
            response: transformedResponse,
            version,
            deprecationHeaders,
            migrationHints,
        };
    }

    /**
     * Extract API version from request
     */
    private extractVersion(request: Request): string {
        // Try header first
        const headerVersion = request.headers.get("API-Version") || request.headers.get("X-API-Version");
        if (headerVersion) {
            return headerVersion;
        }

        // Try Accept header version
        const acceptHeader = request.headers.get("Accept");
        if (acceptHeader) {
            const versionMatch = acceptHeader.match(/application\/vnd\.aibos\.v(\d+(?:\.\d+)?)\+json/);
            if (versionMatch?.[1]) {
                return versionMatch[1];
            }
        }

        // Try URL path version
        const url = new URL(request.url);
        const pathMatch = url.pathname.match(/^\/api\/v(\d+(?:\.\d+)?)\//);
        if (pathMatch?.[1]) {
            return pathMatch[1];
        }

        // Default to latest stable version
        return "1.0";
    }

    /**
     * Track version usage statistics
     */
    private trackVersionUsage(version: string, request: Request): void {
        let stats = this.versionUsageStats.get(version);

        if (!stats) {
            stats = {
                requestCount: 0,
                lastUsed: now(),
                uniqueClients: new Set(),
            };
            this.versionUsageStats.set(version, stats);
        }

        stats.requestCount++;
        stats.lastUsed = now();

        // Track unique clients (by User-Agent + IP)
        const clientId = this.generateClientId(request);
        stats.uniqueClients.add(clientId);

        // Log version usage for monitoring
        intelligentLogger.debug("API version used", {
            version,
            clientId,
            totalRequests: stats.requestCount,
            uniqueClients: stats.uniqueClients.size,
        });
    }

    /**
     * Generate unique client identifier
     */
    private generateClientId(request: Request): string {
        const userAgent = (request.headers.get("User-Agent") || "unknown").toString();
        const clientIP = (request.headers.get("X-Forwarded-For") || request.headers.get("X-Real-IP") || "unknown").toString();
        return `${clientIP}:${userAgent.slice(0, 50)}`;
    }

    /**
     * Normalize request for internal processing
     */
    private normalizeRequest(request: Request, version: string): Request {
        // For v0.9, convert legacy field names to current format
        if (version === "0.9") {
            return this.migrateLegacyRequest(request);
        }

        // For other versions, return as-is
        return request;
    }

    /**
     * Migrate legacy v0.9 requests to current format
     */
    private migrateLegacyRequest(request: Request): Request {
        // This would contain actual field mappings
        // For now, return the original request
        return request;
    }

    /**
     * Transform response based on requested version
     */
    private transformResponse(response: Response, version: string): Response {
        // For v0.9, convert current format to legacy format
        if (version === "0.9") {
            return this.transformToLegacyResponse(response);
        }

        // For other versions, return as-is
        return response;
    }

    /**
     * Transform response to legacy v0.9 format
     */
    private transformToLegacyResponse(response: Response): Response {
        // This would contain actual field mappings
        // For now, return the original response
        return response;
    }

    /**
     * Generate deprecation warnings for deprecated versions
     */
    private generateDeprecationWarnings(versionInfo: APIVersion): string[] | undefined {
        if (versionInfo.status !== "deprecated") {
            return undefined;
        }

        const warnings = [];

        if (versionInfo.sunsetDate) {
            const daysUntilSunset = Math.ceil((versionInfo.sunsetDate - now()) / (24 * 60 * 60 * 1000));
            warnings.push(`API version ${versionInfo.version} will be sunset in ${daysUntilSunset} days`);
        }

        if (versionInfo.migrationGuide) {
            warnings.push(`Migration guide available: ${versionInfo.migrationGuide}`);
        }

        if (versionInfo.breakingChanges) {
            warnings.push(`Breaking changes: ${versionInfo.breakingChanges.join(", ")}`);
        }

        return warnings;
    }

    /**
     * Generate deprecation headers
     */
    private generateDeprecationHeaders(versionInfo: APIVersion): Record<string, string> | undefined {
        if (versionInfo.status !== "deprecated") {
            return undefined;
        }

        const headers: Record<string, string> = {
            "Deprecation": "true",
            "X-API-Deprecation-Version": versionInfo.version,
        };

        if (versionInfo.sunsetDate) {
            headers["Sunset"] = new Date(versionInfo.sunsetDate).toUTCString();
        }

        if (versionInfo.migrationGuide) {
            headers["X-API-Migration-Guide"] = versionInfo.migrationGuide;
        }

        return headers;
    }

    /**
     * Generate migration hints for deprecated versions
     */
    private generateMigrationHints(versionInfo: APIVersion): string[] | undefined {
        if (versionInfo.status !== "deprecated" || !versionInfo.breakingChanges) {
            return undefined;
        }

        return versionInfo.breakingChanges.map(change =>
            `Migration needed: ${change}`
        );
    }

    /**
     * Detect breaking changes between versions
     */
    detectBreakingChanges(oldSchema: any, newSchema: any, version: string): BreakingChange[] {
        const changes: BreakingChange[] = [];

        // This would contain actual schema comparison logic
        // For now, return empty array

        // Example breaking change detection:
        if (oldSchema.properties && newSchema.properties) {
            for (const [fieldName, oldField] of Object.entries(oldSchema.properties)) {
                const newField = newSchema.properties[fieldName];

                if (!newField) {
                    changes.push({
                        version,
                        change: `Field '${fieldName}' removed`,
                        impact: "high",
                        migrationPath: `Update client code to remove references to '${fieldName}'`,
                        detectedAt: now(),
                    });
                }
            }
        }

        // Store detected breaking changes
        this.breakingChanges.push(...changes);

        return changes;
    }

    /**
     * Get version usage statistics
     */
    getVersionStats(): Array<{
        version: string;
        status: string;
        requestCount: number;
        uniqueClients: number;
        lastUsed: number;
        daysUntilSunset?: number;
    }> {
        const stats = [];

        for (const [version, versionInfo] of this.supportedVersions.entries()) {
            const usage = this.versionUsageStats.get(version);

            stats.push({
                version,
                status: versionInfo.status,
                requestCount: usage?.requestCount || 0,
                uniqueClients: usage?.uniqueClients.size || 0,
                lastUsed: usage?.lastUsed || 0,
                ...(versionInfo.sunsetDate && {
                    daysUntilSunset: Math.ceil((versionInfo.sunsetDate - now()) / (24 * 60 * 60 * 1000)),
                }),
            });
        }

        return stats;
    }

    /**
     * Add new API version
     */
    addVersion(versionInfo: APIVersion): void {
        this.supportedVersions.set(versionInfo.version, versionInfo);

        intelligentLogger.info("New API version added", {
            version: versionInfo.version,
            status: versionInfo.status,
            migrationGuide: versionInfo.migrationGuide,
        });
    }

    /**
     * Deprecate an API version
     */
    deprecateVersion(version: string, sunsetDate: number, migrationGuide?: string): void {
        const versionInfo = this.supportedVersions.get(version);

        if (!versionInfo) {
            throw new Error(`Version ${version} not found`);
        }

        const updatedVersion: APIVersion = {
            ...versionInfo,
            status: "deprecated",
            deprecatedSince: now(),
            sunsetDate,
            migrationGuide,
        };

        this.supportedVersions.set(version, updatedVersion);

        intelligentLogger.warn("API version deprecated", {
            version,
            sunsetDate: new Date(sunsetDate).toISOString(),
            migrationGuide,
            daysUntilSunset: Math.ceil((sunsetDate - now()) / (24 * 60 * 60 * 1000)),
        });
    }

    /**
     * Sunset an API version
     */
    sunsetVersion(version: string): void {
        const versionInfo = this.supportedVersions.get(version);

        if (!versionInfo) {
            throw new Error(`Version ${version} not found`);
        }

        const updatedVersion: APIVersion = {
            ...versionInfo,
            status: "sunset",
        };

        this.supportedVersions.set(version, updatedVersion);

        intelligentLogger.error("API version sunset", {
            version,
            lastUsageStats: this.versionUsageStats.get(version),
        });
    }

    /**
     * Get migration recommendations for clients
     */
    getMigrationRecommendations(): Array<{
        fromVersion: string;
        toVersion: string;
        urgency: "low" | "medium" | "high";
        migrationSteps: string[];
        estimatedEffort: string;
    }> {
        const recommendations = [];

        for (const [version, versionInfo] of this.supportedVersions.entries()) {
            if (versionInfo.status === "deprecated") {
                const usage = this.versionUsageStats.get(version);

                if (usage && usage.requestCount > 0) {
                    const daysUntilSunset = versionInfo.sunsetDate
                        ? Math.ceil((versionInfo.sunsetDate - now()) / (24 * 60 * 60 * 1000))
                        : 365;

                    let urgency: "low" | "medium" | "high" = "low";
                    if (daysUntilSunset < 30) urgency = "high";
                    else if (daysUntilSunset < 60) urgency = "medium";

                    recommendations.push({
                        fromVersion: version,
                        toVersion: "1.0", // Latest stable
                        urgency,
                        migrationSteps: versionInfo.breakingChanges || [],
                        estimatedEffort: this.estimateMigrationEffort(versionInfo.breakingChanges?.length || 0),
                    });
                }
            }
        }

        return recommendations;
    }

    /**
     * Estimate migration effort based on number of breaking changes
     */
    private estimateMigrationEffort(breakingChangesCount: number): string {
        if (breakingChangesCount === 0) return "Low (0-2 hours)";
        if (breakingChangesCount <= 3) return "Medium (4-8 hours)";
        if (breakingChangesCount <= 6) return "High (1-2 days)";
        return "Very High (3+ days)";
    }

    /**
     * Check if a version is supported
     */
    isVersionSupported(version: string): boolean {
        const versionInfo = this.supportedVersions.get(version);
        return versionInfo?.status !== "sunset";
    }

    /**
     * Get supported versions list
     */
    getSupportedVersions(): string[] {
        return Array.from(this.supportedVersions.entries())
            .filter(([, info]) => info.status !== "sunset")
            .map(([version]) => version);
    }

    /**
     * Get version information
     */
    getVersionInfo(version: string): APIVersion | null {
        return this.supportedVersions.get(version) || null;
    }

    /**
     * Generate version compatibility report
     */
    generateCompatibilityReport(): {
        summary: {
            totalVersions: number;
            activeVersions: number;
            deprecatedVersions: number;
            sunsetVersions: number;
        };
        versionDetails: Array<{
            version: string;
            status: string;
            usage: {
                requestCount: number;
                uniqueClients: number;
                lastUsed: string;
            };
            deprecation?: {
                daysUntilSunset: number;
                migrationGuide?: string;
            };
        }>;
        migrationRecommendations: ReturnType<APIVersionManager['getMigrationRecommendations']>;
    } {
        const versions = Array.from(this.supportedVersions.entries());

        const summary = {
            totalVersions: versions.length,
            activeVersions: versions.filter(([, info]) => info.status === "active").length,
            deprecatedVersions: versions.filter(([, info]) => info.status === "deprecated").length,
            sunsetVersions: versions.filter(([, info]) => info.status === "sunset").length,
        };

        const versionDetails = versions.map(([version, info]) => {
            const usage = this.versionUsageStats.get(version);

            return {
                version,
                status: info.status,
                usage: {
                    requestCount: usage?.requestCount || 0,
                    uniqueClients: usage?.uniqueClients.size || 0,
                    lastUsed: usage?.lastUsed ? new Date(usage.lastUsed).toISOString() : "Never",
                },
                ...(info.status === "deprecated" && info.sunsetDate && {
                    deprecation: {
                        daysUntilSunset: Math.ceil((info.sunsetDate - now()) / (24 * 60 * 60 * 1000)),
                        migrationGuide: info.migrationGuide,
                    },
                }),
            };
        });

        const migrationRecommendations = this.getMigrationRecommendations();
        return {
            summary,
            versionDetails,
            migrationRecommendations,
        };
    }
}

export class APIVersionError extends Error {
    constructor(
        public code: string,
        public details: Record<string, unknown>
    ) {
        super(`API Version Error: ${code}`);
        this.name = "APIVersionError";
    }
}

// Export singleton instance
export const apiVersionManager = new APIVersionManager();
