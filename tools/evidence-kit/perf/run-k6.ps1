Param(
  [string]$BaseUrl = "http://localhost:3000",
  [string]$Path = "/api/erp/resource/Customer?limit_page_length=20"
)
$env:K6_BASE_URL=$BaseUrl
$env:K6_PATH=$Path
k6 run "acceptance/2025-09-05/k6/test-load.js" --summary-export "acceptance/2025-09-05/k6/results.json"
