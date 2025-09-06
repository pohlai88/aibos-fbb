/**
 * Graceful shutdown handler for standalone server
 * Handles SIGTERM/SIGINT with proper connection draining
 */

import type { Server } from 'node:http';

export interface GracefulShutdownOptions {
    /**
     * Grace period in milliseconds before force shutdown
     */
    gracePeriodMs?: number;

    /**
     * Timeout for existing connections to finish
     */
    connectionTimeoutMs?: number;

    /**
     * Custom cleanup functions to run during shutdown
     */
    cleanupFunctions?: Array<() => Promise<void> | void>;

    /**
     * Logger function for shutdown events
     */
    logger?: (message: string, data?: any) => void;
}

export class GracefulShutdownManager {
    private server: Server | null = null;
    private draining = false;
    private connections = new Set<any>();
    private options: Required<GracefulShutdownOptions>;

    constructor(options: GracefulShutdownOptions = {}) {
        this.options = {
            gracePeriodMs: 15000, // 15 seconds
            connectionTimeoutMs: 10000, // 10 seconds
            cleanupFunctions: [],
            logger: console.log,
            ...options
        };

        // Setup signal handlers
        this.setupSignalHandlers();
    }

    /**
     * Register the HTTP server for graceful shutdown
     */
    registerServer(server: Server): void {
        this.server = server;

        // Track connections
        server.on('connection', (connection) => {
            this.connections.add(connection);

            connection.on('close', () => {
                this.connections.delete(connection);
            });
        });

        this.options.logger('Graceful shutdown manager registered');
    }

    /**
     * Add a cleanup function to run during shutdown
     */
    addCleanupFunction(fn: () => Promise<void> | void): void {
        this.options.cleanupFunctions.push(fn);
    }

    /**
     * Setup signal handlers for graceful shutdown
     */
    private setupSignalHandlers(): void {
        const signals: NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];

        signals.forEach(signal => {
            process.on(signal, () => {
                this.options.logger(`Received ${signal}, initiating graceful shutdown`);
                this.shutdown(signal).catch(error => {
                    this.options.logger('Error during shutdown:', error);
                    process.exit(1);
                });
            });
        });

        // Handle uncaught exceptions
        process.on('uncaughtException', (error) => {
            this.options.logger('Uncaught exception:', error);
            this.shutdown('UNCAUGHT_EXCEPTION').finally(() => process.exit(1));
        });

        // Handle unhandled rejections
        process.on('unhandledRejection', (reason, promise) => {
            this.options.logger('Unhandled rejection at: ' + String(promise) + ' reason: ' + String(reason));
            this.shutdown('UNHANDLED_REJECTION').finally(() => process.exit(1));
        });
    }

    /**
     * Perform graceful shutdown
     */
    private async shutdown(signal: string): Promise<void> {
        if (this.draining) {
            this.options.logger('Shutdown already in progress');
            return;
        }

        this.draining = true;
        const startTime = Date.now();

        this.options.logger(`Starting graceful shutdown (signal: ${signal})`, {
            activeConnections: this.connections.size,
            gracePeriodMs: this.options.gracePeriodMs
        });

        // Set up force exit timer
        const forceExitTimer = setTimeout(() => {
            this.options.logger('Grace period exceeded, forcing exit');
            process.exit(1);
        }, this.options.gracePeriodMs);

        forceExitTimer.unref(); // Don't keep process alive just for this timer

        try {
            // 1. Stop accepting new connections
            if (this.server) {
                await this.stopServer();
            }

            // 2. Wait for existing connections to finish
            await this.drainConnections();

            // 3. Run cleanup functions
            await this.runCleanupFunctions();

            const duration = Date.now() - startTime;
            this.options.logger(`Graceful shutdown completed in ${duration}ms`);

            clearTimeout(forceExitTimer);
            process.exit(0);

        } catch (error) {
            this.options.logger('Error during graceful shutdown:', error);
            clearTimeout(forceExitTimer);
            process.exit(1);
        }
    }

    /**
     * Stop the HTTP server from accepting new connections
     */
    private async stopServer(): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            if (!this.server) {
                resolve();
                return;
            }

            this.server.close((error) => {
                if (error) {
                    this.options.logger('Error closing server:', error);
                    reject(error);
                } else {
                    this.options.logger('Server stopped accepting new connections');
                    resolve();
                }
            });
        });
    }

    /**
     * Wait for existing connections to finish or timeout
     */
    private async drainConnections(): Promise<void> {
        if (this.connections.size === 0) {
            this.options.logger('No active connections to drain');
            return;
        }

        this.options.logger(`Draining ${this.connections.size} active connections`);

        // Wait for connections to close naturally
        const startTime = Date.now();
        const checkInterval = 100; // Check every 100ms

        while (this.connections.size > 0) {
            const elapsed = Date.now() - startTime;

            if (elapsed >= this.options.connectionTimeoutMs) {
                this.options.logger(
                    `Connection timeout reached, forcibly closing ${this.connections.size} connections`
                );

                // Force close remaining connections
                for (const connection of this.connections) {
                    try {
                        connection.destroy();
                    } catch (error) {
                        this.options.logger('Error destroying connection:', error);
                    }
                }
                break;
            }

            // Wait before checking again
            await new Promise(resolve => setTimeout(resolve, checkInterval));
        }

        this.options.logger('Connection draining completed');
    }

    /**
     * Run all registered cleanup functions
     */
    private async runCleanupFunctions(): Promise<void> {
        if (this.options.cleanupFunctions.length === 0) {
            return;
        }

        this.options.logger(`Running ${this.options.cleanupFunctions.length} cleanup functions`);

        const cleanupPromises = this.options.cleanupFunctions.map(async (fn, index) => {
            try {
                await fn();
                this.options.logger(`Cleanup function ${index + 1} completed`);
            } catch (error) {
                this.options.logger(`Cleanup function ${index + 1} failed:`, error);
                throw error;
            }
        });

        await Promise.all(cleanupPromises);
        this.options.logger('All cleanup functions completed');
    }

    /**
     * Check if shutdown is in progress
     */
    isShuttingDown(): boolean {
        return this.draining;
    }

    /**
     * Get current connection count
     */
    getConnectionCount(): number {
        return this.connections.size;
    }
}

/**
 * Create and configure graceful shutdown manager
 */
export function createGracefulShutdown(options?: GracefulShutdownOptions): GracefulShutdownManager {
    return new GracefulShutdownManager(options);
}

/**
 * Simple helper for basic graceful shutdown setup
 */
export function setupGracefulShutdown(
    server: Server,
    cleanupFunctions: Array<() => Promise<void> | void> = []
): GracefulShutdownManager {
    const shutdownManager = createGracefulShutdown({
        cleanupFunctions,
        logger: (message, data) => {
            const timestamp = new Date().toISOString();
            if (data) {
                console.log(`[${timestamp}] ${message}`, data);
            } else {
                console.log(`[${timestamp}] ${message}`);
            }
        }
    });

    shutdownManager.registerServer(server);
    return shutdownManager;
}
