# 阶段 12 单文件动物与图鉴构建

目标：每只动物只有一个定义文件 `rules/animals/<key>.mjs`，其余地方从规则集推导；网页图鉴由引擎构建生成。新增一只动物只需新增该文件、它的测试和一张照片。

可读性优先，不追求行数；每一部分做什么都用注释写清楚（README 第 4 节第 7 条）。

新建记录 `docs/records/testing/animal-files-<日期>.md`，不超过 80 行。

## 前置

- [ ] 阶段 11 已完成。

## 任务

- [ ] **任务 1. 统一文件结构（先做一只）**
  - 改动范围：`rules/animals/elephant.mjs`。
  - 每个动物文件按固定顺序分 9 节，每节以一行中文节注释开头，例如 `// ── 图鉴 ──`。不适用的节写 `// 无：<原因>`，不能省略：
    1. **文件头**：动物名、一段白话规则说明、规则来源、最后确认日期；
    2. **图鉴**：名称、emoji、称号、标签、技能名、效果、简介、发动时机、规则正文、定位、交互说明、备注、照片说明。内容从现行 `src/main/web/js/roles.js` **原样搬入，不改文字**；
    3. **参数**：每个参数一行注释，说明含义和单位；
    4. **声明**：何时可以发动、目标规则、表单字段，以及每个字段的说明与提示；
    5. **事实**：用到哪些事实，每个一行注释说明用途；
    6. **交互**：免疫、反弹、护甲、复制、共生的策略，每项一行注释说明理由；
    7. **约束与义务**（如果有）；
    8. **计分与结算逻辑**：按步骤写注释，说明每一步对应图鉴里的哪句话；
    9. **显示文案与演示教程文案**：原来写在 `demo-adapter.js` 中按动物区分的提示也移到这里。
  - 只属于这只动物的逻辑必须写在本文件里；`rules/shared/` 只放多只动物共用的工具。
  - 提交后**请用户看一眼格式**，确认后再做任务 2。
  - 提交：`refactor(rules): 大象按九节结构整理`。

- [ ] **任务 2. 其余 27 只与结构检查**
  - 改动范围：`rules/animals/`；`scripts/checks/check-rules-boundaries.mjs`；lint 配置。
  - 每次改 3–5 只，提交一次。
  - 对 `rules/animals/` 启用 lint 规则 `max-len: 120` 和 `max-statements-per-line: 1`；在 `check-rules-boundaries.mjs` 中加结构检查：9 节都存在且顺序正确；删除现有的 `C3-module-size` 行数检查。
  - 提交：`refactor(rules): <动物名> 按九节结构整理`（每批一个）。

- [ ] **任务 3. 其余地方全部推导**
  - 改动范围：`animals/implementations.mjs`、`rules/index.mjs`、`ruleset.mjs`、`adapters/room-records.mjs`、`check-rules-boundaries.mjs`、`src/main/server/ingest/integration/ingest-companion-state.mjs`、`src/main/web/js/tournament/animal-identity.js` 及页面中按动物写的分支（`skill-forms.js`、`skill-records.js`、`combat-registration.js`、`demo-adapter.js` 等）。
  - 引擎启动时扫描 `animals/` 自动加载，文件名必须等于 `key`。删除 `implementations.mjs` 中的列表、`index.mjs` 中逐只动物的导出、`ruleset.mjs` 中的键名表。
  - 声明字段表改为从声明 schema 推导；上面列出的动物名单全部改为从规则集读取；页面分支改为读图鉴构建产物。
  - 上帝条目（`ZOO_GOD`）和不属于任何动物的通用文案放在 `rules/catalog/` 下，同样由构建生成。
  - 提交：`refactor(rules): 动物名单与页面分支由规则集推导`。
  - 补充（阶段 09 任务 2 移交，2026-11-10）：技能声明表单已在阶段 09 改为由声明生成（`/api/info` 的 `declarationForms`）。剩下按动物写的页面分支在本任务处理：`combat-skills.js` 公鸡/狗技能战斗表单，`combat-registration.js` 公鸡战斗登记，`skill-records.js` 熊猫裁定入口与结算后公开记录（鹦鹉、猫头鹰、大象、狼、蜘蛛、公鸡、火烈鸟），`skill-workflow.js` 的 `isArmorRequest`（刺猬），以及 `lineup.js`、`standings.js`、`god-panel.js`、`postgame.js`、`pregame.js` 等其余引用。

  - 补充（阶段 09 遗留，编排者 2026-11-11 移入）：刺猬伤害登记的两种多来源情况，在本任务改 `isArmorRequest` 时一并处理，各补页面测试（续 W16）：
    - 同一选手同时持有被动刺猬和上帝复制的刺猬，按选手登记会被拒；
    - 上帝借用鹦鹉复制刺猬时没有登记表。

