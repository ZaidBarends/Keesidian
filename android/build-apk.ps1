# Builds the web app for Android, bundles it into the APK and writes ..\dist\Keesidian.apk
# Usage: .\build-apk.ps1 [-SkipWeb]
param([switch]$SkipWeb)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$root = Split-Path $here -Parent
$www  = Join-Path $here 'app\src\main\assets\www'

if (-not $SkipWeb) {
  Write-Host '==> Building web app (build:android)'
  Push-Location (Join-Path $root 'web'); try { npm run build:android; if ($LASTEXITCODE) { throw 'web build failed' } } finally { Pop-Location }
}
$dist = Join-Path $root 'web\dist-android'
if (-not (Test-Path (Join-Path $dist 'index.html'))) { throw 'web\dist-android\index.html missing' }

Write-Host '==> Copying web build to assets/www'
if (Test-Path $www) { Remove-Item $www -Recurse -Force }
New-Item -ItemType Directory -Force $www | Out-Null
Copy-Item (Join-Path $dist '*') $www -Recurse -Force

Write-Host '==> Gradle assembleDebug'
Push-Location $here; try { & .\gradlew.bat assembleDebug --no-daemon; if ($LASTEXITCODE) { throw 'gradle failed' } } finally { Pop-Location }

New-Item -ItemType Directory -Force (Join-Path $root 'dist') | Out-Null
Copy-Item (Join-Path $here 'app\build\outputs\apk\debug\app-debug.apk') (Join-Path $root 'dist\Keesidian.apk') -Force
Write-Host "==> APK: $(Join-Path $root 'dist\Keesidian.apk')"
