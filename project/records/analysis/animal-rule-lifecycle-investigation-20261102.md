# 动物规则与生命周期架构调查

日期：2026-11-02（用户时区）。范围：主站、正式内测的当前源码及单动物模块方案；本轮不实施重构。

后续设计见[参考GAS/Lyra与成熟卡牌引擎细化的运行时提案](../plans/animal-rule-runtime-proposal-20261103.md)；本页保留首次调查事实与基线。

## 结论

建议采用“每动物独立入口 + 确定性生命周期调度 + 共用效果管线”。收益主要是把动物行为收拢、显式说明依赖与时机、统一主站和内测的规则、方便逐动物测试。不能只拆文件，也不能把所有规则改成任意监听器直接修改房间。

目前动物不是独立进程，也不是每只一个类：展示资料是 JavaScript 对象数组，执行规则是 Node 服务端 ESM 函数与集中分支。内测自动判断由采集事实驱动的证明、账本和领域动作组成，不是客户端动物 AI 或大模型判断。

## 调查基线与限制

- 主站分支 `master`，调查开始 HEAD `4cdff9ff`；当时仅主进度文件有其他会话修改。
- 内测分支 `codex/formal-room-companion-beta`，HEAD `844fa16d`；存在大量其他会话未提交修改，包括 `skills`、`formal-animal-automation` 和 `ingest-settlement-*`。以下描述按实际读到的工作区标注，未核验运行进程加载版本，不代表部署验收。
- 内测未提交的上述规则差异主要涉及熊猫按最终名次比较、保留人工同时出局裁定。本轮不接管或提交这些修改。
- 未读生产数据库、未停启服务、未构建伴侣、未发布产品。文件行数为调查时统计，不能用来推断复杂度或性能收益。

## 一、主站现在是什么形式

1. **动物展示资料**：`dist/js/roles.js` 的 `ZOO_ROLES` 数组保存28种动物的名字、技能说明、时机和交互文案。`lib/animal-catalog.mjs:10` 从可信本地 JS 加载并校验资料；`AnimalCatalogStore:39` 将公开资料持久化。此处不是可执行规则插件。
2. **技能领域规则**：`lib/skills.mjs` 约1860行。`ROLE_SKILL_STAGES:22` 保存声明阶段；`normalizePayload:477`、`switch(roleId):512` 按动物校验；`roleForSkill:298` 处理复制/共生实际动物；`runtimeSkillEffect:1178` 决定实际作用方向；`calcSettlement:1332` 与 `switch:1423` 统一计分。
3. **房间流程**：`lib/tournament.mjs` 约3189行。`TournamentEngine.action:1721` 校验身份和 revision、克隆房间后按动作 switch；`request_skill:2331` 调技能校验；`resolve_skill:2416` 确认；`start_game:2790` 注册被动；`prepare_settlement:3077` 和 `confirm_settlement:3118` 完成结算。动作末尾 `3161` 起统一刷新被动、协作、通知，再替换房间状态。
4. **浏览器交互**：`dist/js/tournament/skill-forms.js:100` 起按动物生成表单，`readSkillPayload:139` 读取声明；`events-submit.js:101` 发正式动作。界面模块已经拆开，但未做到单动物单入口。
5. **已有局部拆分**：`lib/lion-rule.mjs` 专管狮子榜单语义，`lib/duck-sharing.mjs` 管鸳鸯连接组；并不是完全没有模块化。

主站调用链：

```text
动物表单 → request_skill / resolve_skill / record_combat 等动作
  → TournamentEngine（权限、阶段、状态、协作）
  → skills（声明校验、作用方向、计分）
  → 结算 trace、房间保存、HTTP/SSE可见性投影
```

`pre/during/post` 是“何时允许声明技能”，不代表每个游戏回合的 `招募→战斗→结算` 生命周期。主站可根据人工登记的事实自动算分，但没有现行内测那条采集证据驱动链。

## 二、内测动物和自动判断现在是什么形式

内测有自己的 `skills.mjs`（约1957行）、`tournament.mjs`（约5037行）、资料与界面文件；它们不在运行时 import 主站工作区。主站为规则权威，目前依赖规则变更移植与测试，并非一个实际共享的动物包。

现行入口：

```text
C# Collector Core：日志/内存观察 → 游戏语义事实
  → C# Agent：本地持久化、序号、上传、ACK
  → Node ingest-v2：多来源归并、seal、证据快照
  → 网站消费者：证据投影与各规则处理链
  → proof/rule → ledger → 正式领域 action
  → tournament/skills：通知、作用方向、罚分、最终结算
```

