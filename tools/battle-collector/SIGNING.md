# Windows 发布签名与杀毒验证

自写采集器可使用可信代码签名证书进行 Authenticode 签名。目前没有可用的代码签名证书，用户选择按普通未签名绿色软件发行，正式签名作为后续选项。用户本机使用火绒，按用户要求不刻意做额外杀毒测试；当前构建不声称“已有效签名”或“已通过杀毒扫描”。

## 本地证书或硬件令牌

证书应由可信 CA 签发，已经安装在 `CurrentUser\My` 或 `LocalMachine\My`，带 Code Signing EKU、有效期内且有可用私钥。硬件令牌的私钥可以由证书存储中的 provider 提供，签名时可能需要用户在厂商窗口输入 PIN。脚本不接收 PFX 密码、不创建自签证书、不导入根证书，也不改变系统信任设置。

安装官方 Windows SDK 的 x64 SignTool 后，对完整发布目录执行：

```powershell
.\sign-windows.ps1 -OutputDirectory '.\artifacts\windows-x64' -CertificateThumbprint '替换为40位证书指纹' -CertificateStore CurrentUser -TimestampUrl 'https://timestamp.digicert.com'
```

可用 `-SignToolPath 'C:\Program Files (x86)\Windows Kits\10\bin\实际版本\x64\signtool.exe'` 指定工具。脚本验证工具为 x64 且具有有效 Microsoft 签名；证书链需要能够完成在线吊销检查。遇到证书、缺文件、信任链、时间戳或验证错误时安全失败，不会降级到自签或跳过检查。

脚本仅对七个自写二进制签名：主程序 exe/dll 和 Core.dll，Replay exe/dll 和其 Core.dll，以及 IdentityBridge.exe。不会修改 .NET 运行库、Newtonsoft.Json 或用户的 HearthMirror。它用 SHA256 文件摘要、RFC 3161 时间戳及 SHA256 时间戳摘要，然后逐个运行 `signtool verify /pa /all /v` 并检查 Authenticode 签名、签名者及时间戳证书。

完成后 `signatures.json` 记录每个文件最终 SHA256、签名者 subject/issuer、验证状态、时间戳签名者和工具验证输出。`timestamp.verifiedAtUtc` 是本次验证时间；真实签署/时间戳时间以验证输出为准。中途失败可能有部分文件已签名，清单明确为 `state=failed`，该目录不能作为完整验证的正式发布包。预检失败不会修改发布文件。

若使用云签名，应把相同的七个文件交给已配置的官方云签名工具，按该服务真实文档选择账号/证书、SHA256 与 RFC 3161 时间戳，然后逐个验证签名并记录最终文件哈希。当前脚本仅支持 Windows 证书存储，不声称已配置任何云签名服务。

## 签名和安全扫描分别验证

有效数字签名证明发布者和文件完整性，不保证 SmartScreen 已积累信誉，也不能保证所有杀毒产品均不报警。发布前应对**最终已签名文件**运行用户选择的、已启用且病毒库更新的常规杀毒软件，记录引擎名称、版本、扫描日期、扫描范围、结果和与 `signatures.json` 一致的 SHA256。不能把“没有运行杀毒引擎”记作通过，也不关闭防护或增加排除项来制造通过结果。

自写采集器不加壳、不注入游戏、不自动下载第三方读取库，没有网站上传。IdentityLibraries 中的 HearthMirror/native DLL 按用户对朋友提供 bg_tool 的明确授权随本机发行包复用；它们不因采集器的签名而获得同样的签名或安全保证。更广泛分发时应保留原依赖授权。
