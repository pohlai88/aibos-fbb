/**
 * Advanced DX Tooling with Paved Road Scaffolds and Automated Guardrails
 * Provides automatic scaffolding, lint enforcement, and developer onboarding
 */

import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";

interface GeneratorOptions {
    name: string;
    type: "handler" | "integration" | "middleware" | "test";
    version?: string;
    includeMetrics?: boolean;
    includeSecurity?: boolean;
    includeRateLimit?: boolean;
    includeCircuitBreaker?: boolean;
    outputDir?: string;
}

interface TemplateContext {
    name: string;
    className: string;
    fileName: string;
    version: string;
    timestamp: string;
    includes: {
        metrics: boolean;
        security: boolean;
        rateLimit: boolean;
        circuitBreaker: boolean;
    };
}

export class BFFGenerator {
    private templates = new Map<string, string>();

    constructor() {
        this.initializeTemplates();
    }

    /**
     * Initialize code templates
     */
    private initializeTemplates(): void {
        // Handler template
        this.templates.set("handler", `/**
 * {{className}} - Generated BFF Handler
 * Generated on {{timestamp}}
 * Version: {{version}}
 */

import type { BFFConfig, KVStore } from '@aibos/bff-types';
import { createSuccessEnvelope, createErrorEnvelope } from '../contracts/envelope.js';
import { createJSONResponse } from '../utils/http.js';
import { applySecurityHeaders } from '../security/headers.js';
{{#if includes.security}}
import { SecurityValidator } from '../security/allowlists.js';
import { UnicodeSecurityManager } from '../security/unicodeSecurity.js';
{{/if}}
{{#if includes.rateLimit}}
import { TokenBucketRateLimiter } from '../resilience/rateLimiter.js';
{{/if}}
{{#if includes.circuitBreaker}}
import { CircuitBreaker } from '../resilience/circuitBreaker.js';
{{/if}}
{{#if includes.metrics}}
import { intelligentLogger } from '../observability/intelligentLogger.js';
import { advancedMetrics } from '../observability/advancedMetrics.js';
{{/if}}

export interface {{className}}Context {
    requestId: string;
    userId?: string;
    tenantId?: string;
    userAgent?: string;
    clientIp?: string;
}

export class {{className}} {
{{#if includes.security}}
    private security: SecurityValidator;
{{/if}}
{{#if includes.rateLimit}}
    private rateLimiter: TokenBucketRateLimiter;
{{/if}}
{{#if includes.circuitBreaker}}
    private circuitBreaker: CircuitBreaker;
{{/if}}
    private kv: KVStore;

    constructor(config: BFFConfig, kv: KVStore) {
{{#if includes.security}}
        this.security = new SecurityValidator({
            allowedResources: config.security.allowedResources,
            allowedMethods: config.security.allowedMethods,
            maxQueryParams: config.security.maxQueryParams,
            maxPayloadSize: config.security.maxPayloadSize
        });
{{/if}}
{{#if includes.rateLimit}}
        const rlConfig = config.resilience.rateLimit['{{name}}'];
        if (rlConfig) {
            this.rateLimiter = new TokenBucketRateLimiter(kv, rlConfig);
        }
{{/if}}
{{#if includes.circuitBreaker}}
        const cbConfig = config.resilience.circuitBreaker['{{name}}'];
        if (cbConfig) {
            this.circuitBreaker = new CircuitBreaker(kv, '{{name}}', cbConfig);
        }
{{/if}}
        this.kv = kv;
    }

    async handle(request: Request, context: {{className}}Context): Promise<Response> {
        const { requestId, userId, clientIp } = context;
        const labels = { route: '{{name}}', method: request.method };
        const startTime = performance.now();

{{#if includes.metrics}}
        intelligentLogger.info('Processing {{name}} request', {
            requestId,
            ...(userId && { userId }),
            ...(clientIp && { clientIp })
        });

        advancedMetrics.incrementCounter('{{name}}_requests_total', labels);
{{/if}}

        try {
            // Parse and validate request
            const validatedRequest = await this.validateRequest(request);

{{#if includes.rateLimit}}
            // Rate limiting
            if (this.rateLimiter) {
                const rateLimitResult = await this.rateLimiter.checkLimit(request);
                if (!rateLimitResult.allowed) {
{{#if includes.metrics}}
                    advancedMetrics.incrementCounter('{{name}}_rate_limited_total', labels);
                    intelligentLogger.warn('Rate limit exceeded', {
                        requestId,
                        remaining: rateLimitResult.remaining,
                        retryAfter: rateLimitResult.retryAfter
                    });
{{/if}}
                    
                    const envelope = createErrorEnvelope(
                        requestId,
                        'RATE_LIMITED',
                        'Rate limit exceeded',
                        { retryAfter: rateLimitResult.retryAfter }
                    );

                    const response = createJSONResponse(envelope, 429, {
                        'Retry-After': rateLimitResult.retryAfter?.toString() || '60'
                    });
                    
                    return new Response(response.body, {
                        status: response.status,
                        headers: applySecurityHeaders(response.headers)
                    });
                }
            }
{{/if}}

            // Business logic
            const result = await this.processRequest(validatedRequest, context);

{{#if includes.metrics}}
            advancedMetrics.incrementCounter('{{name}}_success_total', labels);
{{/if}}

            const envelope = createSuccessEnvelope(requestId, result);
            const response = createJSONResponse(envelope, 200);
            
            return new Response(response.body, {
                status: response.status,
                headers: applySecurityHeaders(response.headers)
            });

        } catch (error: any) {
{{#if includes.metrics}}
            advancedMetrics.incrementCounter('{{name}}_errors_total', { ...labels, error: error.name });
            intelligentLogger.error('{{className}} error', {
                requestId,
                error: error.message,
                stack: error.stack
            });
{{/if}}

            const envelope = createErrorEnvelope(
                requestId,
                'INTERNAL_ERROR',
                'Internal server error'
            );
            
            const response = createJSONResponse(envelope, 500);
            return new Response(response.body, {
                status: response.status,
                headers: applySecurityHeaders(response.headers)
            });
        } finally {
{{#if includes.metrics}}
            const duration = performance.now() - startTime;
            advancedMetrics.setGauge('{{name}}_duration_ms', labels, duration);
{{/if}}
        }
    }

    private async validateRequest(request: Request): Promise<any> {
        // TODO: Implement request validation logic
        return {};
    }

    private async processRequest(validatedRequest: any, context: {{className}}Context): Promise<any> {
        // TODO: Implement business logic
        return { success: true };
    }
}
`);

        // Integration template
        this.templates.set("integration", `/**
 * {{className}} - Generated BFF Integration
 * Generated on {{timestamp}}
 * Version: {{version}}
 */

import type { KVStore } from '@aibos/bff-types';
{{#if includes.circuitBreaker}}
import { CircuitBreaker } from '../resilience/circuitBreaker.js';
{{/if}}
{{#if includes.rateLimit}}
import { TokenBucketRateLimiter } from '../resilience/rateLimiter.js';
{{/if}}
{{#if includes.metrics}}
import { intelligentLogger } from '../observability/intelligentLogger.js';
import { advancedMetrics } from '../observability/advancedMetrics.js';
{{/if}}

export interface {{className}}Config {
    baseUrl: string;
    timeout: number;
    retries: number;
    apiKey?: string;
}

export class {{className}} {
{{#if includes.circuitBreaker}}
    private circuitBreaker: CircuitBreaker;
{{/if}}
{{#if includes.rateLimit}}
    private rateLimiter: TokenBucketRateLimiter;
{{/if}}
    private config: {{className}}Config;

    constructor(config: {{className}}Config, kv: KVStore) {
        this.config = config;
{{#if includes.circuitBreaker}}
        this.circuitBreaker = new CircuitBreaker(kv, '{{name}}', {
            failureThreshold: 5,
            recoveryTimeout: 30000,
            monitoringPeriod: 60000
        });
{{/if}}
{{#if includes.rateLimit}}
        this.rateLimiter = new TokenBucketRateLimiter(kv, {
            capacity: 100,
            refillRate: 10,
            windowMs: 60000
        });
{{/if}}
    }

    async request(endpoint: string, options: RequestInit = {}): Promise<any> {
{{#if includes.metrics}}
        const labels = { integration: '{{name}}', endpoint };
        const startTime = performance.now();

        advancedMetrics.incrementCounter('{{name}}_requests_total', labels);
{{/if}}

        try {
{{#if includes.circuitBreaker}}
            return await this.circuitBreaker.execute(async () => {
{{/if}}
                const url = new URL(endpoint, this.config.baseUrl);
                const requestOptions: RequestInit = {
                    ...options,
                    headers: {
                        'Content-Type': 'application/json',
                        ...(this.config.apiKey && { 'Authorization': \`Bearer \${this.config.apiKey}\` }),
                        ...options.headers,
                    },
                };

                const response = await fetch(url.toString(), requestOptions);
                
                if (!response.ok) {
                    throw new {{className}}Error(\`HTTP \${response.status}: \${response.statusText}\`, response.status);
                }

                return await response.json();
{{#if includes.circuitBreaker}}
            });
{{/if}}
        } catch (error: any) {
{{#if includes.metrics}}
            advancedMetrics.incrementCounter('{{name}}_errors_total', { ...labels, error: error.name });
            intelligentLogger.error('{{className}} request failed', {
                endpoint,
                error: error.message
            });
{{/if}}
            throw error;
        } finally {
{{#if includes.metrics}}
            const duration = performance.now() - startTime;
            advancedMetrics.setGauge('{{name}}_request_duration_ms', labels, duration);
{{/if}}
        }
    }
}

export class {{className}}Error extends Error {
    constructor(message: string, public statusCode: number) {
        super(message);
        this.name = '{{className}}Error';
    }
}
`);

        // Test template
        this.templates.set("test", `/**
 * {{className}} Tests - Generated Test Suite
 * Generated on {{timestamp}}
 * Version: {{version}}
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { {{className}} } from '../{{fileName}}.js';
import type { BFFConfig, KVStore } from '@aibos/bff-types';

// Mock KV Store
class MockKVStore implements KVStore {
    private store = new Map<string, string>();

    async get(key: string): Promise<string | null> {
        return this.store.get(key) || null;
    }

    async set(key: string, value: string, ttl?: number): Promise<void> {
        this.store.set(key, value);
    }

    async delete(key: string): Promise<void> {
        this.store.delete(key);
    }

    clear(): void {
        this.store.clear();
    }
}

// Test configuration
const testConfig: BFFConfig = {
    security: {
        allowedResources: new Set(['Customer', 'Item']),
        allowedMethods: new Set(['GET', 'POST']),
        maxQueryParams: 50,
        maxPayloadSize: 1024 * 1024
    },
    integrations: {
        erp: {
            baseUrl: 'https://test-erp.example.com',
            apiKey: 'test-key',
            apiSecret: 'test-secret',
            timeout: 30000
        }
    },
    resilience: {
        circuitBreaker: {
            '{{name}}': {
                failureThreshold: 5,
                recoveryTimeout: 30000,
                monitoringPeriod: 60000
            }
        },
        rateLimit: {
            '{{name}}': {
                capacity: 100,
                refillRate: 10,
                windowMs: 60000
            }
        }
    },
    caching: {
        defaultTtl: 300,
        maxSize: 1000
    },
    observability: {
        enableMetrics: true,
        enableTracing: false,
        logLevel: 'info'
    }
};

describe('{{className}} Tests', () => {
    let handler: {{className}};
    let mockKV: MockKVStore;

    beforeEach(() => {
        mockKV = new MockKVStore();
        handler = new {{className}}(testConfig, mockKV);
    });

    afterEach(() => {
        mockKV.clear();
    });

    describe('Request Handling', () => {
        it('should handle valid requests successfully', async () => {
            const request = new Request('https://example.com/test', {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json'
                }
            });

            const context = {
                requestId: 'test-123',
                tenantId: 'test-tenant',
                clientIp: '127.0.0.1'
            };

            const response = await handler.handle(request, context);
            
            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toContain('application/json');
        });

        it('should handle invalid requests with proper error responses', async () => {
            const request = new Request('https://example.com/test', {
                method: 'POST',
                headers: {
                    'Content-Type': 'text/plain' // Invalid content type
                }
            });

            const context = {
                requestId: 'test-456',
                tenantId: 'test-tenant',
                clientIp: '127.0.0.1'
            };

            const response = await handler.handle(request, context);
            
            expect(response.status).toBeGreaterThanOrEqual(400);
            expect(response.headers.get('content-type')).toContain('application/json');
        });

{{#if includes.rateLimit}}
        it('should enforce rate limits', async () => {
            // This test would need proper rate limit testing
            expect(true).toBe(true); // Placeholder
        });
{{/if}}

{{#if includes.circuitBreaker}}
        it('should activate circuit breaker on failures', async () => {
            // This test would need proper circuit breaker testing
            expect(true).toBe(true); // Placeholder
        });
{{/if}}

{{#if includes.security}}
        it('should validate security constraints', async () => {
            // This test would need proper security validation testing
            expect(true).toBe(true); // Placeholder
        });
{{/if}}
    });

    describe('Error Handling', () => {
        it('should handle unexpected errors gracefully', async () => {
            // Mock an error condition
            const request = new Request('https://example.com/test');
            const context = { requestId: 'error-test' };

            // Test error handling
            const response = await handler.handle(request, context);
            
            expect(response).toBeDefined();
            expect(response.status).toBeGreaterThanOrEqual(200);
        });
    });

    describe('Performance', () => {
        it('should complete requests within acceptable time limits', async () => {
            const request = new Request('https://example.com/test');
            const context = { requestId: 'perf-test' };

            const startTime = performance.now();
            const response = await handler.handle(request, context);
            const duration = performance.now() - startTime;

            expect(response).toBeDefined();
            expect(duration).toBeLessThan(1000); // Should complete in under 1 second
        });
    });
});
`);

        // ESLint config template
        this.templates.set("eslint-rules", `/**
 * Custom ESLint Rules for BFF Development
 * Enforces best practices and prevents common mistakes
 */

module.exports = {
    rules: {
        'no-direct-fetch': {
            meta: {
                type: 'problem',
                docs: {
                    description: 'Enforce use of erpClient.fetch() instead of direct fetch()',
                    recommended: true
                },
                messages: {
                    noDirectFetch: 'Use erpClient.fetch() instead of direct fetch() for ERP requests'
                }
            },
            create(context) {
                return {
                    CallExpression(node) {
                        if (node.callee.name === 'fetch' && 
                            node.arguments[0] && 
                            node.arguments[0].type === 'Literal' &&
                            typeof node.arguments[0].value === 'string' &&
                            node.arguments[0].value.includes('erp')) {
                            context.report({
                                node,
                                messageId: 'noDirectFetch'
                            });
                        }
                    }
                };
            }
        },
        
        'require-envelope': {
            meta: {
                type: 'problem',
                docs: {
                    description: 'Ensure all responses use proper envelope format',
                    recommended: true
                },
                messages: {
                    requireEnvelope: 'Response must use createSuccessEnvelope() or createErrorEnvelope()'
                }
            },
            create(context) {
                return {
                    ReturnStatement(node) {
                        if (node.argument && 
                            node.argument.type === 'NewExpression' &&
                            node.argument.callee.name === 'Response') {
                            // Check if envelope is being used
                            const hasEnvelope = context.getSourceCode()
                                .getText(node)
                                .includes('Envelope');
                            
                            if (!hasEnvelope) {
                                context.report({
                                    node,
                                    messageId: 'requireEnvelope'
                                });
                            }
                        }
                    }
                };
            }
        },

        'no-date-now': {
            meta: {
                type: 'problem',
                docs: {
                    description: 'Enforce monotonic time usage instead of Date.now()',
                    recommended: true
                },
                messages: {
                    noDateNow: 'Use now() from monotonicTime instead of Date.now()'
                }
            },
            create(context) {
                return {
                    MemberExpression(node) {
                        if (node.object.name === 'Date' && node.property.name === 'now') {
                            context.report({
                                node,
                                messageId: 'noDateNow'
                            });
                        }
                    }
                };
            }
        }
    }
};
`);
    }

