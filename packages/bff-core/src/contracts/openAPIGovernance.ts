/**
 * OpenAPI Contract Governance with Automatic Spec Generation and Validation
 * Provides schema evolution tracking, consumer contract testing, and documentation automation
 */

import { intelligentLogger } from "../observability/intelligentLogger.js";
import { now } from "../utils/monotonicTime.js";
import { apiVersionManager } from "./versionManager.js";

interface OpenAPISpec {
  openapi: string;
  info: {
    title: string;
    version: string;
    description: string;
  };
  paths: Record<string, PathItem>;
  components?: {
    schemas?: Record<string, Schema>;
    responses?: Record<string, Response>;
    parameters?: Record<string, Parameter>;
  };
}

interface PathItem {
  get?: Operation;
  post?: Operation;
  put?: Operation;
  delete?: Operation;
  options?: Operation;
  head?: Operation;
  patch?: Operation;
}

interface Operation {
  summary?: string;
  description?: string;
  parameters?: Parameter[];
  requestBody?: RequestBody;
  responses: Record<string, Response>;
  deprecated?: boolean;
  tags?: string[];
}

interface Schema {
  type?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean | Schema;
  example?: unknown;
  description?: string;
  items?: Schema;
  minimum?: number;
  maximum?: number;
  enum?: Array<string | number | boolean>;
  format?: string;
}

interface Parameter {
  name: string;
  in: "query" | "header" | "path" | "cookie";
  required?: boolean;
  schema: Schema;
  description?: string;
}

interface RequestBody {
  description?: string;
  content: Record<string, MediaType>;
  required?: boolean;
}

interface Response {
  description: string;
  content?: Record<string, MediaType>;
  headers?: Record<string, Header>;
}

interface MediaType {
  schema?: Schema;
  example?: unknown;
}

interface Header {
  description?: string;
  schema: Schema;
}

interface ContractValidationResult {
  valid: boolean;
  errors: ContractError[];
  warnings: ContractWarning[];
  schemaVersion: string;
  validatedAt: number;
}

interface ContractError {
  type: string;
  message: string;
  path?: string;
  severity: "error" | "warning";
}

interface ContractWarning {
  type: string;
  message: string;
  path?: string;
  recommendation?: string;
}

interface SchemaEvolution {
  fromVersion: string;
  toVersion: string;
  changes: SchemaChange[];
  breakingChanges: SchemaChange[];
  addedFields: string[];
  removedFields: string[];
  modifiedFields: string[];
}

interface SchemaChange {
  type: "added" | "removed" | "modified" | "deprecated";
  path: string;
  description: string;
  breaking: boolean;
  migrationHint?: string;
}

export class OpenAPIGovernance {
  private currentSpecs = new Map<string, OpenAPISpec>();
  private schemaHistory: Array<{ version: string; spec: OpenAPISpec; timestamp: number }> = [];
  private contractValidationCache = new Map<string, ContractValidationResult>();

  constructor() {
    this.initializeBaseSpecs();
  }

