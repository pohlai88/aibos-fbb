# tools/observability/export-grafana.ps1
Param(
  [Parameter(Mandatory=$true)][string]$GrafanaUrl,
  [Parameter(Mandatory=$true)][string]$Token,
  [Parameter(Mandatory=$true)][string]$DashboardUid
)
$Out = "acceptance/2025-09-05/grafana/dashboard.json"
New-Item -ItemType Directory -Force -Path (Split-Path $Out) | Out-Null
$Headers = @{ Authorization = "Bearer $Token" }
Invoke-RestMethod -Headers $Headers -Uri "$GrafanaUrl/api/dashboards/uid/$DashboardUid" -OutFile $Out
Write-Host "Exported $Out"
