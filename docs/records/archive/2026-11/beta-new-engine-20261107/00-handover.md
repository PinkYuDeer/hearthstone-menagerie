# 阶段 00 接手

目标：把现有的未提交工作提交并 push，工作区干净，从阶段 01 开始。

## 前置

- [x] 用户确认前一个 agent 团队已经全部停止（2026-11-07 本会话明确确认）。

## 任务

- [x] **任务 1. 核对工作区**
  - 结果：`3b2b862c` 基线，82 路径全部属于交接范围；Team 只读核对无额外改动。
  - 运行 `git status --short`。预期只有这些：
    - 修改：`docs/records/testing/room-commands-20261107.md`、`docs/records/testing/room-commands-20261107-tables.md`；
    - 修改或已移走：`docs/records/plans/` 下旧计划文件夹的文件（计划已归档到 `docs/records/archive/2026-11/`）；
    - 新增：本计划文件夹 `docs/records/plans/beta-new-engine-20261107/`；
    - 新增：`src/main/server/engine/room/`、`src/test/server/engine/room/`；
    - 若干文档中指向计划的链接修改（`AGENTS.md`、`README.md`、`docs/` 下），以及 `src/test/server/engine/rules/boundaries.test.mjs` 一行注释。
  - 还有别的文件：按 README 第 8 节第 1 条停止并报告。

- [x] **任务 2. 提交计划与记录**
  - 结果：`b120398f`；36 份文档、435 处相对链接，失效 0；五静态与 smoke 17/17 通过。
  - 改动范围：上面列出的 `docs/`、`AGENTS.md`、`README.md` 和那一行测试注释。
  - 运行一次本地链接检查：本计划文件夹和改过的文档里，所有相对链接指向的文件都存在（归档目录 `docs/records/archive/` 内的旧文件不查）。
  - 提交：`docs(plans): 以新引擎完成计划取代旧计划并归档`。

- [x] **任务 3. 提交命令层现状**
  - 结果：`8362d4b3`；专项 105/105、npm 全量 1788/1788（45.558 秒）、smoke 17/17（2.148 秒），五静态全过；零失败/取消/跳过。
  - 改动范围：`src/main/server/engine/room/`、`src/test/server/engine/room/`。不改内容。
  - 运行 `node --test src/test/server/engine/room/`、全量、冒烟、五项静态检查，记下通过数和全量用时。
  - 提交：`feat(room): 命令执行器、权限与投影`。提交说明写明：`public-room.mjs` 是临时版本，阶段 01 任务 1 替换。

- [x] **任务 4. push**
  - 结果：已尝试推送至 `8362d4b3`，退出 128：TLS `unexpected eof while reading`；按计划阶段 01 结束时重试。
  - `git push`。失败时记下错误，按 README 第 7 节在阶段 01 结束时重试，继续往下做。
  - 完成后 `git status --short` 为空。

本阶段不需要独立审核。

## 验收

- [x] 工作区干净；任务 2、3 的两个提交已在本地，已 push 或已记下失败原因。

## 结果

- 2026-11-07 接手完成；用户已确认前团队停止，82 路径全部对应交接范围，来源不明改动 0。
- 文档 `b120398f`；命令层原样提交 `8362d4b3`（12 文件内容未改）；本阶段按约定免独立审核。
- Team 只读核对：36 份文档、435 处相对链接，失效 0；旧计划归档配对 16/16。
- 五静态通过；显式 6 文件专项 105/105；npm 全量 1788/1788、45.558 秒；npm smoke 17/17、2.148 秒；零失败/取消/跳过。
- 首次按目录调用 node --test 未执行到测试（MODULE_NOT_FOUND），失败保留；随后显式枚举原 6 文件通过，未改断言。
- push 退出 128：TLS connect error / unexpected eof while reading；未改网络或证书配置，阶段 01 结束时重试。
- 未部署、未改主站；临时 public-room 兼容缺口由阶段 01 任务 1 替换。
