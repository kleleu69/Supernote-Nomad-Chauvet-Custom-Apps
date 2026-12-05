# Builds ProducteeV Link (companion APK) without Gradle: aapt2 + javac + d8 + zipalign + apksigner.
# Output: companion\build\ProducteeVLink.apk. Install with: adb install -r companion\build\ProducteeVLink.apk
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$bt = Get-ChildItem (Join-Path $sdk 'build-tools') | Sort-Object { [version]$_.Name } | Select-Object -Last 1
$platform = Get-ChildItem (Join-Path $sdk 'platforms') | Sort-Object Name | Select-Object -Last 1
$androidJar = Join-Path $platform.FullName 'android.jar'
$tools = $bt.FullName
$out = Join-Path $here 'build'
$keystore = Join-Path $here '..\android\app\debug.keystore'

if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force "$out\classes", "$out\dex" | Out-Null

function Run($exe, [string[]]$a) {
    & $exe @a
    if ($LASTEXITCODE -ne 0) { throw "$exe failed ($LASTEXITCODE)" }
}

Run (Join-Path $tools 'aapt2.exe') @('link', '-o', "$out\base.apk", '-I', $androidJar, '--manifest', "$here\AndroidManifest.xml")
$src = Get-ChildItem -Recurse "$here\src" -Filter *.java | ForEach-Object FullName
Run 'javac' (@('-source', '8', '-target', '8', '-bootclasspath', $androidJar, '-d', "$out\classes") + $src)
$classes = Get-ChildItem -Recurse "$out\classes" -Filter *.class | ForEach-Object FullName
Run (Join-Path $tools 'd8.bat') (@('--min-api', '26', '--lib', $androidJar, '--output', "$out\dex") + $classes)

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open("$out\base.apk", 'Update')
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$out\dex\classes.dex", 'classes.dex') | Out-Null
$zip.Dispose()

Run (Join-Path $tools 'zipalign.exe') @('-f', '4', "$out\base.apk", "$out\aligned.apk")
Run (Join-Path $tools 'apksigner.bat') @('sign', '--ks', $keystore, '--ks-pass', 'pass:android', '--key-pass', 'pass:android',
    '--ks-key-alias', 'androiddebugkey', '--out', "$out\ProducteeVLink.apk", "$out\aligned.apk")
Write-Host "Built $out\ProducteeVLink.apk"
