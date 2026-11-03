param(
  [ValidateSet('api', 'mobile', 'web', 'android', 'android-build', 'android-standalone')]
  [string]$Target = 'web',
  [int]$Port = 8082,
  [ValidateSet('x86_64', 'arm64-v8a')]
  [string]$AndroidArchitecture = 'x86_64'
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
  if ($Target -in @('android', 'android-build', 'android-standalone')) {
    $adb = Join-Path $androidSdk 'platform-tools\adb.exe'
    $emulator = Join-Path $androidSdk 'emulator\emulator.exe'
    if (-not (Test-Path -LiteralPath $adb) -or -not (Test-Path -LiteralPath $emulator)) {
      throw 'The Android SDK and emulator must be installed under .android-sdk on E:.'
    }
    if ($Target -in @('android-build', 'android-standalone')) {
      # Compile before starting the emulator so the native compiler has memory.
      # Gradle rejects the legacy SDK_HOME variable used by ADB.
      Remove-Item Env:ANDROID_SDK_HOME -ErrorAction SilentlyContinue
      $jdk17 = Get-ChildItem -LiteralPath (Join-Path $workspace '.tools\jdk17') -Directory -ErrorAction SilentlyContinue |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'bin\java.exe') } |
        Select-Object -First 1
      if (-not $jdk17) { throw 'Install JDK 17 under .tools\jdk17 on E: before building Android.' }
      $env:JAVA_HOME = $jdk17.FullName
      $env:PATH = "$(Join-Path $env:JAVA_HOME 'bin');$env:PATH"
      $env:GRADLE_USER_HOME = Join-Path $workspace '.gradle-cache'
      if ($Target -eq 'android-standalone') {
        $env:EXPO_PUBLIC_API_URL = 'https://bolovyapar-preview.vercel.app'
        $env:NODE_ENV = 'production'
      }
      $env:CMAKE_BUILD_PARALLEL_LEVEL = '1'
      New-Item -ItemType Directory -Force $env:GRADLE_USER_HOME | Out-Null
      $mobileDir = Join-Path $workspace 'mobile'
      $nativeDir = Join-Path $mobileDir 'android'
      if (-not (Test-Path -LiteralPath (Join-Path $nativeDir 'gradlew.bat'))) {
        Push-Location $mobileDir
        try {
          & (Join-Path $workspace 'node_modules\.bin\expo.cmd') prebuild --platform android --no-install
          if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        } finally { Pop-Location }
      }
      Push-Location $nativeDir
      try {
        $gradleTask = if ($Target -eq 'android-standalone') { 'app:assembleRelease' } else { 'app:assembleDebug' }
        $gradleArgs = @($gradleTask, '-x', 'lint', '-x', 'test', '--configure-on-demand',
          '--build-cache', "-PreactNativeDevServerPort=$Port", "-PreactNativeArchitectures=$AndroidArchitecture",
          '--max-workers=1', '--no-parallel', '--no-daemon')
        & (Join-Path $nativeDir 'gradlew.bat') @gradleArgs
        if ($LASTEXITCODE -ne 0) {
          # Android Gradle Plugin starts Ninja with many compiler jobs even when Gradle has one worker.
          # Retry the generated native project serially on laptops with limited memory.
          $nativeProject = Get-ChildItem -LiteralPath (Join-Path $nativeDir 'app\.cxx') -Filter build.ninja -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.DirectoryName -like "*\$AndroidArchitecture" } |
            Sort-Object LastWriteTime -Descending | Select-Object -First 1
          if ($nativeProject) {
            & (Join-Path $androidSdk 'cmake\3.22.1\bin\ninja.exe') -C $nativeProject.DirectoryName -j 1
            if ($LASTEXITCODE -eq 0) { & (Join-Path $nativeDir 'gradlew.bat') @gradleArgs }
          }
        }
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
      } finally { Pop-Location }
      $env:ANDROID_SDK_HOME = $androidUser
    }
    $available = @((& $adb devices) | ForEach-Object {
      if ($_ -match '^(\S+)\s+device$') { $Matches[1] }
    })
    if (-not $available.Count) {
      if ($Target -eq 'android-standalone') {
        throw 'No authorized Android phone is connected. The APK is built on E: and can be installed after reconnecting it.'
      }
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
      $available = @((& $adb devices) | ForEach-Object {
        if ($_ -match '^(\S+)\s+device$') { $Matches[1] }
      })
    }
    $selectedDevice = @($available | Where-Object { $_ -notmatch '^emulator-' } | Select-Object -First 1)[0]
    if (-not $selectedDevice) { $selectedDevice = $available[0] }
    if (-not $selectedDevice) { throw 'No authorized Android device is connected.' }
    $env:ANDROID_SERIAL = $selectedDevice
    if ($Target -in @('android-build', 'android-standalone')) {
      $apk = if ($Target -eq 'android-standalone') {
        Join-Path $workspace 'mobile\android\app\build\outputs\apk\release\app-release.apk'
      } else {
        Join-Path $workspace 'mobile\android\app\build\outputs\apk\debug\app-debug.apk'
      }
      if (-not (Test-Path -LiteralPath $apk)) { throw 'Android build completed without an APK.' }
      & $adb -s $selectedDevice install -r $apk
      exit $LASTEXITCODE
    }
    # USB reverse works on both an emulator and a physical Android device.
    # Route the app's API and Metro requests through the same local tunnel.
    $env:REACT_NATIVE_PACKAGER_HOSTNAME = '127.0.0.1'
    $env:EXPO_PUBLIC_ANDROID_USB_FORWARDING = 'true'
    & $adb -s $selectedDevice reverse 'tcp:4000' 'tcp:4000' | Out-Null
    & $adb -s $selectedDevice reverse "tcp:$Port" "tcp:$Port" | Out-Null
    & (Join-Path $nodeDir 'npm.cmd') run start -w mobile -- --dev-client --android --port $Port --lan --max-workers 1
    exit $LASTEXITCODE
  }
  & (Join-Path $nodeDir 'npm.cmd') run "dev:$Target"
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
