// tools/evidence/all.mjs
// Runs all evidence steps that don't require privileged creds.
import { exec as _exec } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';

const exec = promisify(_exec);
const ROOT = process.cwd();
const BINDER = path.resolve('acceptance', '2025-09-05');

async function ensureBinder() {
  await fs.mkdir(BINDER, { recursive: true });
}

async function runOpenAPI() {
  await exec('node tools/ci/export-openapi.mjs', { stdio: 'inherit' });
}

async function runK6() {
  // Try k6 if available; otherwise skip with notice
  try {
    await exec('k6 version');
  } catch { 
    console.warn('k6 not found — skipping perf step');
    return;
  }
  const cmd = 'k6 run acceptance/2025-09-05/k6/test-load.js --summary-export acceptance/2025-09-05/k6/results.json';
  await exec(cmd, { stdio: 'inherit', env: process.env });
}

async function main() {
  await ensureBinder();
  await runOpenAPI();
  await runK6();
  console.log('Evidence collection completed (partial if some tools missing).');
}

main().catch((e) => { console.error(e); process.exit(1); });