  /**
   * Initialize base OpenAPI specifications for supported versions
   */
  private initializeBaseSpecs(): void {
    // Generate base spec for v1.0
    const baseSpec: OpenAPISpec = {
      openapi: "3.0.3",
      info: {
        title: "AI-BOS BFF API",
        version: "1.0.0",
        description: "Backend for Frontend API for ERP integration",
      },
      paths: {
        "/api/erp/resource/{resource}": {
          get: {
            summary: "Get resource list",
            description: "Retrieve a list of resources from the ERP system",
            parameters: [
              {
                name: "resource",
                in: "path",
                required: true,
                schema: { type: "string" },
                description: "Resource type (e.g., Customer, Item, Sales Order)",
              },
              {
                name: "fields",
                in: "query",
                required: false,
                schema: { type: "array", items: { type: "string" } },
                description: "Fields to include in response",
              },
              {
                name: "filters",
                in: "query",
                required: false,
                schema: { type: "object" },
                description: "Filter criteria as JSON object",
              },
              {
                name: "limit",
                in: "query",
                required: false,
                schema: { type: "integer", minimum: 1, maximum: 1000 },
                description: "Maximum number of items to return",
              },
              {
                name: "offset",
                in: "query",
                required: false,
                schema: { type: "string" },
                description: "Pagination offset token",
              },
              {
                name: "orderBy",
                in: "query",
                required: false,
                schema: { type: "string" },
                description: "Field to sort by",
              },
            ],
            responses: {
              "200": {
                description: "Successful response",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        success: { type: "boolean" },
                        data: {
                          type: "object",
                          properties: {
                            items: { type: "array", items: { type: "object" } },
                            total: { type: "integer" },
                            hasMore: { type: "boolean" },
                            nextOffset: { type: "string" },
                          },
                          required: ["items", "total", "hasMore"],
                        },
                        metadata: {
                          type: "object",
                          properties: {
                            requestId: { type: "string" },
                            cache: { type: "string", enum: ["HIT", "MISS"] },
                            performance: {
                              type: "object",
                              properties: {
                                duration: { type: "number" },
                                upstream: { type: "number" },
                              },
                            },
                          },
                        },
                      },
                      required: ["success", "data", "metadata"],
                    },
                  },
                },
              },
              "400": {
                description: "Bad request",
                content: {
                  "application/json": {
                    schema: this.generateErrorSchema(),
                  },
                },
              },
              "403": {
                description: "Forbidden",
                content: {
                  "application/json": {
                    schema: this.generateErrorSchema(),
                  },
                },
              },
              "429": {
                description: "Rate limited",
                content: {
                  "application/json": {
                    schema: this.generateErrorSchema(),
                  },
                },
              },
              "500": {
                description: "Internal server error",
                content: {
                  "application/json": {
                    schema: this.generateErrorSchema(),
                  },
                },
              },
            },
          },
        },
        "/health": {
          get: {
            summary: "Health check",
            description: "Check system health and status",
            responses: {
              "200": {
                description: "Healthy",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        status: { type: "string", enum: ["healthy", "degraded", "unhealthy"] },
                        timestamp: { type: "string", format: "date-time" },
                        version: { type: "string" },
                        uptime: { type: "number" },
                        dependencies: {
                          type: "object",
                          properties: {
                            erp: { type: "string", enum: ["healthy", "degraded", "unhealthy"] },
                            redis: { type: "string", enum: ["healthy", "degraded", "unhealthy"] },
                          },
                        },
                      },
                      required: ["status", "timestamp", "version", "uptime"],
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    this.currentSpecs.set("1.0", baseSpec);
    this.recordSchemaHistory("1.0", baseSpec);

    intelligentLogger.info("OpenAPI governance initialized", {
      versions: Array.from(this.currentSpecs.keys()),
      pathCount: Object.keys(baseSpec.paths).length,
    });
  }

  /**
   * Generate error response schema
   */
  private generateErrorSchema(): Schema {
    return {
      type: "object",
      properties: {
        success: { type: "boolean", enum: [false] },
        error: {
          type: "object",
          properties: {
            code: { type: "string" },
            message: { type: "string" },
            details: { type: "object" },
            requestId: { type: "string" },
            timestamp: { type: "string", format: "date-time" },
          },
          required: ["code", "message", "requestId", "timestamp"],
        },
      },
      required: ["success", "error"],
    };
  }

  /**
   * Validate request against OpenAPI contract
   */
  validateRequest(request: Request, version: string = "1.0"): ContractValidationResult {
    const cacheKey = `${version}:${request.method}:${new URL(request.url).pathname}`;
    const cached = this.contractValidationCache.get(cacheKey);

    if (cached && (now() - cached.validatedAt) < 300000) { // 5 minute cache
      return cached;
    }

    const spec = this.currentSpecs.get(version);
    if (!spec) {
      return {
        valid: false,
        errors: [{
          type: "SPEC_NOT_FOUND",
          message: `OpenAPI spec not found for version ${version}`,
          severity: "error",
        }],
        warnings: [],
        schemaVersion: version,
        validatedAt: now(),
      };
    }

    const errors: ContractError[] = [];
    const warnings: ContractWarning[] = [];

    // Validate path exists
    const url = new URL(request.url);
    const pathTemplate = this.findMatchingPath(url.pathname, spec.paths);

    if (!pathTemplate) {
      errors.push({
        type: "PATH_NOT_FOUND",
        message: `Path ${url.pathname} not found in OpenAPI spec`,
        path: url.pathname,
        severity: "error",
      });
    } else {
      // Validate method
      const pathItem = spec.paths[pathTemplate];
      if (!pathItem) {
        errors.push({
          type: "PATH_NOT_FOUND",
          message: `Path ${pathTemplate} not found in OpenAPI spec`,
          path: pathTemplate,
          severity: "error",
        });
      } else {
        const method = request.method.toLowerCase() as keyof PathItem;
        const operation = (pathItem as Partial<Record<keyof PathItem, Operation | undefined>>)[method];

        if (!operation) {
          errors.push({
            type: "METHOD_NOT_ALLOWED",
            message: `Method ${request.method} not allowed for path ${pathTemplate}`,
            path: pathTemplate,
            severity: "error",
          });
        } else {
          // Validate parameters
          this.validateParameters(request, operation, errors, warnings);

          // Check for deprecated operation
          if (operation.deprecated) {
            warnings.push({
              type: "DEPRECATED_OPERATION",
              message: `Operation ${request.method} ${pathTemplate} is deprecated`,
              path: pathTemplate,
              recommendation: "Migrate to newer API version",
            });
          }
        }
      }
    }

    const result: ContractValidationResult = {
      valid: errors.length === 0,
      errors,
      warnings,
      schemaVersion: version,
      validatedAt: now(),
    };

    // Cache result
    this.contractValidationCache.set(cacheKey, result);

    return result;
  }

  /**
   * Find matching path template for a given path
   */
  private findMatchingPath(path: string, paths: Record<string, PathItem>): string | null {
    // Exact match first
    if (paths[path]) {
      return path;
    }

    // Pattern matching for path parameters
    for (const pathTemplate of Object.keys(paths)) {
      if (this.pathMatches(path, pathTemplate)) {
        return pathTemplate;
      }
    }

    return null;
  }

  /**
   * Check if a path matches a template with parameters
   */
  private pathMatches(path: string, template: string): boolean {
    const pathSegments = path.split('/').filter(Boolean);
    const templateSegments = template.split('/').filter(Boolean);

    if (pathSegments.length !== templateSegments.length) {
      return false;
    }

    for (let i = 0; i < pathSegments.length; i++) {
      const pathSegment = pathSegments[i];
      const templateSegment = templateSegments[i];
      if (!templateSegment) {
        return false;
      }

      // Parameter segment
      if (templateSegment.startsWith('{') && templateSegment.endsWith('}')) {
        continue; // Match any value
      }

      // Literal segment must match exactly
      if (pathSegment !== templateSegment) {
        return false;
      }
    }

    return true;
  }

  /**
   * Validate request parameters against operation spec
   */
  private validateParameters(request: Request, operation: Operation, errors: ContractError[], warnings: ContractWarning[]): void {
    if (!operation.parameters) return;

    const url = new URL(request.url);

    for (const param of operation.parameters) {
      let value: string | null = null;

      switch (param.in) {
        case "query":
          value = url.searchParams.get(param.name);
          break;
        case "header":
          value = request.headers.get(param.name);
          break;
        case "path":
          // Path parameter validation would require more complex parsing
          continue;
        default:
          continue;
      }

      // Check required parameters
      if (param.required && !value) {
        errors.push({
          type: "MISSING_REQUIRED_PARAMETER",
          message: `Required parameter '${param.name}' is missing`,
          path: `${param.in}.${param.name}`,
          severity: "error",
        });
      }

      // Validate parameter type if value exists
      if (value && param.schema) {
        const validationResult = this.validateValue(value, param.schema);
        if (!validationResult.valid) {
          errors.push({
            type: "INVALID_PARAMETER_TYPE",
            message: `Parameter '${param.name}' has invalid type: ${validationResult.error}`,
            path: `${param.in}.${param.name}`,
            severity: "error",
          });
        }
      }
    }
  }

  /**
   * Validate a value against a schema
   */
  private validateValue(value: string, schema: Schema): { valid: boolean; error?: string } {
    try {
      switch (schema.type) {
        case "string":
          return { valid: true };
        case "integer":
          const intValue = parseInt(value);
          if (isNaN(intValue)) {
            return { valid: false, error: "Not a valid integer" };
          }
          return { valid: true };
        case "number":
          const numValue = parseFloat(value);
          if (isNaN(numValue)) {
            return { valid: false, error: "Not a valid number" };
          }
          return { valid: true };
        case "boolean":
          if (value !== "true" && value !== "false") {
            return { valid: false, error: "Not a valid boolean" };
          }
          return { valid: true };
        case "array":
          try {
            JSON.parse(value);
            return { valid: true };
          } catch {
            return { valid: false, error: "Not valid JSON array" };
          }
        case "object":
          try {
            JSON.parse(value);
            return { valid: true };
          } catch {
            return { valid: false, error: "Not valid JSON object" };
          }
        default:
          return { valid: true }; // Unknown type, allow
      }
    } catch (error) {
      return {
        valid: false,
        error: error instanceof Error ? error.message : "Validation error"
      };
    }
  }

  /**
   * Record schema history for evolution tracking
   */
  private recordSchemaHistory(version: string, spec: OpenAPISpec): void {
    this.schemaHistory.push({
      version,
      spec: JSON.parse(JSON.stringify(spec)), // Deep copy
      timestamp: now(),
    });

    // Keep only last 50 schema versions
    if (this.schemaHistory.length > 50) {
      this.schemaHistory.shift();
    }
  }

  /**
   * Generate OpenAPI specification for current API
   */
  generateOpenAPISpec(version: string = "1.0"): OpenAPISpec {
    const spec = this.currentSpecs.get(version);

    if (!spec) {
      throw new Error(`OpenAPI spec not found for version ${version}`);
    }

    // Add dynamic metadata
    const enhancedSpec: OpenAPISpec = {
      ...spec,
      info: {
        ...spec.info,
        version: `${version}.${Date.now()}`, // Add timestamp for uniqueness
        description: `${spec.info.description} - Generated at ${new Date().toISOString()}`,
      },
    };

    // Add deprecation information from version manager
    for (const [path, pathItem] of Object.entries(enhancedSpec.paths)) {
      for (const [method, operation] of Object.entries(pathItem)) {
        if (operation && typeof operation === 'object') {
          const versionInfo = apiVersionManager.getVersionInfo(version);
          if (versionInfo?.status === "deprecated") {
            (operation as Operation).deprecated = true;
          }
        }
      }
    }

    return enhancedSpec;
  }

  /**
   * Analyze schema evolution between versions
   */
  analyzeSchemaEvolution(fromVersion: string, toVersion: string): SchemaEvolution {
    const fromSpec = this.currentSpecs.get(fromVersion);
    const toSpec = this.currentSpecs.get(toVersion);

    if (!fromSpec || !toSpec) {
      throw new Error(`Schema not found for version comparison: ${fromVersion} -> ${toVersion}`);
    }

    const changes: SchemaChange[] = [];
    const breakingChanges: SchemaChange[] = [];
    const addedFields: string[] = [];
    const removedFields: string[] = [];
    const modifiedFields: string[] = [];

    // Compare paths
    const fromPaths = new Set(Object.keys(fromSpec.paths));
    const toPaths = new Set(Object.keys(toSpec.paths));

    // Removed paths (breaking)
    for (const path of fromPaths) {
      if (!toPaths.has(path)) {
        const change: SchemaChange = {
          type: "removed",
          path,
          description: `Path ${path} removed`,
          breaking: true,
          migrationHint: "Remove client code that calls this endpoint",
        };
        changes.push(change);
        breakingChanges.push(change);
        removedFields.push(path);
      }
    }

    // Added paths (non-breaking)
    for (const path of toPaths) {
      if (!fromPaths.has(path)) {
        const change: SchemaChange = {
          type: "added",
          path,
          description: `Path ${path} added`,
          breaking: false,
        };
        changes.push(change);
        addedFields.push(path);
      }
    }

    // Modified paths
    for (const path of fromPaths) {
      if (toPaths.has(path)) {
        const fromItem = fromSpec.paths[path];
        const toItem = toSpec.paths[path];
        if (fromItem && toItem) {
          const pathChanges = this.comparePaths(fromItem, toItem, path);
          changes.push(...pathChanges);
          const pathBreakingChanges = pathChanges.filter(c => c.breaking);
          breakingChanges.push(...pathBreakingChanges);
          if (pathChanges.length > 0) {
            modifiedFields.push(path);
          }
        }
      }
    }

    return {
      fromVersion,
      toVersion,
      changes,
      breakingChanges,
      addedFields,
      removedFields,
      modifiedFields,
    };
  }

  /**
   * Compare two path items for changes
   */
  private comparePaths(fromPath: PathItem, toPath: PathItem, pathName: string): SchemaChange[] {
    const changes: SchemaChange[] = [];

    // Compare operations
    const methods: (keyof PathItem)[] = ["get", "post", "put", "delete", "options", "head", "patch"];

    for (const method of methods) {
      const fromOp = fromPath[method];
      const toOp = toPath[method];

      if (fromOp && !toOp) {
        changes.push({
          type: "removed",
          path: `${pathName}.${method}`,
          description: `Method ${method} removed from ${pathName}`,
          breaking: true,
          migrationHint: `Remove client code that uses ${method.toUpperCase()} ${pathName}`,
        });
      } else if (!fromOp && toOp) {
        changes.push({
          type: "added",
          path: `${pathName}.${method}`,
          description: `Method ${method} added to ${pathName}`,
          breaking: false,
        });
      } else if (fromOp && toOp) {
        // Compare operation details (simplified)
        if (fromOp.deprecated !== toOp.deprecated && toOp.deprecated) {
          changes.push({
            type: "deprecated",
            path: `${pathName}.${method}`,
            description: `Method ${method} on ${pathName} marked as deprecated`,
            breaking: false,
            migrationHint: "Plan migration to alternative endpoint",
          });
        }
      }
    }

    return changes;
  }

  /**
   * Generate contract test cases from OpenAPI spec
   */
  generateContractTests(version: string = "1.0"): Array<{
    name: string;
    method: string;
    path: string;
    parameters?: Record<string, unknown>;
    expectedStatus: number;
    expectedSchema?: Schema;
  }> {
    const spec = this.currentSpecs.get(version);
    if (!spec) return [];

    const testCases = [];

    for (const [path, pathItem] of Object.entries(spec.paths)) {
      for (const [method, operation] of Object.entries(pathItem)) {
        if (operation && typeof operation === 'object') {
          const op = operation as Operation;

          // Generate positive test case
          testCases.push({
            name: `${method.toUpperCase()} ${path} - Success`,
            method: method.toUpperCase(),
            path,
            parameters: this.generateSampleParameters(op.parameters || []),
            expectedStatus: 200,
            expectedSchema: this.extractResponseSchema(op.responses["200"]),
          });

          // Generate negative test cases
          if (op.parameters?.some(p => p.required)) {
            testCases.push({
              name: `${method.toUpperCase()} ${path} - Missing Required Parameters`,
              method: method.toUpperCase(),
              path,
              parameters: {}, // Empty parameters
              expectedStatus: 400,
              expectedSchema: this.generateErrorSchema(),
            });
          }
        }
      }
    }

    return testCases;
  }

  /**
   * Generate sample parameters for testing
   */
  private generateSampleParameters(parameters: Parameter[]): Record<string, unknown> {
    const sampleParams: Record<string, unknown> = {};

    for (const param of parameters) {
      if (param.required || Math.random() > 0.5) { // Include required + 50% of optional
        sampleParams[param.name] = this.generateSampleValue(param.schema);
      }
    }

    return sampleParams;
  }

  /**
   * Generate sample value based on schema
   */
  private generateSampleValue(schema: Schema): unknown {
    switch (schema.type) {
      case "string":
        return schema.example || "test-value";
      case "integer":
        return schema.example || 42;
      case "number":
        return schema.example || 3.14;
      case "boolean":
        return schema.example || true;
      case "array":
        return schema.example || ["item1", "item2"];
      case "object":
        return schema.example || { key: "value" };
      default:
        return "unknown";
    }
  }

  /**
   * Extract response schema from operation response
   */
  private extractResponseSchema(response?: Response): Schema | undefined {
    if (!response?.content) return undefined;

    const jsonContent = response.content["application/json"];
    return jsonContent?.schema;
  }

  /**
   * Get contract governance report
   */
  getGovernanceReport(): {
    summary: {
      totalVersions: number;
      totalPaths: number;
      totalOperations: number;
      validationCacheSize: number;
    };
    schemaEvolution: SchemaEvolution[];
    contractTests: number;
    recentValidations: ContractValidationResult[];
  } {
    const totalPaths = Array.from(this.currentSpecs.values())
      .reduce((sum, spec) => sum + Object.keys(spec.paths).length, 0);

    const totalOperations = Array.from(this.currentSpecs.values())
      .reduce((sum, spec) => {
        return sum + Object.values(spec.paths)
          .reduce((pathSum, pathItem) => {
            return pathSum + Object.keys(pathItem).length;
          }, 0);
      }, 0);

    // Get recent schema evolution
    const evolution = [];
    const versions = Array.from(this.currentSpecs.keys()).sort();
    for (let i = 1; i < versions.length; i++) {
      const fromV = versions[i - 1] ?? "";
      const toV = versions[i] ?? fromV;
      evolution.push(this.analyzeSchemaEvolution(fromV, toV));
    }

    return {
      summary: {
        totalVersions: this.currentSpecs.size,
        totalPaths,
        totalOperations,
        validationCacheSize: this.contractValidationCache.size,
      },
      schemaEvolution: evolution,
      contractTests: this.generateContractTests().length,
      recentValidations: Array.from(this.contractValidationCache.values())
        .filter(v => (now() - v.validatedAt) < 3600000) // Last hour
        .slice(-10), // Last 10 validations
    };
  }

  /**
   * Clean up resources
   */
  destroy(): void {
    this.currentSpecs.clear();
    this.schemaHistory = [];
    this.contractValidationCache.clear();
  }
}

// Export singleton instance
export const openAPIGovernance = new OpenAPIGovernance();