- [ ] **任务 4. 图鉴构建**
  - 改动范围：新增 `scripts/dev/rules/build-web-catalog.mjs`；`scripts/release/deploy-server.mjs`；`npm start` 入口；测试夹具；`.gitignore`；`assets/animal-photos/`；`docs/testing/key-behaviours.md`。
  - 从规则集生成 `roles.js` 和 `animal-photos.js`，只输出公开字段（图鉴、声明表单、显示文案）。部署、`npm start` 和测试夹具调用同一个函数。删除手写的 `roles.js` 并加入 `.gitignore`。
  - 服务端删除 `readAnimalCatalogSeed`，改为直接读规则集。照片改名为 `assets/animal-photos/<key>.webp`。
  - **第一次生成时**：把生成的 `ZOO_ROLES`、`ZOO_GOD` 与删除前的 `roles.js` 解析出的对象逐字段比较，必须完全一致。结果写进记录。
  - `key-behaviours.md` 中“依据 roles.js”的条目改为指向动物文件的图鉴节。
  - 提交：`feat(rules): 网页图鉴由规则集构建`。

- [ ] **任务 5. 禁止散落**
  - 在 `check-rules-boundaries.mjs` 中新增检查：动物键的字符串字面量只能出现在 `animals/<key>.mjs` 中（测试、数据转换工具、文档除外）。
  - 提交：`chore(checks): 禁止动物键散落`。

- [ ] **任务 6. 臭鼬交互表、交互链接、推导页链接**（可与任务 5 并行）
  - 臭鼬文件的图鉴节“交互说明”逐只列出臭鼬与每只动物的交互：反弹什么、不反弹什么、结果如何。依据各动物的交互策略和现有规则表；不能确定的列出来问用户，不要自己编。
  - 房间页面中所有“交互说明”链接改为指向对应动物图鉴详情页的锚点（由图鉴构建生成，命名规则写进记录）；补一条页面测试：链接的锚点存在。
  - 在臭鼬和鸳鸯的图鉴节加“补充资料”链接，指向 `skunk-duck-sharing.html`；推导页中“规则草案，待上线”改为正式；补一条页面测试。
  - 提交：`feat(web): 臭鼬交互表与图鉴链接`。

- [ ] **任务 7. 新动物演练与文档**
  - 用 `new-animal.mjs`（阶段 13 任务 2）在测试规则集中新增一只虚构动物：只改 `animals/<key>.mjs`、它的测试和一张照片，就能完成选择、声明、表单、通知、计分、图鉴显示。改动文件列表写进记录。阶段 13 未完成时，本任务等它完成再做。
  - 改写 `docs/testing/new-animal-checklist.md`，按这个结构写新增动物的实际步骤。
  - 在 `docs/governance/user-agreements.md` 写明主站文案同步规则：主站 `roles.js` 文案变化时，单向同步到内测对应动物文件的图鉴节，提交说明注明主站来源提交。
  - 提交：`docs: 新增动物步骤与主站文案同步规则`。

## 验收

- [ ] 28 个动物文件都通过结构检查；手写的动物列表、名单、页面分支都已删除。
- [ ] 生成的图鉴与删除前逐字段一致；`roles.js` 不再进 Git。
- [ ] 新动物演练只改了 3 类文件；本机 `npm start` 打开图鉴页抽查 5 只动物，显示与之前一致。
- [ ] 全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。）
