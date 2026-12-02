$ErrorActionPreference = 'Stop'
$runtime = Join-Path (Split-Path -Parent $PSScriptRoot) '.runtime'
$config = Get-Content -Raw (Join-Path $runtime 'control.json') | ConvertFrom-Json
$headers = @{ Authorization = "Bearer $($config.apiToken)" }
$status = Invoke-RestMethod 'https://192.168.0.5:18082/debug/status' -Headers $headers
foreach ($session in $status.sessions) {
  Invoke-RestMethod "https://192.168.0.5:18082/api/session/$($session.id)" -Method Delete -Headers $headers | Out-Null
}
Write-Host 'LAN relay sessions cleared.'
