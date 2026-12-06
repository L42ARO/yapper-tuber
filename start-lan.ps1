$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$tlsDirectory = Join-Path $PSScriptRoot '.lan'
New-Item -ItemType Directory -Path $tlsDirectory -Force | Out-Null
if (!(Test-Path -LiteralPath (Join-Path $tlsDirectory 'cert.pem')) -or !(Test-Path -LiteralPath (Join-Path $tlsDirectory 'key.pem'))) {
    $openssl = (Get-Command openssl -ErrorAction SilentlyContinue).Source
    if (!$openssl -and (Test-Path -LiteralPath 'C:\Strawberry\c\bin\openssl.exe')) {
        $openssl = 'C:\Strawberry\c\bin\openssl.exe'
    }
    if (!$openssl) { throw 'OpenSSL is required to generate the local HTTPS certificate.' }
    $addresses = [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) | Where-Object AddressFamily -eq InterNetwork
    $sans = @('DNS:localhost', 'IP:127.0.0.1') + @($addresses | ForEach-Object { 'IP:' + $_.IPAddressToString })
    $configPath = Join-Path $tlsDirectory 'openssl.cnf'
    Set-Content -LiteralPath $configPath -Encoding ascii -Value "[req]`nprompt = no`ndistinguished_name = dn`n[dn]`nCN = Stick Stage LAN"
    & $openssl req -config $configPath -x509 -newkey rsa:2048 -sha256 -nodes -days 365 -keyout (Join-Path $tlsDirectory 'key.pem') -out (Join-Path $tlsDirectory 'cert.pem') -subj '/CN=Stick Stage LAN' -addext ('subjectAltName=' + ($sans -join ','))
    if ($LASTEXITCODE -ne 0) { throw 'Could not generate the local HTTPS certificate.' }
}
node (Join-Path $PSScriptRoot 'serve-lan.mjs')
