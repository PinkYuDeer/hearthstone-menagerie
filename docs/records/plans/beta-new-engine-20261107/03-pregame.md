# 阶段 03 赛前声明

目标：新命令层能完成赛前的技能声明、确认和开局。声明的合法性统一由动物文件的 `declare` 校验。按 README 第 6 节的统一做法执行。

## 前置

- [x] 阶段 02 已完成（`98e4c199`，开工现场干净且与远端一致）。

## 任务

- [ ] **任务 1. 声明校验**
  - 疑问已消解（2026-11-08）：用户明确本次改造目标为“全自动、无裁判”。合法主动声明（含复制）通过服务端校验后自动接受，白狼保留 `selfRegistered` 记录语义；被动通过合法授予自动生效、不写伪 `skills[]`。旧图鉴的人工审批文案不作为新层门禁；缺失/冲突事实和真实回执不伪造。
  - 改动范围：`src/main/server/engine/rules/kernel/` 中声明校验的模块（没有就新增 `kernel/declarations.mjs`）；缺字段的 `rules/animals/<key>.mjs`；对应规则测试。
  - 编排补充范围（2026-11-08）：准许 `rules/define-animal.mjs` 验证/规范声明元数据及字段说明，声明校验纯读接口不调用 `deriveScores`。被动动物的“合法/非法”按合法已选/复制/共生授予（不生成技能记录）与人工申请被拒验证，不伪造被动 `skills[]`。
  - 每只动物的 `declare` 包含：
    - `stages`：可以发动的阶段；
    - `charges`：次数；
    - `schema`：载荷，以及每个字段的说明与提示；
    - `targets{count, allowSelf, directed}`：目标规则；
    - `crossGame.noRepeatTarget`：跨局不能重复同一目标；
    - `acceptance: auto | judge | selfRegistered`：由谁确认。
  - 内核统一实现：阶段、次数、目标存在、熊的保护、跨局不重复，以及上帝“赛前指定的目标后来成为共生者”的规则。
  - 首轮修复前（2026-11-08）：声明与定义定向 163/163，五静态通过，全量 1897/1898；唯一旧黄鼠狼测试精确断言旧 `crossGame` 形状，按本任务标准改读 `noRepeatTarget:true`，前局目标限制行为不变。独审另证复制目标未核已发布状态、被动合法授予未核本局发布池，同根仅补统一发布边界；新增未发布复制/池外被动回归先红后绿，不改 guard。
  - 完成标准：每只动物至少一条合法声明、一条非法声明的规则测试。
  - 提交：`feat(rules): 声明由动物定义统一校验`。

- [ ] **任务 2. 声明与开局命令**
  - 改动范围：新增 `room/commands/pregame.mjs`；对应测试。
  - 编排补充范围（2026-11-08）：准许 `room/command.mjs` 默认注册与私有自动调度能力接线、`room/engine.mjs` 添加自动接受/推进薄方法；`room/public-room.mjs` 仅将声明阶段/次数和准备视图资格改读动物定义/既有投影，真正删除禁用旧函数依赖，不改名隐藏。所有合法声明自动接受，不以真人审批为门槛；保留事实与真实回执边界。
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

- 2026-11-08 接手阶段 03；开工 `98e4c199`，阶段 02 已验收且与远端一致。
- gpt-sol 内核实施者、独立来源核对与 DeepSeek Flash 元数据盘点共同确认 8 动物声明接受策略的代码/图鉴冲突，按 README 第 8 节第 2 条停报。
- 2026-10-31 用户记录明确支持白狼自登记、小猫/兔子/狐狸免审批；穿山甲自动授予与提醒义务分开，不能写伪技能申请。这些不替代其余 8 项接受策略决定。
- 仅准备纯声明校验草稿、19 项未运行规则测试草稿及 9 个被动元数据；未填写争议主动接受策略，未实现房间声明/开局或锦鲤任务。
- 本阶段 12 个源码/测试草稿已保存共享 zoo-work/logs/beta-new-engine-20261107/stage03-declaration-policy-stop/，含 baseline 与逐文件哈希；源码恢复开工提交，避免不可导入中间态。
- 本阶段声明测试、全量、五静态均未执行，不计通过；恢复后的冒烟另记。队员及子代理均停止，无后台实现任务；未部署、未改主站。
