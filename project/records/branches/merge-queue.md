# 分支差异与尽快合并队列

调查日期：2026-10-27。目标主线为master和codex/formal-room-companion-beta；调查基线分别为201160b和26ac3e6。已刷新origin。其余十条分支保留，不执行合并、删除或强推。

“尽快合并”指尽快审查并提取仍缺少的有效改动；已等效或退役内容不重复合入。未通过门槛的性能实现不能借整理目录进入默认路径。机器清单见[branch-inventory.json](branch-inventory.json)。

## 优先提取

- [ ] 尽快合并：topic/beta-companion-journal中的b4e133d。presence测试每席join后立即连SSE，防止100ms离席计时在准备时制造409。当前beta仍先join全员再连流。单独提取，运行presence专项和统一冒烟。
- [ ] 尽快合并：topic/beta-reducer-perf中的9d0e7b2。隐私测试精确保护数值/字符串叶值999，保留秘密文案断言，避免随机ID子串误报。当前beta仍扫描整份JSON。单独提取，验证含999的随机ID可通过、真正秘密值仍拒绝，再跑专项与冒烟。
- [ ] 尽快合并审查：f8518f7的发布守卫。最后一次已提交revision不能被临时revision抑制；旧room-publication模块已删除，须针对现行两秒SSE链路补回滚、末次必发和权限变更测试，不能直接cherry-pick旧模块。

## 账号委托

- [ ] 尽快合并：topic/beta-account-delegation，目标为主站和内测配套实现。内容是主站账号权威、浏览器一次性授权码、内测登录跳转、吊销/权限回查和主站离线503；当前本地账号与account-import不能替代实时委托。
- 本地4ef21cf与远端0feb305各有历史，分叉为本地4提交/远端2提交。账号委托提交涉及的十个文件补丁相同；差别在父基线的治理与旧同库SQLite历史。分别保留引用，禁止force覆盖或把旧存储基线带回。
- 从现行v2按模块移植；先核对账号ID冲突、认证默认策略、Oracle与设备配对，不把授权码当登录会话。双端新鲜授权、重放拒绝、吊销、权限变更、离线503、集成独审与冒烟通过后才合入；正式启用和停启仍须另获确认。
- wip/main-2026-10-24的1a2710c尚有主站授权端，核心account-delegation-http与账号主题相同，纳入同一队列，不重复实现。CI/Node26/调度已有后续版本；仅单独评估Windows预算，禁止用旧固定成本表覆盖动态时长调度。

## 旧存储与性能支线

- [ ] 尽快提取合并审查：topic/beta-sqlite-cutover（737df0b）。旧网站/platform同库27表、同步工作单元、命令回执、PG迁移和SSE合并；容量门槛未通过。当前ingest-v2采用网站库和ingest库分离，经事务cursor交接，不能宣称等同于旧同库UOW。旧迁移工具与platform已退役，只保恢复/一致性设计参考；如仍有缺口，先明确现行分库故障语义并验证恢复、幂等和回退。
- [ ] 尽快提取合并审查：topic/beta-projection-refactor（bda0beb）。继承sqlite-cutover，新增状态缓存、每revision共享只读投影、摘要和150ms发布。历史事件循环p99约1.7秒，未达50ms门槛。按现行ingest/SSE重新评估仍适用的发布守卫，不能恢复旧投影链。
- [ ] 尽快提取合并审查：topic/beta-companion-journal（6412106）。继承projection，含只读证据/缓存隔离/回滚守卫及D1合并；journal新存储仍为设计，没有可直接上线的新journal表。优先提取上列presence修复，其余按当前帧/checkpoint/control_records/room_events架构审查。
- [ ] 尽快提取合并审查：topic/beta-reducer-perf（8f463d7）。独立支线，D1已合；其余是共享session、选择性克隆、ledger候选和严格等价守卫，默认增量路径关闭且CPU门槛未过。旧reducer已退役；仅在现行代码发现同类热点时重做严格输出等价、输入不可变、四种切批、真实样本与CPU门槛，不切换默认实现。先提取上列隐私测试修复。
- 旧依赖顺序是sqlite-cutover → projection-refactor → companion-journal；reducer-perf只共享D1，不依赖前三条。270af81已删除旧formal-companion/live-test-automation/platform bridge/PG服务栈；整支合回会恢复退役模块。

## WIP与已等效快照

- [ ] 尽快合并核销：wip/beta-2026-10-24（09ddf16）与scratch/beta-wip-integrated（644b42a）。原WIP约327逻辑文件，scratch另合入插件/模拟退役。赛事ESM拆分、资产懒加载、发布回退、HTTP压缩、room Cookie、签名卡表、net10与Contracts拆分、CI均已进入当前版本；部分platform模块逐blob移到ingest。实际待办由账号委托队列承接，旧同库目标由上节重新审查；禁止整包覆盖现行SSE、上下文、身份和观战实现。
- [ ] 尽快合并核销：wip/codex-ea60-20261011（d4fd392）。BattleTag迁移、演示/教程/观察器、收条、兔子与蝮蛇事实已找到现行实现；抽取246个新增测试标题，主站232个保持标题，其余主要是后续规则和教程更新，未发现独立缺失功能。需提取时先给出一个当前缺失行为，禁止回灌旧通知和旧规则。ea60工作区另有72项未提交内容，必须保护。
- [ ] 尽快合并核销：archive/test-repairs-pre-rebase-20261025（1b9a950）。相对beta有3个非祖先提交，但8328a2f测试修复已重放，980651b承接字节与计时修复；invite/monkey/role等未重放部分当前blob也相同。四个测试差异为后续依赖补齐、预览端口、文档路径或旧桥退役。没有待补功能；历史CHANGELOG不作为源码合并理由。

## 执行与收敛

- 每项提取需单独确认与现行架构相容，记录专项验证、统一冒烟和实际提交；未运行、失败或跳过不能勾选。
- 当前只完成调查与队列登记，未执行上述功能合并。已等效项保留恢复引用，后续核销后再决定收敛；不因提交数为零或分支名删除现场。
- 常驻两条主线；journal/reducer工作区及ea60未提交现场保留。文档整理临时分支在合入两主线且验收后清理，不成为第三条长期主线。
