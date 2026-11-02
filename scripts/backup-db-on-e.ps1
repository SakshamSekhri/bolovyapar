param([string]$Destination = 'E:\bolovypar\backups')

$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$env:TEMP = Join-Path $workspace '.tmp'
$env:TMP = $env:TEMP
New-Item -ItemType Directory -Force -Path $env:TEMP | Out-Null
$node = Join-Path $workspace '.tools\node-v24.19.0-win-x64\node.exe'
Push-Location $workspace
try {
  & $node --env-file=backend/.env scripts/backup-db-on-e.mjs $Destination
  exit $LASTEXITCODE
} finally { Pop-Location }
