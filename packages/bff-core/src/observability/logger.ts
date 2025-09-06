/**
 * Structured Logging for AI-BOS BFF
 * Production-ready logging with request tracing and metrics
 */

import { safeLog } from './redact';
import { now } from '../utils/monotonicTime.js';

export interface LogContext {
    requestId?: string;
    userId?: string;
    tenantId?: string;
    operation?: string;
    duration?: number;
    statusCode?: number;
    [key: string]: unknown;
}

export interface Logger {
    info(message: string, context?: LogContext): void;
    warn(message: string, context?: LogContext): void;
    error(message: string, context?: LogContext): void;
    debug(message: string, context?: LogContext): void;
}

class ConsoleLogger implements Logger {
    private formatLog(level: string, message: string, context?: LogContext) {
        const timestamp = new Date().toISOString();
        const logEntry = {
            timestamp,
            level,
            message,
            ...(context && { context })
        };
        return JSON.stringify(logEntry);
    }

    info(message: string, context?: LogContext): void {
        console.log(this.formatLog('info', message, context));
    }

    warn(message: string, context?: LogContext): void {
        console.warn(this.formatLog('warn', message, context));
    }

    error(message: string, context?: LogContext): void {
        console.error(this.formatLog('error', message, context));
    }

    debug(message: string, context?: LogContext): void {
        if (process.env['BFF_LOG_LEVEL'] === 'debug') {
            console.debug(this.formatLog('debug', message, context));
        }
    }
}

// Global logger instance
let globalLogger: Logger = new ConsoleLogger();

export function setLogger(logger: Logger): void {
    globalLogger = logger;
}

export function getLogger(): Logger {
    return globalLogger;
}

// Convenience functions with PII redaction
export function logInfo(message: string, context?: LogContext): void {
    globalLogger.info(message, context ? safeLog(context) as LogContext : context);
}

export function logWarn(message: string, context?: LogContext): void {
    globalLogger.warn(message, context ? safeLog(context) as LogContext : context);
}

export function logError(message: string, context?: LogContext): void {
    globalLogger.error(message, context ? safeLog(context) as LogContext : context);
}

export function logDebug(message: string, context?: LogContext): void {
    globalLogger.debug(message, context ? safeLog(context) as LogContext : context);
}

/**
 * Request logging middleware
 */
export function createRequestLogger(requestId: string) {
    return {
        info: (message: string, context?: Omit<LogContext, 'requestId'>) =>
            logInfo(message, { ...context, requestId }),
        warn: (message: string, context?: Omit<LogContext, 'requestId'>) =>
            logWarn(message, { ...context, requestId }),
        error: (message: string, context?: Omit<LogContext, 'requestId'>) =>
            logError(message, { ...context, requestId }),
        debug: (message: string, context?: Omit<LogContext, 'requestId'>) =>
            logDebug(message, { ...context, requestId })
    };
}

/**
 * Performance logging helper
 */
export function logPerformance(
    operation: string,
    startTime: number,
    requestId: string,
    additionalContext?: LogContext
) {
    const duration = Date.now() - startTime;
    const context: LogContext = {
        requestId,
        duration,
        ...additionalContext
    };

    if (operation) {
        context.operation = operation;
    }

    logInfo(`Operation completed`, context);
}

/**
 * Error logging helper with stack traces
 */
export function logErrorWithStack(
    error: Error | unknown,
    requestId: string,
    operation?: string,
    additionalContext?: LogContext
) {
    const context: LogContext = {
        requestId,
        ...additionalContext
    };

    if (operation) {
        context.operation = operation;
    }

    if (error instanceof Error) {
        context['errorName'] = error.name;
        context['errorStack'] = error.stack;
        logError(error.message, context);
    } else {
        logError('Unknown error occurred', {
            ...context,
            errorValue: String(error)
        });
    }
}
