# 全28动物：小猫与兔子升本执行验收

日期：2026-11-01。分支：`codex/formal-room-companion-beta`。目标仍为28/28；唯一进度在主站 `project/records/progress/optimization-progress.md`。

## 实现与权限

- 当前run-v2两条入口在固定私密快照事务内调用 `applyIngestTavernUpgradeEvidence`，分别覆盖事件消费与真人动作后的重评。领域、缓存、application及cursor原子提交，未恢复退休协调器。
- 小猫允许提前指定不超过第10回合的未来轮；兔子按实际生效轮执行。原生、复制、共生、熊免疫及臭鼬奇偶反射沿现行runtime方向；实际作用人包括本人。
- 本人真实升级可开放窗及时登记；处罚须可靠闭窗。未升级要求本人连续招募开始至可靠闭窗、明确首尾本数、无gap/中断/观战或相关拒绝；跨回合和未知回合的continuity也按同source seq检查。全局时钟前进不能替代本人窗口。
- 必升未升且能力未知不罚。普通无法升本从已有board/hand验证唯一实体、owner、定义、区域及精确铸币ID，复算最小私密resourceProof；上传同名proof不被信任。可升和明确最高本数不强求手牌；最高本数须quality、明确1–7上限和对应evidence，显式Core缺口/资源reset/max冲突不得忽略。
- 招募开始冻结；本人真实饰品选择及其后 `trinket_selection_completed` 替代该冻结边界，后续收益/买卖不替换，同边界矛盾冲突。shortfall允许负数，0可升，临时币不重复计算。
- 同局、事件时本人身份与视角授权；source-v2-10拒旧checkpoint后journal恢复。内部extractionRevision=2使相同水位旧head重建，旧固定ID保持。
- 裁判能力复核必须带当前evidenceDigest；新摘要使旧表单草稿失效。人工true/false及独立罚分保持权威。实际证据变化的keep/withdraw复核阻止五条结算入口；撤销后无新完整事实仍不得完成。
- 真实事实关闭机械补录，通知知晓、实际执行、附件与最终确认分离，不伪造completedAt或receipt。v2兔子回执窗口直接读取同局权威时钟，失效后不回退旧journal/战斗/出局记录。
- 页面自动登记、能力明细与实际罚分均来自领域账本安全白名单，不另算分数、不把raw手牌/proof挂到room/SSE。本人可读自身，裁判可复核；其他选手及旁观者无载荷或控件。教程/四视角演示复用正式控件与独立模拟状态。

## 当前入口与分数证据

- 新 `tests/ingest/tavern-upgrade-http.test.mjs` 15项经过真实网站+ingest、两个SQLite、八来源pair/capture/frames、Reducer/RoomAggregator/seal、网站事务与引擎。与第二阶段两个HTTP文件合计31/31、0跳过。
- 八源真实combat5后本人声明5→6；升级开放→闭窗、完整未升、可升/无法/未知/最高本数、饰品后冻结、反射及熊免疫均检查实际登记、处罚、最终分数与finish门控。
- 真实手牌在extractor生成proof，公共房间无私密值；陈旧digest/未知字段/非裁判复核拒绝。单来源迟到更正keep/withdraw、双服务重启/重放、旧snapshot不变、SQL insert与COMMIT失败、四角色真实API+SSE均有反例。
- 新纯规则与领域44项，连同C15/能力/罚分/生命周期/restart/通知/integration合计234/234、0跳过；证据 `zoo-work/evidence/connect-all-animals/stage3/tavern-domain-directed.log`。覆盖God第9轮、trinket pending/冲突、同轮terminal、晚资源、真实附件后finish与后续失败全room回滚。
- 事实保真定向97/97、0跳过；含资源分类18类拒绝、准确coin/golden/locked、tier-only、负差额、max无手牌、角色/视角/session转换、旧checkpoint同水位恢复及旧ID固定。
- 主Agent UI/显示/clock定向24/24、0跳过；新摘要草稿隔离、真实submit payload、safe display及裁判/本人/他人/旁观权限有行为断言。

## 完整套件与真实恢复

- 最终 `npm run test:ingest` 501/501，0失败/超时/跳过；`npm run test:smoke` 37/37文件、477/477，0跳过。lint/source/diff通过。日志 `zoo-work/logs/optimization/beta/connect-all-animals-stage3-{ingest,smoke}-final.log`；标准smoke `smoke-2026-11-01T18-18-44-727Z.{json,tap}`。
- 扩展全量437/441文件、5145/5151测试通过，3失败/3跳过，未计全绿。失败仍为既有release目录文案差异、Windows更新器e2e编译缺已有UpdateStaging.cs，以及presence真实409 revision竞争；未减去它们冒充新全量。3skip仍为symlink权限、未指定候选伴侣包及未启用meng-site。证据 `all-2026-11-01T18-13-11-612Z.{json,tap}`。
- 一致性备份副本36captures、50,195条journal两轮恢复68.2/34.9秒（首轮同时跑扩展全量）；36/36 ACK及来源水位，31非空来源完整重放，0新隔离、空闲loopGrowth0、4隔离服务关闭、两备份SHA不变。未触碰生产库。证据 `zoo-work/evidence/connect-all-animals/stage3/restore-isolated-result-20261101.json`。

## 浏览器与生效

- 两个真实run-v2八源隔离房通过agent-browser操作：兔子与反射小猫的能力false/true分别使实际罚分0→−3→0、最终分9→6→9；每步完整collaboration账本保持相等。本人DOM可见安全算式无裁判表单，其他实际选手与真正旁观者DOM无该能力项；四角色真实API再次核对无rawhand/proof/水位。证据 `zoo-work/evidence/connect-all-animals/stage3/ui/result.json`及截图。
- 四demo均实际加载ready；judge/test真实表单false→true有POST200及服务端状态，player无裁判表单，auto三个控件disabled。四房engineUnchanged=true、模拟币与receipt未变，浏览器/15727服务已关闭。证据 `ui/demo-result.md`、`demo-final-status.json`、`demo-closure.json`。初次旧快照无POST证据的截图不计提交通过。
- 外部卡图曾使演示入口等待189秒；演示夹具仅对arena以CSP拒绝远端图片，既有fallback生效。该证据覆盖正式控件与隔离，不作为生产远端卡图加载通过证明；产品入口的无超时等待留作共享UI待修缺口。
- 源码及测试 `dc65a35` 已提交push；内测restart-live返回BETA_RESTART_OK，本机网站401、公网首页303/ingest200。部署后两次间隔10秒只读检查：两库quick_check ok，双方cursor26611一致且不增长；ingest固定快照4份/308块，旧房scope仍不加载网站私密cache，内部manifest无token403。证据 `stage3/live-deployment-result.json` 与 `connect-all-animals-stage3-restart.log`。本阶段未改变Collector输入、上传协议或伴侣任务展示，不重复构建伴侣；其余25动物仍未逐项验收。
- 两个实际八源浏览器fixture的5浏览器和4服务已关闭；合成临时SQLite/凭据保留。demo清理并重启的组合命令被自动审批以 `blocked by policy` 拒绝，未执行；仅验证PID后停止服务，未重试删除。保留 `zoo-work/tmp/tavern-demo-browser-gqWSjF` 与 `tavern-demo-browser-VnsC7k`，未换工具绕过。
