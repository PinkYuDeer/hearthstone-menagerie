param([string]$OutputDirectory, [string]$CertificateThumbprint,
    [ValidateSet('CurrentUser', 'LocalMachine')][string]$CertificateStore = 'CurrentUser',
    [string]$IdentityLibraryDirectory)
$ErrorActionPreference = 'Stop'
throw '独立采集器前端构建入口已退役。请使用 tools/zoo-platform/publish-windows.ps1；唯一完整包位于 zoo-work/builds/collector/。Core、Replay 与 IdentityBridge 库项目仍可用于专项开发验证，不另行发布旧前端包。'
