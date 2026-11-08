# 阶段 03 赛前声明

目标：新命令层能完成赛前的技能声明、确认和开局。声明的合法性统一由动物文件的 `declare` 校验。按 README 第 6 节的统一做法执行。

## 前置

- [x] 阶段 02 已完成（`98e4c199`，开工现场干净且与远端一致）。

## 任务

- [x] **任务 1. 声明校验**
  - 结果：`6255d823`；声明 67/67、连原定义专项 166/166、全量 1901/1901（48.642 秒）、smoke 17/17（2.730 秒）及五静态通过，零失败/取消/跳过；独审发布边界问题已复审关闭。
  - 疑问已消解（2026-11-08）：用户明确完整伴侣证据时全自动；不足优先伴侣补齐、仍缺由裁判补充，零伴侣完全手工登记。合法主动声明（含复制）通过服务端校验后自动接受，白狼保留 `selfRegistered` 记录语义；被动通过合法授予自动生效、不写伪 `skills[]`。保留人工事实/更正/必要确认入口，旧审批文案不作为必经门禁，缺失/冲突事实和真实回执不伪造。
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
  - 独审修复前（2026-11-08）：任务 2 首轮房间 154/154、默认全量 1912/1912、五静态及冒烟通过；人工 `resolve_skill` 补录改变载荷却未增加声明/证据版本，使旧 `version` 能覆盖新补录。仅在有效载荷变化时同步递增两个版本，保持审计与不变载荷自动接受的版本；新增旧票拒绝/新票成功回归先红后绿，不改 guard。
  - 内容：`request_skill`、`request_god_skill`、`withdraw_skill`、`resolve_skill`、`revise_skill`、自动裁判下的声明接受（`acceptFormalDeclarations`、`advanceFormalRoom`）、`start_game`。
  - 校验调用任务 1 的内核接口。被动技能不写入 `skills[]`。
  - 旧代码里的这些函数和名单不搬：`normalizePayload`、`validateRequest`、`checkHistory`、`skillUseLimit`、`assertSkillPhase`、`skillStagesFor`、`SCORE_ONLY_ROLES`、`SELF_REGISTERED_ROLES`、`NOTIFY_ALL_ROLE_IDS`、`autoConfirmScoreRequest`、`autoAcceptNotificationRequests`、`applySkill`、`bindGodDeclarations`、`activatePassiveSkills`。
  - 全部使用 `animalKey`，不比较数字动物编号。
  - 提交：`feat(room): 赛前声明与开局命令`。

- [ ] **任务 3. 锦鲤骰子**
  - 改动范围：`room/commands/pregame.mjs` 中锦鲤相关部分；`rules/animals/koi.mjs`（如需读取 `locks`）；对应测试。
  - 编排补充范围（2026-11-08）：现 `rules/adapters/room-records.mjs` 尚未读取规范 `current.locks[operationId]`，准许仅将当前声明的 `operationId` 对应服务器锁映射给规则上下文；`room/public-room.mjs` 由同记录组装公开 `koiRoll` 供既有页面动画使用，不在 `skills[]` 或载荷写入骰子副本，不新增旧形状回退。
  - 发动时在 `write` 中用引擎注入的 `randomInt` 掷两颗骰子，写入 `room.current.locks[operationId]`。重试、刷新、重放都不重掷。
  - 测试：同一个 `operationId` 提交两次，结果相同；注入固定随机数时结果可预测。
  - 提交：`feat(room): 锦鲤骰子写入记录`。

## 验收

- [ ] 表 C 中走到开局为止的 guard 在 `ZOO_TEST_ENGINE=room` 下全部通过。
- [ ] 任务 2 列出的旧函数和名单在 `room/` 中不存在（`git grep` 为空）。
- [ ] 默认全量通过；全部门槛通过；已 push。

## 结果

- 2026-11-08 接手 `98e4c199`；确认策略歧义经用户明确后消解：证据完整全自动，缺证先伴侣补齐、再人工补充，无伴侣完全手工；合法声明自动接受。
- 任务 1 `6255d823`：28 动物正反例与公共边界 67/67、连原定义专项 166/166，全量 1901/1901（48.642 秒），smoke 17/17；五静态及独审复审通过。
- 任务 2 最终房间 156/156、全量 1914/1914（48.535 秒）、smoke 17/17（2.428 秒），五静态通过，零失败/取消/跳过；人工补录版本缺口修前红、修后13/13，限定复审关闭。
- 声明只写原始输入/系统受理及人工补充审计，不写被动伪申请、不伪知晓/执行收条；私有调度走唯一执行器，普通一次、阶段推进最多两次推导。
- 旧声明函数/名单在 room 目录搜索为空，公开阶段/次数资格已改读定义与既有投影，未部署、未改主站；继续锦鲤锁骰与阶段最终验收。
