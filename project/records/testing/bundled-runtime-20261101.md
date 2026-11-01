# 自带运行环境与基础.NET检测（2026-11-01）

## 优先完整包

- 用户先要求发布包含依赖的包，再继续修复已装runtime仍提示未部署的问题。Windows发布默认改为self-contained x64，Desktop和Agent共同携带.NET10；显式 `-SelfContained:$false` 仍可构建共享运行时模式，模式纳入输入指纹。
- 分发校验同时支持两个明确模式：共享包禁止混入CLR；自带包要求两进程includedFramework版本一致、核心原生文件完整且x64。签名清单、更新blob和完整ZIP涵盖运行时文件，不携带本机配置或数据。
- 发布工具缓存/失败保护回归2/2、运行环境分发回归5/5、内测smoke477/477通过，均零跳过；定向ESLint通过。
- 首次默认构建的Desktop迁移测试遇到隔离目录MoveDirectory访问被拒，构建中止，未替换旧包；该次不计通过。保持输入冻结后串行重新运行默认完整构建。
- 第二次完整构建因Agent锁文件在非RID测试和win-x64发布restore间自动变化，被指纹保护中止；保留锁文件原始7行删除补丁，在发布前完成RID restore以稳定初始输入。第三次Launcher进程异常退出，独立原样重跑通过；失败均不计通过。
- 第四次完成构建与分发后，实际启动发现两项目既有 `AppHostDotNetSearch=Global` 使SCD从系统根寻找hostpolicy并失败；立即将该feed、ZIP及receipt移入共享隔离备份，没有向用户提供此包。改为SCD仅AppLocal、共享包仍Global；加入签名/发布前Agent和Desktop实际启动及包内CLR轨迹检查，阻断同类错误。修复后专项7/7、smoke477/477零跳过通过，继续默认完整构建。
- 第五次默认完整构建通过（Agent165/165、Desktop661、Identity117、Launcher及更新器runner；既有symlink子夹具权限跳过另记，不计通过），发布前两进程实际加载包内CLR成功；发布后再次在错误DOTNET_ROOT下启动两进程，签名应用240文件、blob与完整ZIP245文件逐一一致，公网签名清单一致。
- 首个可交付自带包：0.1.33/build1793535001711，releaseId `ade3e01a92642bf8a3567cf0ec01fec7`，ZIP51278268字节，SHA256 `948c9518aa5d60bf3fce7b0f56f2b727e415313a0e95558bdae6b5b07630dd66`。下载入口 `https://test.pinkyudeer.asia/companion/download` 已提供用户，完整解压后运行Zoo.exe；现场朋友电脑启动仍待回报。
- 可携带候选测试最初误指向保留本机配置的安装目录，被正确拒绝；改为解压真实下载ZIP后8/8零跳过通过。主站仅进度文档，smoke475/475零跳过通过。实启动登录页截图已目检；lint/source通过。构建自动restore产生的锁文件差异不纳入任务提交，其他会话UI与.claude修改保留。

## 原因证据

- 用户截图安装器是 `aspnetcore-runtime-10.0.14-win-x64.exe`，不是基础.NET Runtime安装器。微软官方ASP.NET包11271088字节，SHA512与release metadata一致；只读解析Burn Chain仅含一个ASP.NET MSI，其146文件不含dotnet.exe、hostfxr.dll、coreclr.dll或System.Private.CoreLib.dll。
- ASP.NET共享框架不能替代伴侣依赖的Microsoft.NETCore.App。Windows Hosting Bundle与Desktop Runtime包含基础.NET，独立ASP.NET安装器不包含；修复不得把ASP.NET-only当成成功。
- 官方注册位置为32位registry view的 `InstalledVersions/x64/InstallLocation`，与应用AppHostDotNetSearch=Global保持一致；不为通过检测误认x86或私有DOTNET_ROOT安装。
- 微软页面、官方release metadata、安装器与只读分析保存在 `zoo-work/evidence/runtime-prerequisite-20261101/`，不提交第三方二进制。

## 检测提示修复

- 下载入口直接使用微软基础.NET10 Windows x64稳定安装器，避免用户在总下载页选择独立ASP.NET包。
- 保留既有IsAvailable与Global x64搜索合同；新增诊断用于区分基础缺失、仅ASP.NET、架构不符、安装不完整或无法读取。x86位置只作为说明依据，不满足x64启动要求。
- 首次弹窗立即显示具体原因，重新检测更新状态，仅Available才继续；自带包仍跳过全局依赖要求，非法runtimeconfig仍明确报错。
- 独立只读审查未发现候选补丁会误接受ASP.NET/x86或放宽Global路径。Launcher使用Framework64 csc实际编译并运行原有与新增诊断/UI重试/非法配置/SCD回归，exit0；Windows更新器528/528通过，文件行数199/69/260，git diff --check与source guard通过。
- 第二阶段内测smoke477/477零跳过通过；四种提示窗离屏渲染保存在共享evidence，ASP.NET-only与残缺状态已目检无截断。共享检测实现同时编入Launcher、Update和Desktop。
- 最终默认完整构建及发布前双进程实启动通过；0.1.33/build1793535532433，releaseId `4a56c3d286153237e81ca25b4cabdaaa`。包内运行时10.0.10，240签名应用文件，完整ZIP245文件/51281870字节，SHA256 `0871afe5681f8bc3bfb5e6f8b636265267e457f4ea9c0d34d2ecbca754fed1ed`。
- 最终发布后再次使用错误全局runtime根实际启动Desktop与Agent，确认本地CLR；全部签名文件与blob哈希一致，公网feed200且验签内容一致，下载匿名303至登录、认证页200；真实ZIP解压后候选合同1/1零跳过通过，重复导出reused=true。阶段一交付与阶段二最终记录分别见共享logs中的first-delivered-verification.json与release-verification.json。
- 保留朋友电脑新包启动及后续更新的现场验收；不以本机隔离验收代替现场结果。
- 最终本机Zoo.exe已恢复启动，Desktop与Agent进程存在。锁文件自动restore前的7行删除现场已保存补丁并恢复，不纳入提交；其他会话的4处UI修改和.claude目录保留。
- 自动审批拒绝了任务临时验收副本与失败包的清理命令，仅返回 `blocked by policy`；未重试绕过，临时副本及隔离失败ZIP保留在共享zoo-work，不对外提供。此前2份已提取安装器证据副本的删除同样被拒并保留。源码提交与成功发布不受影响。
