# 阶段 03 赛前声明

目标：新命令层能完成赛前的技能声明、确认和开局。声明的合法性统一由动物文件的 `declare` 校验。按 README 第 6 节的统一做法执行。

## 前置

- [ ] 阶段 02 已完成。

## 任务

- [ ] **任务 1. 声明校验**
  - 改动范围：`src/main/server/engine/rules/kernel/` 中声明校验的模块（没有就新增 `kernel/declarations.mjs`）；缺字段的 `rules/animals/<key>.mjs`；对应规则测试。
  - 每只动物的 `declare` 包含：
    - `stages`：可以发动的阶段；
    - `charges`：次数；
    - `schema`：载荷，以及每个字段的说明与提示；
    - `targets{count, allowSelf, directed}`：目标规则；
    - `crossGame.noRepeatTarget`：跨局不能重复同一目标；
    - `acceptance: auto | judge | selfRegistered`：由谁确认。
  - 内核统一实现：阶段、次数、目标存在、熊的保护、跨局不重复，以及上帝“赛前指定的目标后来成为共生者”的规则。
  - 完成标准：每只动物至少一条合法声明、一条非法声明的规则测试。
  - 提交：`feat(rules): 声明由动物定义统一校验`。

- [ ] **任务 2. 声明与开局命令**
  - 改动范围：新增 `room/commands/pregame.mjs`；对应测试。
  - 内容：`request_skill`、`request_god_skill`、`withdraw_skill`、`resolve_skill`、`revise_skill`、自动裁判下的声明接受（`acceptFormalDeclarations`、`advanceFormalRoom`）、`start_game`。
  - 校验调用任务 1 的内核接口。被动技能不写入 `skills[]`。
  - 旧代码里的这些函数和名单不搬：`normalizePayload`、`validateRequest`、`checkHistory`、`skillUseLimit`、`assertSkillPhase`、`skillStagesFor`、`SCORE_ONLY_ROLES`、`SELF_REGISTERED_ROLES`、`NOTIFY_ALL_ROLE_IDS`、`autoConfirmScoreRequest`、`autoAcceptNotificationRequests`、`applySkill`、`bindGodDeclarations`、`activatePassiveSkills`。
  - 全部使用 `animalKey`，不比较数字动物编号。
  - 提交：`feat(room): 赛前声明与开局命令`。

- [ ] **任务 3. 锦鲤骰子**
  - 改动范围：`room/commands/pregame.mjs` 中锦鲤相关部分；`rules/animals/koi.mjs`（如需读取 `locks`）；对应测试。
  - 发动时在 `write` 中用引擎注入的 `randomInt` 掷两颗骰子，写入 `room.current.locks[operationId]`。重试、刷新、重放都不重掷。
  - 测试：同一个 `operationId` 提交两次，结果相同；注入固定随机数时结果可预测。
  - 提交：`feat(room): 锦鲤骰子写入记录`。

## 验收

- [ ] 表 C 中走到开局为止的 guard 在 `ZOO_TEST_ENGINE=room` 下全部通过。
- [ ] 任务 2 列出的旧函数和名单在 `room/` 中不存在（`git grep` 为空）。
- [ ] 默认全量通过；全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。按 README 第 6 节第 6 条写新层通过数。）
