# 全28动物：终局与结算组验收

日期：2026-11-01。分支：`codex/formal-room-companion-beta`。目标保持28/28及追加G，唯一进度在主站 `project/records/progress/optimization-progress.md`。本阶段完成C02/03/04/05/06/13/14/19/20/28十项，累计15/28；C11熊、C12臭鼬的结算分支已测，跨技能场内组合留下一阶段，未据此勾选。

## 接入与规则

- 现行run-v2固定快照新增`outcomes`，内部extractionRevision=4，SourceReducer仍source-v2-11；复用schema2/Core结构，无新增producer。只从同来源、同序号/事件的实际观察保留明确死亡轮和Core结算组，不另造采集协议。
- `ingest-settlement-proof.mjs`核对八人完整名次、真实死亡轮、原子轮初榜及完整Core更正链。未知、缺员、顺序断裂、额外第三值、缺旧链或evidence_removed不解除冲突；同轮连续相同置换保留真实step。
- `ingest-settlement-ledger.mjs`在网站固定快照消费及真实动作后重评，通过引擎实际登记名次、淘汰轮、蝮蛇目标和熊猫同轮先后。账本、固定证据、application/cursor与房间同事务，提交后才发布。人工同值、清空和移动均夺回对应所有权，自动更正不覆盖人工。
- 瞬时source_conflict回到原accepted值时，聚合器只重发一次事实清旧review；消费者重启恢复亦不复活旧review。人工记录保持权威。
- 蝮蛇仅使用指定轮完整原子初始榜，不拼七旧一新scalar，不用终局榜替代；可靠未来轮保持等待，可靠提前终局标不适用。更正暂停旧hit与分数，裁判用当前digest采用/保留/撤销；多个独立声明分开处理。当前workflow2仅允许一组回合/榜位，双组真实请求400；legacy双hit兼容不作为当前规则要求。
- 熊猫同轮比较必须有覆盖双方的可信完整Core组；未知先后保持pending并阻止完赛。撤销复核不把未知变0，原有逐人裁定入口可解除；独立人工override不被自动覆盖。
- 锦鲤经权限、时机和重复请求校验后才调用RNG；服务器锁定两骰，原生/复制/共生、拒绝后重申及重启均不能重掷，客户端不能篡改骰子。
- 私有ledger、proof、acceptedFacts及来源水位不进current/history API或SSE。裁判仅见白名单候选；本人和裁判可见对应安全登记，其他选手/观众不可见。待证据替代重复机械表单，被动动物不再要求再次发动。

## 当前入口与实际分数

- 五个新HTTP测试文件与一个helper通过真实`startFormalBetaIngestV2`、双SQLite及八个认证source/capture上传；抽签及隔离测试房初始化受控。声明、复制/共生选择、批准、回执、事实上传、名次/淘汰、计分、finish/prepare/confirm、裁判复核和adjust均走当前HTTP链路。
- 82项整组0失败/跳过，86.9718秒；后新增鸳鸯双方adjust后平分1项，独立1/1、1.2878秒。最终83项全部包含在732项完整ingest通过记录中。细项见共享`stage5/settlement-http-acceptance-20261101.md`和`settlement-sample-counts-20261101.json`。
- 完成审计再补11项：大象×共生熊/乌龟death8/9四边界及原生/复制/共生臭鼬三组合7/7；鼠鼠活跃重放/双重启、黄鼠狼发动后迟到名次更正/重放，以及乌龟先反射后保护两个方向4/4，均0跳过。当前共94项独立HTTP用例；两次补证日志为`http-elephant-combinations-20261101.log`与`http-remaining-animal-audit-20261101.log`，不将不同批次说成一次94整组。
- 大象验证原生第3/4/8、复制被动、共生第8/9轮窗口与历史；鼠鼠验证仅交换基础分、第8/目标吃鸡无效、复制共目标不二次交换和更正；小鹿验证绑定、自己第8无效及更正。
- 乌龟验证原生/复制/共生被动、负分免疫/正分减半、基础分不变及重启ID稳定；黄鼠狼过早409、合法本人局后选择、实际+1/−1及保护规则。
- 蝮蛇验证原子榜、自毒+2、熊免疫、复制独立声明、共生窗口、冲突停旧−2与更正新目标；猴子0/3/8命中及更正；鸳鸯两/三人连通组精确22/3、奖金、其他动物与双方裁判修正后一次平分，历史保留原值。
- 熊猫验证普通/复制/共生、未知finish409、完整组自动override、缺员无部分修改、连续反向更正和人工保护；锦鲤验证过早不耗RNG、1/6、3/5、6/6、两次RNG、重复/重启不重掷及最终历史。
- 缺人/provisional/无rank/7与7并列不能伪造完整排名；来源逆序、分帧、活跃重放与双重启幂等。活跃重启仅允许presence使revision递增，其余完整state仍deepEqual。
- SQL INSERT与deferred-FK COMMIT故障均整体回滚，真实重试正确。已finished房的旧feeder被退役后503/resetRequired，明确断言拒收及历史不变，不称成功重放。
- C11尚缺河豚爆炸×熊×多幸存者后续相对名次八源HTTP联验；C12尚缺场内非积分每层+0.5及后层反噬最终分数联验。既有狐狸/猫反射对象与处罚测试不替代这些分数断言。

## 浏览器与演示

