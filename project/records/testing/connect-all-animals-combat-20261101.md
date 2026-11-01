# 全动物自动化：战斗事实与六动物接入验收

日期：2026-11-01。证据根：共享 `zoo-work/evidence/connect-all-animals/stage7/`。本阶段C17/C18/C21/C23/C24/C25验收完成，累计22/28；全部28种及追加范围继续执行。

## 现行合同与接线

- 只使用现行run-v2/ingest-v2。固定私密快照rev5新增combatResults，保留同场开战生命、实际生命/护甲损失及真实终甲；网站读取已封存快照，经私有能力调用真实领域动作，同事务保存登记、消费游标与证据缓存。
- 普通真实击杀即使没有相关动物也进入共享领域登记。必须证明真实配对、非幽灵、致死、同局八人开局榜与真实死亡回合；单独kill.actor、胜利或攻击值不证明击杀或实际损失。镜像只翻转胜负，实际损失始终属于败者。
- 白狼核本人及选中目标；蜘蛛和火烈鸟在本人死后仍覆盖目标的必要存活窗口。可靠正向事实即时登记；无触发须必要主体逐轮证据及窗口闭合，ACK、结束或空数组均不证明否定。
- 刺猬用一次实际生命与护甲合计损失，按实际攻击者去重；猫头鹰用真实胜负或明确双方空场，黄昏不制造计分事件。雄鸡勇用同场开战生命与实际伤害，武用明确终甲含0，仁用首次真实击杀及该回合末存活集合；共生生效前首杀不由后杀顶替。
- 有效登记、处罚、局后核对、即时分和历史均过滤已暂停/撤销记录。实质更正先暂停旧分，再由裁判按当前摘要采用、保留或撤销；旧摘要与越权提交原子拒绝。人工同值、无触发和删除墓碑保持优先，普通选手pending申报不能抢人工权威或挡住可靠自动事实。
- 未批准的重复申报在可靠事实到齐后保留superseded审计。已有人工局后核对若事实已改变仍需重新核对，不能用旧确认关闭门禁。缺证可以进入局后处理，不能准备或确认结算。
- 领域ledger、marker、原始私密依赖和来源不出公共API/SSE；公共formal以gameObserved布尔代替gameUuid。正式控件复用于选手教程、裁判教程、自动演示和测试视角，不伪造本人收到、执行或附件。
- 河豚本阶段仅改为消费有效真实击杀，不再自行从kill.actor造击杀；其触发因果榜、多幸存者排序与停传仍留下一阶段，不计C26完成。

## 实际测试与证据

- 当前入口完整HTTP92条加补充pending权威2条，分别exit0、0失败/取消/跳过/todo，核心23项输入SHA一致；新增真正火烈鸟秘密目标C-A14定向1/1通过。最终代码完整ingest已统一覆盖这95条，不将此前独立运行相加冒称单次95。详见共享 `combat-http-acceptance-handoff.md`。
- 六动物分别覆盖原生/鹦鹉/共生/共生复制的独立声明、实际领域记录、分数及正式归档；白狼熊免疫/臭鼬带符号反射、蜘蛛本人死亡后目标窗口、刺猬9/10及护甲吸收/99攻击但实际9、猫头鹰日/昏/夜、雄鸡五德及共生前首杀、火烈鸟追溯平分/零杀闭窗均有现行HTTP断言。未通过缺证反例不冒充已完赛。
- 同值裁判接管、普通选手pending无权接管、迟到未知致命性暂停旧分、当前摘要三决策、重放/双重启及SQLite INSERT/COMMIT失败回滚均有真实HTTP；普通击杀删除墓碑有HTTP。批准后damage没有删除路由，其移除后恢复自动仅有domain测试，不冒称HTTP链路。
- 火烈鸟C-A14用真实owner/judge/target/other/outsider五角色API及SSE：本人和裁判可见秘密目标，其余仅安全状态；全部仍见同一公开真实击杀，无proof/ledger/marker泄漏，最后正式历史+1.5。
- 最新稳定animalKey helper修复后，beta相关postgame/rooster/reader/人工归属52/52、主站35/35；两站source为0finding、ESLint退出0。helper的最终SHA与此前94条不同，最终完整ingest负责收口，不冒称旧SHA已覆盖。
- 最终产品代码主站smoke475/475、38/38文件；内测477/477、37/37文件，零跳过，见 `main-smoke-final.log`、`beta-smoke-final.log`。全UI主站1668/1668、内测1722/1722零跳过；之后仅helper修改，无UI源码变化。
- 首轮完整ingest996条中985通过、11失败，取消/跳过/todo均0，386输入SHA无漂移。三项旧HTTP正向夹具缺现行配对/实损证明；八项旧边界测试依赖已撤掉的隐式旧注册协调调用。原日志与spec计数补充分别为 `ingest-final-attempt1.log`、`ingest-final-attempt1-spec-summary.json`；整轮不计门禁通过。修复只限测试夹具和明确legacy兼容调用，生产证明合同不放松。
- 修复后实际 `npm run test:ingest` 单次 **996/996**，失败/取消/跳过/todo均0，243.222秒、exit0；386项输入前后SHA无漂移，包含最终helper及全部95项现行HTTP。证据 `ingest-final-attempt2.{json,log}`。原runner首轮把尾随npm参数误当已选择TAP，实际为spec；原null计数JSON保留，另按原始spec汇总985/996，未把解析失败隐去或计通过。最终runner直接执行原npm命令并识别真实reporter。
- 未跟踪文件首次暂存后，`git diff --cached --check`另外报告 `ingest-combat-state.mjs:26`、`postgame-combat-facts.mjs:41` 文件末尾空白行；不是功能失败，未为删两空行改变已全测/构建验签的冻结字节。此前普通diff未包含新文件，不称完整diff检查全绿；source与lint均通过。
- 构建、恢复与生效结果见下文；各组独立测试不重复相加为单次运行。

