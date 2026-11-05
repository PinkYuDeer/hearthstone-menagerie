# Desktop 与 Core 文件归类验收

日期：2026-11-05，America/New_York。按用户要求，把伴侣 Desktop 与 Collector/Core 的平铺文件按职责分组。

## 目录结果

- Desktop 的50个源码/XAML文件分入 `Shell/`（8）、`Runtime/`（8）、`Main/`（9）、`Presentation/`（10）、`Updates/`（3）、`Overlay/`（10）、`Controls/`（2）。根保留项目与manifest，Assets独立保留；App与MainWindow的XAML、code-behind及partial各自相邻，共享控件不归入单一窗口。
- Core的50个C#文件分入 `Cards/`（5）、`Identity/`（4）、`Models/`（2）、`Replay/`（2），以及 `Engine/`。Engine根5个协调/状态文件，其下为Combat（7）、Recruitment（6）、Selection（3）、Entities（7）、Players（4）、Logs（5）；27个CollectorEngine partial均位于Engine父目录内。根保留Core.csproj和Data。
- 100个文件移动前后逐一核对大小及SHA256，全部一致；没有改命名空间、程序集或XAML类名。移动清单在 `zoo-work/logs/companion-file-groups/moves-20261105.json`。
- 同步身份桥的NativeWarbandRaceRules链接、GeneratedEvents生成目标及5个历史源码链接。路径映射只更新100个value，旧key、base和removed不变；卡数据说明中的现行路径一并修正。

## 验证

- 九项目Release solution build成功，0错误、1条既有 `Update/RuntimePrerequisite.cs:68` 的CS8619警告。未变的Launcher/UpdateWorker产物复用，未重复编译。构建日志在 `zoo-work/logs/companion-file-groups/build-release-20261105.log`。
- beta lint、99份源码变更检查、248模块/937导入解析、改动Node脚本语法及 `generate-events.mjs --check` 通过；生成器核对1种事件payload，既有wire ID未变；git diff检查通过。
- 使用新构建的Desktop执行隔离登录预览：`--smoke-ui --preview-scene login`，独立数据路径，固定到无服务的回环端口。进程正常退出，预览20项全部通过；XAML与品牌资源实际加载、截图已核对，没有启动Agent或创建临时数据目录。
- 预览报告及截图为 `zoo-work/logs/companion-file-groups/login-preview.json`、`login-preview.png`，没有使用真实玩家账号或生产数据。
- 主站仅同步事实与唯一进度，smoke为41/41文件、534/534用例通过、0跳过；证据在 `zoo-work/logs/optimization/smoke-2026-11-05T08-19-52-315Z.json`。beta旧测试仍按T重写，未记为beta冒烟通过。
- 本次没有重新打包/签名/发布伴侣，没有停启网站服务；隔离预览不代表完整实局和真实登录上传验收。
