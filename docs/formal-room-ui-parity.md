# 正式房间记录面板与视角同步

## 真实测试房 UI checklist

- [x] 按服务端 `/api/info.betaTestRooms === true` 为选手身份提供创建测试房选项，默认保持正式房；裁判继续创建普通自动房，需要测试时切换选手身份。
- [x] 仅测试房内已入座真人房主可补齐人机并开始，提交 `/companion` 的 `start_beta_test` 携带房间 revision；409 后重新拉取房间。
- [x] 人机只有 `betaIdentityRound === roundNumber` 时显示真实游戏 ID，否则显示稳定的人机占位名；未观测身份不能通过卡片复制旧 ID。
- [x] 积分榜接入徽标只读取 `formalCompanion.connections` 的当前选手记录，真人 `verified === true && connected === true` 才显示接入；人机、采集来源总数和网页在线状态不能代替设备验证。
- [x] 测试房明确不计正式成绩，保持真人准备及核对，缺失事实继续手动补录。
- [x] 已开始测试房的 bot requirement 只在服务端返回 `canComplete: true`、匹配的 `delegatedFor: { playerId, name, testBot: true }` 时向已入座真人开放；裁判、旁观者及其他人机不能代填，普通真人私有和 selfOnly 权限保持原约束。
- [x] `beta_roster_conflict` 强阻断，不显示共同核对投票；普通事项的 `canVote: false` 只关闭该视角投票入口，不误报为名单冲突。
- [x] 隐藏并阻断测试房的付费动物刷新与真实钱包请求，保留正式准备、取消准备、身份落位动画等待控件。
- [x] 检查选手教程、裁判教程、自动演示与测试视角的共享控件，执行 VM UI 回归；模拟资产独立。

测试房补位入口属于真实房间大厅操作，不适用于四种隔离演示：演示适配器已经提供完整模拟名单、独立钱包与教程阶段，调用真实补位接口会跨越其隔离边界。四个视角仍复用正式 `drawPhaseMarkup`、`animalRefreshMarkup`、`animalRetainMarkup`、`formalCompanionMarkup` 及正式阵容动画；保留模拟刷新、准备与取消准备教学，不引入第二套测试面板。真人测试房禁止账户刷新币，演示继续只使用各自 `demo.refreshCoins`。

新增 `tests/ui/beta-test-room-ui.test.mjs` 使用现有 Node VM 模式，覆盖功能开关、建房参数、房主权限与 revision 冲突、人机跨局身份、伴侣设备状态、代理补录权限与目标排除、名单冲突门禁、刷新隔离及四视角控件复用。执行时不访问真实账户或真实房间，也不操作已有浏览器与服务。

## Checklist

