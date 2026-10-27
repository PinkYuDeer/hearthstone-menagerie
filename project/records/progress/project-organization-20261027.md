# 2026-10-27 · 目录、项目事实与分支整理

证据：zoo-work/logs/maintenance/project-organization-20261027/。本清单由[唯一总进度](optimization-progress.md)引用，不能替代其他轮次验收。

- [x] 读取接续点，登记新增需求；并行只读审计文档、分支/worktree、产物空间及运行依赖。
- [x] 主站79项、内测148项旧资料迁入 project/docs 分类、project/data 公开贵重输入和 project/assets 必要截图；同步引用、生成器及Git白名单。
- [x] 两站精简AGENTS入口，保留完整协作约束；alwaysApply规则要求实时维护事实/结论/思路，每轮收尾清理；分支逐一登记用途与接续点。
- [x] 清理920项重复回放、旧bin/obj和模拟基准库；再移除11,974份过期包二进制；归拢根目录、原始fixture、历史构建资料，保护原始样本、当前C4、配置和运行数据。
- [x] 构建同目标仅保最新、输入未变复用约束落地；最新包固定到builds/collector/latest，47文件按原manifest校验；过期serverbuild移除，冻结producer转验证样本，旧失效协议路径已修复。
- [ ] 运行中的旧采集器包 collector-startup-connection-final：待用户正常退出后复核占用并清理，详见[构建登记](../../docs/governance/builds.md)。
- [x] 保存并验证完整Git bundle；删除8对已合/重复本地及远端分支，移除已合且干净的main-reducer/wt；未合历史及ea60的72项现场修改保留。
- [x] 两站动物历史路径/生成器11/11；内测临时目录测试5/5，注入5个断言失败仍清理；两站最终smoke各32/32文件、423/423、0跳过；source guard、diff、文档链接与资产指纹核对通过。
- [x] 已审核提交并push主站e21ab70、内测78d7544，快进合入两条正式主线；本轮两个临时worktree与任务分支已清理。主站无其他修改，内测原.claude/保留。

## 实际结果与边界

初始只读审计271,695,684,794字节（253.04GiB）、89,386文件。五份逐项删除清单累计移除 **163,392,905,748字节（152.17GiB）**；另有干净worktree清理未计入该数。其他会话继续写日志，不能把最终磁盘差额全归本轮。

cleanup-apply.json：920项、154,849,999,717B，16份原始输入SHA复验；package-cleanup-apply.json：11,974文件、6,616,301,520B；root-organization-apply.json：8项迁移、26项清理（含3个空别名目录）、3,467,355B；final-tidy-apply.json：15项带SHA迁移、34个空目录、4项生成物清理1,568,305,591B。清理先dry-run，绝对边界/链接/占用核对后执行；两个精确验证的junction仅移除入口，未碰目标。

主站12份公开数据/图像Git blob不变，历史641个check标记不变；内测同样12份数据/图像不变，73份历史清单957个标记不变。Windows文本checkout仅CRLF差异，最初逐工作文件字节比较的误报已改为版本化blob与换行核对；不算产品失败。主站最终233个本地文档链接、内测388链接无缺失；两份原始计划/进度快照按原Git blob逐字节保留，.gitattributes禁止其换行转写，按原索引排除旧链接检查。

实际验收命令使用系统Node v26.7.0：两站 node --test tests/ui/animal-history.test.mjs tests/integration/animal-history-generators.test.mjs；内测 node --test tests/formal-beta-v2-archive.test.mjs tests/ingest/room-consumer.test.mjs；两站 npm run test:smoke（主站22.350秒、内测21.980秒）；增量source guard和git diff --check。未运行全量、未重建采集器或serverbuild，不将旧验收套用当前变化。

主站并发工坊改动现已由其会话提交acf407d，本轮在其上接续并保留原进度；内测保留5de8bc9的房间UI改动及未跟踪.claude/。single-room-live-20261027现场、其他会话临时目录不清。未停启线上服务、未写生产数据库、未发布页面。匿名服务探测仅记录HTTP响应，不作为真人登录/真实游戏验收。

收尾追加：archive-package-cleanup-apply.json移除10份过期采集器ZIP（354,831,565B），保留30份配置/manifest、ZIP及条目指纹，未含运行库或真实日志。普通source归档与工具下载包仍保留。当前12个本地分支、10个远端分支（不计origin/HEAD），所有保留项见分支登记；Git worktree剩两条正式主线、journal、reducer和ea60，共5处。

服务只读探测：本机4173/4174及公网主站首页303；本机4175/4182及公网内测ingest/v2/health均200。更早试探错误路由的404/匿名401不算健康或真人登录验收。无服务停启，旧采集器PID18004/45732仍在，唯一待清项继续保留。

结束空间扫描：108,284,561,797B（100.85GiB），56,784文件，无访问错误，9个链接未跟随。主要余量是保留的原始/最终corpus、未合及历史工作区和必要日志；扫描期间其他会话仍可能写入。完整分类见final-inventory.json。
