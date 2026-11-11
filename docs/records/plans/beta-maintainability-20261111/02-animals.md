# 阶段 02 动物收拢

目标：一只动物的全部内容在 `rules/animals/<key>.mjs` 一个文件里。新增一只动物只需新增这个文件、它的测试和一张照片。

现状（2026-11-11 实测）：规则、声明、参数、交互策略已经在动物文件里（28 只共 1880 行）。但 `animals/` 之外还有 64 个文件写死了动物键，分五类：

| 类别 | 位置 | 去向 |
|---|---|---|
| 图鉴文案 | `src/main/web/js/roles.js`、照片表 | 搬进动物文件，网页图鉴由构建生成（任务 5） |
| 引擎里的名单 | `rules/ruleset.mjs`、`animals/implementations.mjs`、`rules/index.mjs`、`kernel/grants.mjs`、`kernel/declarations.mjs`、`adapters/skill-impact.mjs`、`adapters/room-state-projection.mjs` | 自动加载（任务 1）和推导（任务 4） |
| 采集的依赖表 | `ingest/service/evidence-rules.mjs` 手写的 28 只动物、`ingest/integration/ingest-companion-state.mjs` | 从动物的 `uses` 和事实定义推导（任务 4） |
| 演示与教程 | `src/main/server/tournament/demo*.mjs`、`beta-test-bots.mjs` | 动物文件的“文案与演示”节（任务 6） |
| 页面分支 | `src/main/web/js/tournament/` 约 20 个文件、95 处判断 | 本阶段只声明能力（任务 2）；页面在阶段 04 重写 |

## 原则

- **别处不点名**：引擎、采集、演示、页面都不写动物键。需要区别对待时，动物文件声明一种**能力**，别处按能力处理。
- **动物文件之间不互相导入**。多只动物共用的算法放 `rules/shared/`。
- **可读性优先**，不设行数上限，不设节数检查。每一节开头一行中文注释说明这一节是什么。
- **分数不变**：本阶段不改任何结算结果。每个任务提交前，这只动物原有的规则测试通过数不变、断言不改。

## 任务

- [ ] **任务 1. 规则集自动加载、按需装载**
  - 范围：`rules/bootstrap.mjs`、`ruleset.mjs`、`index.mjs`、`animals/implementations.mjs`；`src/test/server/engine/rules/kit/`；它们的测试。
  - 引擎启动时扫描 `animals/` 自动加载，文件名必须等于 `key`。删除 `implementations.mjs` 的列表、`index.mjs` 逐只的导出、`ruleset.mjs` 的键名表。
  - 规则集可以只装载指定的几只动物：`createRuleSet([...])`。规则测试套件默认用它建一个小规则集，只装被测的动物和用例点名的对手。
  - 先做这一步，是为了任务 2、3 整理每只动物的测试时，直接写成“只加载自己”的样子，不用以后再改一遍。
  - 提交：`refactor(rules): 规则集自动加载与按需装载`。

- [ ] **任务 2. 定结构和能力种类，先做两只**
  - 范围：`rules/define-animal.mjs`、`rules/animals/elephant.mjs`（简单）、`rules/animals/rooster.mjs`（复杂）、这两只的测试；记录 `docs/records/testing/animal-files-20261111.md`（不超过 100 行）。
  - **先盘点对局里的登记**（这张表阶段 04 任务 1 直接用，不再重做）：全部登记类交互列一张表，`交互 | 谁做 | 哪个阶段 | 发哪个命令 | 现在读公开房间的哪个字段 | 现在在哪个页面文件 | 哪些动物用到`。包括：技能声明、裁判确认、通知与知晓回执、战斗登记、事实登记与更正撤回、待补证、局后核对、结算修正。页面现有的 95 处动物判断（`git grep -nE "animalKey *=== *'|\.id *=== *'" -- src/main/web/js`）逐处归到表里的某一行。
  - **从这张表归纳能力种类**：合并成尽量少的几种（例如“需要一种战斗登记”“有局后核对”“结算后公开一类记录”）。这几种能力的名字，就是阶段 04 登记清单里 `kind` 的名字，两边用同一套词。
  - **动物文件按下面的顺序写**，不适用的节省略：
    1. **文件头**：动物名、一段白话规则、依据、最后确认日期；
    2. **图鉴**：名称、称号、标签、技能名、效果、规则正文、交互说明、照片说明。从 `roles.js` 原样搬入，不改文字；
    3. **参数**：每个一行注释，说明含义和单位；
    4. **声明**：何时可以发动、目标规则、表单字段；
    5. **事实**：`uses` 用到哪些事实，每个一行注释说明用途；
    6. **交互**：免疫、反弹、护甲、复制、共生的策略；
    7. **登记与核对**（新增）：这只动物用到上面哪几种能力，各自的参数（谁来登记、表单字段、对应哪个事实）。只写声明，不写页面代码；
    8. **计分**：按步骤写注释，每一步对应图鉴里的哪句话；
    9. **文案与演示**：显示文案、教程和演示里专属这只动物的提示。
  - 这两只的测试整理到 `src/test/server/engine/rules/animals/<key>.test.mjs`：原生、复制、共生三种来源的用例从公共表里移过来，断言不变，用任务 1 的小规则集。
  - 做完把两个文件和能力种类表发给用户看，**不等回复**，继续任务 3；用户有意见再回头改。
  - 提交：`refactor(rules): 大象、公鸡按新结构整理`。

