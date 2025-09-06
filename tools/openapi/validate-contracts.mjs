#!/usr/bin/env node

/**
 * OpenAPI contract validation and breaking change detection
 * Prevents accidental API breaking changes in CI/CD
 */

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ACCEPTANCE_DATE = process.env.ACCEPTANCE_DATE || '2025-09-05';
const baselinePath = join(process.cwd(), 'acceptance', 'baseline', 'openapi.json');
const currentPath = join(process.cwd(), 'acceptance', ACCEPTANCE_DATE, 'openapi', 'openapi.json');

/**
 * Simple OpenAPI diff implementation
 * Focuses on breaking changes that would affect clients
 */
function detectBreakingChanges(baseline, current) {
  const breaking = [];
  const nonBreaking = [];

  // Check for removed paths
  for (const path in baseline.paths || {}) {
    if (!(path in (current.paths || {}))) {
      breaking.push({
        type: 'path-removed',
        path,
        description: `Endpoint ${path} was removed`
      });
    }
  }

  // Check for removed methods
  for (const path in baseline.paths || {}) {
    if (path in (current.paths || {})) {
      const baselineMethods = Object.keys(baseline.paths[path]);
      const currentMethods = Object.keys(current.paths[path]);

      for (const method of baselineMethods) {
        if (!currentMethods.includes(method)) {
          breaking.push({
            type: 'method-removed',
            path,
            method,
            description: `Method ${method.toUpperCase()} was removed from ${path}`
          });
        }
      }
    }
  }

  // Check for required parameter changes
  for (const path in baseline.paths || {}) {
    if (path in (current.paths || {})) {
      for (const method in baseline.paths[path]) {
        if (method in current.paths[path]) {
          const baselineParams = baseline.paths[path][method].parameters || [];
          const currentParams = current.paths[path][method].parameters || [];

          // Check for removed required parameters
          for (const param of baselineParams) {
            if (param.required) {
              const currentParam = currentParams.find(p => p.name === param.name && p.in === param.in);
              if (!currentParam) {
                breaking.push({
                  type: 'required-parameter-removed',
                  path,
                  method,
                  parameter: param.name,
                  description: `Required parameter '${param.name}' was removed from ${method.toUpperCase()} ${path}`
                });
              }
            }
          }

          // Check for parameters that became required
          for (const param of currentParams) {
            if (param.required) {
              const baselineParam = baselineParams.find(p => p.name === param.name && p.in === param.in);
              if (!baselineParam || !baselineParam.required) {
                breaking.push({
                  type: 'parameter-became-required',
                  path,
                  method,
                  parameter: param.name,
                  description: `Parameter '${param.name}' became required in ${method.toUpperCase()} ${path}`
                });
              }
            }
          }
        }
      }
    }
  }

  // Check for response schema changes (simplified)
  for (const path in baseline.paths || {}) {
    if (path in (current.paths || {})) {
      for (const method in baseline.paths[path]) {
        if (method in current.paths[path]) {
          const baselineResponses = baseline.paths[path][method].responses || {};
          const currentResponses = current.paths[path][method].responses || {};

          // Check for removed success responses
          for (const statusCode of ['200', '201', '202', '204']) {
            if (statusCode in baselineResponses && !(statusCode in currentResponses)) {
              breaking.push({
                type: 'response-removed',
                path,
                method,
                statusCode,
                description: `Response ${statusCode} was removed from ${method.toUpperCase()} ${path}`
              });
            }
          }
        }
      }
    }
  }

  // Check for new paths (non-breaking)
  for (const path in current.paths || {}) {
    if (!(path in (baseline.paths || {}))) {
      nonBreaking.push({
        type: 'path-added',
        path,
        description: `New endpoint ${path} was added`
      });
    }
  }

  // Check for new methods (non-breaking)
  for (const path in current.paths || {}) {
    if (path in (baseline.paths || {})) {
      const baselineMethods = Object.keys(baseline.paths[path]);
      const currentMethods = Object.keys(current.paths[path]);

      for (const method of currentMethods) {
        if (!baselineMethods.includes(method)) {
          nonBreaking.push({
            type: 'method-added',
            path,
            method,
            description: `New method ${method.toUpperCase()} was added to ${path}`
          });
        }
      }
    }
  }

  return { breaking, nonBreaking };
}

