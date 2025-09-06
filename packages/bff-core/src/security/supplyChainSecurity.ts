/**
 * Supply Chain Security and Runtime Hardening
 * Protects against compromised dependencies and unsafe runtime configurations
 */

import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

// Network-capable packages that require special review
const NETWORK_CAPABLE_PACKAGES = new Set([
  "axios",
  "node-fetch",
  "got",
  "request",
  "superagent",
  "ws",
  "socket.io",
  "socket.io-client",
  "redis",
  "mongodb",
  "mysql2",
  "pg",
  "nodemailer",
  "sendgrid",
  "@aws-sdk",
  "aws-sdk",
  "stripe",
  "paypal",
]);

// Required Node.js security flags
const REQUIRED_NODE_FLAGS = new Map([
  ["--disable-proto", "delete"], // Disable __proto__ for security
  ["--max-old-space-size", "4096"], // Limit heap size
  ["--max-semi-space-size", "128"], // Limit young generation
  ["--max-http-header-size", "8192"], // Limit header size
  ["--experimental-policy", undefined], // Optional: enable policy
]);

export class SupplyChainSecurity {
  private static allowedPackages: Set<string> | null = null;

  /**
   * Verify lockfile integrity and detect drift
   */
  static async verifyLockfileIntegrity(
    projectRoot: string
  ): Promise<LockfileVerificationResult> {
    const lockfilePath = resolve(projectRoot, "pnpm-lock.yaml");
    const packageJsonPath = resolve(projectRoot, "package.json");

    if (!existsSync(lockfilePath) || !existsSync(packageJsonPath)) {
      return {
        valid: false,
        error: "MISSING_LOCKFILE_OR_PACKAGE_JSON",
        details: {
          lockfileExists: existsSync(lockfilePath),
          packageJsonExists: existsSync(packageJsonPath),
        },
      };
    }

    try {
      const lockfileContent = readFileSync(lockfilePath, "utf-8");
      const packageJsonContent = readFileSync(packageJsonPath, "utf-8");

      // Calculate lockfile hash
      const lockfileHash = createHash("sha256")
        .update(lockfileContent)
        .digest("hex");

      // Parse package.json to get dependency versions
      const packageJson = JSON.parse(packageJsonContent);
      const allDeps = {
        ...(packageJson.dependencies || {}),
        ...(packageJson.devDependencies || {}),
        ...(packageJson.peerDependencies || {}),
      };

      // Verify critical dependencies haven't changed
      const criticalDeps = this.extractCriticalDependencies(lockfileContent);
      const suspiciousChanges = this.detectSuspiciousChanges(
        criticalDeps,
        allDeps
      );

      return {
        valid: suspiciousChanges.length === 0,
        lockfileHash,
        criticalDependencies: criticalDeps,
        suspiciousChanges,
        packageCount: Object.keys(allDeps).length,
      };
    } catch (error) {
      return {
        valid: false,
        error: "LOCKFILE_PARSE_ERROR",
        details: {
          error: error instanceof Error ? error.message : "Unknown error",
        },
      };
    }
  }

  /**
   * Audit dependencies for security issues
   */
  static async auditDependencies(
    projectRoot: string
  ): Promise<DependencyAuditResult> {
    const lockfilePath = resolve(projectRoot, "pnpm-lock.yaml");

    if (!existsSync(lockfilePath)) {
      return {
        passed: false,
        error: "LOCKFILE_NOT_FOUND",
      };
    }

    const lockfileContent = readFileSync(lockfilePath, "utf-8");
    const dependencies = this.parseDependencies(lockfileContent);

    const issues: DependencyIssue[] = [];

    // Check for network-capable packages
    for (const dep of dependencies) {
      if (this.isNetworkCapable(dep.name)) {
        issues.push({
          type: "NETWORK_CAPABLE_PACKAGE",
          package: dep.name,
          version: dep.version,
          severity: "medium",
          description: `Package ${dep.name} has network capabilities and requires security review`,
        });
      }

      // Check for known vulnerable versions
      const vulnerability = await this.checkVulnerability(
        dep.name,
        dep.version
      );
      if (vulnerability) {
        issues.push({
          type: "KNOWN_VULNERABILITY",
          package: dep.name,
          version: dep.version,
          severity: vulnerability.severity,
          description: vulnerability.description,
          ...(vulnerability.cve ? { cve: vulnerability.cve } : {}),
        } as DependencyIssue);
      }
    }

    // Check against allow-list if configured
    if (this.allowedPackages) {
      for (const dep of dependencies) {
        if (!this.allowedPackages.has(dep.name)) {
          issues.push({
            type: "UNAUTHORIZED_PACKAGE",
            package: dep.name,
            version: dep.version,
            severity: "high",
            description: `Package ${dep.name} is not in the approved allow-list`,
          });
        }
      }
    }

    return {
      passed:
        issues.filter((i) => i.severity === "high" || i.severity === "critical")
          .length === 0,
      issues,
      totalPackages: dependencies.length,
      networkCapableCount: dependencies.filter((d) =>
        this.isNetworkCapable(d.name)
      ).length,
    };
  }

