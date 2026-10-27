# 阶段5 · 文件、文档与工程治理

2026-10-27 目录更新：长期知识入口改为 `project/`，本页保留2026-10-24阶段验收的原始状态与勾选；当时“原路径”及运行任务描述不是当前部署事实。新的收纳规则见[协作约束](../../docs/governance/working-agreement.md)，当前路径从[分类入口](../../docs/README.md)查找。

更新：2026-10-24。当前优先事项是文件文档整理。唯一状态与未完成项在主站总进度；本页提供整理合同、证据和工程运行状态，避免把已注册任务与已运行服务混淆。

## 文件与文档整理

- [x] 两站work/outputs及主站16份根测试日志已外迁，先前逐项manifest保留。
- [x] 补整理34棵旧artifacts/bin/obj构建树，4,965,194,076B；同卷移动后逐文件SHA一致，原位置不留副本。
- [x] 主站四份原有未跟踪调查文档保持内容、位置和归属；规则源数据与受控fixture保留。
- [x] 三份代表真实Power.log逐一核对SHA/大小通过，索引与私人样本位于仓库外。
- [x] 两站docs/README、archive索引、协议入口与工作区文件地图齐备；总进度细分阶段0—5。
- [x] 原计划逐字节副本与整理前完整进度快照已归档；历史执行与现行接续分开。
- [x] 在已有主站28/内测55份完成checklist归档基础上，新增归档主站1份旧交付摘要、内测5份验收调查和5份旧版本说明；未完成清单不改勾选。
- [x] 旧云端架构、旧部署和旧版本操作说明标历史；活跃授权、规则、API与更新合同保持原路径。
- [x] 最终本地链接与索引、原文保留、文件体积复核通过，结果回填总进度；文档提交边界单独记录。

文件地图见主站 `project/docs/governance/workspace-guide.md`。本轮证据目录：`../zoo-work/logs/optimization/stage5-docs-20261024/`。

两站过程产物复盘均0文件/0B（不计依赖、生产数据、必要源资产），34目录2326文件再次SHA校验通过。原计划/旧进度逐字节保留，11份新增归档正文与原勾选保留，四份主站未跟踪文档保持。遗留空目录的删除被自动审批策略拦截，未执行；文件外迁不等同释放同卷磁盘空间。本轮只做文档/文件检查，未运行功能测试或部署。

独立文档终审通过，报告为本轮证据目录final-doc-review.md；文档批次主站f1b890c、内测accfc64已推送。中断的功能源码未纳入这些提交。

## 外部位置与恢复

- 旧过程文件：`../zoo-work/workspaces/<工作区名>/{work,outputs}/`。
- 本轮构建缓存：各外部outputs下 `stage5-build-cache-20261024/`，保留原相对路径。
- 本轮搬迁：`build-products-move-manifest.json`，所有34项为 `moved-verified`；dry-run与apply日志独立保留。
- 文档搬迁：`document-moves.json`，11份原文在移动时逐字节一致；其后仅增加历史标识及修正引用。
- 样本索引：`../zoo-work/samples/benchmarks/core-parser-20261024/samples.json`；本轮校验在 `workspace-inventory.json`。
- 新构建使用仓库外 `../zoo-work/builds/`，.NET指定 `--artifacts-path`；现有脚本另有输出目录参数时显式指定。

恢复构建目录时，核对manifest中source/target属于原工作区/外部输出、源位置空缺和SHA完整后，用原生PowerShell逐项反向Move-Item。不要覆盖新构建或把旧二进制认证为当前源码。数据、密钥、node_modules和必要发布源资产未参与本次移动。

`Zoo-Work-Archive` 已注册为每日05:10，2026-10-24 05:56真实任务exit0；现由系统Node直接运行主站 `tools/maintenance/archive-work-products.mjs --all-workspaces --mode archive --days 30 --apply --remove-verified-source`，原 `archive-workspaces.ps1` 包装已删除，重新注册命令见主站[运维入口](../../../../动物园里有什么/project/docs/operations/runbook.md)。当前30日候选0，因此没有实际ZIP压缩量。候选仅为外部work/outputs直属目录，整树最新修改超过30日后才归档；ZIP清单/SHA/CRC和源树复验通过后清源。不扫描数据库、运行时、密钥及当前日志。

## 源码护栏与测试

主站已有Node 26 engines/launcher预检（2026-10-24由Node24 LTS改为系统Node 26；本分支 engines/启动器/check-runtime 已同步为 Node 26+）、800行/60KiB增量源码限制、animalKey新增表达式检查，以及新模块/HTTP/发布/维护工具的最小ESLint。旧大文件不整体格式化。完整测试、skip与失败保留在各站test-triage；本页整理不刷新历史功能测试结论。

后续脚本若重新生成默认bin/obj/artifacts，属于新的构建产物，应继续外置，不能以本轮归档为由跳过实际构建。旧代码消费者尚未迁移默认路径的情况已写入工作区地图，不能直接把外部缓存当成生产安装目录。

## CI当前状态

- [x] push/PR冒烟、nightly两分支全量、Linux/Windows Node24及内测.NET job配置存在，actionlint本机通过。（2026-10-24起主站CI改为Node 26。）
- [x] 托管run40098102890的Linux job成功；Windows因25秒文件/55秒总预算失败，旧失败证据保留。
- [x] 成本优先与Windows并发3新调度本机通过：主421/421、14.232秒；内423/423、14.612秒；限制双逻辑CPU主21.656秒。
- [ ] 新调度fresh审查/提交后实际托管Windows验证。
- [ ] 首次nightly完整结果、内测Core/Agent托管结果。

新调度总预算仍55秒，全部32核心文件保留；本机结果不等同托管结果。证据：`../zoo-work/logs/optimization/ci-windows-smoke/executor-report.md`。CI功能改动已按用户指令暂停。

## 运行环境当前状态

- [x] 官方SHA验证Node24位于 `../zoo-work/runtimes/node-v24.22.1-win-x64/node.exe`；用户ZOO_NODE_PATH及已注册任务使用绝对路径。（2026-10-24起该便携运行时停用，见下方Node 26条目。）
- [x] `Zoo-Daily-Backup` 每日04:00，10月24日首次自动exit0；后续连续三日仍待真实时间。
- [x] `Zoo-Main-Site` 登录任务已注册；监督器IPC停服、端口冲突、退避和5MiB/5份轮转已隔离验证。
- [x] 2026-10-24 运行时统一为系统Node 26（v26.7.0）：用户ZOO_NODE_PATH及 `Zoo-Daily-Backup`、`Zoo-Main-Site`、`Zoo-Work-Archive` 直接使用系统Node；便携Node24已停用。
- [ ] 主站任务启用及真实恢复；任务尚未运行，当前4173仍为旧Node26进程16852。
- [ ] 内测任务Zoo-Beta-Site注册与启用；当前没有此任务，4175/4177/4182无监听。

本轮不切服务、不发布页面、不切SQLite、不停PG。只读运行状态保存到本轮 `task-state.json`；正式启用继续按总进度独立验收。
