param(
  [ValidateSet('api', 'mobile', 'web')]
  [string]$Target = 'web'
)

$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$nodeDir = Join-Path $workspace '.tools\node-v24.19.0-win-x64'
if (-not (Test-Path -LiteralPath (Join-Path $nodeDir 'node.exe'))) {
  throw 'Install the Node.js 24 ZIP under .tools on E: before starting the project.'
}

$env:PATH = "$nodeDir;$env:PATH"
$env:TEMP = Join-Path $workspace '.tmp'
$env:TMP = $env:TEMP
$env:npm_config_cache = Join-Path $workspace '.npm-cache'
$env:DOTSLASH_CACHE = Join-Path $workspace '.dotslash-cache'
$env:__UNSAFE_EXPO_HOME_DIRECTORY = Join-Path $workspace '.expo-home'
$env:SUPABASE_TELEMETRY_DISABLED = '1'
New-Item -ItemType Directory -Force -Path $env:TEMP, $env:npm_config_cache, $env:DOTSLASH_CACHE, $env:__UNSAFE_EXPO_HOME_DIRECTORY | Out-Null

Push-Location $workspace
try {
  & (Join-Path $nodeDir 'npm.cmd') run "dev:$Target"
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
