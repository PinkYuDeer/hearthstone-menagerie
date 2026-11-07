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

- [ ] **任务 2. 提交计划与记录**
  - 改动范围：上面列出的 `docs/`、`AGENTS.md`、`README.md` 和那一行测试注释。
  - 运行一次本地链接检查：本计划文件夹和改过的文档里，所有相对链接指向的文件都存在（归档目录 `docs/records/archive/` 内的旧文件不查）。
  - 提交：`docs(plans): 以新引擎完成计划取代旧计划并归档`。

- [ ] **任务 3. 提交命令层现状**
  - 改动范围：`src/main/server/engine/room/`、`src/test/server/engine/room/`。不改内容。
  - 运行 `node --test src/test/server/engine/room/`、全量、冒烟、五项静态检查，记下通过数和全量用时。
  - 提交：`feat(room): 命令执行器、权限与投影`。提交说明写明：`public-room.mjs` 是临时版本，阶段 01 任务 1 替换。

- [ ] **任务 4. push**
  - `git push`。失败时记下错误，按 README 第 7 节在阶段 01 结束时重试，继续往下做。
  - 完成后 `git status --short` 为空。

本阶段不需要独立审核。

## 验收

- [ ] 工作区干净；任务 2、3 的两个提交已在本地，已 push 或已记下失败原因。

## 结果

（阶段结束时填写，不超过 10 行。）
