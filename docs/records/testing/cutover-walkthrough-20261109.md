# 阶段 08 任务 2 本机三轮四视角走查（2026-11-09）

## 环境

- 依据 `08-cutover.md` 任务 2；源码 HEAD `69b96f47`。
- 同一工作区正由任务 4 删除旧代码（出现大量删除），故从 HEAD 建独立分离检出 `zoo-work/cutover-walkthrough` 运行；不修改共享工作区源码，不 commit。
- 本机服务：`127.0.0.1:4195` 测试机器人房（`betaTestRooms=true`、`authEnabled=false`、刷新币关、允许动物池 9 只被动动物）、`4196`/`4197` 夹具快照。临时数据 `data/tmp/cutover-walkthrough-20261109/`；未使用 beta 线上库，未占用 4175/4182。
- 页面用本机 Chromium（agent-browser），身份取开发会话 `/api/session`，以 cookie 注入，未另建线上账号。

## 房间与三轮流程

### 首选路径：测试机器人房，第 1 局完成

- 房间 `b8493651…`（短码 D8YKDM）：1 名真人选手 + 7 名人机。抽签→选禁→赛前→对局→局后→结算完整走通并归档第 1 局（8 条结果；上帝共生者与本人同为 −6 分，绑定一致）。
- 第 2 局选禁停住，页面为“等待第 8 名选禁 0/3”。离线复现：以该房状态构造 `RoomEngine` 调 `tickBetaTestBots`，返回 waiting“该动物未纳入本次测试发布池”。原因：人机 `draftPlan` 从全部 28 只动物选禁，不读房间 `allowedAnimalRoleIds`；生产运行未设该限制，故不影响线上，但本机为保持被动动物而设的 9 只池使第 2 局无法继续。未改源码。
- 本机无伴侣：狗的 `survival.killable`、雄鸡的 `courage`/`kill.first`/`damage` 覆盖事实缺失，第 1 局结算前由裁判以 `record_rule_fact` 补“闭合、完整、无触发”覆盖（合成走查，不是真实战斗事实）。

### 替代方式：夹具三轮房（任务允许）

- 理由：无伴侣采集，且测试机器人受动物池限制无法在本机完成三轮。按任务 2 允许改用 demo 引擎/测试夹具构造三轮完整房间；四视角仍全部走实际 HTTP 与页面。
- 方式：demo 引擎（`DemoEngine`+`DemoController`）固定种子完整跑 3 局，每局 8 条结果、各有上帝结果；在第 1 局局后由裁判合法登记选手 1 铸币上限 12、选手 2 的 18，冻结两个快照：`postgame`（局后隐私检查）、`finished`（3 局归档）。
- 两个快照分别用真实 `createServer` 起在 4196/4197，所有视图经 HTTP 与页面读取，不使用预制投影。

## 四视角结论（全部通过）

- HTTP 一致性检查：测试机器人房结算 14/14；夹具 `postgame` 17/17、`finished` 11/11（`view-checks.json`、`fixture-view-checks-*.json`）。
- 选手：只见本人铸币上限 12（裁判 2 条、观战 0 条）；他人技能只有 `status`、无 payload/私密目标；赛前与局后看不到上帝借用能力（页面写明“共生安排与技能详情由裁判保密，进入结算后揭晓”）；无 `sessionToken`、`ruleProjection`、`obligations`、`manualRuleHistory`。
- 裁判：可见全部铸币上限、完整技能目标与裁判确认台；上帝面板显示借用能力、共生者与生效说明。
- 观战（已登录未入座的 tester 会话）：无裁判按钮、无铸币上限、无技能 payload、无上帝借用能力；只看到 8 席、赛程与归档结果。
- 上帝（裁判账号内的逻辑第四视角，无独立认证账号）：三轮 `boundPlayerId` 均为真实选手，逐局 `godResult.finalScore` 等于该选手 `finalScore`；页面“上帝·共生”面板显示借用能力与共生者；测试机器人房第 1 局 −6/−6 一致。
- 页面层面未发现新增问题。

## 证据

- 截图/HTML/文本：`logs/acceptance/cutover-20261109/{judge,player,spectator,god}/`（`fixture-finished-page.*`、`fixture-postgame-page.*`、`god/fixture-postgame-god-panel.png`、`judge/botroom-draft-page.*`）。
- 视图 JSON：同名目录下的 `settlement-round1.json`（测试机器人房）、`fixture-postgame.json`、`fixture-finished.json`；检查结果 `view-checks.json`、`fixture-view-checks-*.json`、`botroom-archive-check.json`。
- 动作与日志：`actions.jsonl`、`room-*.json`、`run-state.json`、`server-botroom.stdout.log`、`fixture-*.stdout.log`、`botroom-advance.log`、`fixture-actions.json`。
- 临时数据：`data/tmp/cutover-walkthrough-20261109/`（非线上）；走查结束已停本机服务。

## 缺口

1. 测试机器人不遵守房间允许动物池：限池后第 2 局选禁永久停住（复现见上）。线上未设该限制，本阶段未改源码；若后续内测要限池，需让人机选禁同时使用该池。
2. 无伴侣时被动动物覆盖事实只能由裁判补“无触发”，本机三轮房因此是合成事实而非真实采集。
3. 未登录访客打开房间只出现身份表单（现有设计），观战视角需用“已登录未入座”会话；与 2026-11-05 验收口径一致。
4. 上帝为裁判账号内的逻辑视角，不另设认证账号（既有约定）。
