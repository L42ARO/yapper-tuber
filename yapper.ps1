# Starts YAPPER: the server plus the always-on-top overlay.
# Builds yapper.exe first if it is missing or the Rust code changed since the
# last build. Chrome only opens when you click Open YAPPER in the overlay.
$ErrorActionPreference = 'Stop'
$project = Join-Path $PSScriptRoot 'yapper'
$exe = Join-Path $project 'target\release\yapper.exe'

$needsBuild = !(Test-Path -LiteralPath $exe)
if (!$needsBuild) {
    $built = (Get-Item -LiteralPath $exe).LastWriteTime
    $sources = @(Get-ChildItem -LiteralPath (Join-Path $project 'src') -Recurse -File) + @(Get-Item -LiteralPath (Join-Path $project 'Cargo.toml'))
    $needsBuild = [bool]($sources | Where-Object { $_.LastWriteTime -gt $built })
}
if ($needsBuild) {
    Write-Host 'Building yapper.exe...'
    Push-Location -LiteralPath $project
    try {
        cargo build --release
        if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
    } finally {
        Pop-Location
    }
}

if (Get-Process -Name yapper -ErrorAction SilentlyContinue) {
    Write-Host 'YAPPER is already running.'
    return
}
Start-Process -FilePath $exe -WorkingDirectory $PSScriptRoot
