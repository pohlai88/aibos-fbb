/**
 * Intelligent Logging System with Surge Detection and Secret Pattern Detection
 * Provides adaptive log sampling, PII redaction, and comprehensive security scanning
 */

import { createHash } from "node:crypto";
import { now } from "../utils/monotonicTime.js";

// Secret detection patterns
const SECRET_PATTERNS = new Map([
  ["openai_api_key", /sk-[a-zA-Z0-9]{48}/g],
  ["slack_token", /xoxb-[a-zA-Z0-9-]+/g],
  ["github_token", /ghp_[a-zA-Z0-9]{36}/g],
  ["jwt_token", /eyJ[a-zA-Z0-9_-]+\.eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g],
  ["aws_access_key", /AKIA[0-9A-Z]{16}/g],
  ["credit_card", /\b(?:\d{4}[-\s]?){3}\d{4}\b/g],
  ["email_sensitive", /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g],
  ["bearer_token", /Bearer\s+[a-zA-Z0-9_-]+/gi],
  ["api_key_header", /(?:api[_-]?key|x[_-]?api[_-]?key)\s*[:=]\s*[a-zA-Z0-9_-]+/gi],
]);

// PII patterns for redaction
const PII_PATTERNS = new Map([
  ["ssn", /\b\d{3}-?\d{2}-?\d{4}\b/g],
  ["phone", /\b\d{3}[-.]?\d{3}[-.]?\d{4}\b/g],
  ["ip_address", /\b(?:\d{1,3}\.){3}\d{1,3}\b/g],
  ["user_id", /user[_-]?id[:\s=]+[a-zA-Z0-9-]+/gi],
]);

interface LogContext {
  requestId?: string;
  tenantId?: string;
  userId?: string;
  clientIp?: string;
  userAgent?: string;
  timestamp?: number;
  traceId?: string;
  spanId?: string;
  [key: string]: unknown;
}

interface LogEntry {
  level: LogLevel;
  message: string;
  context: LogContext;
  error?: Error;
  metadata?: Record<string, unknown>;
  timestamp: number;
  sampled: boolean;
  secrets?: SecretDetection[];
  piiRedacted?: boolean;
}

interface SecretDetection {
  type: string;
  pattern: string;
  position: number;
  redactedValue: string;
  severity: "high" | "medium" | "low";
}

interface SurgeMetrics {
  requestsPerSecond: number;
  errorRate: number;
  lastUpdated: number;
  windowStart: number;
  totalRequests: number;
  totalErrors: number;
}

type LogLevel = "debug" | "info" | "warn" | "error" | "fatal";

export class IntelligentLogger {
  private surgeMetrics: SurgeMetrics = {
    requestsPerSecond: 0,
    errorRate: 0,
    lastUpdated: now(),
    windowStart: now(),
    totalRequests: 0,
    totalErrors: 0,
  };

  private samplingRates = {
    normal: { success: 0.1, error: 1.0 }, // 10% success, 100% error
    highLoad: { success: 0.01, error: 1.0 }, // 1% success, 100% error
    surge: { success: 0.001, error: 1.0 }, // 0.1% success, 100% error
  };

  private readonly WINDOW_SIZE_MS = 60000; // 1 minute window
  private readonly HIGH_LOAD_THRESHOLD = 1000; // RPS
  private readonly SURGE_THRESHOLD = 5000; // RPS
  private readonly secretAlerts = new Set<string>();

  /**
   * Log a message with intelligent sampling and security scanning
   */
  log(level: LogLevel, message: string, context: LogContext = {}, error?: Error, metadata?: Record<string, unknown>): void {
    const timestamp = now();

    // Update surge metrics
    this.updateSurgeMetrics(level === "error" || level === "fatal");

    // Determine if this log should be sampled
    const shouldSample = this.shouldSample(level);

    if (!shouldSample && level !== "error" && level !== "fatal") {
      return; // Skip non-error logs that aren't sampled
    }

    // Scan for secrets and PII
    const { cleanMessage, secrets, piiRedacted } = this.scanAndRedact(message, context, metadata);

    // Alert on secret detection
    if (secrets.length > 0) {
      this.alertSecretDetection(secrets, context);
    }

    const sanitizedMetadata = this.sanitizeMetadata(metadata);

    const logEntry: LogEntry = {
      level,
      message: cleanMessage,
      context: this.sanitizeContext(context),
      timestamp,
      sampled: shouldSample,
      ...(error && { error }),
      ...(sanitizedMetadata && { metadata: sanitizedMetadata }),
      ...(secrets.length > 0 && { secrets }),
      ...(piiRedacted && { piiRedacted }),
    };

    // Output the log entry
    this.outputLog(logEntry);
  }

  /**
   * Convenience methods for different log levels
   */
  debug(message: string, context?: LogContext, metadata?: Record<string, unknown>): void {
    this.log("debug", message, context, undefined, metadata);
  }

