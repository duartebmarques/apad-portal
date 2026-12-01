# APAD on Windows when Bun is not there yet (R10/R11). Run by "Start APAD (Windows).vbs" (hidden window).
# Asks, then downloads the official Bun release into runtime\ (https + published SHA-256), with message boxes.
# Works in Windows PowerShell 5.1 (every Windows 10/11) and PowerShell 7. Exit code 0 = runtime\bun.exe is ready.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # PS 5.1 downloads crawl with the progress bar on
$dir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
# D60: this script's only own file place is PERSONAL\launch (the program part is never written)
$personal = Join-Path $dir 'PERSONAL'
$state = Join-Path $personal 'launch'
$size = 'about 55 MB'

function Box([string]$text, [string]$title, [string]$buttons = 'OK', [string]$icon = 'Information') {
  if ($env:APAD_GUI_LOG) {   # tests: record instead of showing
    [System.IO.File]::AppendAllText($env:APAD_GUI_LOG, "$icon | $title | $text`n")
    if ($buttons -eq 'YesNo') { return ($env:APAD_GUI_ANSWER -eq 'yes') } else { return $true }
  }
  if ($env:APAD_TEST_NO_OPEN) {   # QJ-14 test switch: nothing opens on the desktop; one line instead
    [Console]::Error.WriteLine("apad: APAD_TEST_NO_OPEN - would open a message box: $title - $text")
    if ($buttons -eq 'YesNo') { return ($env:APAD_GUI_ANSWER -eq 'yes') } else { return $true }
  }
  Add-Type -AssemblyName System.Windows.Forms
  $r = [System.Windows.Forms.MessageBox]::Show($text, $title, $buttons, $icon)
  return ($r -eq 'Yes' -or $r -eq 'OK')
}

# QF-01: a FILE named PERSONAL (or PERSONAL\launch) is set aside, never deleted
foreach ($d in @($personal, $state)) {
  if ((Test-Path -LiteralPath $d) -and -not (Test-Path -LiteralPath $d -PathType Container)) {
    Rename-Item -LiteralPath $d -NewName ((Split-Path -Leaf $d) + '.not-a-folder-' + (Get-Date -Format 'yyMMdd-HHmmss'))
  }
  if (-not (Test-Path -LiteralPath $d -PathType Container)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
}

# one double-click at a time: the second waits for the first one's download
$mutexName = 'Local\APAD-bun-' + [Math]::Abs($dir.ToLowerInvariant().GetHashCode())
$mutex = New-Object System.Threading.Mutex -ArgumentList $false, $mutexName
if (-not $mutex.WaitOne(0)) { [void]$mutex.WaitOne(180000); if (Test-Path -LiteralPath (Join-Path $dir 'runtime\bun.exe')) { exit 0 } else { exit 1 } }
try {
  if (-not (Box "APAD runs on Bun, which is not on this computer yet. Download the official Bun release ($size) into the APAD folder now?" 'APAD needs Bun' 'YesNo' 'Question')) {
    [void](Box 'APAD cannot start without Bun. Double-click Start APAD again to download it, or copy bun.exe into the runtime folder of APAD.' 'APAD needs Bun' 'OK' 'Error')
    exit 1
  }
  $asset = 'bun-windows-x64'
  if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { $asset = 'bun-windows-aarch64' }
  else {
    # processors without AVX2 need the baseline build (IsProcessorFeaturePresent 40 = AVX2)
    try {
      Add-Type -Namespace Apad -Name Cpu -MemberDefinition '[DllImport("kernel32.dll")] public static extern bool IsProcessorFeaturePresent(uint f);'
      if (-not [Apad.Cpu]::IsProcessorFeaturePresent(40)) { $asset = 'bun-windows-x64-baseline' }
    } catch { $asset = 'bun-windows-x64-baseline' }
  }
  # D79: the Bun version this APAD was tested with (server\bun.version); the latest only when that file is unreadable
  $pin = ''; try { $pin = ([System.IO.File]::ReadAllText((Join-Path $dir 'server\bun.version'))).Trim() } catch { }
  $base = if ($pin -match '^\d+\.\d+\.\d+$') { "https://github.com/oven-sh/bun/releases/download/bun-v$pin" } else { 'https://github.com/oven-sh/bun/releases/latest/download' }
  if ($env:APAD_TEST -eq '1' -and $env:APAD_BUN_BASE_URL) { $base = $env:APAD_BUN_BASE_URL } # a test run only (server/testswitch.ts)
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('apad-bun-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  try {
    # .NET only (no PowerShell modules): works however PowerShell was started
    try {
      $wc = New-Object System.Net.WebClient
      $wc.DownloadFile("$base/$asset.zip", (Join-Path $tmp 'b.zip'))
      $sums = $wc.DownloadString("$base/SHASUMS256.txt")
    } catch {
      [void](Box 'Bun could not be downloaded (no internet connection?). Try again later, or copy bun.exe into the runtime folder of APAD.' 'Download failed' 'OK' 'Error'); exit 1
    }
    $want = ''
    foreach ($l in ($sums -split "`n")) { $p = $l.Trim() -split '\s+'; if ($p.Count -eq 2 -and $p[1] -eq "$asset.zip") { $want = $p[0].ToLowerInvariant() } }
    $fs = [System.IO.File]::OpenRead((Join-Path $tmp 'b.zip'))
    try { $got = -join ([System.Security.Cryptography.SHA256]::Create().ComputeHash($fs) | ForEach-Object { $_.ToString('x2') }) } finally { $fs.Dispose() }
    if (-not $want -or $want -ne $got) { [void](Box 'The downloaded Bun did not match its published checksum, so it was not used.' 'Download rejected' 'OK' 'Error'); exit 1 }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $tmp 'b.zip'), (Join-Path $tmp 'x'))
    $rt = Join-Path $dir 'runtime'
    New-Item -ItemType Directory -Force -Path $rt | Out-Null
    Copy-Item -LiteralPath (Join-Path $tmp "x\$asset\bun.exe") -Destination (Join-Path $rt 'bun.exe.tmp') -Force
    Move-Item -LiteralPath (Join-Path $rt 'bun.exe.tmp') -Destination (Join-Path $rt 'bun.exe') -Force
    $v = & (Join-Path $rt 'bun.exe') --version 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $v) { [void](Box 'Bun was downloaded but does not run here. If your organisation manages this computer, ask them to allow programs in the APAD folder.' 'APAD needs Bun' 'OK' 'Error'); exit 1 }
    exit 0
  } finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
} finally { $mutex.ReleaseMutex() }
