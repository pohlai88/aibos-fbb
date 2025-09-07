#!/usr/bin/env node
import { runMigrations } from './runner.js';

const dir = process.env['MIGRATIONS_DIR'] || 'migrations';
const dryRun = process.argv.includes('--dry-run');

runMigrations(dir, { dryRun })
    .then(() => process.exit(0))
    .catch((e) => {
        console.error(e?.stack || e?.message || e);
        process.exit(1);
    });