  info(message: string, context?: LogContext, metadata?: Record<string, unknown>): void {
    this.log("info", message, context, undefined, metadata);
  }

  warn(message: string, context?: LogContext, metadata?: Record<string, unknown>): void {
    this.log("warn", message, context, undefined, metadata);
  }

  error(message: string, context?: LogContext, error?: Error, metadata?: Record<string, unknown>): void {
    this.log("error", message, context, error, metadata);
  }

  fatal(message: string, context?: LogContext, error?: Error, metadata?: Record<string, unknown>): void {
    this.log("fatal", message, context, error, metadata);
  }

  /**
   * Update surge detection metrics
   */
  private updateSurgeMetrics(isError: boolean): void {
    const currentTime = now();
    const windowElapsed = currentTime - this.surgeMetrics.windowStart;

    // Reset window if it's been more than the window size
    if (windowElapsed >= this.WINDOW_SIZE_MS) {
      this.surgeMetrics = {
        requestsPerSecond: this.surgeMetrics.totalRequests / (windowElapsed / 1000),
        errorRate: this.surgeMetrics.totalRequests > 0 ? this.surgeMetrics.totalErrors / this.surgeMetrics.totalRequests : 0,
        lastUpdated: currentTime,
        windowStart: currentTime,
        totalRequests: 1,
        totalErrors: isError ? 1 : 0,
      };
    } else {
      this.surgeMetrics.totalRequests++;
      if (isError) {
        this.surgeMetrics.totalErrors++;
      }
      this.surgeMetrics.requestsPerSecond = this.surgeMetrics.totalRequests / (windowElapsed / 1000);
      this.surgeMetrics.errorRate = this.surgeMetrics.totalRequests > 0 ? this.surgeMetrics.totalErrors / this.surgeMetrics.totalRequests : 0;
      this.surgeMetrics.lastUpdated = currentTime;
    }
  }

  /**
   * Determine if a log entry should be sampled based on current load
   */
  private shouldSample(level: LogLevel): boolean {
    // Always log errors and fatal messages
    if (level === "error" || level === "fatal") {
      return true;
    }

    const rps = this.surgeMetrics.requestsPerSecond;
    let samplingRate: number;

    if (rps >= this.SURGE_THRESHOLD) {
      samplingRate = this.samplingRates.surge.success;
    } else if (rps >= this.HIGH_LOAD_THRESHOLD) {
      samplingRate = this.samplingRates.highLoad.success;
    } else {
      samplingRate = this.samplingRates.normal.success;
    }

    return Math.random() < samplingRate;
  }

  /**
   * Scan message and metadata for secrets and PII, return cleaned versions
   */
  private scanAndRedact(message: string, context: LogContext, metadata?: Record<string, unknown>): {
    cleanMessage: string;
    secrets: SecretDetection[];
    piiRedacted: boolean;
  } {
    const secrets: SecretDetection[] = [];
    let cleanMessage = message;
    let piiRedacted = false;

    // Scan for secrets in message
    for (const [secretType, pattern] of SECRET_PATTERNS) {
      const matches = Array.from(message.matchAll(pattern));
      for (const match of matches) {
        if (match.index !== undefined) {
          const redactedValue = this.generateRedactedValue(match[0]);
          secrets.push({
            type: secretType,
            pattern: pattern.source,
            position: match.index,
            redactedValue,
            severity: this.getSecretSeverity(secretType),
          });
          cleanMessage = cleanMessage.replace(match[0], redactedValue);
        }
      }
    }

    // Scan for PII in message
    for (const [piiType, pattern] of PII_PATTERNS) {
      if (pattern.test(message)) {
        cleanMessage = cleanMessage.replace(pattern, (match) => {
          piiRedacted = true;
          return this.generateRedactedValue(match);
        });
      }
    }

    // Scan metadata for secrets and PII
    if (metadata) {
      const metadataString = JSON.stringify(metadata);
      for (const [secretType, pattern] of SECRET_PATTERNS) {
        const matches = Array.from(metadataString.matchAll(pattern));
        for (const match of matches) {
          if (match.index !== undefined) {
            secrets.push({
              type: secretType,
              pattern: pattern.source,
              position: match.index,
              redactedValue: this.generateRedactedValue(match[0]),
              severity: this.getSecretSeverity(secretType),
            });
          }
        }
      }
    }

    return { cleanMessage, secrets, piiRedacted };
  }

  /**
   * Generate a consistent redacted value for sensitive data
   */
  private generateRedactedValue(originalValue: string): string {
    const hash = createHash("sha256").update(originalValue).digest("hex").slice(0, 8);
    return `[REDACTED_${hash}]`;
  }

  /**
   * Get severity level for different secret types
   */
  private getSecretSeverity(secretType: string): "high" | "medium" | "low" {
    const highSeverity = ["openai_api_key", "aws_access_key", "jwt_token"];
    const mediumSeverity = ["github_token", "slack_token", "bearer_token"];

    if (highSeverity.includes(secretType)) return "high";
    if (mediumSeverity.includes(secretType)) return "medium";
    return "low";
  }

