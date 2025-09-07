import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseService } from '../services/database.service.js';

type Mig = { version: string; path: string; sql: string; checksum: string };

function sha256(s: string) {
    return createHash('sha256').update(s).digest('hex');
}

async function listMigrations(dir: string): Promise<Mig[]> {
    const files = (await fs.readdir(dir))
        .filter(f => f.endsWith('.sql'))
        .sort((a, b) => a.localeCompare(b));
    const out: Mig[] = [];
    for (const f of files) {
        const sql = await fs.readFile(join(dir, f), 'utf8');
        out.push({ version: f, path: join(dir, f), sql, checksum: sha256(sql) });
    }
    return out;
}

export async function runMigrations(dir = 'migrations', { dryRun = false } = {}) {
    const LOCK_KEY = 431271234; // arbitrary
    await DatabaseService.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);

    try {
        await DatabaseService.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);

        const existing = await DatabaseService.query(
            'SELECT version, checksum FROM schema_migrations'
        );
        const applied = new Map(existing.rows.map((r: any) => [r.version, r.checksum]));

        const migrations = await listMigrations(dir);

        for (const m of migrations) {
            const prev = applied.get(m.version);
            if (prev && prev !== m.checksum) {
                throw new Error(
                    `Checksum mismatch for ${m.version}. File changed after being applied. Expected ${prev}, got ${m.checksum}`
                );
            }
            if (prev) continue;

            if (dryRun) {
                // eslint-disable-next-line no-console
                console.log(`[DRY RUN] Would apply ${m.version}`);
                continue;
            }

            await DatabaseService.query('BEGIN');
            try {
                await DatabaseService.query(m.sql);
                await DatabaseService.query(
                    'INSERT INTO schema_migrations(version, checksum) VALUES($1,$2)',
                    [m.version, m.checksum]
                );
                await DatabaseService.query('COMMIT');
                // eslint-disable-next-line no-console
                console.log(`Applied ${m.version}`);
            } catch (e) {
                await DatabaseService.query('ROLLBACK');
                throw e;
            }
        }
    } finally {
        await DatabaseService.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]);
    }
}


