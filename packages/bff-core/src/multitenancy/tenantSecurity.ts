/**
 * Advanced Multi-Tenancy Security and Isolation
 * Prevents cross-tenant data leakage and configuration confusion
 */

import { createHash } from "node:crypto";
import type { BFFConfig } from "@aibos/bff-types";
import { now } from "../utils/monotonicTime.js";

export class TenantSecurityManager {
  private tenantConfigs = new Map<string, TenantConfig>();
  private configReloadInProgress = false;

  /**
   * Resolve tenant with duplicate header protection
   */
  resolveTenant(request: Request): TenantContext {
    // Handle duplicate X-Tenant-ID headers deterministically
    const tenantHeaders = this.getAllTenantHeaders(request);

    if (tenantHeaders.length > 1) {
      // Log security warning for duplicate headers
      console.warn("Multiple X-Tenant-ID headers detected", {
        headers: tenantHeaders,
        clientIp: request.headers.get("x-forwarded-for"),
        userAgent: request.headers.get("user-agent"),
        action: "using_first_header",
      });
    }

    // Use first header value (deterministic behavior)
    const explicitTenantId = tenantHeaders[0];

    if (explicitTenantId) {
      const tenant = this.getTenantById(explicitTenantId);
      if (tenant) {
        return this.createSecureTenantContext(tenant, request);
      }

      // Log failed tenant resolution
      console.warn("Invalid tenant ID provided", {
        tenantId: explicitTenantId,
        clientIp: request.headers.get("x-forwarded-for"),
        action: "falling_back_to_domain",
      });
    }

    // Fall back to domain-based resolution
    return this.resolveTenantByDomain(request);
  }

  private getAllTenantHeaders(request: Request): string[] {
    const headers: string[] = [];

    // Check all possible tenant header variations
    const tenantHeaderNames = ["x-tenant-id", "x-tenant", "tenant-id"];

    for (const headerName of tenantHeaderNames) {
      const value = request.headers.get(headerName);
      if (value) {
        headers.push(this.sanitizeTenantId(value));
      }
    }

    return headers.filter(Boolean);
  }

  private sanitizeTenantId(tenantId: string): string {
    // Sanitize tenant ID to prevent injection attacks
    const sanitized = tenantId
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, "")
      .slice(0, 32);

    if (sanitized !== tenantId) {
      console.warn("Tenant ID sanitized", {
        original: tenantId,
        sanitized,
        action: "sanitization_applied",
      });
    }