- [x] 新增唯一共享控件 `dist/js/formal-companion.js`，导出 `ZooFormalCompanion.formalCompanionMarkup` 和 `ZooFormalCompanion.readFormalCompletion`。
- [x] 以服务端 `room.formalCompanion` 投影显示已证实自动登记、人工确认、待补事项和局后核对。
- [x] 未安装伴侣也可使用相同补录控件；本人淘汰不显示为全场结束。
- [x] 私人要求/记录仅向所有者和裁判显示，表单之外不序列化原始证据或私有 journal。
- [x] 原生玩家下拉、数值、布尔、枚举、玩家多选、全员数值映射和有限多行对象记录，用户无需输入 JSON。
- [x] 实际名次使用有顺序的八个下拉；玩家集合使用勾选，拒绝重复、人数不符或排除本人条件不符。
- [x] 原时机技能声明 `actionType: request_skill` 只引导现有技能申报控件，不生成补录声明表单。
- [x] 补录前勾选真实事实完整确认；完整性单独确认明确要求先用现控件登记事实，服务器再次校验。
- [x] 局后核对只为待确认本人提供 `formal-review-form`；已确认状态、非本人状态与裁判视角分别展示。
- [x] 暖灰表面、暗色主题、640px 单列、键盘焦点与减少动画偏好均由同一 CSS 支持。
- [x] 选手教程、裁判教程、自动演示、测试视角使用同一导出渲染函数；各自模拟数据在测试适配器独立创建。
- [x] 验证全部现有非声明表单协议、类型转换、缺失/错误输入、私人投影、文本转义及四个演示视角。
- [x] 本子任务只新增共享 JS/CSS/测试/说明；正式页面脚本接入、提交事件和服务端鉴权由主集成完成。
- [x] 所有含 `complete` 的整局完整性表单仅在局后开放；局中仍可逐条登记已发生事实。
- [x] 通用完整性确认仅供猫头鹰、河豚、狗使用；河豚/狗必须明确选择整局是否无触发，不默认勾选。
- [x] 局后可明确确认可选技能本局未发动，完全保留原技能发动控件与时机校验。
- [x] 特定证据要求只展示对应表单；单条手补后继续依据服务端最新 requirements 保留未完成项。
- [x] 新增协调器回归测试，包含真实 TournamentEngine、越权/未知字段、自动重试、记录来源、八人核对失效与动态结算门禁。
- [x] 冲突采用八位真实选手各自核对，裁判不能代投；当前记录摘要变化后已有票失效。
- [x] 冲突核对表单复用正式面板，只显示通用差异提示、人数和本人状态，不渲染私密原因或原始 payload。
- [x] 冲突核对说明限300字；纯函数投票不可变、按事项及摘要隔离、重复提交幂等。
- [x] 自动房赛前准备使用共享本人确认控件，先提示声明想发动的技能，其余可明确不发动，八人齐后开始；资料变化重置确认。
- [x] 实际 `DemoRooms` 通过默认关闭的 `formalCompanionDemo` 选项注入独立模拟记录投影，四视角复用正式面板与 submit 协议。
- [x] 演示 `companion` 提交只改变内存模拟收据/确认，不调用计分动作、不改变阶段、不扣资产，原毕业脚本继续控制教程。
- [x] 真实八人无裁判流程测试由自动抽签、本人准备、完整终局证明、八人核对直达完赛，不篡改阶段。

## 集成接口

局中有已验证且在线的入座伴侣时，`matchLineupMarkup` 在原动物身份区调用共享 `rosterStatusMarkup`；无伴侣时回退动物身份卡。实时区从登记面板中移出，避免重复，结算通过 `settlementPhaseMarkup` 保留在线时的最后观测。在线条件由同一 `hasOnlineCompanion` 判断，累计来源数不作为在线状态。独立演示适配器只提供模拟连接和快照；四视角与两种教程沿用生产组件，实时行的手动出局按钮仍调用原正式登记动作。教程高亮和顶部说明随实际面板切换。

在页面中先加载 `/css/formal-companion.css` 和 `/js/formal-companion.js`，然后由正式对局的共享渲染器调用：

```js
ZooFormalCompanion.formalCompanionMarkup(room, { playerId, isJudge });
```

函数只读取已由服务端投影的 `room.formalCompanion`，返回 HTML。`enabled` 缺失/false 或当前没有选手/裁判身份时不展示。模拟适配器可提供同结构投影，仍调用此函数，不拷贝另一套面板。控件没有网络请求、时钟、随机数、全局事件监听或资产扣减；提交和真实/模拟写入由各自现有适配器处理。

每个补录选择以原生 `details/summary` 展示具体 `registrationForm`。其提交表单为 `.formal-completion-form`，带 `data-requirement`、`data-requirement-key`、`data-report-type`。主页面在共享 submit 分派中调用：

```js
const payload = ZooFormalCompanion.readFormalCompletion(form);
// { requirementKey, reportType, values, complete: true }
```

主页面应捕获异常，用现有 toast 或表单 `.formal-form-error[role=alert]` 显示中文错误；提交后按服务端最新投影重新渲染。表单 schema 仅用于本地读表单，服务端必须重新以 requirementKey 查出自己拥有的 schema 并校验字段、权限和原有技能时机，不能信任 DOM 中的 schema。

`values` 使用 `lib/formal-animal-automation.mjs` 中选定 reportType 的原始 field.name。整数/数值返回 number；布尔严格返回 boolean；枚举保留其原始 string/number；玩家下拉返回 playerId 字符串；玩家集合和名次数组返回 string[]；对象数组返回对象[]；初始护甲映射返回 `{ [playerId]: integer }`。空可选行省略，填写任一字段后必须补齐该行的必填项。`formalConfirmed` 只用于 UI 确认，不发给服务端。