  /**
   * Validate Node.js runtime flags for security
   */
  static validateRuntimeFlags(): RuntimeFlagValidationResult {
    const currentFlags = process.execArgv;
    const missingFlags: string[] = [];
    const incorrectFlags: Array<{
      flag: string;
      expected: string;
      actual: string;
    }> = [];

    for (const [flag, expectedValue] of REQUIRED_NODE_FLAGS) {
      const flagPresent = currentFlags.some((f) => f.startsWith(flag));

      if (!flagPresent && expectedValue !== undefined) {
        missingFlags.push(`${flag}=${expectedValue}`);
      } else if (flagPresent && expectedValue !== undefined) {
        const actualFlag = currentFlags.find((f) => f.startsWith(flag));
        const actualValue = actualFlag?.split("=")[1];

        if ((actualValue ?? "") !== expectedValue) {
          incorrectFlags.push({
            flag,
            expected: expectedValue,
            actual: actualValue || "undefined",
          });
        }
      }
    }

    // Check for dangerous flags
    const dangerousFlags = currentFlags.filter(
      (flag) =>
        flag.includes("--allow-natives-syntax") ||
        flag.includes("--expose-gc") ||
        (flag.includes("--inspect") && (process.env as Record<string, string | undefined>)["NODE_ENV"] === "production")
    );

    return {
      secure:
        missingFlags.length === 0 &&
        incorrectFlags.length === 0 &&
        dangerousFlags.length === 0,
      missingFlags,
      incorrectFlags,
      dangerousFlags,
      recommendations: this.generateSecurityRecommendations(
        missingFlags,
        incorrectFlags,
        dangerousFlags
      ),
    };
  }

  /**
   * Set allowed packages list (for strict environments)
   */
  static setAllowedPackages(packages: string[]): void {
    this.allowedPackages = new Set(packages);
  }

  /**
   * Runtime security validation
   */
  static validateRuntimeSecurity(): RuntimeSecurityResult {
    const results: RuntimeSecurityResult = {
      secure: true,
      issues: [],
    };

    // Check Node.js version
    const nodeVersion = process.version;
    const versionParts = nodeVersion.slice(1).split('.');
    const majorVersion = parseInt((versionParts[0] ?? "0"));

    if (majorVersion < 18) {
      results.secure = false;
      results.issues.push({
        type: "OUTDATED_NODE_VERSION",
        severity: "high",
        description: `Node.js version ${nodeVersion} is outdated. Use Node.js 18+ for security updates.`,
      });
    }

    // Check environment variables
    const sensitiveEnvVars = ["NODE_OPTIONS", "UV_THREADPOOL_SIZE"];
    for (const envVar of sensitiveEnvVars) {
      if (process.env[envVar]) {
        results.issues.push({
          type: "SENSITIVE_ENV_VAR",
          severity: "medium",
          description: `Environment variable ${envVar} is set: ${(process.env as Record<string, string | undefined>)[envVar]}`,
        });
      }
    }

    // Check for development tools in production
    if ((process.env as Record<string, string | undefined>)["NODE_ENV"] === "production") {
      const devPackages = ["nodemon", "ts-node", "jest", "vitest"];
      for (const pkg of devPackages) {
        try {
          require.resolve(pkg);
          results.secure = false;
          results.issues.push({
            type: "DEV_PACKAGE_IN_PRODUCTION",
            severity: "high",
            description: `Development package ${pkg} found in production build`,
          });
        } catch {
          // Package not found, which is good for production
        }
      }
    }

    return results;
  }

