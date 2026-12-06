# Opens Stick Stage in its own Chrome window that keeps running when it is
# covered, minimized, or in the background. Normal Chrome pauses drawing and
# slows timers for windows it thinks nobody can see, which freezes the rig in
# window capture. Start the server with start-lan.ps1 first.
#
# The flags only apply to a fresh Chrome process, so this uses its own profile
# folder (.chrome-stage) instead of your everyday Chrome. Camera permission and
# the certificate warning are asked once and then remembered in that profile.
param([string]$Url = 'https://localhost:8765')

$ErrorActionPreference = 'Stop'
$chrome = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (!$chrome) { throw 'Google Chrome was not found.' }

$profileDir = Join-Path $PSScriptRoot '.chrome-stage'
Start-Process -FilePath $chrome -ArgumentList @(
    "--user-data-dir=`"$profileDir`"",
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling',
    '--no-first-run',
    '--no-default-browser-check',
    "--app=$Url"
)