    return sanitized;
  }

  private createSecureTenantContext(
    tenant: TenantConfig,
    request: Request
  ): TenantContext {
    return {
      tenantId: tenant.id,
      config: tenant,
      securityContext: {
        requestId: request.headers.get("x-request-id") || "unknown",
        clientIp: request.headers.get("x-forwarded-for") || "unknown",
        userAgent: request.headers.get("user-agent") || "unknown",
        resolvedAt: now(),
      },
    };
  }

  private resolveTenantByDomain(request: Request): TenantContext {
    const url = new URL(request.url);
    const domain = url.hostname;

    // Find tenant by domain
    for (const [tenantId, config] of this.tenantConfigs) {
      if (config.domains?.includes(domain)) {
        return this.createSecureTenantContext(config, request);
      }
    }

    // Default tenant fallback
    const defaultTenant: TenantConfig = {
      id: "default",
      domains: [domain],
      security: {
        allowedResources: new Set(["Customer", "Item", "Sales Order"]),
        allowedMethods: new Set(["GET", "POST", "PUT", "DELETE"]),
        maxQueryParams: 50,
        maxPayloadSize: 1024 * 1024, // 1MB
      },
      integrations: {
        erp: {
          baseUrl: "https://default-erp.example.com",
          apiKey: "default-key",
          apiSecret: "default-secret",
          timeout: 30000,
          retries: 3,
        },
      },
    };

    return this.createSecureTenantContext(defaultTenant, request);
  }

  private getTenantById(tenantId: string): TenantConfig | null {
    return this.tenantConfigs.get(tenantId) || null;
  }

  /**
   * Generate tenant-aware cache key with isolation guarantee
   */
  generateTenantAwareCacheKey(
    tenantId: string,
    baseKey: string,
    additionalContext?: Record<string, unknown>
  ): string {
    const keyComponents = [
      "tenant", // Namespace
      this.sanitizeTenantId(tenantId),
      baseKey,
    ];

    if (additionalContext) {
      const contextHash = createHash("sha256")
        .update(
          JSON.stringify(
            additionalContext,
            Object.keys(additionalContext).sort()
          )
        )
        .digest("hex")
        .slice(0, 8);
      keyComponents.push(contextHash);
    }

    return keyComponents.join(":");
  }

  /**
   * Safe tenant configuration hot-reload
   */
  async reloadTenantConfigs(
    newConfigs: Map<string, TenantConfig>
  ): Promise<void> {
    if (this.configReloadInProgress) {
      throw new Error("TENANT_CONFIG_RELOAD_IN_PROGRESS");
    }

    this.configReloadInProgress = true;

    try {
      // Validate all new configs before applying
      for (const [tenantId, config] of newConfigs) {
        this.validateTenantConfig(tenantId, config);
      }

      // Atomic swap
      const oldConfigs = this.tenantConfigs;
      this.tenantConfigs = newConfigs;

      console.info("Tenant configurations reloaded successfully", {
        oldCount: oldConfigs.size,
        newCount: newConfigs.size,
        action: "config_reloaded",
      });
    } catch (error) {
      console.error("Failed to reload tenant configurations", {
        error: error instanceof Error ? error.message : "Unknown error",
        action: "config_reload_failed",
      });
      throw error;
    } finally {
      this.configReloadInProgress = false;
    }
  }

  private validateTenantConfig(tenantId: string, config: TenantConfig): void {
    if (!tenantId || typeof tenantId !== "string") {
      throw new Error(`Invalid tenant ID: ${tenantId}`);
    }

    if (!config.security?.allowedResources?.size) {
      throw new Error(`Tenant ${tenantId} has no allowed resources`);
    }

    if (!config.integrations?.erp?.baseUrl) {
      throw new Error(`Tenant ${tenantId} missing ERP base URL`);
    }

    // Validate ERP URL is not internal
    const erpUrl = new URL(config.integrations.erp.baseUrl);
    if (erpUrl.hostname === "localhost" || erpUrl.hostname.startsWith("127.")) {
      console.warn(`Tenant ${tenantId} using localhost ERP URL`, {
        url: config.integrations.erp.baseUrl,
        action: "localhost_erp_detected",
      });
    }
  }

  /**
   * Validate tenant access to resource
   */
  validateTenantAccess(
    tenantContext: TenantContext,
    resource: string,
    method: string
  ): boolean {
    const { config } = tenantContext;

    // Check resource access
    if (!config.security.allowedResources.has(resource)) {
      console.warn("Tenant resource access denied", {
        tenantId: tenantContext.tenantId,
        resource,
        action: "resource_access_denied",
      });
      return false;
    }

    // Check method access
    if (!config.security.allowedMethods.has(method)) {
      console.warn("Tenant method access denied", {
        tenantId: tenantContext.tenantId,
        method,
        action: "method_access_denied",
      });
      return false;
    }

    return true;
  }

  /**
   * Get tenant-specific configuration
   */
  getTenantConfig(tenantId: string): TenantConfig | null {
    return this.tenantConfigs.get(tenantId) || null;
  }

  /**
   * Initialize tenant configurations from BFF config
   */
  initializeFromConfig(config: BFFConfig): void {
    // Convert BFF config to tenant configs
    const defaultTenantConfig: TenantConfig = {
      id: "default",
      domains: ["localhost", "127.0.0.1"],
      security: config.security,
      integrations: {
        erp: {
          baseUrl: config.integrations.erp.baseUrl || "https://default-erp.example.com",
          apiKey: config.integrations.erp.apiKey,
          apiSecret: config.integrations.erp.apiSecret,
          timeout: config.integrations.erp.timeout,
          retries: 3, // Default value
        },
      },
    };

    this.tenantConfigs.set("default", defaultTenantConfig);

    console.info("Initialized tenant security manager", {
      tenantCount: this.tenantConfigs.size,
      action: "tenant_security_initialized",
    });
  }
}

interface TenantContext {
  tenantId: string;
  config: TenantConfig;
  securityContext: {
    requestId: string;
    clientIp: string;
    userAgent: string;
    resolvedAt: number;
  };
}

interface TenantConfig {
  id: string;
  domains?: string[];
  security: {
    allowedResources: Set<string>;
    allowedMethods: Set<string>;
    maxQueryParams: number;
    maxPayloadSize: number;
  };
  integrations: {
    erp: {
      baseUrl: string;
      apiKey: string;
      apiSecret: string;
      timeout: number;
      retries: number;
    };
  };
}
