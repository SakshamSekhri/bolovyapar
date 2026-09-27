param(
  [ValidateSet('api', 'mobile', 'web', 'android')]
  [string]$Target = 'web',
  [int]$Port = 8082
)

$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$nodeDir = Join-Path $workspace '.tools\node-v24.19.0-win-x64'
if (-not (Test-Path -LiteralPath (Join-Path $nodeDir 'node.exe'))) {
  throw 'Install the Node.js 24 ZIP under .tools on E: before starting the project.'
}

$androidSdk = Join-Path $workspace '.android-sdk'
$androidUser = Join-Path $workspace '.android-avd'
$env:PATH = "$nodeDir;$(Join-Path $androidSdk 'platform-tools');$env:PATH"
$env:TEMP = Join-Path $workspace '.tmp'
$env:TMP = $env:TEMP
$env:npm_config_cache = Join-Path $workspace '.npm-cache'
$env:DOTSLASH_CACHE = Join-Path $workspace '.dotslash-cache'
$env:__UNSAFE_EXPO_HOME_DIRECTORY = Join-Path $workspace '.expo-home'
$env:SUPABASE_TELEMETRY_DISABLED = '1'
$env:ANDROID_HOME = $androidSdk
$env:ANDROID_SDK_ROOT = $androidSdk
$env:ANDROID_USER_HOME = $androidUser
$env:ANDROID_EMULATOR_HOME = $androidUser
$env:ANDROID_AVD_HOME = Join-Path $androidUser 'avd'
$env:ANDROID_SDK_HOME = $androidUser
New-Item -ItemType Directory -Force -Path $env:TEMP, $env:npm_config_cache, $env:DOTSLASH_CACHE, $env:__UNSAFE_EXPO_HOME_DIRECTORY, $androidUser | Out-Null

Push-Location $workspace
try {
  if ($Target -eq 'android') {
    $adb = Join-Path $androidSdk 'platform-tools\adb.exe'
    $emulator = Join-Path $androidSdk 'emulator\emulator.exe'
    if (-not (Test-Path -LiteralPath $adb) -or -not (Test-Path -LiteralPath $emulator)) {
      throw 'The Android SDK and emulator must be installed under .android-sdk on E:.'
    }
    $devices = & $adb devices
    if (-not ($devices -match '^emulator-\d+\s+device$')) {
      $emulatorProcess = Start-Process -FilePath $emulator -ArgumentList @(
        '-avd', 'BoloVyapar_API35', '-no-window', '-no-audio',
        '-gpu', 'swiftshader', '-feature', '-Vulkan', '-no-snapshot', '-no-metrics'
      ) -WindowStyle Hidden -PassThru
      $ready = $false
      for ($attempt = 0; $attempt -lt 90; $attempt++) {
        if ($emulatorProcess.HasExited) { throw 'Android emulator exited before boot completed.' }
        if ((& $adb shell getprop sys.boot_completed 2>$null) -eq '1') {
          $ready = $true
          break
        }
        Start-Sleep -Seconds 2
      }
      if (-not $ready) { throw 'Android emulator did not finish booting within 3 minutes.' }
    }
    & (Join-Path $nodeDir 'npm.cmd') run android -w mobile -- --port $Port --lan
    exit $LASTEXITCODE
  }
  & (Join-Path $nodeDir 'npm.cmd') run "dev:$Target"
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