- [ ] **任务 3. 其余 26 只**
  - 范围：`rules/animals/`、`src/test/server/engine/rules/animals/`。
  - 每次 4–6 只，一个提交。每只的测试同时整理到自己的测试文件。
  - 整理时发现规则与图鉴矛盾：按 README 第 7 节裁定。裁定造成的分数变化单独一个提交，不和整理混在一起。
  - 提交：`refactor(rules): <动物名> 按新结构整理`。

- [ ] **任务 4. 引擎与采集里的名单全部推导**
  - 范围：上表“引擎里的名单”“采集的依赖表”两类文件中任务 1 没处理的部分；它们的测试。
  - 内核和适配器里点名动物的地方，改成读动物文件声明的策略或能力。
  - `evidence-rules.mjs` 的 `ANIMAL_RULE_DEPENDENCIES`：先写一条测试，断言“从 `uses` 和事实定义推导出的表”与手写表一致；有差异逐条核对，定义错改定义，手写表错在提交说明里写明；通过后删除手写表。
  - 提交：`refactor(rules): 动物名单与采集依赖由定义推导`。

- [ ] **任务 5. 图鉴由规则集构建**
  - 范围：新增 `scripts/dev/rules/build-web-catalog.mjs`；`scripts/release/deploy-server.mjs`；`npm start` 入口；`src/main/server/engine/animal-catalog.mjs`；`src/main/web/assets/animal-photos/`；`.gitignore`。
  - 从规则集生成图鉴数据，只输出公开字段。产物是一份数据文件（JSON）；旧页面还在用的 `roles.js`（`window.ZOO_ROLES`、`ZOO_GOD`）和照片表由同一份数据再包一层生成，阶段 04 页面换完后删掉这层包装。部署、`npm start`、测试夹具调用同一个函数。
  - 第一次生成时，把生成的 `ZOO_ROLES`、`ZOO_GOD` 与手写 `roles.js` 解析出的对象逐字段比较，必须完全一致，然后删除手写的 `roles.js` 并加入 `.gitignore`。
  - 服务端删除 `readAnimalCatalogSeed`，直接读规则集。照片改名为 `<key>.webp`。上帝条目和不属于任何动物的通用文案放 `rules/catalog/`。
  - 提交：`feat(rules): 网页图鉴由规则集构建`。

- [ ] **任务 6. 演示与教程读动物文件**
  - 范围：`src/main/server/tournament/demo*.mjs`、`beta-test-bots.mjs`、它们的测试。
  - 按动物写的提示、脚本步骤、机器人的声明选择，移到动物文件的“文案与演示”节；演示和机器人从规则集读取。机器人对没有写演示节的动物用通用做法（按声明 schema 随机选合法目标）。
  - 提交：`refactor(demo): 演示与机器人读动物定义`。

- [ ] **任务 7. 禁止散落**
  - 范围：`scripts/checks/check-rules-boundaries.mjs`。
  - 新增检查：动物键的字符串字面量只能出现在 `rules/animals/<key>.mjs` 里。检查 `src/main/server/`、`src/main/companion/`、`scripts/`；测试、数据转换工具、文档除外。`src/main/web/` 在阶段 04 结束时纳入。
  - 同时删除旧的 `C3-module-size` 行数检查。
  - 提交：`chore(checks): 禁止动物键散落`。

- [ ] **任务 8. 用主站的新动物验收**
  - 主站已经有、beta 还没有的动物就是现成的验收对象。2026-11-11 查到主站代码里有而 beta 没有：变色龙（chameleon）、考拉（koala）、犀牛（rhino）、百灵（lark）；甲虫（beetle）和电鳗（eel）在 beta 里只有零星引用，一并核对。先用 `git show master:lib/skills.mjs` 等核实完整名单，以及它们在主站的规则、图鉴文案、照片。
  - 逐只移入：只新增动物文件、它的测试、一张照片，然后在本机走通：选到它、声明、表单、通知、计分、图鉴显示。规则和文案以主站为准，照搬。页面里它需要的专属登记如果还显示不出来，记一行留给阶段 04 任务 6，不在这里改旧页面。
  - 每只动物实际改动的文件列表写进记录。多于三类文件就说明本阶段有漏，回去补。
  - 这同时完成了阶段 08（主站合并）里“主站独有的动物”那一部分：在阶段 08 的“待同步”一节记一行“已移入：名单”。
  - 改写 `docs/testing/new-animal-checklist.md`：按新结构写新增动物的实际步骤，不超过 30 行。
  - 提交：`feat(rules): 移入主站的 <动物名>`（每只一个）、`docs: 新增动物步骤`。

## 验收

- [ ] 28 只动物都按新结构整理，每只有自己的测试文件，只加载自己和点名的对手；分数没有变化。
- [ ] `check-rules-boundaries` 的散落检查在服务端、伴侣、脚本上通过。
- [ ] 生成的图鉴与手写版逐字段一致；`roles.js` 不再进 Git。
- [ ] 主站的新动物都已移入，每只只改了三类文件（页面专属登记除外，已记给阶段 04）。
- [ ] 全量和冒烟跑一次；已 push；已部署到 beta。

## 结果

（阶段结束时填写，不超过 8 行。）