- 三个实际八源run-v2房在正式控件验收。蝮蛇裁判真实use_current POST200从旧目标改新目标：旧目标skill0/final7，新目标skill−2/final4；pending解除且confirm/history一致。成功截图从`04-viper-adopted-confirmed.png`起，早期未产生POST的截图不计成功。
- 熊猫同轮未知保留裁定入口；裁判实际选择Settlement4、+1、填写说明并核对后POST200，pending解除、skill+1/final7并真实确认历史。
- 锦鲤本人局后点击提交，真实`request_skill` payload={} POST200；服务器骰3/5，+2.5、final11.5及历史一致。首次点击未提交不计通过，最终以action类型和领域骰子记录为准。
- 三房各judge/player/other/spectator共12个真实API/DOM视角ready，无broken或pending图片，无残余结算review表单；私有ledger/proof不出API，目标登记仅本人和裁判可见。证据在`stage5/ui/`的`formal-api-permissions-result.json`、`formal-dom-result.json`与对应scored/history/API文件。
- 四demo均ready、图片完整、无browser errors；judge/test在正式共享表单真实use_current POST200，player无review，auto全禁用，test切另一选手无私有登记。四engine和模拟币hash不变，仅独立模拟review state更新；不称演示实际修改毒液目标/分数。教程含本阶段规则。
- 本阶段准备/取消/刷新未改，复用阶段4真实流程证据，未称重新运行。`ui/demo-result.md`与`demo-verification-result.json`记录边界及通过断言。三个正式fixture及demo临时服务、自有浏览器均已关闭，端口释放。

## 完整套件与失败记录

- Node26.7.0；最终`npm run test:ingest`732/732，0失败/跳过/取消/todo，81,325.4805ms；`npm run test:smoke`37/37文件、477/477、0跳过，12,282ms。共享日志`final-test-ingest.log`及`final-test-smoke.log`，系统smoke为`zoo-work/logs/optimization/beta/smoke-2026-11-01T20-33-07-655Z.{json,tap}`。
- 审计新增11项后再完整运行`npm run test:ingest`743/743，0失败/跳过/取消/todo，74,240.0389ms；`final-test-ingest-after-audit.log/.status.json`。新增仅两测试文件，发布输入不变；source仍48文件0发现、lint/diff全0，见`final-static-after-audit.json`。
- 主站smoke38/38文件、475/475、0跳过，17,621ms；系统`zoo-work/logs/optimization/smoke-2026-11-01T20-34-51-842Z.{json,tap}`。主站本阶段仅事实/进度文档，未移植内测功能或发布主站页面。
- source48个改动/新增源码0发现、lint0错误/警告、diff-check0；oracle/display/UI/postgame定向94/94、领域42/42、证明99/99均0跳过；后续HTTP已包含领域修复。以各日志实际范围为准，不相加声称独立总数。
- 首轮ingest721/731、10失败：oracle固定十section未同步outcomes，以及五个过期领域fixture。更新独立期望并新增删除outcomes必须失败反例；fixture改用真实引擎/原子榜、补minimal current，未降低领域门控。相关25/25及最终732通过。
- 首轮内测smoke475/477受minimal fixture影响；修后477。主站首轮并发资源timeout不计通过，独立475通过。早期HTTP74项70/4、79项78/1不计通过，日志全部保留。
- 本阶段未运行扩展全仓，不称全仓全绿。

## 隔离恢复与正式启用

- 对stage2真实一致性备份只读hash及COPYFILE_EXCL到全新mkdtemp；两轮恢复105.2秒、exit0。36/36来源ACK与摘要水位、50,195 journal、0新隔离，两固定rev4/11section快照hash与ACK上界及跨重启集合正确，idle无增长，4次服务正常关闭。
- outcomes共50、显式死亡轮18、Core settlement0；旧3房2finished/1settlement，网站cache0，仅一ledger含12原子榜。此演练证明恢复完整性，不能声称旧真人房新增自动熊猫/名次结论。原备份与卡表/trust文件SHA不变；证据`restore-isolated-result-20261101.json/.md`。
- 正式伴侣仅构建一次，0.1.33/build1793565220709，releaseId=558969083424cd9c5b4aecafbc51681c；ZIP245项、51,282,447字节，SHA256=c72b1f4d7f63d8a2d661355a6a0111666d539c095c35a3d12b53125b2b067ce6。
- 240个签名app与240个blob长度/hash正确，installed/stable双RSA envelope一致，ZIP与receipt逐项匹配；单次安全解包实际portable verify通过且配置空。输入hash/源码指纹独立重算一致，CLR10.0.10自包含，包内Desktop/Agent实际启动成功。证据`companion-build-result-20261101.json/.md`，未重复构建。
- 默认构建测试Agent166、Desktop661、Identity117、Windows Update528及Launcher退出0；Agent/Desktop各一个既有symlink内部子夹具因权限跳过，明确不计两项通过。CS8602/CS8619告警与Authenticode unsigned如实保留；RSA更新签名已核验。外置restore lock复用，原源码packages.lock七行删除保持，未纳入本任务。
- `restart-live.mjs`预检、重启、本机401及公网303/200通过，返回BETA_RESTART_OK。部署后两库只读quick_check均ok；间隔10秒application/cursor/room_events均27400、snapshot8/chunk596，空闲稳定；网站cache0不冒充新真人房触发。
- 公网255790匿名GET/HEAD200、ETag304、36,390卡验签与本地SHA一致；非法build400/未发布404。更新清单200且240文件验签，build与新包一致。见`live-deployment-result.json`。

## 待继续

狮子已获用户明确规则：生效回合仍存活者中真实榜单末位；旧领域及主站教程尚待阶段6迁移。其余动物与A–F全局项仍需当前证据审计。追加G按用户顺序在28动物后检查缺证裁判补齐与选手结算补充结构化事实；尚未实施，不据本阶段结算复核代替。
