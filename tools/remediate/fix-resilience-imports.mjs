#!/usr/bin/env node
/**
 * Resilience Import Fixer - Codemod
 * Deduplicates circuit breaker and rate limiter imports to canonical paths
 * Removes legacy /modules/* implementations in favor of /resilience/*
 */

import { readdir, readFile, writeFile, stat } from 'fs/promises';
import { join } from 'path';

// Canonical import mappings
const IMPORT_MAPPINGS = {
    // Circuit Breaker
    "from '../modules/circuit-breaker'": "from '../resilience/circuitBreaker'",
    "from './modules/circuit-breaker'": "from './resilience/circuitBreaker'",
    "from '@aibos/bff-core/modules/circuit-breaker'": "from '@aibos/bff-core/resilience/circuitBreaker'",

    // Rate Limiter  
    "from '../modules/rate-limit'": "from '../resilience/rateLimiter'",
    "from './modules/rate-limit'": "from './resilience/rateLimiter'",
    "from '@aibos/bff-core/modules/rate-limit'": "from '@aibos/bff-core/resilience/rateLimiter'",

    // Rate Limit Middleware (keep this one, it's unique)
    "from '../modules/rate-limit-middleware'": "from '../modules/rate-limit-middleware'",
    "from './modules/rate-limit-middleware'": "from './modules/rate-limit-middleware'",
};

// Files to exclude from processing
const EXCLUDE_PATTERNS = [
    'node_modules',
    'dist',
    '.git',
    'acceptance',
    'docs'
];

async function findTypeScriptFiles(dir) {
    const files = [];

    try {
        const entries = await readdir(dir, { withFileTypes: true });

        for (const entry of entries) {
            const fullPath = join(dir, entry.name);

            if (entry.isDirectory() && !EXCLUDE_PATTERNS.includes(entry.name)) {
                const subFiles = await findTypeScriptFiles(fullPath);
                files.push(...subFiles);
            } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
                files.push(fullPath);
            }
        }
    } catch (error) {
        // Directory doesn't exist or permission error, skip
    }

    return files;
}

async function fixImportsInFile(filePath) {
    try {
        let content = await readFile(filePath, 'utf8');
        let changed = false;

        // Apply import mappings
        for (const [oldImport, newImport] of Object.entries(IMPORT_MAPPINGS)) {
            if (content.includes(oldImport)) {
                content = content.replace(new RegExp(oldImport.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), newImport);
                changed = true;
                console.log(`  📝 ${filePath}: ${oldImport} → ${newImport}`);
            }
        }

        // Update export statements from modules to resilience
        const moduleExportPatterns = [
            {
                old: "export * from './modules/circuit-breaker'",
                new: "export * from './resilience/circuitBreaker'"
            },
            {
                old: "export * from './modules/rate-limit'",
                new: "export * from './resilience/rateLimiter'"
            }
        ];

        for (const pattern of moduleExportPatterns) {
            if (content.includes(pattern.old)) {
                content = content.replace(pattern.old, pattern.new);
                changed = true;
                console.log(`  📤 ${filePath}: Export updated to canonical path`);
            }
        }

        if (changed) {
            await writeFile(filePath, content);
            return true;
        }

        return false;
    } catch (error) {
        console.error(`❌ Error processing ${filePath}:`, error.message);
        return false;
    }
}

async function removeDeprecatedModules() {
    const modulesToRemove = [
        'packages/bff-core/src/modules/circuit-breaker.ts',
        'packages/bff-core/src/modules/rate-limit.ts'
    ];

    console.log('🗑️ Removing deprecated module files...');

    for (const modulePath of modulesToRemove) {
        try {
            await stat(modulePath);
            console.log(`  🗑️ Would remove: ${modulePath} (keeping for now until imports fixed)`);
            // await unlink(modulePath); // Uncomment after imports are fixed
        } catch {
            console.log(`  ✅ Already removed: ${modulePath}`);
        }
    }
}

async function main() {
    try {
        console.log('🔧 Fixing Resilience Imports - Canonical Implementation');
        console.log('====================================================');
        console.log('🎯 Canonical: /resilience/circuitBreaker, /resilience/rateLimiter');
        console.log('🗑️ Deprecating: /modules/circuit-breaker, /modules/rate-limit');
        console.log('');

        // Find all TypeScript files
        console.log('🔍 Scanning for TypeScript files...');
        const files = await findTypeScriptFiles(process.cwd());
        console.log(`📁 Found ${files.length} TypeScript files`);

        // Fix imports in each file
        console.log('\n📝 Fixing imports...');
        let totalFixed = 0;

        for (const file of files) {
            const wasFixed = await fixImportsInFile(file);
            if (wasFixed) {
                totalFixed++;
            }
        }

        console.log(`\n✅ Import fixing complete!`);
        console.log(`📊 Files processed: ${files.length}`);
        console.log(`🔧 Files modified: ${totalFixed}`);

        // Remove deprecated modules (commented out for safety)
        await removeDeprecatedModules();

        console.log('\n🎊 Resilience imports aligned to canonical implementation!');
        console.log('📋 Next: Run build to verify no import errors');

    } catch (error) {
        console.error('❌ Import fixing failed:', error.message);
        process.exit(1);
    }
}

// Handle CLI execution
if (import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
    main().catch(console.error);
}
