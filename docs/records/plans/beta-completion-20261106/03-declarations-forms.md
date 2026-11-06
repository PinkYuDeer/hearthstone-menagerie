# 阶段 03 声明、命令与表单

目标：
- 技能的合法性检查，由动物文件中的声明统一完成；
- 命令只写记录，不把推导结果写回记录；
- 前端表单由声明生成；
- 删除旧规则分支。

**单文件原则**（README 第 4 节第 7 条）：表单字段的说明和提示写在动物文件的 `declare` 里，不在页面脚本中按动物写分支。

## 前置

- [ ] 阶段 02 已完成。

## 步骤

- [ ] **1. 先补页面测试**（本阶段会大改页面，先有守护）
  - 不新增依赖包。用现有页面脚本加一个最小的 DOM 替身（只实现被测代码用到的方法），放在 `src/test/web/support/`。
  - 读 `src/main/web/js/tournament/` 下的 `skill-forms.js`、`combat-registration.js`、`settlement-facts.js`、`rule-facts.js`、`lion-target.js`、`manual-evidence.js`，列出每个会提交载荷的表单：动作名、字段，属于哪只动物或是通用表单。
  - 清单写进 `docs/testing/key-behaviours.md` 的新一节“页面”，编号以 `W` 开头。同一类表单（例如只选一个目标的声明表单）合并为一条，这一节最多 15 条。
  - 每类表单一条测试：渲染表单，填入合法值，提交，断言发出的动作名和载荷与预期完全相等。
  - 选手、裁判、观战、上帝四个视角，各用一个固定的合成房间渲染一次，断言该看到的字段出现、不该看到的私密字段不出现（例如观战看不到私有事实池）。
  - 预期值取当前代码的实际行为；发现与图鉴矛盾时，按 README 第 6 节第 2 条停止并报告。

- [ ] **2. 声明统一校验**
  - 每只动物的 `declare` 包含：
    - `stages`：可以发动的阶段；
    - `charges`：次数；
    - `schema`：载荷，以及每个字段的说明与提示；
    - `targets{count, allowSelf, directed}`：目标规则；
    - `crossGame.noRepeatTarget`：跨局不能重复同一目标；
    - `acceptance: auto | judge | selfRegistered`：由谁确认。
  - 内核统一实现：阶段校验、次数、目标存在、熊保护、跨局不重复，以及上帝“赛前指定的目标后来成为共生者”的规则。
  - 用它取代 `tournament.mjs` 中的这些函数和名单：`normalizePayload`、`validateRequest`、`checkHistory`、`skillUseLimit`、`assertSkillPhase`、`skillStagesFor`、`SCORE_ONLY_ROLES`、`SELF_REGISTERED_ROLES`、`NOTIFY_ALL_ROLE_IDS`、`autoConfirmScoreRequest`、`autoAcceptNotificationRequests`。
  - `settings.automaticReferee` 下的 `acceptFormalDeclarations` 也改为走 `acceptance`。
  - 每替换一个函数提交一次；guard 必须保持通过。

- [ ] **3. 命令只写记录**
  - 涉及的命令：`request_skill`、`request_god_skill`、`withdraw_skill`、`resolve_skill`、`revise_skill`、`confirm_viper_target`、`adjudicate_panda`、`declare_hawk_armor`、`record_lion_survivor_board`、`record_skill_battle`、`resolve_skill_battle`、`remove_skill_battle`、`record_combat` 系列、`report_skunk_damage` 系列、`bind_god`、`set_elimination_round`。
  - 删除把推导结果写回申请的代码：
    - `applySkill`；
    - `bindGodDeclarations` 中改写 `playerId` 的部分；
    - `activatePassiveSkills` 中伪造被动申请的部分。
  - 被动技能不写入 `skills[]`。读取方直接读新引擎的公开投影。
  - 已保存数据的形状在阶段 04 一次性转换；本阶段代码只读新形状。

- [ ] **4. 锦鲤随机锁定**
  - 发动提交时由服务器掷骰并写入 `locks`；重试、刷新、重放都不重掷。
  - 测试：用同一个 `operationId` 提交两次，结果相同。

- [ ] **5. `action()` 收尾统一**
  - `tournament.mjs` 中 `action` 的结尾有 7 个刷新函数，另有三份“哪些动作需要重算”的名单。改为一次 `derive → reconcile`。
  - 先写一条测试：对每种动作，收尾后房间的公开投影与改动前一致。然后再改。

- [ ] **6. 统一使用 `animalKey`**
  - 所有导入方直接调用 `rules/index.mjs` 的公开接口。
  - trace、成就、统计、页面统一使用 `animalKey`；删除旧的 trace 投影。

- [ ] **7. 前端表单由声明生成**
  - `src/main/web/js/tournament/skill-forms.js` 根据声明 schema 的公开投影生成表单。
  - 复杂表单通过 `present.formKey` 指向专用组件，只有这 5 个：狮子、猴子、蝮蛇、苍鹰护甲、孔雀。
  - `skill-records.js`、`skill-workflow.js`、`skill-dialogs.js` 改为读取义务投影。
  - 同步更新选手教程、裁判教程、自动演示和测试视角：`src/main/web/js/tournament/demo-adapter.js`、`src/main/web/js/demo-guide.js`、`src/main/server/engine/formal/formal-demo-*.mjs`。
  - 第 1 步的页面测试必须保持通过。表单载荷有变化时必须有依据，并按 README 第 4 节第 10 条更新测试。

- [ ] **8. 删除旧规则分支**
  - 删除以下旧分支：
    - 1006 定向记录；
    - 旧狮子的两种策略（`LEGACY_DEFERRED`、`LEGACY_DIRECTED`）；
    - 旧臭鼬反甲（`isArmorSkill` 中对 12 的分支、`isLegacyArmorReport`）；
    - 白狼单目标；
    - 猴子旧竞猜；
    - `workflowVersion !== 2` 分支。
  - 只测这些旧行为的测试一并删除，在阶段记录中逐个列出测试名和理由。

- [ ] **9. 门槛**：全量、冒烟、五项静态检查；独立审核。

- [ ] **10. 收尾**
  - 新建阶段记录 `docs/records/testing/declarations-forms-<日期>.md`，不超过 150 行。
  - push；README 第 3 节中阶段 03 标为完成。

## 验收

- [ ] 第 2 步列出的旧函数和名单在代码中已不存在（用 `git grep` 证明，结果写进记录）。
- [ ] 页面脚本中没有按动物键写的表单分支；专用组件只有上面 5 个。
- [ ] 页面测试与锦鲤重放测试通过；全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。）
