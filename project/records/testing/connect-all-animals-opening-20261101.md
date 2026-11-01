# 全28动物：狐狸与孔雀开场规则验收

日期：2026-11-01。分支：`codex/formal-room-companion-beta`。目标仍为28/28；唯一进度在主站 `project/records/progress/optimization-progress.md`。本记录保存阶段4的实现、真实行为与部署证据，不代表其余动物已经验收。

## 实现与权限

- 当前run-v2的事件消费、真人动作后重评及空闲目录重评接入真实领域动作；未恢复旧automation。领域、固定快照缓存、登记、显示、application与cursor保持同一网站SQLite事务，COMMIT成功后才发布SSE。
- source-v2-11与内部extractionRevision=3保留固定快照pairings。招募预告为 `next_opponent_player_id/next_opponent_observed/scheduled_in_recruit`；战斗同标签为observed_in_combat，LastBattle为last_battle/observed_battle_result。旧开战边界scope不作提前通知依据，旧checkpoint由journal重放，旧快照ID不变。
- 狐狸可靠招募预告绑定唯一存活真人对手并生成真实通知；目标方完整开场0–6通过、7真实扣3分，本人侧不完整不妨碍可靠目标侧证据。反射只核验实际受限人，熊免疫不产生实际接收者或处罚；下一招募关闭活动窗不伪造完成。
- 狐狸目标实质更正暂停旧罚分；当前摘要withdraw-only复核后同次重绑新目标，新通知不继承旧ack/completion。人工true/false处罚均不被更正、重放或重启覆盖。
- 孔雀指定轮次双方数量经真实writer生成approved battleReports，由既有scorer计+1/0/−1，不产生违规−3。非空阵容须同来源开场前build及服务端验签目录；双种族/两选择每实体只计一次，已知primary优先，ALL不算中立，BLANK明确中立，完整空场为零。
- 孔雀反证或目录依赖变化暂停旧报告与分数；keep恢复原reportId，withdraw不复活。use_current要求裁判、当前digest及完整当前结论，撤旧保留历史并经真实writer登记当前数量；可靠早停仅令未发生的后续指定轮不适用。
- 服务器registry异步prepare目录，事务内固定不可变视图；run-v2默认目录为data/formal-beta/card-data，信任根为release/companion/app/deployment.json。匿名GET/HEAD签名包入口独立于账号登录，验签失败503且不沿用旧目录。
- raw board/cardId/水位、私有registration与currentConclusion/currentEvidenceDigest不进入公共room/API/SSE；裁判只见安全currentCounts及复核动作，其他角色不见复核。

## 真实HTTP证据

- 新 `tests/ingest/opening-rules-http.test.mjs` 共41项，经过隔离run-v2、网站与ingest两个SQLite、八个认证pair/capture/source、真实frames、Reducer/RoomAggregator/seal、领域账本及分数。`tests/helpers/animal-http-fixture.mjs` 新增独立开场模式，原C15/C08/C09夹具分支保持。
- `opening-http-and-regression-final.log` 实际为71/71、0失败/跳过、68,685.8404ms：40项新HTTP加31项既有回归。其后新增首次发布目录用例，`opening-idle-publish-http.log` 独立1/1通过。全部41新+31旧=72项均包含在最终604项中；不存在单独72/72合跑日志。
- 狐狸覆盖真实combat5后声明5→6、招募配对与实际通知知晓、0/6/7开场、目标侧单独完整、反射/免疫、缺pair/ghost/错误scope、闭窗、目标更正与人工处罚；检查真实score/finalScore、finish门控、重放与双服务重启幂等。
- 孔雀覆盖6/8/10轮2/2、2/1、0/0，真实最终本人0/对手−1；未知/迟到/缺失build、未知card、数字race、不完整/null/重复/>7/错误controller或gameBuild不符均待证据，不伪造零值/报告且finish拒绝。真实7轮早停保留6轮报告并使8/10不适用。
- use_current覆盖缺证据409、数量注入400、旧摘要409、非裁判403；新2/1替换旧2/2后只有一条approved报告，重启与旧/新frame重放保持。狐狸和孔雀的SQL insert及deferred-FK COMMIT失败均整体回滚，重试正确；四角色真实API/SSE与未知字段拒绝均有断言。
- 三项真实签名目录用例仅配置cardDataDirectory/cardDataPublicKey，不注入目录回调；完整254477卡表与内存测试RSA签名，不读取生产签名材料。第一项匿名下载后真实+1，idle revision2改变种族时processed=0仍停旧分数并复核；损坏revision3后503、pending且无stale，重复idle稳定。第二项prepared目录后SQL失败全回滚，重试正确应用。第三项首次发布目录后同次出现真实报告、安全registrations并清对应pending，再次idle稳定。
- 证据根：`zoo-work/evidence/connect-all-animals/stage4/`。细项见opening-http-result.md、opening-latest-contract-http.log、opening-signed-catalog-http.log、opening-use-current-http.log与opening-old31-regression.log。