  /**
   * Alert on secret detection (rate-limited to prevent spam)
   */
  private alertSecretDetection(secrets: SecretDetection[], context: LogContext): void {
    for (const secret of secrets) {
      const alertKey = `${secret.type}_${secret.redactedValue}`;

      if (!this.secretAlerts.has(alertKey)) {
        this.secretAlerts.add(alertKey);

        // Log security alert
        console.error("🚨 SECRET DETECTED IN LOGS", {
          type: secret.type,
          severity: secret.severity,
          redactedValue: secret.redactedValue,
          context: {
            requestId: context.requestId,
            tenantId: context.tenantId,
            timestamp: now(),
          },
          action: "IMMEDIATE_REVIEW_REQUIRED",
        });

        // Clear alert after 1 hour to allow re-alerting
        setTimeout(() => {
          this.secretAlerts.delete(alertKey);
        }, 3600000);
      }
    }
  }

  /**
   * Sanitize log context to remove sensitive information
   */
  private sanitizeContext(context: LogContext): LogContext {
    const sanitized = { ...context };

    // Hash high-entropy values to reduce cardinality
    if (sanitized.userId) {
      sanitized.userId = this.hashValue(sanitized.userId);
    }

    if (sanitized.clientIp) {
      // Mask last octet of IP for privacy
      sanitized.clientIp = sanitized.clientIp.replace(/\.\d+$/, ".xxx");
    }

    return sanitized;
  }

  /**
   * Sanitize metadata to remove sensitive information
   */
  private sanitizeMetadata(metadata?: Record<string, unknown>): Record<string, unknown> | undefined {
    if (!metadata) return undefined;

    const sanitized: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(metadata)) {
      // Skip potentially sensitive keys
      if (this.isSensitiveKey(key)) {
        sanitized[key] = "[REDACTED]";
      } else if (typeof value === "string" && value.length > 1000) {
        // Truncate very long strings
        sanitized[key] = value.slice(0, 1000) + "...[TRUNCATED]";
      } else {
        sanitized[key] = value;
      }
    }

    return sanitized;
  }

  /**
   * Check if a key name suggests sensitive content
   */
  private isSensitiveKey(key: string): boolean {
    const sensitiveKeys = [
      "password", "token", "secret", "key", "auth", "credential",
      "ssn", "social", "credit", "card", "account", "pin"
    ];

    const lowerKey = key.toLowerCase();
    return sensitiveKeys.some(sensitive => lowerKey.includes(sensitive));
  }

  /**
   * Hash a value for consistent anonymization
   */
  private hashValue(value: string): string {
    return createHash("sha256").update(value).digest("hex").slice(0, 12);
  }

  /**
   * Output the log entry (can be overridden for different output formats)
   */
  private outputLog(entry: LogEntry): void {
    const logOutput = {
      timestamp: new Date(entry.timestamp).toISOString(),
      level: entry.level.toUpperCase(),
      message: entry.message,
      context: entry.context,
      ...(entry.error && {
        error: {
          name: entry.error.name,
          message: entry.error.message,
          stack: entry.error.stack,
        },
      }),
      ...(entry.metadata && { metadata: entry.metadata }),
      ...(entry.secrets && { secretsDetected: entry.secrets.length }),
      ...(entry.piiRedacted && { piiRedacted: true }),
      sampled: entry.sampled,
      surgeMetrics: {
        rps: Math.round(this.surgeMetrics.requestsPerSecond * 100) / 100,
        errorRate: Math.round(this.surgeMetrics.errorRate * 10000) / 100, // Percentage with 2 decimals
      },
    };

    // Use structured JSON logging
    console.log(JSON.stringify(logOutput));
  }

  /**
   * Get current surge metrics for monitoring
   */
  getSurgeMetrics(): SurgeMetrics {
    return { ...this.surgeMetrics };
  }

  /**
   * Get current sampling configuration
   */
  getSamplingConfig(): typeof this.samplingRates {
    return { ...this.samplingRates };
  }

  /**
   * Update sampling rates (for dynamic configuration)
   */
  updateSamplingRates(newRates: Partial<typeof this.samplingRates>): void {
    this.samplingRates = { ...this.samplingRates, ...newRates };
  }
}

// Export singleton instance
export const intelligentLogger = new IntelligentLogger();

// Convenience exports
export const logDebug = intelligentLogger.debug.bind(intelligentLogger);
export const logInfo = intelligentLogger.info.bind(intelligentLogger);
export const logWarn = intelligentLogger.warn.bind(intelligentLogger);
export const logError = intelligentLogger.error.bind(intelligentLogger);
export const logFatal = intelligentLogger.fatal.bind(intelligentLogger);
