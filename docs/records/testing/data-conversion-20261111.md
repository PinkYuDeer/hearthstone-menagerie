# 阶段 10 数据转换记录（2026-11-11）

计划：[10-data-conversion.md](../archive/2026-11/beta-new-engine-20261107/10-data-conversion.md)。

## 任务 1 残留清单

`名称 | 位置 | 读取方 | 保留哪一支`（位置不含 `src/test`；测试随实现一起改）

| 名称 | 位置 | 读取方 | 保留 |
|---|---|---|---|
| `workflowVersion` | 房间根；`rooms.mjs` 建房写 2 | `record-readers`、`room-roster`、`rooms`、`coverage-records`、`fact-readers/termination`、`kernel/lifecycle`、`combat-coverage-state`、`ingest-coin-cap`、`ingest-command-records`、`demo`；页面 11 个文件；`scripts/dev/rules` 2 个 | `=== 2` 一支，字段删除 |
| `draftWorkflowVersion` | `settings` 与 `current`；`rooms`/`room-roster`/`settlement` 写 3 | `room/command.mjs` 白名单、`room-roster`、`settlement`、`demo`、页面 `draft.js` | 顺序选角（3）一支，字段删除 |
| `godWorkflowVersion` | `settings`；建房写 2 | `kernel/lifecycle`（开局缺上帝动物拦截）、页面 `pregame.js` | 2 一支，字段删除 |
| `executionWorkflowVersion` | 旧技能记录（表 B 删除） | 只有 `public-room.mjs` 的剥离名单 | 无，转换时删除 |
| `pregameConfirmationVersion`、`postgameConfirmationVersion` | `settings`；页面建房总是发 1 | `pregame`/`postgame`/`settlement` 命令、`kernel/lifecycle`、`preparation-inputs`、`log-feeder-http` | 1（强制确认、可按缺席名单放行）一支，字段删除 |
| `COMBAT_COVERAGE_VERSION` | `ingest/combat/combat-coverage-state.mjs` | 同文件指纹；该文件的同名副本留给阶段 11 任务 6 确认无调用方后整体删除 | 本阶段删常量 |
| `lionSelection` | 旧技能记录（表 B 删除）；`execution-state-projection` 投影写常量 | `record-readers.lionSelectionFor`、成就、页面 `lion-target`/`skill-records`/`skill-workflow`/`collaboration` | 现行（招募开始时最后存活者）一支；读取方改判 `animalKey === 'lion'` |
| `RULES_VERSION` | `engine/rules-version.mjs` 与 `rules/ruleset.mjs` 各一份 | `animal-catalog`（图鉴发布核对）、`room-roster`/`rooms`（写局的 `rulesVersion`）、`room-history`（按版本解码）、`scripts/dev/rules/command-timing` | 只留 `ruleset.mjs` 一份，作为局记录标签和图鉴核对；不再按它分支 |
| 按版本解码的表 | 页面 `animal-identity.js`（6 个版本同一张表，狼写作 `white-wolf`，服务端为 `wolf`）；`ingest-companion-state.mjs`（同表 + `supportedVersions`）；`room-history.mjs`；`animal-stats.mjs`（`rulesVersion ?? ruleVersion`）；`migrations/historical-rules-versions.mjs` 与 `scripts/maintenance/migrate-historical-rules-versions.mjs` | 页面全部动物显示；伴侣状态；历史统计；一次性迁移脚本 | 全删；迁移脚本已执行过，随表删除 |
| 数字动物编号映射 | `ruleset.mjs` 的 `LEGACY_ANIMAL_IDS`/`legacyIdFor`/`animalKeyFor`/`ANIMAL_ROLE_COUNT`/`GOD_ROLE_ID`；页面 `legacyRoleIdForAnimal`/`animalKeyForRole`；`record-readers` 的 `ROLE_NAMES`/`PASSIVE_ROLE_IDS`；`account-stats`/`animal-catalog` 的 `ROLE_NAMES` | 服务端 36 个文件（命令、投影、演示、成就、统计、采集）、页面 20 个文件；测试 56 个文件 | 房间、归档、统计、成就、页面全部改用 `animalKey`；见下方边界 |
| `snapshotClockPatch` 补时钟分支 | `room/commands/ingest.mjs` 第 63 行（`!accepted.changed`） | `reconcile_rules` | 删除，只留 `roomEvent` 元数据写入（第 75 行接纳分支保留） |
| `reconcileLegacySeatName` | `server.mjs` 第 743、1842 行 | 入座请求 | 删除函数与调用 |
| `passiveAnimals` 手写名单 | `adapters/room-records.mjs`、`adapters/room-score-inputs.mjs` | 申请资格、得分输入 | 改从动物定义推导 |
| `formKey: 'peacock-counts'` | `rules/facts/tribe-count.mjs` 的人工来源（复核时补列；任务 1 原误记为已删除） | `source-catalog` | 改为 `tribe-counts` |
| 狐狸旧契约分支、`legacyInitialArmor`、`FIRST_ROUND_DRAW_EXCLUSIONS` | 已不存在（先前阶段删除；抽选已读 `draft.firstGameDrawable`） | — | 无需改动 |
| 伴侣 `animalId` | `HomePresentation.cs` 回退判断；`MainWindow.Preview.cs`、`OverlayWindow.cs`、`RoomLifecyclePreview.cs` 预览数据（编排者补列） | 伴侣首页动物名 | 只用 `animalKey` |

