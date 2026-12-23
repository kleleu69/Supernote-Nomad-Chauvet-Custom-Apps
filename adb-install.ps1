<#
.SYNOPSIS
    Build and ADB-install Supernote Nomad custom apps.

.PARAMETER App
    Which app to install: icloud | gantt | classwiz | cfx9960gt | github | all
    Default: icloud

.PARAMETER Variant
    Build variant: debug | release
    Default: debug

.PARAMETER Build
    Whether to run Gradle before installing.
    Default: true

.PARAMETER WifiAddress
    Device hostname or IPv4 address, optionally followed by :port (default 5555).

.PARAMETER EnableWifi
    Enable ADB over TCP/IP on the USB-connected device before connecting.

.PARAMETER AcceptInsecureWifi
    Accept the risks of legacy ADB over Wi-Fi without an interactive prompt.

.PARAMETER Device
    ADB serial to select for USB installation or USB-assisted Wi-Fi setup.

.EXAMPLE
    # Install GitHub client debug build
    powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App github -Variant debug

    # Install all apps
    powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App all -Variant debug

    # Skip build and install a pre-built APK
    powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App github -Variant debug -Build false

    # Install over Wi-Fi after wireless debugging has been set up
    powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App github -Build false -WifiAddress 192.168.1.42:5555
#>

