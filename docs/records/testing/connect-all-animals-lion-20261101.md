# 全动物自动化：狮子迁移与接入验收

日期：2026-11-01。目标保持28/28；本阶段只验收C01，其他未证实项目保持未勾。证据根为共享 `zoo-work/evidence/connect-all-animals/stage6/`。

## 现行规则与实际接线

- 用户确认：从第10回合起声明、下一回合生效；在生效回合招募开始的完整真实八人榜中，排除生命≤0者，选择存活者中榜位最大的一人。熊免疫后不改选其他人。
- 新请求由服务器写入 `lionSelection=last_survivor_at_recruit_start`。无marker及显式旧策略保留历史含义；同为1013规则版本也不重算历史。公开客户端不能注入策略或私有证据权限。
- 现行 `run-v2` 八来源语义帧经reducer、aggregator、seal及网站消费后，复用已接纳的原子round-start榜，进入 `ingest-lion-proof/ledger`，调用真实领域动作。禁止拼接不同seal的scalar、从终局名次或最后死亡回退推断。
- 实际榜完整后自动绑定对象并发出正式协作通知；对象绑定、本人“收到”、裁判确认实际完成分别保存。自动采集不伪造真实回执、出局或执行完成。
- 缺榜时裁判可在技能卡填写完整八人榜位与生命；必须明确核实及说明。人工同值接管保留真实回执和执行，后续采集不能覆盖人工所有权。
- 实质更正暂停原绑定，裁判按当前摘要采用、保留或撤销；新对象不能继承旧回执。已经发生的物理死亡和名次不自动撤销。未到生效回合就终局明确不适用；待证据或冲突阻止准备及确认结算。
- 完整榜、账本、来源及旧回执原始审计不进入公共HTTP/SSE。裁判复核只投影安全字段；其他选手与旁观者没有复核载荷。旧表单提交前重新验证声明、房轮、摘要及生效轮，不能覆盖新证据。
- 两站规则、技能卡、协作待办、教程及四种demo同步。demo复核使用隔离引擎的正式领域动作；选手无裁判入口，自动演示只读。森林之王须证明固定榜恰剩两人及真实执行；普通同轮出局不冒充狮子裁决。

## 验收证据

- 当前入口HTTP稳定版单次 **65/65**，0失败/取消/跳过/todo，102.596秒。覆盖原生、鹦鹉、共生与共生复制、熊免疫、臭鼬1–3层真实±0.5分及归档；反序来源/切批/重放/两服务重启；完整榜反例、人工优先、当前摘要复核、实际执行及INSERT/COMMIT回滚。详见共享 `lion-http-acceptance-20261101.md` 与 `lion-http-complete-stable-20261101.log`。
- 两站领域定向main51/51、beta79/79；两站auto-score/tournament集成各70/70；proof/ledger41/41；demo回归main110/110、beta136/136。均零跳过，各组不能相加冒充单次运行。
- 历史策略两站各5/5：无marker和显式旧策略的批准、修订、真实回执/执行、完赛确认、导出恢复和归档保持原规则；未知marker批准409且原子拒绝。共享 `lion-{main,beta}-history-policy-audit.log`。
- 全部UI最终main1667/1667、beta1720/1720；之后新增的旧表单保护及森林之王定向两站各14/14，零跳过。成就联合回归两站各38/38。共享 `*-all-ui-final.log`、`*-afterfreeze-specific.log`、`lion-*-achievement-final.log`。
- 冻结后完整ingest **852/852**，0失败/取消/跳过/todo，87.0696秒；内测smoke **477/477、37/37文件**，零跳过。主站独立重跑 **475/475、38/38文件**，零跳过、18.695秒。两站source/lint退出0，diff无空白问题。
- 主站并行首轮smoke的skill-visibility文件25秒超时，未计通过；原日志 `main-afterfreeze-test-smoke.log` 保留。后续独立完整smoke在原预算内通过，日志 `main-afterfreeze-smoke-rerun.log`。此前demo夹具/旧UI提取失败及HTTP反例修复过程均留证，最终结果不掩盖原失败。
- 独立完成审计见共享 `completion-audit.md`。审计发现并修复森林之王的固定榜约束和旧表单覆盖缺口，不据此宣告其他27动物完成。

## 构建与发布

