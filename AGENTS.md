# 项目协作约束

- 在适当的时候把互不干扰的任务交给子智能体，以节省上下文。
- 对每个要求维护 checklist，新增要求及时加入，完成后打勾。
- 每次修改局中 UI，必须同步自动演示与测试视角，并检查选手、裁判教程；共享正式版控件与动画，模拟资产独立。具体要求见 `.cursor/rules/room-view-parity.mdc`。
- 身份成就必须统一卡片宽高和右上角稀有度定位；个人主页、图鉴与解锁预览共用布局约束。具体要求见 `.cursor/rules/identity-achievement-layout.mdc`。

## 整体优化与工作区边界

- 跨轮优化以 `docs/optimization-progress.md` 为唯一进度入口；每轮先读取接续点，新增需求加入 checklist，实施且验收通过才勾选，记录实际命令、证据和未完成项。
- 主站 `master` 负责主站页面、讨论、成就、个人主页、大数据与赛事规则。采集器、伴侣、协议与内测平台需求在相邻的 `动物园里有什么-正式内测` 工作区、`codex/formal-room-companion-beta` 分支实施。两站页面结构不要求兼容；规则以主站为准，变更后移植并运行规则测试。
- 每轮修改 `dist/`、`lib/` 后完成验收即 commit，说明受影响页面或模块；内测有改动时每天至少 push 一次。多个 Agent 由主 Agent 统一执行暂存、提交和 push，只纳入已审核文件。
- 改完先跑 `npm run test:smoke`，全绿才算该项完成；已知全量失败记录在 `docs/test-triage.md`，不得把未跑、超时或环境跳过写成通过。
- 过程产物、日志、截图、录屏、构建包写到两仓库上级的 `../zoo-work/`（`C:\Users\pinky\Documents\ChatGPT\zoo-work`；代码经 `tools/maintenance/work-root.mjs` 解析，可用 `ZOO_WORK_ROOT` 覆盖），不在盘符根目录新建目录；数据库与现有运行数据仍留在受忽略的 `data/`，不可提交口令、会话令牌和私钥。
- 运行时统一使用系统 Node 26+（`C:\Program Files\nodejs\node.exe`）；站点、计划任务与 CI 不再使用便携 Node 24。
- 不直接修改生产数据库。修复必须提供带自动快照与 `--dry-run` 的脚本，在隔离副本先验证，执行后保留恢复步骤。
- 新业务代码以稳定 `animalKey` 表达动物，不增加数字动物编号比较；历史数字须按对应规则版本映射。
- 新源码文件不超过 800 行；现有大文件逐块拆分，不整体格式化。架构、存储、协议或发布流程改变时，同步 `docs/architecture.md` 和 `docs/runbook.md`。
- 页面源修改在 `dist/`，先在本机预览4174验证，通过 `tools/release/publish.mjs` 上线，不能直接写 `release/`。正式current/previous是 `release/pointer.json` 的逻辑槽。实际启用状态与用户2026-10-24推进阶段1至5的授权记录见总进度；外部跨日验收独立保留，不再阻塞实现。

## 阶段收尾与线上服务

- 一次只推进一个阶段，完成、验收并提交后再开下一个。
- 任何一轮结束前，未完成的改动必须提交到 `wip/<main|beta>-<日期>` 分支并 push，工作区恢复到可运行的已提交状态。
- 停止、重启线上服务（主站4173、内测4175/4182）前必须由人确认；本轮停掉的服务在结束前必须恢复，并通过冒烟与公网探测。