/**
 * Load and parse OpenAPI spec
 */
function loadSpec(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`OpenAPI spec not found: ${filePath}`);
  }

  try {
    const content = readFileSync(filePath, 'utf8');
    return JSON.parse(content);
  } catch (error) {
    throw new Error(`Failed to parse OpenAPI spec ${filePath}: ${error.message}`);
  }
}

/**
 * Validate OpenAPI spec structure
 */
function validateSpec(spec, filePath) {
  const errors = [];

  if (!spec.openapi) {
    errors.push('Missing openapi version');
  }

  if (!spec.info) {
    errors.push('Missing info section');
  } else {
    if (!spec.info.title) errors.push('Missing info.title');
    if (!spec.info.version) errors.push('Missing info.version');
  }

  if (!spec.paths) {
    errors.push('Missing paths section');
  }

  if (errors.length > 0) {
    throw new Error(`Invalid OpenAPI spec ${filePath}:\n  - ${errors.join('\n  - ')}`);
  }
}

/**
 * Main validation function
 */
async function validateContracts() {
  console.log('🔍 Validating OpenAPI contracts...\n');

  try {
    // Load current spec
    console.log(`📄 Loading current spec: ${currentPath}`);
    const currentSpec = loadSpec(currentPath);
    validateSpec(currentSpec, currentPath);
    console.log(`✅ Current spec is valid (version: ${currentSpec.info.version})\n`);

    // Load baseline spec if it exists
    if (!existsSync(baselinePath)) {
      console.log(`📝 No baseline spec found at ${baselinePath}`);
      console.log('🆕 This appears to be the first API version - creating baseline...\n');

      // In a real implementation, you might want to copy the current spec as baseline
      console.log('✅ Contract validation completed (no baseline to compare)');
      return;
    }

    console.log(`📄 Loading baseline spec: ${baselinePath}`);
    const baselineSpec = loadSpec(baselinePath);
    validateSpec(baselineSpec, baselinePath);
    console.log(`✅ Baseline spec is valid (version: ${baselineSpec.info.version})\n`);

    // Detect changes
    console.log('🔍 Detecting API changes...\n');
    const { breaking, nonBreaking } = detectBreakingChanges(baselineSpec, currentSpec);

    // Report non-breaking changes
    if (nonBreaking.length > 0) {
      console.log('📈 Non-breaking changes detected:');
      for (const change of nonBreaking) {
        console.log(`  ✅ ${change.description}`);
      }
      console.log('');
    }

    // Report breaking changes
    if (breaking.length > 0) {
      console.log('💥 Breaking changes detected:');
      for (const change of breaking) {
        console.log(`  ❌ ${change.description}`);
      }
      console.log('');

      console.error('🚫 Breaking changes are not allowed in this branch.');
      console.error('   Please either:');
      console.error('   1. Revert the breaking changes');
      console.error('   2. Implement backward compatibility');
      console.error('   3. Plan a major version release');
      console.error('');

      process.exit(1);
    }

    // Summary
    const totalChanges = breaking.length + nonBreaking.length;
    if (totalChanges === 0) {
      console.log('✅ No API changes detected');
    } else {
      console.log(`✅ Contract validation passed (${nonBreaking.length} non-breaking changes)`);
    }

  } catch (error) {
    console.error('❌ Contract validation failed:', error.message);
    process.exit(1);
  }
}

/**
 * CLI interface
 */
if (import.meta.url === `file://${process.argv[1]}`) {
  validateContracts().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}

export { validateContracts, detectBreakingChanges, loadSpec, validateSpec };