## 完整套件与早期失败

- 最终顺序运行 `npm run test:ingest` 604/604，0失败/跳过/取消/todo，74,540.0204ms；`npm run test:smoke` 37/37文件、477/477测试，0跳过，13,024ms。Node v26.7.0；日志为final-test-ingest.log、final-test-smoke.log及对应status.json。
- `npm run check:source` 检查43个改动/新增源码，0发现；lint 0错误/警告；git diff --check无空白问题，仅27条CRLF提示。汇总final-validation-result-20261101.json。标准smoke证据为 `zoo-work/logs/optimization/beta/smoke-2026-11-01T19-17-39-129Z.{json,tap}`。
- 早期领域入口尚未合齐时，31项回归曾因 `engine.applyIngestOpeningEvidence is not a function` 失败；后续合齐后31项全绿，该失败不计通过。真实build payload缺kind导致规则未认定，extractor现从event.kind保留，未给测试上传伪填kind。
- 狐狸重绑marker最初延至重启补写，现同次写currentIngestEvidence；首次发布目录时内部action替换room引用导致安全显示未刷新，现重新获取当前room并有新增回归。早期隐私断言误匹配安全字段opponentBoardComplete，已改精确raw对象键检查；诊断日志保留，不计通过。
- 本阶段未重跑扩展全量；阶段3的既有失败/跳过仍保留在其记录，不将本阶段604/477推称全仓全绿。

## 真实备份隔离恢复

- 仅对stage2一致性备份两份SQLite读流求SHA与COPYFILE_EXCL复制，未SQLite打开原备份。脚本强制新mkdtemp并验证resolve/realpath边界，全部读库、迁移与服务只运行于 `zoo-work/tmp/connect-all-animals-stage4-restore/restore-RsnSId`；不删数据，不操作此前审批拒绝的演示目录。
- 两轮共93,668.1829ms、退出0、errorCode=null。每轮36captures/50,195条journal，36/36 ACK与摘要水位完整恢复，31个正ACK来源重放，0新隔离；旧checkpoint拒绝为source-v2-11迁移预期。
- 两个固定snapshot均验证digest及不超过ACK的水位，并包含pairings；跨重启集合稳定。首轮drain187后连续5次0，第二轮6次0；room摘要、snapshot/chunk/head、application/cursor与controls空闲无增长。
- 每轮前后网站/ingest健康303/200，两个服务均停止并验证关闭，共4次关闭、无cleanup错误。两原始备份SHA前后相同；只读发布255790目录rev1/36,390卡及trust文件SHA亦不变，未读取生产私钥。
- 旧备份历史房间的网站ruleEvidence缓存为0；本恢复验证数据恢复、固定快照完整性与空闲稳定，不能证明历史房间新增狐狸/孔雀自动结论。含真实私密数据的隔离副本保留专用目录，未公开原始载荷。
- 证据：restore-isolated-check.mjs、restore-isolated-result-20261101.json、restore-isolated-check-20261101.log、restore-isolated-result.md；JSON保存原备份及发布文件SHA。

## 浏览器、构建与生效