`requestId` 优先由对应 requirement.skillRequestId 预置。若 schema 有 complete 字段，返回 `values.complete: true`。只有猫头鹰、河豚和狗的 `manual_completion` 可增加通用 `reportType: completion`，猫头鹰已有完整性专用表单则直接复用。河豚和狗必须额外明确提交 `noTrigger: boolean`，服务端核对该值与实际触发登记是否一致。狼和火烈鸟使用其结构化击杀完整性表单，不能以单一完成勾选替代。

局中隐藏所有包含 `complete` 字段的整局确认表单，保留单条真实事实入口；局后和结算阶段开放完整性确认。`declaration` 要求在局后可提交 `reportType: not_used, values: { complete: true }` 明确声明本局未发动，不触发原技能申报或掷骰。冠军护甲、毒蛇目标和孔雀指定回合战斗要求只提供其对应事实表单。单条事实表单使用“保存补录”，不承诺清空整局待补事项。提交后以服务器返回的最新 `requirements` 重绘，手补记录存在时仍显示尚未完成的要求。

局后确认使用 `.formal-review-form`，确认框为 `name=confirmed`。主页面验证该框后调用现有正式记录确认 API，并由服务端以真实当前选手身份写入，不从表单接受 playerId。

冲突事项来自 `room.formalCompanion.issues`，每项包含 `{ key, reason, confirmedPlayerIds, neededPlayerIds }`。面板显示固定通用差异提示，不展示 `reason` 可能包含的秘密目标、数字或原始 evidence。当前选手在 `neededPlayerIds` 且不是裁判视角时提供 `.formal-conflict-form[data-issue]`，包含 `name=confirmed` 必勾选框和 `name=note`、`maxlength=300` 的说明框。主提交适配器读取事项 key、确认和说明，由服务端绑定真实 viewer 身份。票数改变或记录改变后以服务端新投影重绘，不缓存本地完成状态。

服务端纯函数模块 `lib/formal-conflict-review.mjs` 导出：

```js
projectFormalConflictReview({ players, issueKey, digest, votes });
// { key, confirmedPlayerIds, neededPlayerIds, rosterComplete, resolved }
recordFormalConflictVote({ players, issueKey, digest, votes,
  playerId, isJudge: false, confirmed: true, note: '', at: null });
// { votes, review }
```

`votes[issueKey]` 保存 `{ digest, byPlayerId: { [id]: { note, at } } }`。只有八名不同、非 managed、active、1–8座位的真实选手可完成共同核对。每位选手只能提交自己的票，裁判不能替投；身份必须由服务端推导。摘要改变后旧票不计入，新投票替换该事项的旧摘要；其他事项保留。投票函数不修改原对象，重复票保留最初说明与时间。公开 projection 只含进度，不包含说明或具体证据。摘要内容和持久化事务由主协调器负责。

## 教程与演示适用性

自动房 `room.settings.automaticReferee === true` 且 `phase === pregame` 时展示“确认赛前准备”。投影为 `formalCompanion.pregameReady: { confirmedPlayerIds, neededPlayerIds }`，只有待确认的本人且非裁判视角得到 `.formal-pregame-form`，包含必勾选 `name=confirmed`。主适配器提交 `{ type: 'pregame_ready', confirmed: true }`；服务器绑定真实本人，不接受其他选手 ID。说明先申报想发动的赛前技能，不发动可直接确认准备；八人全部确认后自动开始。技能资料改变时服务端新的准备摘要使旧确认失效，刷新后重新提供表单。

本次新增内容是局中/局后共享表单，因此选手教程、裁判教程、自动演示、测试视角都适用。测试通过四种模式的独立模拟对象调用同一 `formalCompanionMarkup`，验证输出控件一致且不消耗模拟或真实钱包。教程文字需要指向页面上实际 `.formal-completion-form`、`.formal-review-form` 或原 `data-action=open-skill` 控件，不另建旧版截图/表单。页内实时提交事件、网络状态和页面最终布局由主集成验收；本子任务未操作浏览器或现有游戏。

