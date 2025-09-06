// tools/evidence/update-latest.mjs
// Create stable "latest" alias for evidence artifacts

import fs from 'node:fs/promises';
import path from 'node:path';

const TODAY = process.env.ACCEPTANCE_DATE || '2025-09-05';
const SOURCE = path.resolve('acceptance', TODAY);
const LATEST = path.resolve('acceptance', 'latest');

async function updateLatest() {
    try {
        // Check if source directory exists
        await fs.access(SOURCE);

        // Remove existing latest symlink/directory
        try {
            await fs.rm(LATEST, { recursive: true, force: true });
        } catch {
            // Ignore if doesn't exist
        }

        // Create new latest directory (copy instead of symlink for cross-platform)
        await fs.cp(SOURCE, LATEST, { recursive: true });

        console.log(`✅ Updated acceptance/latest -> ${TODAY}`);

        // Create index.html redirect for convenience
        const indexHtml = `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>AI-BOS BFF Evidence - Latest</title>
    <meta http-equiv="refresh" content="0;url=./${TODAY}/index.html">
</head>
<body>
    <p>Redirecting to latest evidence: <a href="./${TODAY}/index.html">${TODAY}</a></p>
</body>
</html>`;

        await fs.writeFile(path.resolve('acceptance', 'index.html'), indexHtml);
        console.log('✅ Created acceptance/index.html redirect');

    } catch (error) {
        console.error('❌ Failed to update latest:', error);
        process.exit(1);
    }
}

updateLatest();
