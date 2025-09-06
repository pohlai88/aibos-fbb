// tools/evidence/finalize-latest.mjs
import fs from 'node:fs/promises';
import path from 'node:path';

const date = process.argv[2];
if (!date) { console.error('Usage: node tools/evidence/finalize-latest.mjs <YYYY-MM-DD>'); process.exit(1); }

const ROOT = path.resolve('acceptance');
const SRC = path.join(ROOT, date);
const DST = path.join(ROOT, 'latest');

async function exists(p) { try { await fs.access(p); return true; } catch { return false; } }

const main = async () => {
  if (!(await exists(SRC))) { console.error('Source folder missing:', SRC); process.exit(1); }
  try {
    await fs.rm(DST, { recursive: true, force: true });
    await fs.symlink(SRC, DST, 'junction');
    console.log('latest ->', SRC, '(symlink)');
  } catch {
    await fs.mkdir(DST, { recursive: true });
    const entries = await fs.readdir(SRC, { withFileTypes: true });
    for (const e of entries) {
      const from = path.join(SRC, e.name);
      const to = path.join(DST, e.name);
      if (e.isDirectory()) continue;
      await fs.copyFile(from, to).catch(() => {});
    }
    console.log('latest copied (shallow) from', SRC);
  }
};

main().catch((e) => { console.error(e); process.exit(1); });
