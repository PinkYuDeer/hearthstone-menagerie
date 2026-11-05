# 伴侣源码目录简化验收

日期：2026-11-05，America/New_York。用户要求去掉 companion 源码目录的 Zoo. 点分前缀，Agent 的 Contracts 放到其下方。

- 目录为 `Agent/Contracts/`、`Collector/{Core,Windows,Replay,IdentityBridge}/`、`Desktop/`、`Launcher/`、`Update/`、`Shared/`；七份项目文件使用所在目录短名，解决方案改为 `Companion.slnx`。旧 Zoo.* 目录和项目文件已不存在。
- 同步相对项目引用、共享源码引用、发布/生成脚本、CI 与现行文档；历史记录仅修正源码链接目标，保留历史命令与验收语义。
- `config/layout-baseline.json` 的201个当前路径更新；旧key、base、removed完全不变。按Git换行规范化比较，193份文件内容未变，8份改动为7个项目文件及Desktop的开发启动路径。
- Agent默认源码枚举排除 `Contracts/**`，通过项目引用加载 Contracts；MSBuild 实际枚举46份Agent源码，无Contracts子目录源码。开发启动改用 `build/bin/Agent/` 和 `build/bin/IdentityBridge/`。
- 项目短名对应 `build/bin/`、`build/obj/` 下短名输出；显式保留现有程序集、命名空间与资源逻辑名，避免源码目录改名影响已签名更新、IPC或资源加载。Collector版本与产品元数据改按目录归属判断。
- `dotnet build src/main/companion/Companion.slnx -c Release -m:1` 覆盖九项目并成功，0错误，1条既有 `RuntimePrerequisite.cs:68` 的CS8619警告；日志在 `zoo-work/logs/companion-layout/build-release-20261105.log`。Launcher与UpdateWorker各执行一次纯编译成功，输出 `build/bin/Launcher/Release/`。
- beta lint、191份源码变更检查、248模块/937导入解析、370份Node语法、18份PowerShell及8份Python静态解析均通过；`git diff --check`通过。
- 主站仅同步命名事实与唯一进度，smoke为41/41文件、534/534用例通过，0跳过；证据在 `zoo-work/logs/optimization/smoke-2026-11-05T08-09-35-301Z.json`。beta旧测试入口仍按待办T重写，未记为beta冒烟通过。
- 本次未打包、签名或发布伴侣，未启动伴侣或修改生产数据，未停启网站服务；构建成功不代表完整实局或伴侣运行验收。