- `tools/battle-collector/src/Zoo.Collector.Core/SemanticFacts.cs:3` 明确 Core 不应用动物/赛事规则；Agent 的 `IngestV2EventMapper.cs:6` 与 `IngestV2UploadWorker.cs:92` 负责协议映射与上传。
- 内测 `server.mjs:1229` 创建网站消费者；`1267` 做事件去重；`1287` 起依次运行穿山甲、升本、开场、终局、铸币、苍鹰、狮子、战斗规则。`1240` 起把房间、事件应用记录、消费游标和私密证据一起提交，之后才 publish。
- `server.mjs:1849` 起，人工动作之后也使用缓存证据重新评估。自动判断不是只由时钟跳转触发。
- `lib/ingest-game-clock.mjs:5` 的时钟为 `recruit/combat/complete`；`complete` 只关闭时机，不证明最终名次、全局零击杀或证据覆盖完整。
- `services/ingest/animal-verdict.mjs:8` 已定义待证据、满足、违规、未触发、不适用、冲突等状态；未触发需要相应窗口完整闭合，不能把缺数据当零。

自动判断已经部分按领域拆分：狮子的 proof/ledger、苍鹰的 rule/proof/ledger、穿山甲 rule、猫/兔共用升本规则、狐/孔雀共用开场证据、多个战斗动物共用 combat proof/scope/ledger。缺少的是统一注册接口和统一调度入口。

### 代表动物

- **大象**：终局证据经 settlement ledger 写入真实名次/淘汰回合，`skills.mjs:1512` 按名次与窗口计分；没有大象专用采集进程。
- **狮子**：`ingest-lion-proof.mjs:24` 检查完整生效轮初始榜，`lion-rule.mjs:21` 在生命大于0者中选真实榜位最后一人，`ingest-lion-ledger.mjs:82` 处理自动/人工绑定及更正。锁定目标不等于制造死亡或确认执行。
- **臭鼬**：属于效果反射修饰器。`skills.mjs:1216` 起处理反射层，`calcSettlement` 处理积分反射和收益；采集器不判“臭鼬触发”。熊、乌龟、鹦鹉、共生与鸳鸯会共同影响输出。

### 旧代码容易误导

- `lib/formal-automation.mjs:85` 的 `createFormalAutomation` 没有接入现行 run-v2 启动入口。
- `lib/formal-animal-automation.mjs:269` 是集中输出 proposals/requirements 的旧 planner，仍有演示和个别补录引用；它的能力表和测试不能代表现行 ingest-v2 自动完成。
- `services/ingest/evidence-rules.mjs:28` 是动物证据读取权限表，不是生命周期调度器。

## 三、推荐结构

```text
rules/animals/<animalKey>.mjs  每动物入口：声明、时机、事实依赖、效果与计分贡献
rules/registry.mjs            显式注册表；不依赖扫描/加载顺序
rules/lifecycle.mjs           固定阶段、依赖顺序、上下文和重算调度
rules/effects/                作用方向、免疫、反射、保护、平分等共用机制
adapters/manual/              主站人工事实与现有动作桥
adapters/ingest-v2/           内测证据/proof/ledger桥
```

这里的“一个动物一个文件”指一个明确的业务入口。大动物可拆私有辅助模块，避免再次超过800行；资料、图片、前端组件和 C# 采集解析不必全部塞入同一个文件。优先收拢可执行规则与声明元信息，前端只消费可公开的描述，不发送服务端私密证据或执行代码。

### 两层时间、两类触发

- **房间一局**：选角 → 赛前声明 → 游戏进行 → 局后核对 → 积分预览 → 确认归档。
- **局内回合**：招募开始 → 招募窗口 → 战斗开场 → 战斗结果 → 窗口闭合。对手、玩家、事实覆盖范围是上下文的一部分，不能假定全桌事实同时齐备。
- **时间之外的触发**：声明改变、事实新增/更正、来源覆盖闭合、人工复核、撤回、共生/复制身份变化、恢复重放。真实边界到达与对应证据齐备应分开表示。

`room.roundNumber` 是房间第几局，`gameRound` 是局内第几回合；新上下文必须显式区分 `matchRound` 与 `gameRound`。主站缺少采集边界时保持人工/未知状态，不用请求时间或最新快照伪造游戏边界。

推荐的动物接口是“声明关注什么 + 同步评估函数返回 plan/effect”，示意如下，尚非已实现 API：