## 浏览器验收

- 自动完成与更正采用后的真实八来源房各裁判/本人/其他选手/未入座旁观者，共8份API HTTP200及真实DOM；均无私密ledger/dependency泄漏、坏图0、重复机械补录0。
- 真实浏览器提交采用/保留/撤销三笔POST200，并查实际领域：采用旧10→新11、保留10均为−1，撤销为0。自动完成房为−1。截图本身不代替请求回执或领域状态。
- 四种demo均有DOM证据：选手没有裁判表单，自动演示三控件disabled；裁判教程/test各真实POST200并改变隔离引擎，模拟金币均未变。test的审计JSON为提交前，最终状态和最新截图才是提交后证据。
- 12份保存的page errors均为空。首次旁观等待失败及初次未命中按钮的尝试保留，未计成功；后续补齐快照及真实回执通过。详情见共享 `ui/browser-acceptance.md`、`decision-domain-state.json`、`demo-final-status.json`。
- 提交前独立审计发现旧 `audit-auto-spectator.json` 被遗留重定向覆盖成0字节，已作废。同一隔离数据库/原房/20312端口恢复后，真实旁观API/DOM/截图改存 `audit-auto-spectator-resumed.*`，200、3图坏图0、私密泄漏false及表单0；独立attempt2 exit0、房间摘要前后相同、4源码无漂移，浏览器/网站关闭。第一次补采写旧锁定路径EPERM失败保留；首次恢复仅revision/connected/autoDepartedAt正常离线维护变化，没有领域分数/事实变化，不称整个历史房间字节从未变化。

## 构建与生效

- 本阶段一次构建、一次成功发布，默认测试与更新发布均启用，exit0。正式伴侣0.1.33 / build **1793576360108** / releaseId `2f8e5e6652d17793f317511443d8098f`；输入指纹 `6dff6f21b9432c265f82c12bd855ac4ad147c52eab77d87c2926f7fc141bab43` 构建前后相同，31项源码/helper哈希一致。
- 安装与stable RSA envelope有效且载荷相等；240应用、240blob逐项长度/SHA通过，244 manifest项加manifest本体与245项ZIP完整匹配。ZIP **51,282,447字节**，SHA256 `c09c1cefdae020f342c189e4bfd33aa6284c84cecf045f66837d148fe8bced85`，receipt inputHash独立重算、实际安全目录逐项解包及portable verifyClient通过；公开配置为空。
- 包内CLR10.0.10、win-x64 self-contained；publisher在无效全局runtime路径下真实启动Desktop/Agent通过。默认报告Agent166/166、Desktop661、Identity117、Update528及Launcher通过；两项账户symlink权限跳过未计通过，CS8602/CS8619与Authenticode=unsigned如实保留。详见共享 `companion-build-result-20261101.{json,md}`。
- 只对子进程设置中间锁路径 `NuGetLockFilePath=obj/stage7.packages.lock.json`；有效lock非RID依赖及RID包版本/contentHash与原源lock对应一致。原Agent lock SHA256 `c40fe7df6601fcc74c3d962de716b75708d5bd9ca4f29d928a1390d7008f7ead` 及0增加/7删除保持不变，未纳入本任务；`.claude/`现场保留。
- 主站本阶段仅后台lib变化，无dist变更。隔离预检后主站PID13900→79092原地重启，本机4173/4174及公网主站303/认证页200通过；生产库只读quick_check=ok、33房，未直接写库。共享 `main-restart-result.json`、`main-live-database.json`。
- 内测按现行 `restart-live.mjs` 完成隔离预检、原地重启及公网探测，返回BETA_RESTART_OK；新runner PID78220，本机网站401/公网303/ingest200，见 `restart-live.log`。部署后readOnly两库quick_check均ok，十秒双采样房间摘要/计数/游标27402稳定；7个本机/公网端点通过，15项源码SHA无漂移。网站私密cache0与当前已结束/已停传旧房相符，不冒称线上新真人已触发六动物。
- 线上10份固定快照逐项manifest/chunk/full digest通过：2份新快照含combatResults共67条；8份历史缺段保持未知，不当0、平局或无触发。公开stable签名240项payload与本地installed/stable、当前manifest及独立包审计一致。卡表255790/revision1、36,390cards签名/精确本地字节/条件GET304/HEAD200通过。
- 匿名完整ZIP GET/HEAD均303，证明登录门禁；认证后的远端ZIP字节/SHA未验证，未创建生产登录或会话。本地完整ZIP及公开签名更新源一致已验证。详情 `live-deployment-result.{json,md}`。
- 同一真实备份36capture、50,195event、11,743frame、36旧checkpoint在新目录完成两轮当前run-v2恢复，108.1秒。每轮36/36 ACK及摘要水位一致、无新增隔离；两份新rev5快照含12段及67条combatResults，历史既存快照0份。每轮六次空闲采样零增长、两轮计数/房间摘要/双方游标27394一致；各关闭两个隔离服务，副本两库quick_check均ok。原备份两库、卡表及deployment信任SHA不变，21源码无漂移、19项与当前已审计构建一致。恢复只证明保存与重启稳定，不冒称历史新动物已触发。见 `restore-isolated-result-20261101.{json,md}`。

## 阶段边界

本阶段不将旧registerIngestCombats兼容测试当现行接通证明，不宣称生产真人已触发六动物。C07/C11/C12/C16/C26/C27、全局A–F和追加G仍须继续；目标保持全部28种及裁判缺证补齐、结算结构化事实明细。