param(
    [ValidateSet("icloud", "gantt", "classwiz", "cfx9960gt", "github", "all")]
    [string]$App = "icloud",

    [ValidateSet("debug", "release")]
    [string]$Variant = "debug",

    [string]$Build = "true",

    [string]$WifiAddress,

    [switch]$EnableWifi,

    [switch]$AcceptInsecureWifi,

    [string]$Device
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if ($EnableWifi -and -not $WifiAddress) {
    throw "-EnableWifi requires -WifiAddress."
}
if ($AcceptInsecureWifi -and -not $EnableWifi) {
    throw "-AcceptInsecureWifi requires -EnableWifi."
}
if ($WifiAddress -and $Device -and -not $EnableWifi) {
    throw "-Device selects the USB device for -EnableWifi; omit it when connecting directly to Wi-Fi."
}
if ($WifiAddress) {
    if ($WifiAddress -notmatch '^([a-zA-Z0-9][a-zA-Z0-9.-]*)(?::([0-9]{1,5}))?$') {
        throw "Invalid -WifiAddress. Use a hostname or IPv4 address, optionally followed by :port."
    }
    $hostName = $Matches[1]
    $port = if ($Matches[2]) { [int]$Matches[2] } else { 5555 }
    if ($port -lt 1 -or $port -gt 65535) { throw "Wi-Fi port must be between 1 and 65535." }
    $wifiSerial = "${hostName}:$port"
}

# ── ADB discovery ────────────────────────────────────────────────────────────
function Find-Adb {
    $candidates = @(
        "adb",
        "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe",
        "$env:ProgramFiles\Android\platform-tools\adb.exe",
        "$env:ProgramFiles(x86)\Android\platform-tools\adb.exe"
    )
    foreach ($c in $candidates) {
        try {
            $null = & $c version 2>&1
            return $c
        } catch { }
    }
    throw "adb not found. Install Android SDK Platform-Tools and ensure it is on PATH."
}

$adb = Find-Adb
Write-Host "Using ADB: $adb" -ForegroundColor Cyan

if ($WifiAddress) {
    if ($EnableWifi) {
        Write-Warning "Legacy Wi-Fi ADB is unencrypted and may allow other network users to access this device without authorization. Use only a trusted network; prefer USB or paired Wireless debugging. Disable it immediately after use."
        if (-not $AcceptInsecureWifi) {
            $confirmation = Read-Host "Type YES to enable insecure Wi-Fi ADB"
            if ($confirmation -cne "YES") {
                throw "Wi-Fi ADB was not enabled. Confirmation must be YES."
            }
        }
        $usbSelector = @(if ($Device) { "-s"; $Device } else { "-d" })
        Write-Host "Enabling ADB over TCP/IP on the selected USB device (port $port)..." -ForegroundColor Cyan
        & $adb @usbSelector tcpip $port
        if ($LASTEXITCODE -ne 0) { throw "Could not enable ADB over TCP/IP on the USB device." }
    }
    Write-Host "Connecting to $wifiSerial..." -ForegroundColor Cyan
    & $adb connect $wifiSerial
    if ($LASTEXITCODE -ne 0) { throw "ADB connection to $wifiSerial failed." }
    $state = & $adb -s $wifiSerial get-state
    if ($LASTEXITCODE -ne 0 -or ($state -join "`n").Trim() -ne "device") {
        throw "ADB did not connect to $wifiSerial. Check the address, network and device authorization."
    }
    $deviceSelector = @("-s", $wifiSerial)
} elseif ($Device) {
    $deviceSelector = @("-s", $Device)
} else {
    $deviceSelector = @()
}

# ── App definitions ──────────────────────────────────────────────────────────
$apps = @{
    icloud  = @{ dir = "applefiles-icloud-android"; apk = "app/build/outputs/apk/$Variant/app-$Variant.apk" }
    gantt   = @{ dir = "ganttproject";        apk = "app/build/outputs/apk/$Variant/app-$Variant.apk" }
    classwiz = @{ dir = "classwiz-calculator"; apk = "app/build/outputs/apk/$Variant/app-$Variant.apk" }
    cfx9960gt = @{ dir = "cfx9960gt-calculator"; apk = "app/build/outputs/apk/$Variant/app-$Variant.apk" }
    github  = @{ dir = "github-client";       apk = "app/build/outputs/apk/$Variant/app-$Variant.apk" }
}

$targets = if ($App -eq "all") { $apps.Keys } else { @($App) }

foreach ($name in $targets) {
    $info   = $apps[$name]
    $dir    = Join-Path $PSScriptRoot $info.dir
    $apkRel = $info.apk
    $apkAbs = Join-Path $dir $apkRel

    Write-Host "`n=== $name ($Variant) ===" -ForegroundColor Yellow

    if (-not (Test-Path $dir)) {
        Write-Warning "  Directory not found: $dir — skipping."
        continue
    }

    # ── Build ────────────────────────────────────────────────────────────────
    if ($Build -eq "true") {
        Write-Host "  Building..." -ForegroundColor Gray
        $gradlew = Join-Path $dir "gradlew.bat"
        if (-not (Test-Path $gradlew)) { $gradlew = Join-Path $dir "gradlew" }
        $task = if ($Variant -eq "release") { "assembleRelease" } else { "assembleDebug" }
        Push-Location $dir
        try {
            & $gradlew $task --no-daemon
            if ($LASTEXITCODE -ne 0) { throw "Gradle build failed for $name" }
        } finally { Pop-Location }
    }

    # ── Sign unsigned release APK with debug keystore ────────────────────────
    if ($Variant -eq "release" -and (Test-Path $apkAbs)) {
        $aligned = $apkAbs -replace "\.apk$", "-aligned.apk"
        $signed  = $apkAbs -replace "\.apk$", "-signed.apk"
        $ks = "$env:USERPROFILE\.android\debug.keystore"
        if (Test-Path $ks) {
            Write-Host "  Signing with debug keystore..." -ForegroundColor Gray
            & zipalign -f 4 $apkAbs $aligned
            if ($LASTEXITCODE -ne 0) { throw "zipalign failed for $name (exit $LASTEXITCODE)" }
            & apksigner sign --ks $ks --ks-pass pass:android --key-pass pass:android --out $signed $aligned
            if ($LASTEXITCODE -ne 0) { throw "apksigner failed for $name (exit $LASTEXITCODE)" }
            $apkAbs = $signed
        }
    }

    if (-not (Test-Path $apkAbs)) {
        Write-Warning "  APK not found at $apkAbs — skipping install."
        continue
    }

    # ── Wait for device ──────────────────────────────────────────────────────
    Write-Host "  Waiting for Supernote connection..." -ForegroundColor Gray
    & $adb @deviceSelector wait-for-device
    if ($LASTEXITCODE -ne 0) { throw "ADB could not reach the selected device." }

    # ── Install ──────────────────────────────────────────────────────────────
    Write-Host "  Installing $apkAbs..." -ForegroundColor Gray
    & $adb @deviceSelector install -r $apkAbs
    if ($LASTEXITCODE -eq 0) {
        Write-Host "  ✓ Installed $name successfully." -ForegroundColor Green
    } else {
        Write-Error "  ✗ adb install failed for $name (exit $LASTEXITCODE)."
    }
}

Write-Host "`nDone." -ForegroundColor Cyan
