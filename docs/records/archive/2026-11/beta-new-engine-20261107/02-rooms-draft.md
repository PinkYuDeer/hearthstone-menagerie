# 阶段 02 房间、座位与选禁

目标：新命令层能完成从建房到选禁结束的全部操作。按 README 第 6 节的统一做法执行。

## 前置

- [x] 阶段 01 已完成（`eaffc177`，工作区与远端一致）。

## 任务

- [x] **任务 1. 房间与座位**（和规则无关，按块搬入）
  - 结果：`ffe22b43`；房间 136/136、默认全量 1827/1827（47.451 秒）、smoke 17/17 及五静态通过，零失败/取消/跳过；独审收条资格问题修前红、修后14/14，复审关闭。
  - 改动范围：新增 `src/main/server/engine/room/commands/rooms.mjs`；`room/engine.mjs`（只加方法）；对应测试。
  - 编排补充范围（2026-11-08）：现有执行器尚无会话/建房/删房/跨房改名入口，准许 `room/command.mjs` 增加这些原子容器事务接线、默认生产命令注册及可信会话上下文，补保 `workflowVersion`、`draftWorkflowVersion` 与 `players[].inheritedFromPlayerId` 等旧真实记录叶；不增加总分记录写权限。准许 `room/projection.mjs` 纯读冻结轮次与身份继承记录投影累计分；必要席位纯辅助可拆到 `commands/room-roster.mjs`，不改旧引擎。
  - 首轮小闭环首红 0/8（建房同一原因）：现 `deriveScores` 对 0 人拒绝、短名单与 8 项积分表不匹配。编排准许仅在 `rules/kernel/derive.mjs` 对合法未满员大厅返回完整但明确未就绪的推导结果，保留唯一入口一次调用；对应投影不得标记可推进，不放宽满员或非大厅评分校验。修复本轮仅针对此合法生命周期接线及既定容器协议差异，测试不改期望。
  - 独审修复前：现 135 项房间测试与默认 1818 项已全过，但已实际通知的自动入局声明仍被当成 untouched 而允许刷新。仅补当前代义务真实收条/有效确认匹配到刷新资格，旧代历史与纯推导完成不算真实活动；新增真实投递回归先红后绿，失败时声明、收条、随机结果及刷新账本不变，查询仍不推导。
  - 内容：会话（`createSession`、`session`、`updateSessionIdentity`）、`createRoom`、加入与离开、踢人、裁判与辅助裁判、座位、加入码、`resolveRoomId`、游戏显示名、刷新币（`animalRefreshNow`、`animalRefreshAvailability`、`refresh_animal`）、测试机器人房间、`expirePlayer`、`resumePlayer`、`expireAuxiliaryJudge`、`listRooms`、`serialize`、`restore`。
  - 引擎方法名和参数与 `TournamentEngine` 相同。
  - 提交：`feat(room): 房间、座位与会话命令`。

- [x] **任务 2. 抽签与选禁**
  - 结果：`7330bce4`；房间 143/143、默认全量 1834/1834（48.944 秒）、smoke 17/17 及五静态通过，零失败/取消/跳过；锁定名单/短码回归修前2失败、修后20/20，独审复审通过。
  - 改动范围：新增 `room/commands/draft.mjs`；对应测试。
  - 编排补充范围（2026-11-08）：正文要求选禁顺序由 `room/projection.mjs` 写，补列该文件及 `room/command.mjs` 的相应记录白名单/默认注册接线；首局随机编号和已抽角色保存在玩家 `number`/`current.picks`，若另存独立次序须先登记记录路径，不回写四项选禁投影。当前动物定义尚无抽选元数据，准许 `rules/define-animal.mjs` 默认声明 `draft.firstGameDrawable=true`、`animals/lion.mjs` 与 `animals/monkey.mjs` 按既有首局排除声明 false；刷新候选同步仅消费定义，不改变原资格。
  - 本轮修复前：接线后的新入口首跑 1427/1832，405 失败。只修本阶段明确遗漏：锁定八人名册释放座位后仍应允许裁判推进/上帝选角；补旧 `judge`/`ownedPlayer` 纯权限辅助；加入码默认独立加密随机源，不能复用抽签注入源。补精确回归先红后绿；后续 `start_game`、旧 v2 专项夹具及演示业务不提前实现，不改 guard 期望。
  - 内容：`begin_ban`、`draw`、`advance`、`ban`、`pick`、`stage_draft`、上帝选角、`confirmUnavailableDrawAnimals`、首局抽选。
  - 发布状态与抽选资格读动物定义（`status`、`draft.firstGameDrawable`），不用数字编号。
  - 选禁顺序（`banOrder`、`pickOrder`、`draftTurnId`、`lockedPickIds`）是投影，由 `projection.mjs` 写；首轮的随机次序存为记录。
  - 动作别名：只保留盘点附件里核实过、网页或演示实际发送的名字。
  - 提交：`feat(room): 抽签与选禁命令`。

## 验收

- [x] 表 C 中走到选禁为止的 guard 在 `ZOO_TEST_ENGINE=room` 下全部通过（128 个房间 guard 无阶段 02 内首错；126 个停在后续 start_game，2 个停在后续演示事实动作；O1 3/3）。
- [x] 默认全量通过；全部门槛通过；已 push（代码至 `7330bce4`）。

## 结果

- 2026-11-08 完成；任务 1 `ffe22b43`、任务 2 `7330bce4` 已 push；仅本任务文件暂存，保留共享会话已提交的页面/穿山甲变更，未部署、未改主站。
- 最终房间 143/143、默认全量 1834/1834（48.944 秒）、smoke 17/17（2.450 秒）及五静态通过，零失败/取消/跳过。
- 新入口 1429/1834，405 失败，0 取消/跳过，11.926 秒；339 未知动作（337 个 start_game、2 个演示事实动作）、63 个旧 v2 选禁夹具、2 个旧 kit rooms 写入、1 个 start_game 状态码断言，不计全绿。
- 表 C 共 131 guard：O1 3/3；128 个房间 guard 均无阶段 02 内首错，126 个已通过建房/加入/首局选禁后停在阶段 03，2 个演示停在后续事实接线/阶段 07。
- ban/pick/stage_draft 在旧 guard 中依赖先结算后才可达，本阶段由新命令测试真实覆盖首局及合成冻结后局，不伪称整条后续 guard 已过。
- 未满员大厅保留一次真实 derive 调用并明确 blocked；容器/跨房身份事务全回滚；累计分与选禁顺序只从冻结结果/身份/选择记录投影，查询 0 推导。
- 独审真实收条刷新资格、锁定八人名册推进问题均先红后绿并复审关闭；短码独立随机源和旧权限辅助接线补齐，原 guard 未改，阶段代码独审通过。
- 遗留：旧 publicCombatGame v2 夹具及 legacy-scenario 可变 rooms 赋值在后续命令/测试阶段迁移；不为新层增旧兼容，不降低断言。
- 证据：共享 zoo-work/logs/beta-new-engine-20261107/stage02-final/；收条、选禁审计前后日志及早期小闭环日志原样保留。