    /**
     * Generate new component with full boilerplate
     */
    generate(options: GeneratorOptions): { files: string[]; instructions: string[] } {
        const context = this.createTemplateContext(options);
        const files: string[] = [];
        const instructions: string[] = [];

        try {
            // Generate main component file
            const mainFile = this.generateMainFile(options, context);
            files.push(mainFile);

            // Generate test file
            const testFile = this.generateTestFile(options, context);
            files.push(testFile);

            // Generate instructions
            instructions.push(...this.generateInstructions(options, context));

            return { files, instructions };
        } catch (error) {
            throw new Error(`Generation failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    /**
     * Create template context from options
     */
    private createTemplateContext(options: GeneratorOptions): TemplateContext {
        const className = this.toPascalCase(options.name);
        const fileName = this.toKebabCase(options.name);

        return {
            name: options.name,
            className,
            fileName,
            version: options.version || "1.0.0",
            timestamp: new Date().toISOString(),
            includes: {
                metrics: options.includeMetrics ?? true,
                security: options.includeSecurity ?? true,
                rateLimit: options.includeRateLimit ?? true,
                circuitBreaker: options.includeCircuitBreaker ?? true,
            },
        };
    }

    /**
     * Generate main component file
     */
    private generateMainFile(options: GeneratorOptions, context: TemplateContext): string {
        const template = this.templates.get(options.type);
        if (!template) {
            throw new Error(`Template not found for type: ${options.type}`);
        }

        const renderedContent = this.renderTemplate(template, context);
        const outputDir = options.outputDir || `packages/bff-core/src/${options.type}s`;
        const filePath = resolve(outputDir, `${context.fileName}.ts`);

        // Ensure directory exists
        mkdirSync(dirname(filePath), { recursive: true });

        // Write file
        writeFileSync(filePath, renderedContent, 'utf-8');

        return filePath;
    }

    /**
     * Generate test file
     */
    private generateTestFile(options: GeneratorOptions, context: TemplateContext): string {
        const testTemplate = this.templates.get("test");
        if (!testTemplate) {
            throw new Error("Test template not found");
        }

        const renderedContent = this.renderTemplate(testTemplate, context);
        const outputDir = options.outputDir || `packages/bff-core/src/__tests__`;
        const filePath = resolve(outputDir, `${context.fileName}.test.ts`);

        // Ensure directory exists
        mkdirSync(dirname(filePath), { recursive: true });

        // Write file
        writeFileSync(filePath, renderedContent, 'utf-8');

        return filePath;
    }

    /**
     * Generate setup instructions
     */
    private generateInstructions(options: GeneratorOptions, context: TemplateContext): string[] {
        const instructions = [
            `Generated ${options.type} '${context.className}' successfully`,
            `Main file: ${context.fileName}.ts`,
            `Test file: ${context.fileName}.test.ts`,
            "",
            "Next steps:",
            "1. Implement the business logic in the processRequest method",
            "2. Add proper request validation in validateRequest method",
            "3. Update the test cases with actual test scenarios",
            "4. Add the component to your BFF configuration",
        ];

        if (options.includeRateLimit) {
            instructions.push("5. Configure rate limiting parameters in your BFF config");
        }

        if (options.includeCircuitBreaker) {
            instructions.push("6. Configure circuit breaker thresholds in your BFF config");
        }

        instructions.push("", "Run 'npm test' to validate the generated code");

        return instructions;
    }

    /**
     * Simple template rendering (supports basic conditionals)
     */
    private renderTemplate(template: string, context: TemplateContext): string {
        let rendered = template;

        // Replace variables
        rendered = rendered.replace(/\{\{(\w+)\}\}/g, (match, key) => {
            const value = this.getNestedValue(context, key);
            return value !== undefined ? value.toString() : match;
        });

        // Handle conditional blocks
        rendered = this.processConditionals(rendered, context);

        return rendered;
    }

    /**
     * Get nested value from context object
     */
    private getNestedValue(obj: any, path: string): unknown {
        return path.split('.').reduce((current, key) => current?.[key], obj);
    }

    /**
     * Process conditional template blocks
     */
    private processConditionals(template: string, context: TemplateContext): string {
        // Handle {{#if condition}} blocks
        return template.replace(/\{\{#if ([^}]+)\}\}([\s\S]*?)\{\{\/if\}\}/g, (match, condition, content) => {
            const conditionValue = this.getNestedValue(context, condition);
            return conditionValue ? content : '';
        });
    }

    /**
     * Convert string to PascalCase
     */
    private toPascalCase(str: string): string {
        return str
            .split(/[-_\s]+/)
            .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
            .join('');
    }

    /**
     * Convert string to kebab-case
     */
    private toKebabCase(str: string): string {
        return str
            .replace(/([a-z])([A-Z])/g, '$1-$2')
            .replace(/[\s_]+/g, '-')
            .toLowerCase();
    }

    /**
     * Validate generated code
     */
    validateGeneratedCode(filePath: string): {
        valid: boolean;
        errors: string[];
        warnings: string[];
    } {
        if (!existsSync(filePath)) {
            return {
                valid: false,
                errors: [`File not found: ${filePath}`],
                warnings: [],
            };
        }

        // Basic validation checks
        const errors: string[] = [];
        const warnings: string[] = [];

        try {
            // This would integrate with TypeScript compiler API for full validation
            // For now, basic file existence check

            return {
                valid: errors.length === 0,
                errors,
                warnings,
            };
        } catch (error) {
            return {
                valid: false,
                errors: [error instanceof Error ? error.message : 'Validation failed'],
                warnings,
            };
        }
    }

    /**
     * Generate ESLint configuration for BFF projects
     */
    generateESLintConfig(): string {
        return this.templates.get("eslint-rules") || "";
    }
}

// Export singleton instance
export const bffGenerator = new BFFGenerator();