  private static extractCriticalDependencies(
    lockfileContent: string
  ): CriticalDependency[] {
    // This is a simplified parser - in production, use a proper YAML parser
    const lines = lockfileContent.split("\n");
    const criticalDeps: CriticalDependency[] = [];

    // Look for security-critical packages
    const criticalPackages = [
      "@aibos/bff-core",
      "@aibos/bff-types",
      "hono",
      "typescript",
      "vitest",
      "node-fetch",
    ];

    for (const line of lines) {
      for (const pkg of criticalPackages) {
        if (line.includes(pkg) && line.includes("resolution:")) {
          const match = line.match(/resolution: {[^}]*integrity: ([^,}]+)/);
          if (match && match[1]) {
            criticalDeps.push({
              name: pkg,
              integrity: match[1].replace(/['"]/g, ""),
            });
          }
        }
      }
    }

    return criticalDeps;
  }

  private static detectSuspiciousChanges(
    criticalDeps: CriticalDependency[],
    packageJsonDeps: Record<string, string>
  ): SuspiciousChange[] {
    const changes: SuspiciousChange[] = [];

    // This would typically compare against a known-good baseline
    // For now, just flag any critical deps with unusual integrity hashes

    for (const dep of criticalDeps) {
      if (dep.integrity.length < 40) {
        // Suspiciously short hash
        changes.push({
          package: dep.name,
          type: "SUSPICIOUS_INTEGRITY",
          details: `Integrity hash is unusually short: ${dep.integrity}`,
        });
      }
    }

    return changes;
  }

  private static parseDependencies(
    lockfileContent: string
  ): PackageDependency[] {
    // Simplified dependency extraction
    const lines = lockfileContent.split("\n");
    const deps: PackageDependency[] = [];

    for (const line of lines) {
      const match = line.match(/^\s*([^:]+):\s*(.+)$/);
      if (match && match[1] && match[1].includes("/")) {
        const [name, version] = match[1].split("/");
        if (name && version) {
          deps.push({ name, version });
        }
      }
    }

    return deps;
  }

  private static isNetworkCapable(packageName: string): boolean {
    return (
      NETWORK_CAPABLE_PACKAGES.has(packageName) ||
      packageName.includes("http") ||
      packageName.includes("fetch") ||
      packageName.includes("request") ||
      packageName.includes("socket")
    );
  }

  private static async checkVulnerability(
    packageName: string,
    version: string
  ): Promise<VulnerabilityInfo | null> {
    // In production, this would query a vulnerability database
    // For now, return null (no vulnerabilities found)
    return null;
  }

  private static generateSecurityRecommendations(
    missingFlags: string[],
    incorrectFlags: Array<{ flag: string; expected: string; actual: string }>,
    dangerousFlags: string[]
  ): string[] {
    const recommendations: string[] = [];

    if (missingFlags.length > 0) {
      recommendations.push(
        `Add missing security flags to Node.js startup: ${missingFlags.join(", ")}`
      );
    }

    if (incorrectFlags.length > 0) {
      recommendations.push(
        `Correct flag values: ${incorrectFlags.map((f) => `${f.flag}=${f.expected}`).join(", ")}`
      );
    }

    if (dangerousFlags.length > 0) {
      recommendations.push(
        `Remove dangerous flags in production: ${dangerousFlags.join(", ")}`
      );
    }

    return recommendations;
  }
}

// Type definitions
interface LockfileVerificationResult {
  valid: boolean;
  error?: string;
  details?: Record<string, unknown>;
  lockfileHash?: string;
  criticalDependencies?: CriticalDependency[];
  suspiciousChanges?: SuspiciousChange[];
  packageCount?: number;
}

interface CriticalDependency {
  name: string;
  integrity: string;
}

interface SuspiciousChange {
  package: string;
  type: string;
  details: string;
}

interface DependencyAuditResult {
  passed: boolean;
  error?: string;
  issues?: DependencyIssue[];
  totalPackages?: number;
  networkCapableCount?: number;
}

interface DependencyIssue {
  type: string;
  package: string;
  version: string;
  severity: "low" | "medium" | "high" | "critical";
  description: string;
  cve?: string;
}

interface PackageDependency {
  name: string;
  version: string;
}

interface VulnerabilityInfo {
  severity: "low" | "medium" | "high" | "critical";
  description: string;
  cve?: string;
}

interface RuntimeFlagValidationResult {
  secure: boolean;
  missingFlags: string[];
  incorrectFlags: Array<{ flag: string; expected: string; actual: string }>;
  dangerousFlags: string[];
  recommendations: string[];
}

interface RuntimeSecurityResult {
  secure: boolean;
  issues: Array<{
    type: string;
    severity: "low" | "medium" | "high" | "critical";
    description: string;
  }>;
}
