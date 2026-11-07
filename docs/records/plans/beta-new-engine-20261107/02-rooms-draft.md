# 阶段 02 房间、座位与选禁

目标：新命令层能完成从建房到选禁结束的全部操作。按 README 第 6 节的统一做法执行。

## 前置

- [ ] 阶段 01 已完成。

## 任务

- [ ] **任务 1. 房间与座位**（和规则无关，按块搬入）
  - 改动范围：新增 `src/main/server/engine/room/commands/rooms.mjs`；`room/engine.mjs`（只加方法）；对应测试。
  - 内容：会话（`createSession`、`session`、`updateSessionIdentity`）、`createRoom`、加入与离开、踢人、裁判与辅助裁判、座位、加入码、`resolveRoomId`、游戏显示名、刷新币（`animalRefreshNow`、`animalRefreshAvailability`、`refresh_animal`）、测试机器人房间、`expirePlayer`、`resumePlayer`、`expireAuxiliaryJudge`、`listRooms`、`serialize`、`restore`。
  - 引擎方法名和参数与 `TournamentEngine` 相同。
  - 提交：`feat(room): 房间、座位与会话命令`。

- [ ] **任务 2. 抽签与选禁**
  - 改动范围：新增 `room/commands/draft.mjs`；对应测试。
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
