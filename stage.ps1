# Starts Stick Stage: the server plus the always-on-top overlay.
# Builds stage.exe first if it is missing or the Rust code changed since the
# last build. Chrome only opens when you click Open stage in the overlay.
$ErrorActionPreference = 'Stop'
$project = Join-Path $PSScriptRoot 'stage'
$exe = Join-Path $project 'target\release\stage.exe'

$needsBuild = !(Test-Path -LiteralPath $exe)
if (!$needsBuild) {
    $built = (Get-Item -LiteralPath $exe).LastWriteTime
    $sources = @(Get-ChildItem -LiteralPath (Join-Path $project 'src') -Recurse -File) + @(Get-Item -LiteralPath (Join-Path $project 'Cargo.toml'))
    $needsBuild = [bool]($sources | Where-Object { $_.LastWriteTime -gt $built })
}
if ($needsBuild) {
    Write-Host 'Building stage.exe...'
    Push-Location -LiteralPath $project
    try {
        cargo build --release
        if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
    } finally {
        Pop-Location
    }
}

if (Get-Process -Name stage -ErrorAction SilentlyContinue) {
    Write-Host 'Stick Stage is already running.'
    return
}
Start-Process -FilePath $exe -WorkingDirectory $PSScriptRoot