- 本阶段唯一成功伴侣包：0.1.33 / build **1793569756318** / releaseId `b3e51be286b4afe1613a9e65cb068523`。240签名app及240blob逐项校验；244 manifest项加manifest本体与245个ZIP解包文件一致；安装/stable RSA、portable verifyClient及包内CLR10.0.10通过。
- ZIP 51,282,429字节，SHA256 `ad1a03c40da720e106fc19c1478f1611424fc4e4a76d42467e810f939f8c0c27`。输入指纹 `fb0c6120d29ab2c2f6322c2dec5fb392f6c443d57022165c488cb8acf544acff` 前后一致。
- 第一次构建因NuGet恢复改写其他会话的Agent lock而被指纹校验拒绝、exit1，未发布。第二次使用明确记录的 `NuGetLockFilePath=obj/stage6.packages.lock.json`，只让中间产物补RID锁；非RID依赖及RID版本/contentHash独立对照相同。原lock SHA256 `c40fe7df6601fcc74c3d962de716b75708d5bd9ca4f29d928a1390d7008f7ead`、0增加/7删除现场保持不变。未修改publisher或省略默认测试。
- 伴侣默认套件报告Agent166/166、Desktop661、Identity117、Update528及Launcher通过；两项账户无法创建symlink的内部跳过另记，未计通过。Authenticode为unsigned，CS8602/CS8619警告保留。详情见共享 `companion-build-result-20261101.{json,md}`。
- 主站dist在 `127.0.0.2:4174` 隔离回环、独立数据库真实完成填榜→本人收到→裁判执行；这不是生产登录账户验证。经 `tools/release/publish.mjs` 内建完整smoke后发布页面 `20261101T215047067Z-9e1c643f`，1039文件、43,795,186字节。manifest中的commit为发布时HEAD f29683d；本阶段源码随后提交，不能把该旧HEAD误当本阶段源码提交号。
- 主站最新模块隔离预检后原地重启，PID120660→13900；本机4173/4174及公网主站303/200通过，证据 `main-restart-result.json`。首个重启脚本路径校验失败发生在停止生产进程之前，修正规范化路径后才执行重启。

- 主站发布内容逐文件与当前dist的确定性内存构建一致，manifest及全部产物验证通过，证据 `main-release-audit.json`。匿名访问受保护的脚本返回401，未冒称已经用生产登录账户下载验证。主站生产库只读quick_check=ok、33房，证据 `main-live-database.json`。
- 内测 `restart-live.mjs` 隔离预检、原地重启及网站/ingest公网探测完成，返回BETA_RESTART_OK。部署后两库只读quick_check均ok，十秒两采样的记录、房间摘要、游标完全稳定且双方游标27400；7个本机/公网端点通过。网站固定cache0、ingest快照8/chunk596与现有已结束/停止上传的旧房相符，不冒称线上新真人狮子已触发；新策略由本阶段当前入口隔离八源HTTP完整验收。共享 `restart-live.log`、`live-deployment-result.{json,md}`。
- 公开stable更新签名的240项完整payload与本地installed/stable、当前manifest和已审计产物一致。卡表255790/revision1、36,390cards的签名、本地字节SHA、条件GET304及HEAD200通过。匿名完整ZIP GET/HEAD均303跳转登录，证明门禁；认证后的远端ZIP字节/SHA未验证，本地完整ZIP与签名更新源一致已验证。首轮把匿名下载错误期望为200的验收失败日志单独保留，不计为通过。
- 同一真实备份的50,195条事件/36来源在全新隔离目录完成两轮当前代码恢复：两轮各36/36 ACK、摘要水位一致、固定快照digest/sections/watermark验证通过；每轮6次采样零空闲增长、最终计数相同、两库quick_check=ok，原备份及卡表/信任文件前后SHA不变。耗时107.1秒，共享 `restore-isolated-result-20261101.{json,md}`。未直接修改生产数据库。

## 浏览器及阶段结论

- 当前三个run-v2房与主站独立预览共19个角色API全部200，无私有原子榜、账本或来源结构泄漏。14个真实DOM页面、394次图片观察均完整，page errors及读取到的console均0；不是完整网络HAR验收。
- 自动房绑定Settlement6，ack=0且未完成；缺榜房裁判真实提交完整榜后绑定Settlement6，目标本人收到、裁判实际确认完成，ack=1且executionConfirmed=true；更正房由Settlement6改为Settlement5，新对象ack=0且未完成，旧对象只剩安全状态。
- 四demo当前仅裁判/test各收到一笔真实review_ingest_lion/use_current POST200，引擎已变而金币不变；player无复核表单，auto三控件全部disabled，两者领域均未变化。两笔绑定没有伪造通知回执或实际完成。提交前的 `demo-browser-result.json` 保留为初始证据，不能冒充提交成功。
- 主站127.0.0.2:4174预览judge/target均显示执行完成，其他选手仅状态。详情见共享 `ui/browser-acceptance.md`、`browser-api-audit.json`、`browser-dom-audit.json`、`demo-final-status.json` 及专项截图。

C01已按当前入口、实际领域/分数、权限、历史兼容、测试与发布证据验收，清单累计16/28。下一阶段继续战斗组完整范围与更正闭环；C07/C11/C12及其余未证实动物、全局A–F和用户追加G继续未勾，goal保持执行中。
