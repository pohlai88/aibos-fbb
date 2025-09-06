#!/usr/bin/env bash
# tools/observability/export-grafana.sh
# Exports dashboard JSON via Grafana HTTP API
# Requires: GRAFANA_URL, GRAFANA_TOKEN, DASHBOARD_UID
set -euo pipefail
: "${GRAFANA_URL:?}"
: "${GRAFANA_TOKEN:?}"
: "${DASHBOARD_UID:?}"
OUT="acceptance/2025-09-05/grafana/dashboard.json"
mkdir -p "$(dirname "$OUT")"
curl -sS -H "Authorization: Bearer $GRAFANA_TOKEN" "$GRAFANA_URL/api/dashboards/uid/$DASHBOARD_UID" > "$OUT"
echo "Exported $OUT"
