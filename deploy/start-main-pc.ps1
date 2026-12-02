param([string]$Server = 'eruin@192.168.0.5')
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
& node (Join-Path $project 'scripts/check-extension.mjs')
if ($LASTEXITCODE -ne 0) { throw 'The local Chrome extension is incomplete. Restore its package before starting the relay.' }
$runtime = Join-Path $project '.runtime'
New-Item -ItemType Directory -Force -Path $runtime | Out-Null
$tls = Join-Path $runtime 'tls'
New-Item -ItemType Directory -Force -Path $tls | Out-Null
$sshOptions = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10')
$identity = Join-Path $runtime 'relay_ed25519'
$knownHosts = Join-Path $runtime 'relay_known_hosts'
if (Test-Path -LiteralPath $identity) { $sshOptions += @('-i', $identity) }
if (Test-Path -LiteralPath $knownHosts) { $sshOptions += @('-o', "UserKnownHostsFile=$knownHosts") }

& ssh @sshOptions $Server 'cd /home/eruin/project/antigrid && /usr/bin/node deploy/prepare-relay-lan-https.mjs'
if ($LASTEXITCODE -ne 0) { throw 'Remote LAN relay startup failed.' }
& scp @sshOptions "${Server}:/home/eruin/project/antigrid/.runtime/control.json" (Join-Path $runtime 'control.json')
if ($LASTEXITCODE -ne 0) { throw 'Could not retrieve relay configuration.' }
& scp @sshOptions "${Server}:/home/eruin/project/antigrid/.runtime/tls/server.crt" (Join-Path $tls 'server.crt')
if ($LASTEXITCODE -ne 0) { throw 'Could not retrieve LAN HTTPS certificate.' }
$certificate = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new((Join-Path $tls 'server.crt'))
$trusted = Get-ChildItem Cert:\CurrentUser\Root | Where-Object Thumbprint -eq $certificate.Thumbprint
if (-not $trusted) { throw "LAN HTTPS certificate $($certificate.Thumbprint) is not trusted. Review it, then import $(Join-Path $tls 'server.crt') into Cert:\CurrentUser\Root." }
$config = Get-Content -Raw (Join-Path $runtime 'control.json') | ConvertFrom-Json
$status = Invoke-RestMethod 'https://192.168.0.5:18082/debug/status' -Headers @{ Authorization = "Bearer $($config.apiToken)" }
Write-Host "LAN relay connected. Active sessions: $($status.active_sessions)"
Write-Host "Load extension folder: $(Join-Path $project 'extension')"
Write-Host "In extension settings, import: $(Join-Path $runtime 'control.json')"