```js
export const lion = defineAnimal({
  animalKey: 'lion',
  watches: ['declarationChanged', 'recruitStarted', 'evidenceChanged', 'reviewResolved'],
  requires: ['acceptedRoundStartBoard'],
  evaluate: evaluateLionPlan,
});
```

模块只返回计划或效果，由宿主统一校验并通过正式动作提交；不允许监听器直接改数据库、房间数组或发网络通知。注册表可共享，玩家技能实例、共生窗口、声明 revision 等状态按房间/本局隔离并可恢复；不把闭包或进程内 listener 当权威持久状态。

### 顺序必须显式，不能由动物文件加载顺序决定

当前计分已有明确的多遍处理：主站 `skills.mjs:1379` 的统一 add 处理相关免疫/乌龟保护；`1700` 起扫描原始效果计算反射及派生收益；`1759` 起在其他技能和裁判修正后处理鸳鸯连接组，之后还有平分派生反射收益。

新结构应区分场内作用方向与结算分数两条管线，保留现行“原始效果、作用窗口、免疫/保护/反射层、派生收益、最终平分”的准确规则顺序。不能概括成所有效果统一走一个固定反射公式，更不能让反射收益无限递归触发反射。阶段之间声明依赖并稳定排序，非法依赖/循环在启动时拒绝。

### 必须保留的能力

- `animalKey` 做稳定业务身份，历史数字通过规则版本适配；区分 owner、实际技能主体、原动物、复制动物、实际目标与共生生效窗口。
- 同一事实/声明版本重复评估不重复发分或通知；效果键和证据摘要稳定，人工撤回不因重放复活。
- 锦鲤骰子、鹦鹉复制等已锁定随机结果作为输入保留；生命周期重算和恢复不能重新抽取。
- 证据更正先撤销或暂停旧派生，再按当前摘要复核；人工所有权优先，保留修改历史。
- 缺证、冲突、未发生、无触发、不适用分别表达；闭窗不等于已证明无触发。
- 房间状态、账本、消费游标和通知意图保持一致的提交边界；外部副作用在提交后执行。
- 规则版本继续冻结；后续若引入规则包 digest，应同时保存调度/效果语义版本。仅记数字或文案版本不足以保证换引擎后的历史重算一致。

## 四、收益、边界与迁移建议

收益是定位单个动物改动更容易、减少主站/内测规则漂移、逐动物测试清楚、扩展时机和证据依赖更容易审查。不能承诺只靠拆文件提升性能；如果每条事件都广播所有动物并全量重算，性能可能更差。先确保行为一致，之后才按声明的依赖选择重算范围。

建议按以下阶段迁移，均属于建议，未授权实施：

1. 保存当前人工动作、采集事实、组合技能的黄金结果，比较分数之外的 trace、待办、权限、人工更正和重复重放。
2. 先用 registry 包装既有函数，保留现有 API/数据形状；以大象、小鹿、黄鼠狼等较独立的计分动物试拆，验证行为不变。
3. 统一 lifecycle 上下文和触发入口，先复用现有 proof/ledger；狮子可作为回合边界、迟到证据和更正处理的样板。
4. 抽取共用效果管线，最后迁移熊、乌龟、臭鼬、鹦鹉、共生、鸳鸯、雄鸡和河豚等组合复杂机制。前端改为读声明元信息，复杂表单保留专用组件。
5. 两站采用相同权威规则模块版本，各自保留输入适配器；离线双算对拍，确认无差异后分阶段切换，最后移除已无调用的旧路径。

验收重点：输入倒序/重复/迟到、更正后重放、同回合多人出局、三层反射、熊与乌龟叠加、复制/共生窗口、三人鸳鸯、河豚早停、私密目标与裁判所有权。逐动物测试之外必须保留组合和 HTTP 全流程回归。

## 五、本轮验证

- 两个只读子任务分别追踪主站和内测，主 Agent 复核关键入口与计分顺序。
- 产品源码未修改；仅新增调查记录、维护进度及架构事实，附独立分析画布。
- 主站 `npm run test:smoke`：41/41文件、534/534测试通过、0跳过；日志留共享 `zoo-work/logs/optimization/smoke-2026-11-03T04-34-11-813Z.{json,tap}`（文件名为UTC）。内测没有本任务源码或文档修改，未重复运行内测测试。
- 分析画布：`C:/Users/pinky/.cursor/projects/empty-window/canvases/animal-rule-lifecycle.canvas.tsx`；esbuild TSX编译成功、零警告。检查了SDK导出/props及主题色；未做浏览器渲染或TypeScript全量类型检查，不计为通过。
- 源码静态调查与上述基线冒烟不构成新架构的行为验收。