实际演示适配由 `lib/formal-demo-adapter.mjs` 提供纯函数 `projectFormalDemoCompanion({ room, state, viewer, mode })` 与 `applyFormalDemoCompanion({ room, state, viewer, payload, mode })`，后者返回 `{ state, projection }`。`DemoRooms({ formalCompanionDemo: true })` 在 snapshot 中注入正式 UI 字段；默认 false 保留原演示。演示提交通过 `DemoRooms.companion(id, token, payload, accountId)` 校验私有演示页和账号所有权，使用当前player/judge/test/auto视角的权限。补录只保存该 entry 独立的模拟状态，未完成要求继续显示；本人 review 与 pregame_ready 也仅演练确认，不改变引擎积分、资产、技能或阶段。服务端端点为 `/api/demo/rooms/:id/companion`，现有浏览器 `demoClient.route` 自动映射共享 `/api/rooms/:id/companion` 路径。

选手/裁判教程的面板含可收起说明，明确引导当前页面真实补录和核对控件；演示本身明确标注独立模拟，不替代既有教程毕业条件。自动演示和测试视角同样使用此投影和正式 `formalCompanionMarkup`，时钟、钱包和真实演示流程仍由原演示适配器控制。四种实际 DemoRooms 视角回归在提交前后比较完整 engine 序列化和模拟币余额，验证补录不改变它们。

```powershell
node --test tests/ui/formal-companion-ui.test.mjs
node --test tests/formal-automation.test.mjs
node --test tests/formal-conflict-review.test.mjs
node --test tests/formal-demo-adapter.test.mjs
```

UI 测试为独立数据，不读真实房间，不访问账户密钥，不启动或停止现有服务。

## 本局登记修正（2026-10-21）

共享控件统一分为“剩余需要信息”和“自动登记信息”。自动动作保存必要显示字段，技能记录按技能主体授权，采集者不因此获得其他人的秘密目标。蝮蛇在本人技能摘要与登记记录中显示每组声明的回合、当时榜位和已确认目标；目标更正后读取当前权威技能记录。

所有依赖最终名次的动物共用一条“最终名次与出局记录”。`formal-final-placements.mjs` 从正式排名生成待办或完整汇总；不按动物或未连接人数重复列出名次待办。上方出局记录完整后移入登记区，撤回名次则重新出现。不能可靠确认的前二名保留手动登记；熊猫同时淘汰修正、狮子的真实出局回合等额外事实不由完整名次替代。

“全员已采集信息”显示可信来源观测到的生命、护甲、初始护甲、叠甲、掉血及明确击杀。多源按已绑定的房间选手与实际回合归并，不以各客户端本地 playerId 直接合并。累计变化是已观测下界，完整性仍为 false；生命减少不能单独证明击杀者。原始证据 ID、实体 ID 与采集 journal 不发送给此显示控件。

选手教程、裁判教程、自动演示和测试视角继续复用同一渲染器和名次汇总函数。独立演示数据不会创建真实采集来源，也不改变比赛、积分或账户资产。相关回归包含 `viper-registration-details.test.mjs`、`formal-shared-player-evidence.test.mjs` 及真实 HTTP 的单来源补全他人信息测试。

## 对局实时选手面板（2026-10-21）

本局信息登记面板直接调用同一 `ZooFormalCompanion.rosterStatusMarkup(room, viewer)`。正式房、选手教程、裁判教程、自动演示、测试视角共用这一个渲染函数和 `formal-companion.css`。服务端提供 `room.formalCompanion.rosterStatus: { players, gameRound? }`；每行以房间 `playerId` 对应真实选手，按已观测的 `gameRank` 1–8 排列，未知名次保持空白，不以座位号补成游戏名次。

每个已观测字段独立显示：生命、护甲、酒馆等级、英雄、当前英雄技能、小饰品和大饰品。未观测或发生冲突的字段不显示占位卡牌或推测数值，护甲 0 和生命 0 保留显示。英雄与装备沿用已有字段 `heroCardId`、`heroPowerDbId` / `heroPowerCardId`、`lesserTrinketDbId`、`greaterTrinketDbId`，通过全站共用 `ZooCardVisuals` 解析名称、说明与本地图片；无需在正式面板复制巨大卡表。`tournament.html` 在 `formal-companion.js` 和 `tournament.js` 前加载唯一的 `battlegrounds-card-visuals.js`。