- 两个真实八来源run-v2房间使用已验签255790目录，无测试目录回调。孔雀先真实2/2计本人+1，更正为0/0后暂停旧报告；裁判在正式表单选择use_current，实际POST200，旧报告withdrawn、新报告approved，本人及对手各−1，本人最终8分。页面显示裁判已复核，无重复数量表单；12/14轮早停不适用。
- 狐狸从target2更正至target3，旧绑定/执行复核只可撤销；裁判真实POST200撤销旧绑定，同次生成新绑定/通知与target3七随从执行登记。target2罚分−3→0、target3罚分0→−3；新通知的知晓/附件/完成数组保持空，没有继承旧回执。原登记的作用人在复核期间保留旧实际受限人，重绑后显示新实际受限人。
- 两房各本人、裁判、其他选手、未入座观众的真实API与真实浏览器DOM均通过：八个页面入口ready，无重复数量表单、无待处理opening review；本人只见自己的安全登记，裁判见全员，私有ledger/currentConclusion不出API，他人与观众不见私人数量登记或复核控件。证据为stage4/ui/formal-api-permissions-result.json、formal-dom-result.json、dom-*.json、peacock-adopted.json、fox-rebound.json及02/03/04截图。早期CLI未产生POST的点击与错误select值未计成功，最后以当前房间实际POST200及领域状态核验。
- 正式伴侣仅构建一次到release/companion，0.1.33/build1793561194777，releaseId=d712a5e8cf3394d25d53f485d28092ad；默认测试与更新发布未跳过，自带.NET10.0.10。完整ZIP为245文件、51,282,407字节、SHA256=b2d2916523926802dd25bebe825e5420c90a93a4f11510bb46419a2e2b5bc8b8。依赖restore指向已核验外置lock，原有packages.lock.json七行删除保持，未纳入本任务。
- 构建内Agent166、Desktop661、Identity117、Windows Update528及Launcher runner退出成功；Agent/Desktop各一个既有symlink内部夹具因权限跳过，明确不计这两项通过，也不称构建测试零跳过。另Core使用正确apphost复核344/344；直接dotnet DLL启动导致假桥子进程失败的首轮339/344日志保留，不计通过。
- 主站最终smoke38/38文件、475/475测试、0跳过，17,921ms；证据zoo-work/logs/optimization/smoke-2026-11-01T19-33-00-067Z.{json,tap}。主站本阶段只回填唯一进度，没有移植内测功能或发布主站页面。
- 源码bef2167已提交push。restart-live预检与正式重启成功，公网首页303、ingest200；恢复期间首次并行探测超时未计通过，等待就绪后的正式探测通过。两库只读quick_check均ok；间隔10秒application/cursor/room_events均26613、snapshot6/chunk477不增长。部署后计数较前阶段增加两条事件及两个固定快照，本次空闲观察期间保持稳定。
- 公网255790匿名GET/HEAD200、ETag304、36,390卡验签及本地字节SHA一致；非法build400、未发布404。公网更新清单200且240文件验签正确、build与本地一致。证据stage4/live-deployment-result.json；线上历史房间网站ruleEvidence缓存仍为0，不将公网探测冒充新真人对局行为。
- 构建包只读核验通过：240个签名应用文件与240个blob逐项字节/SHA相同，完整ZIP245文件逐项匹配，installed/stable验签载荷相同；输入指纹629acf9dd49edb8c01852b569e754fc656f8db5a30331203b8604f1fe9a18cc2与源码一致，11个本阶段源码hash匹配。内置CLR实际启动Desktop与Agent通过，完整包不含账号配置。证据companion-build-result-20261101.{json,md}。
- 四demo的opening控件与权限通过：均ready、图片无broken/pending，不设置CSP或网络拦截；judge/test真实表单use_current POST200，player无复核表单、auto全禁用。test切换至狐狸新实际作用人只见本人7随从登记，无孔雀私密复核。四个独立engine指纹不变，仅模拟state写复核、模拟币不变；详见ui/demo-opening-result.md。
- 独立draw场景发现引导切换后刷新/准备按钮未启用，reload才恢复；已窄修renderer保留显式底层data-busy-was-disabled，不再将暂时busy的disabled误写为不可用。新回归修前失败、修后相关UI177/177通过；全库lint、增量source2文件零发现及diff通过。
- 修后四draw真实浏览器通过：player首次guide→refresh无需reload、刷新大象→小鹿与模拟币2→1，ready进pregame；judge按原生引导确认借用/advance进pregame；auto只读、无修改；test准备确认数1→取消后0，再实际刷新1次，模拟币2→2→1，reload后身份/回执/币保留且ready可用。四页ready、broken=[]/pendingImages=0；ui/demo-result.md保存原生视角适用性与POST证据，两临时服务已关闭且监听为0。
- UI修后最终内测smoke37/37文件、477/477测试、0跳过，13,214ms；stage4/final-ui-smoke.log及系统smoke-2026-11-01T19-41-43-257Z.{json,tap}。该修只影响dist与UI测试，不在伴侣输入树，复用已核验的1793561194777。内测dist原地生效，匿名公网脚本受登录保护401，未冒充认证公网UI已测。
- C10/C22本阶段要求据上述领域、HTTP、真实浏览器、恢复与部署证据完成；总目标当前为5/28。其余23项及A–F全局项仍逐条保持未完成状态，不以本阶段全绿代替全目标审计。
