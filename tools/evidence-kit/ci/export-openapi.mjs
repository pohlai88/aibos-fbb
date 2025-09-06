// tools/ci/export-openapi.mjs
// Fetches OpenAPI from your running BFF and writes to acceptance/2025-09-05/openapi/openapi.json
import fs from 'node:fs/promises';
import path from 'node:path';

const OPENAPI_URL = process.env.OPENAPI_URL || 'http://localhost:3000/api/openapi';
const OUT_DIR = path.resolve('acceptance', '2025-09-05', 'openapi');
const OUT_FILE = path.join(OUT_DIR, 'openapi.json');

async function main() {
  const res = await fetch(OPENAPI_URL);
  if (!res.ok) throw new Error(`Failed to fetch OpenAPI: ${res.status}`);
  const spec = await res.json();
  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify(spec, null, 2), 'utf-8');
  console.log(`Exported: ${OUT_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
