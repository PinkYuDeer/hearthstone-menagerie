[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$CertificateChain,
    [Parameter(Mandatory=$true)][string]$CertificateKey,
    [switch]$CheckOnly
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '../companion/paths.ps1')
$workspaceRoot=$zooPaths.repositoryRoot
$runtimePath=Join-Path $zooPaths.legacyBetaDataRoot 'runtime.json'
$certificatePath=(Resolve-Path -LiteralPath $CertificateChain -ErrorAction Stop).Path
$keyPath=(Resolve-Path -LiteralPath $CertificateKey -ErrorAction Stop).Path
foreach($certificateFile in @($certificatePath,$keyPath)) {
    if(-not(Test-Path -LiteralPath $certificateFile -PathType Leaf)) { throw '证书和私钥必须是现有文件。' }
}
$caddyPath=(Get-Command caddy -ErrorAction Stop).Source
$runtime=Get-Content -LiteralPath $runtimePath -Raw | ConvertFrom-Json
if($runtime.httpsProxyToken -notmatch '^[a-f0-9]{64}$') { throw '请先启动正式内测服务以准备TLS代理凭据。' }
$proxyEnvironment=@{ ZOO_FORMAL_CERT_CHAIN=$certificatePath.Replace('\','/'); ZOO_FORMAL_CERT_KEY=$keyPath.Replace('\','/'); ZOO_FORMAL_HTTPS_PROXY_TOKEN=$runtime.httpsProxyToken }
if($CheckOnly) { Write-Output 'HTTPS_PROXY_CONFIG_READY 127.0.0.1:8443 -> 127.0.0.1:4175'; return }
if(@(Get-NetTCPConnection -State Listen -LocalPort 8443 -ErrorAction SilentlyContinue).Count) { throw '8443已被占用，未停止或替换任何代理。' }
$serviceDirectory=$zooPaths.legacyBetaDataRoot
$proxyProcess=Start-Process -FilePath $caddyPath -ArgumentList @('run','--config',('"'+(Join-Path $zooPaths.configRoot 'deploy/Caddyfile.example')+'"'),'--adapter','caddyfile') `
    -Environment $proxyEnvironment -WorkingDirectory $workspaceRoot -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $serviceDirectory 'https-proxy.log') -RedirectStandardError (Join-Path $serviceDirectory 'https-proxy-error.log')
for($attempt=0;$attempt -lt 30;$attempt++) {
    $proxyProcess.Refresh()
    if($proxyProcess.HasExited) { throw 'TLS代理启动失败，请查看https-proxy-error.log；未输出私钥或代理凭据。' }
    if(@(Get-NetTCPConnection -State Listen -LocalPort 8443 -ErrorAction SilentlyContinue | Where-Object OwningProcess -EQ $proxyProcess.Id).Count) {
        Write-Output 'HTTPS_PROXY_LISTENING 127.0.0.1:8443; forward a TLS tunnel here and run probe.mjs.'
        return
    }
    Start-Sleep -Milliseconds 200
}
throw 'TLS代理尚未监听，请查看https-proxy-error.log。'