服务端新投影到达后重新调用正式渲染器，英雄、当前技能及饰品随之替换；装备 DBF ID 明确为 0 时移除该装备，即使旧名称或旧 CardID 仍在输入中也不保留。卡牌说明使用正式 `details/summary`，动态选手名、卡牌名、属性及说明均转义，图片标识只允许安全卡牌 ID。面板不读取动物身份、秘密技能目标或原始 journal。

只有权威投影 `eliminated: true` 的行增加 `is-eliminated`，用共用灰阶与文字样式显示“已淘汰”；当前榜位靠后、生命 0 或其他玩家客户端断开不会在浏览器里推断淘汰。冠军与未确认淘汰的选手保持普通状态。新大厅或选禁阶段由服务端返回空的实时状态，下一局不沿用旧局英雄或装备。

- [x] VM 验证真实八人乱序输入按当前 1–8 名显示，并保留本人标识。
- [x] 验证生命、护甲、酒馆等级、英雄与可展开英雄技能／双饰品信息。
- [x] 验证英雄与装备切换、数值更新及 0 清除，旧图片／旧名称不残留。
- [x] 验证仅淘汰标志置灰，生命 0 和第一名不会自行触发灰色状态。
- [x] 验证仅显示已知信息、未知名次留白、重复行去重、非房间选手排除。
- [x] 验证所有动态文本转义和不安全图片标识排除。
- [x] 验证四个隔离视角复用正式渲染器，模拟钱包与投影对象不发生写入。
- [x] 验证正式页面共享卡表的加载顺序与唯一性。
- [x] 实际 `DemoRooms` 四视角继续使用独立模拟 `rosterStatus`，与正式面板共用控件；测试适配器不读真实账户和采集来源。

本轮验收命令为 `node --test tests/ui/formal-companion-ui.test.mjs tests/formal-demo-adapter.test.mjs tests/formal-roster-status.test.mjs`。UI 验收使用小型本地卡表替身和 VM；实际模拟注入由 `formal-demo-adapter.test.mjs` 覆盖，不启动浏览器或改动现有服务。

## 剩余动物候选版：冲突复核与最高本数（2026-10-22）

已发布基线保持 0.1.15、15 种动物；以下属于剩余 13 种动物的候选源码界面，等待主线整合与发布验收，不代表已部署。新增局中控件先按 `.cursor/rules/room-view-parity.mdc` 检查选手教程、裁判教程、自动演示和测试视角。

- [x] 正式面板唯一实现 `.formal-execution-evidence-review-form`：本人只读自己的冲突，裁判填写实际 0–7 只开战随从数；狐狸由是否超过 6 只计算结论。
- [x] 穿山甲共用该表单，单独核对整回合实际使用（使用后卖掉仍算），由服务器复核反弹要求；必须使用时可由裁判核实无法上怪例外并说明。
- [x] 正式面板唯一实现 `.formal-target-conflict-review-form`：仅裁判可见，展示当前目标、可信候选或开局血甲差异；先通过原 `review-skill` 控件修正，再确认按当前登记处理，表单不提交替换目标。
- [x] 两类表单必须填写裁判说明，提交当前冲突摘要；各自 form ID 包含摘要，证据改变不串用旧草稿。失败提交保留草稿。
- [x] 已达最高本数时直接显示本数与无法继续升本；不渲染空升级费公式，保留原升本快照及裁判复核。
- [x] `formal-demo-adapter.mjs` 消费独立演示中的模拟冲突，复核仅保存该演示回合的独立状态；新摘要重新开放。无冲突演示不制造冲突。
- [x] `DemoRooms` 将两个正式 review action 路由到独立适配器；真实引擎序列化、目标、积分、技能、时钟和刷新币不变。
- [x] 四个实际 `DemoRooms` 视角均复用正式渲染与 CSS；选手/测试选手仅查看本人，裁判可复核，自动观察视角保持共享控件且前端禁止提交。
- [x] 选手及裁判教程在开局说明与记录面板引导真实控件，解释通知与复核独立、卖掉后仍算使用及最高本数。
- [x] `tests/ui/formal-execution-review-ui.test.mjs` 验证权限、转义、实际 submit payload、陈旧摘要、例外、草稿隔离、四视角及模拟资产隔离；保留原升本/演示回归。

本子任务以 Node VM 与真实 `DemoRooms` 适配器回归验收，不启动服务或操作现有比赛。页面实际网络提交、浏览器布局与候选版发布由主线整合验收。
