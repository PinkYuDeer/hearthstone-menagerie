# 动物规则运行时架构提案

日期：2026-11-03（用户时区）。状态：设计建议，尚未实施；延续[源码调查](../analysis/animal-rule-lifecycle-investigation-20261102.md)。

## 1. 设计结论

采用轻量的服务端权威能力系统：**一个动物一个定义入口，按玩家/复制/共生建立能力实例，以分层状态机提供上下文，以确定性调度产生效果，通过专用交互管线和已有账本提交结果。**

生命周期是调度入口。规则身份、证据、效果变换、持久化和表现分别承担明确职责，避免规则随监听器注册顺序或上传顺序变化。

本项目裁定外部游戏事实，额外需要证据缺失、冲突、迟到、更正和人工所有权处理。这部分保留并统一现有 ingest proof/ledger 能力，不能用普通游戏回合钩子替代。

## 2. 公开案例与可借鉴原则

只根据以下官方资料与公开源码讨论已知机制。GAS是公开框架、Lyra是Epic示例、Forge是开源卡牌实现；不能据此声称掌握Fortnite、炉石、Dota等商业游戏当前闭源内部结构。下文落地方案是结合本项目约束的设计推导。

### Epic Unreal GAS / Lyra

- [GAS总览](https://dev.epicgames.com/documentation/en-us/unreal-engine/gameplay-ability-system-for-unreal-engine)：能力行为、效果和数值职责有区分。
- [Gameplay Effects](https://dev.epicgames.com/documentation/en-us/unreal-engine/gameplay-effects-for-the-gameplay-ability-system-in-unreal-engine)：效果定义与运行时EffectSpec分离；GameplayCue承担表现。
- [Abilities in Lyra](https://dev.epicgames.com/documentation/en-us/unreal-engine/abilities-in-lyra-in-unreal-engine)：AbilitySet授予及撤销句柄、显式游戏阶段、集中标签关系。
- [Ability Tasks](https://dev.epicgames.com/documentation/en-us/unreal-engine/gameplay-ability-tasks-in-unreal-engine)：等待过程归属能力生命周期，能力结束时清理任务。

本项目采用定义/实例/效果分离、授予来源追踪、阶段归属和集中交互关系。等待证据使用可持久化需求记录；不以跨帧Task、内存Promise或监听器作为唯一权威状态。

### 万智牌官方规则

[官方规则入口](https://magic.wizards.com/en/rules)在调查时提供[2026-09-25 Comprehensive Rules](https://media.wizards.com/2026/downloads/MagicCompRules%2020260925.txt)。613.1定义连续效果分层，613.8说明层内依赖可影响应用顺序，614.1区分替代效果，616.1说明多个替代/防止效果相遇时有明确处理程序。

本项目采用“触发、替代/保护、最终计算分别建模，交互有显式规则”的方法。万智牌的层次名称、玩家优先权、APNAP或堆叠流程不成为动物园的新玩法；执行顺序仍依据现有动物规则。

### 开源回合引擎与卡牌实现

- **boardgame.io**：固定提交`47adef2b46e375999931209ba7b41e9654c506e1`。[Flow.Process](https://github.com/boardgameio/boardgame.io/blob/47adef2b46e375999931209ba7b41e9654c506e1/src/core/flow.ts#L207)顺序推进阶段/回合并检查结束条件；[Events插件](https://github.com/boardgameio/boardgame.io/blob/47adef2b46e375999931209ba7b41e9654c506e1/src/plugins/events/events.ts#L128)约束hook中的事件调用及推进次数；[Random状态](https://github.com/boardgameio/boardgame.io/blob/47adef2b46e375999931209ba7b41e9654c506e1/src/plugins/random/random.ts#L12)显式保存随机状态。采用受控调度、核心与宿主分离、随机输入可重放的原则。
- **Card-Forge/Forge**：固定提交`7c34365c749ca46ab71336c5f267340d6088e600`。每卡文件组合通用机制，例如[Soul Warden触发](https://github.com/Card-Forge/forge/blob/7c34365c749ca46ab71336c5f267340d6088e600/forge-gui/res/cardsfolder/s/soul_warden.txt)、[Doubling Season替代](https://github.com/Card-Forge/forge/blob/7c34365c749ca46ab71336c5f267340d6088e600/forge-gui/res/cardsfolder/d/doubling_season.txt)、[Glorious Anthem持续效果](https://github.com/Card-Forge/forge/blob/7c34365c749ca46ab71336c5f267340d6088e600/forge-gui/res/cardsfolder/g/glorious_anthem.txt)。引擎分别实现[TriggerHandler](https://github.com/Card-Forge/forge/blob/7c34365c749ca46ab71336c5f267340d6088e600/forge-game/src/main/java/forge/game/trigger/TriggerHandler.java#L259)、[ReplacementHandler](https://github.com/Card-Forge/forge/blob/7c34365c749ca46ab71336c5f267340d6088e600/forge-game/src/main/java/forge/game/replacement/ReplacementHandler.java#L202)和[StaticAbilityLayer](https://github.com/Card-Forge/forge/blob/7c34365c749ca46ab71336c5f267340d6088e600/forge-game/src/main/java/forge/game/staticability/StaticAbilityLayer.java)；[持续效果重算](https://github.com/Card-Forge/forge/blob/7c34365c749ca46ab71336c5f267340d6088e600/forge-game/src/main/java/forge/game/GameAction.java#L1100)按层和依赖处理。采用“内容独立、通用机制共享、触发和转换分开”的原则。

这些是可审查实现案例，不是新增引擎依赖建议；无需将项目迁移到Java或创建完整卡牌脚本语言。

## 3. 六个明确边界

### 3.1 AnimalDefinition：不可变规则定义

`lib/animal-rules/animals/lion.mjs` 等文件声明稳定animalKey、声明schema、允许时机、使用次数、事实依赖、触发器和效果贡献。规则只引用可公开的schema/description key；资料目录与界面文案独立投影并版本化校验，避免新旧两份手写文案漂移。

定义中没有房间状态。一个定义可用于很多房间；每个回合无需重新加载文件、重新注册全局监听器。复杂动物保留一个入口，并拆私有辅助模块，单个新增源码不超过800行。

### 3.2 AbilityInstance：本局授予实例

原生狮子、鹦鹉复制的狮子、上帝共生的狮子复用同一份定义，但各有实例：

```text
instanceId、animalKey、ownerId、subjectId、grantOrigin
parentInstanceId、rulesetDigest、validWindow、grantRevision
```

owner表示能力归属，subject表示技能实际主体；共生者可以不同于上帝owner。复制、共生绑定改变时通过授予来源及实例句柄暂停/撤销旧派生，保留历史。

### 3.3 Activation / Declaration：一次使用及其选择

声明与能力授予分开。使用次数、选择目标、生效回合和锁定随机结果属于这次使用，记录activationId、declarationId、revision与明确作用窗口。

锦鲤骰子和鹦鹉复制结果由服务器生成后锁定；回放读取已锁定结果。本项目继续使用服务器可信随机来源，不因其他引擎支持seed就公开或更换随机机制。

### 3.4 EvidenceVerdict：需要的事实是否已经成立

复用现有`pending_evidence / satisfied / violated / no_trigger / not_applicable / conflict`语义。规则运行时接收经接纳的事实、来源与覆盖证明，而非直接解释原日志。

缺证、覆盖尚未闭合和已证明无触发分别表达；窗口结束不自动证明未触发。人工确认保留自己的authority，不伪装成采集事实。真实炉石生命、死亡和榜位事实不能被赛事效果直接改写。

### 3.5 GameplayEffect：类型明确的结果意图

动物评估返回`ScoreDelta / ExecutionConstraint / AdjudicationDecision / ShareGroup`等效果，而不直接修改房间或发通知。效果保留来源实例、激活、实际主体/目标、作用时窗、证据摘要与派生链。

赛事规则内的淘汰/终点与外部游戏真实死亡/物理终局分别建模。河豚等机制由既有规则决定何时需要继续收集名次，不靠改写外部事实简化。

### 3.6 Requirement与PresentationCue：业务需求和表现分开

- 缺证补齐、本人选择、通知知晓、执行确认、裁判复核是持久化业务需求，可能阻塞下一步或结算。收到通知不等于实际执行。
- 动画、提示气泡、音效和视觉强调是结果的表现投影，可重播或省略，不决定积分和完成状态。
- 业务通知意图与房间/账本同事务保存，提交后投递；投递重试使用稳定业务编号，不能重复建立协作要求。

业务状态分别表达`noticeIntent、delivered、acknowledged、executionConfirmed、reviewed`，按相应动物既有规则检查所需门槛；不存在所有技能统一等待这五项的新增规则。目标或通知摘要实质变化时，适用的旧回执不能自动转给新要求。

## 4. 生命周期分成三个维度

### 4.1 当前游戏阶段：分层状态机

```text
赛事
  → 房间第几局 matchRound
      → 选角 / 赛前 / 游戏进行 / 局后核对 / 结算确认
          → 局内第几回合 gameRound
              → Recruit / Combat / Resolved
```

阶段是状态和合法性约束，gameRound是上下文。一个晚到的第11回合榜单可以更新第11回合的评估上下文，无需把当前时钟从第12回合倒退。

### 4.2 规则触发：时间与修订共同驱动

支持`DeclarationChanged、RecruitStarted、OpeningBoardReady、CombatResolved、CoverageClosed、EvidenceRevised、ReviewResolved、GrantChanged、SettlementRequested`等有限、校验过的入口。

时间边界来自真实接纳事实。主站人工适配只提供已确认输入；没有相应证据时保持未知。生命周期结束也不替玩家自动选择、不替真人确认执行。

### 4.3 效果处理阶段：有顺序的专用解析器

“正在战斗”和“正在计算反射收益”是不同维度。运行时按效果类型选择解析器：场内限制/目标解析、赛事终点解析、积分及最终平分解析。

触发器回答何时需要评估；替代/保护规则回答某个候选效果如何改变；计分层回答最终数值如何组成。三者不用同一套任意事件监听器实现。

## 5. 单房间串行处理，纯评估与提交分开

```text
人工命令 / ingest接纳事实 / 复核决定
  → 权限、版本与scope校验，构造不可变输入快照
  → 选择受影响的能力实例
  → 动物评估：候选效果、待办、诊断
  → 专用交互解析器：实际目标、免疫/反射/保护、积分层
  → 与已提交账本核对差异，尊重人工所有权与撤回
  → 同事务保存房间、账本、决定、消费游标、通知意图
  → 提交后投影给不同身份、投递通知和表现事件
```

每个房间只有一个串行写入边界；多个房间可以并行。延续当前网站事务和独立采集服务，不新增每动物进程、每回合服务或通用消息中间件。

评估函数同步且无网络/数据库写入，不读取当前时间或重新随机。卡牌目录和证据等异步准备在事务外完成，事务内核对版本后使用；版本冲突则重新准备。现有服务已采用类似准备快照、同步应用、事务提交的结构，可渐进复用。

## 6. 效果交互按现有语义编排

采用小型、校验过的效果类别和关系表，例如`Score.Animal、Score.ReflectionReward、Constraint.TavernUpgrade、Protection.SkillImmunity`。标签帮助选择处理器；身份、权限、证据完备性和人工确认仍靠明确字段及验证。

对每种效果定义允许的处理层、依赖和是否允许产生下一层效果。原生/复制/共生反射顺序、熊免疫、乌龟修正、鸳鸯连接组平分及平分后派生收益保持现行规则。不能把全部效果简化成统一的“免疫→反射→加分”公式。

初始化时检查未知效果类、重复hookKey、缺失依赖和循环依赖；相同规则层的稳定排序必须具有规则依据，不靠文件加载顺序、网络到达时间或随意priority数字。复杂连锁采用有边界的解析队列；禁止反馈的派生效果不能再次进入原始触发层。异常时输出诊断并阻止部分错误结果提交。

## 7. 更正、撤回与重放的具体契约

效果身份与证据版本分开：

```text
logicalEffectKey = scope + instanceId + activationId + ruleSlot + logicalTriggerId
effectRevision  = 当前声明、事实、规则和目标所决定的内容版本
```

scope包含roomId、matchRound、attemptId、gameUuid及固定rulesetDigest。实例ID隔离不同授予；grantRevision记录同一授予事实的更正。logicalTriggerId使用规范战斗/回合/击杀身份；上传事件编号不是游戏触发身份。

每个规则声明产物基数和稳定ruleSlot：一次触发若产生多目标/多贡献，必须有可区分的扇出项，例如声明的hitId、规范击杀ID、recipient slot。稳定项身份与可修订的目标内容分开，不能用数组当次遍历位置或上传次序构造身份。

一次重评返回该触发的完整候选集合。账本在一个事务中核对新增、修改及消失项：旧集合中本次不再产出的效果与业务需求必须撤销/替代，不能只upsert本次仍有值的项。未选中重评的其他触发集合不受影响。人工所有权项依照现行复核规则保留或暂停；待证据/冲突也显式返回所需暂停集合，不能伪装成已证明零结果。

同一逻辑键只允许一个当前内容版本，历史revision保留replaced/revoked/withdrawn等来源信息；撤回墓碑阻止重复输入复活。命令重试沿用commandId和activationId；编辑已存在声明递增declarationRevision，撤回后合法重新申报创建新activationId，随机锁定及使用次数继续遵循现行服务器规则，不能借新ID重掷。

狮子同一次声明的目标从A更正为B时，目标和证据摘要属于效果内容修订，不能简单用新targetId或digest生成一个独立效果而遗留A的旧限制。对旧内容先暂停/撤销，再按现行人工规则复核并产生新版本。

同输入重放不新建效果或协作；人工撤回保留墓碑，不被后续重放复活。等待状态用scope、实例、激活和required facts约束；重开、换局、撤销或授予失效后不得消费旧任务。

原始历史重放固定原规则和原证据版本；更正重算使用新输入并保留旧结果来源。当前SQLite快照、事实与账本继续作为基础，按需补足可恢复输入；本阶段不要求全库事件溯源重写。

## 8. 两站共享规则及目录边界

```text
lib/animal-rules/
  animals/                    每动物入口及必要私有辅助模块
  contracts.mjs               定义、实例、效果、需求的契约
  registry.mjs                显式装配与静态检查
  runtime/                    阶段上下文、触发选择、纯评估
  resolution/                 场内限制、赛事结果、积分与交互策略
  adapters/                   现有tournament动作、人工、ingest桥
```

主站权威源码产生版本化ESM规则模块与manifest；内测移植同一版本并校验内容摘要。两站通过输入适配器和功能开关区分，不在运行时跨目录import相邻工作区。

RuleSet冻结定义版本、交互策略版本、调度语义版本与digest；房间绑定固定版本。规则代码发布后不能只靠相同文案版本假定旧局可一致重算。迁移中的历史房间继续由相应旧引擎/适配解释，不能直接强制套用新实例模型。

界面消费公开表单/待办描述和按身份裁剪的结果。复杂表单可引用专用组件；采集器只提供事实能力，新动物使用已有事实和控件时通常只需服务器/页面发布。

## 9. 建议实施顺序及验收

1. 定义契约、明确现有计分管线和黄金输入；保留现有calcSettlement为唯一权威输出。
2. 抽取现有两套重复自动证据调用列表为一个宿主入口，保持当前顺序；引入Definition/Instance与registry适配，试迁移大象、小鹿、黄鼠狼；旧API和存储不同时重写。
3. 以狮子迁移真实边界、持久等待、迟到证据和人工更正；然后接猫/兔、狐/孔雀的共享证据规则。
4. 迁移统一交互解析器及复杂组合；在影子模式比较效果、trace、待办、通知和权限，候选内核不执行外部副作用。
5. 固定同一RuleSet在两站回放，分阶段切换，最后清理确实无调用的旧协调器与分支。

必须验证：重复/倒序/迟到事实，事实更正与人工撤回，多人同回合出局，三层反射，免疫与乌龟组合，复制和共生时窗，三人鸳鸯，河豚特殊终点，未知/冲突覆盖，随机重放，窄视角隐私，以及重启恢复。合理的性能验收是按依赖选中相关实例并测量；不能只凭拆文件宣称加速。

## 10. 调研与本轮验证

- Epic、Wizards官方网页/正文通过HTTP直接获取并阅读；网页搜索工具503后改用直接HTTP，GitHub API限流时使用公开raw及git引用。未推断闭源产品内部结构。
- 本轮仅细化设计、维护分析画布和任务记录；当前实现架构事实仍以现行docs为准，提案不写成已实现功能。
- 独立只读审阅确认未更改动物交互顺序；已补充多目标产物唯一性及整组候选替换，防止更正后遗留旧效果或旧业务需求。可重建参考源码下载物已清理，保留原始URL和固定提交。
- 主站`npm run test:smoke`：41/41文件、534/534测试通过、0跳过，耗时18374ms；证据留共享`zoo-work/logs/optimization/smoke-2026-11-03T05-07-43-908Z.{json,tap}`。其他会话正在修改产品文件，本轮不接管其验收。
- [交互对照](C:/Users/pinky/.cursor/projects/empty-window/canvases/animal-rule-lifecycle.canvas.tsx)已更新；esbuild TSX编译成功、零警告，SDK导出和主题约束检查通过。浏览器渲染和完整TypeScript类型检查未运行，不计通过。
- 上述结果只验证当前基线与分析载体，不代表新运行时已实现或通过行为验收。