边界（决策，2026-11-11）：图鉴（`animal_catalog.id`、`/api/animals/<编号>/stats`、页面动物详情）与社区表（`discussion_topics.animal_id`、`animal_credit_feedback.animal_id` CHECK 1–28）以数字编号作为图鉴条目身份，数据来自主站发布。计划要求“账号与社区的表不碰”、不改主站，所以保留一处图鉴编号 ↔ `animalKey` 的对照，只在图鉴与社区入口使用；房间、归档、统计、成就、trace 和局中页面不再出现数字编号。实现：对照只在服务端 `animal-catalog.mjs`（编号 N 即 `ANIMAL_KEYS` 第 N 个）；读取图鉴时给每条写入 `key`，页面由 `/js/roles.js` 拿到，房间页以 `key` 作身份、编号只用于卡片配色。`check:source` 对服务端与页面全量检查数字编号，例外仅图鉴与社区入口文件。

### 副本统计

副本：`data/tmp/convert-20261111/website.sqlite`（来自 `data/backups/startup/pre-start-2026-11-05T20-16-56-869Z-…`）。`rooms` 5 行（全部已完赛，4 个内测房、1 个正式房），`account_match_history` 14 行（全部已解散，1 行有归档局）。

| 字段 | rooms | account_match_history |
|---|---|---|
| `adjustment`（结果行人工修正） | 107 | 27 |
| `adjustments`（当前局） | 29 | 16 |
| `ruleVersion`、`rulesVersionAssignment` | 0 | 0 |
| `roleId` / `borrowedRoleId` / `effectiveRoleId` / `sourceRoleIds` | 760 / 46 / 201 / 15 | 326 / 20 / 109 / 2 |
| `workflowVersion` / `draftWorkflowVersion` / `godWorkflowVersion` | 5 / 34 / 5 | 14 / 30 / 14 |
| `pre`/`postgameConfirmationVersion` | 4 / 4 | 13 / 13 |
| `executionWorkflowVersion` | 197 | 91 |
| `rulesVersion` / `animalRulesVersion` | 68 / 5 | 22 / 14 |
| 表 B 删除：`c.autoWinnerId` | 5 | 14 |
| 表 B 删除：`c.pufferfish*` 九项 | 各 1（当前局）+ 各 1（归档局） | 各 1 |
| 表 B 删除：`c.skills[].{executionConfirmed,executionStatus,runtimeEffectSignature}` | 10 / 18 / 22 | 13 / 24 / 27 |
| 表 B 删除：`c.skills[].{lionSelection,lionTargetState,lionTargetId}` | 各 2 | 0 |
| 表 B 删除：`c.ingestCombatLedger.{evaluations,rawEvaluations,proof.ruleTerminalRound}` | 各 7 | 各 1 |
| 表 B 删除：`c.formalExecutionEvidence[].currentIngestEvidence` | 34 | 1 |
| 表 B 删除：`r.formalCompanion.ingest` | 5 | 0 |

`ingest_rule_evidence` 等采集表、账号与社区表不在转换范围。库中没有未完赛房间，任务 3 的“关闭未完成房间”在本副本上为 0 行。

## 任务 4 副本验证（2026-11-11）

副本同上（`data/tmp/convert-20261111/website.sqlite`）。工具：`scripts/maintenance/convert-rooms-latest.mjs`。

1. dry-run → `--apply` → dry-run：改动 19 行（`rooms` 5、`account_match_history` 14）→ 写入 19 行 → 0 行。分数汇总三次相同：`rooms` 241.125（54 条结果，累计 241.125），`account_match_history` 46（9 条）。改动数与任务 1 统计一致（`roleId` 744 + 上帝自身编号 16 = 760；`effectiveRoleId` 201；`borrowedRoleId` 46）。快照 `data/backups/convert-rooms-latest/2026-11-11T08-28-00-577Z/website.sqlite`，`quick_check` 通过。
2. 转换后副本另复制一份，在本机 4199 端口起服务（数据目录指向该份，页面取源码），用一个已启用账号的测试会话读取：图鉴脚本带 `key`、首页、19 个房间页、5 个房间数据接口（选角全为 `animalKey`，各局 `finalScore` 与库中保存值逐条相同）、账号统计/动物/成就/对局成就、6 个公开个人主页统计、28 个动物统计、上帝事务局，65/65 通过。21 个有对局的账号，转换前后账号统计的总分与局数 0 处不同，转换后“未记录动物”0 个；动物统计计入 8 次选用（只有 1 个正式房计入统计）。
3. 用自动快照覆盖副本：`quick_check` 通过，账号 98 行；再次 dry-run 的报告（每表改动、分数）与第一次逐字相同。
- 遗留说明：局后核对记录里旧的 `fingerprint` 是当时序列化的审计字符串，内含 `"roleId":24` 等原文；已完赛房间不再比对它，按归档原样保留，不改写。

## beta 库转换（2026-11-11，可维护性计划阶段 01 任务 1）

- 转换前 `data/live/website.sqlite` 的 45 张表行数与验证副本逐表相同；同一时刻对两者 dry-run，报告的每表改动与分数汇总逐字相同（改动 19 行）。
- `--apply` 写入 19 行（`rooms` 5、`account_match_history` 14）；分数汇总前后相同：`rooms` 241.125（54 条），`account_match_history` 46（9 条）。再次 dry-run 为 0 行。
- 按表内容校验：除 `rooms`、`account_match_history` 外的 43 张表（账号、社区、采集）转换前后逐行相同。
- 自动快照：`data/backups/convert-rooms-latest/2026-11-11T04-56-11-508/website.sqlite`。
