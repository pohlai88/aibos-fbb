#!/usr/bin/env bash
set -euo pipefail
export K6_BASE_URL="${K6_BASE_URL:-http://localhost:3000}"
export K6_PATH="${K6_PATH:-/api/erp/resource/Customer?limit_page_length=20}"
k6 run "acceptance/2025-09-05/k6/test-load.js" --summary-export "acceptance/2025-09-05/k6/results.json"
