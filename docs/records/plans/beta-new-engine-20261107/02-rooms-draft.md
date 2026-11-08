# 阶段 02 房间、座位与选禁

目标：新命令层能完成从建房到选禁结束的全部操作。按 README 第 6 节的统一做法执行。

## 前置

- [x] 阶段 01 已完成（`eaffc177`，工作区与远端一致）。

## 任务

- [ ] **任务 1. 房间与座位**（和规则无关，按块搬入）
  - 改动范围：新增 `src/main/server/engine/room/commands/rooms.mjs`；`room/engine.mjs`（只加方法）；对应测试。
  - 编排补充范围（2026-11-08）：现有执行器尚无会话/建房/删房/跨房改名入口，准许 `room/command.mjs` 增加这些原子容器事务接线、默认生产命令注册及可信会话上下文，补保 `workflowVersion`、`draftWorkflowVersion` 与 `players[].inheritedFromPlayerId` 等旧真实记录叶；不增加总分记录写权限。准许 `room/projection.mjs` 纯读冻结轮次与身份继承记录投影累计分；必要席位纯辅助可拆到 `commands/room-roster.mjs`，不改旧引擎。
  - 首轮小闭环首红 0/8（建房同一原因）：现 `deriveScores` 对 0 人拒绝、短名单与 8 项积分表不匹配。编排准许仅在 `rules/kernel/derive.mjs` 对合法未满员大厅返回完整但明确未就绪的推导结果，保留唯一入口一次调用；对应投影不得标记可推进，不放宽满员或非大厅评分校验。修复本轮仅针对此合法生命周期接线及既定容器协议差异，测试不改期望。
  - 独审修复前：现 135 项房间测试与默认 1818 项已全过，但已实际通知的自动入局声明仍被当成 untouched 而允许刷新。仅补当前代义务真实收条/有效确认匹配到刷新资格，旧代历史与纯推导完成不算真实活动；新增真实投递回归先红后绿，失败时声明、收条、随机结果及刷新账本不变，查询仍不推导。
  - 内容：会话（`createSession`、`session`、`updateSessionIdentity`）、`createRoom`、加入与离开、踢人、裁判与辅助裁判、座位、加入码、`resolveRoomId`、游戏显示名、刷新币（`animalRefreshNow`、`animalRefreshAvailability`、`refresh_animal`）、测试机器人房间、`expirePlayer`、`resumePlayer`、`expireAuxiliaryJudge`、`listRooms`、`serialize`、`restore`。
  - 引擎方法名和参数与 `TournamentEngine` 相同。
  - 提交：`feat(room): 房间、座位与会话命令`。

- [ ] **任务 2. 抽签与选禁**
  - 改动范围：新增 `room/commands/draft.mjs`；对应测试。
  - 编排补充范围（2026-11-08）：正文要求选禁顺序由 `room/projection.mjs` 写，补列该文件及 `room/command.mjs` 的相应记录白名单/默认注册接线；首局随机编号和已抽角色保存在玩家 `number`/`current.picks`，若另存独立次序须先登记记录路径，不回写四项选禁投影。
  - 内容：`begin_ban`、`draw`、`advance`、`ban`、`pick`、`stage_draft`、上帝选角、`confirmUnavailableDrawAnimals`、首局抽选。
  - 发布状态与抽选资格读动物定义（`status`、`draft.firstGameDrawable`），不用数字编号。
  - 选禁顺序（`banOrder`、`pickOrder`、`draftTurnId`、`lockedPickIds`）是投影，由 `projection.mjs` 写；首轮的随机次序存为记录。
  - 动作别名：只保留盘点附件里核实过、网页或演示实际发送的名字。
  - 提交：`feat(room): 抽签与选禁命令`。

## 验收

- [ ] 表 C 中走到选禁为止的 guard 在 `ZOO_TEST_ENGINE=room` 下全部通过。
- [ ] 默认全量通过；全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。按 README 第 6 节第 6 条写新层通过数。）
