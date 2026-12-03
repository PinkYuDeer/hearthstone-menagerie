# 全部分支 LGPL-3.0 授权验收

- 用户要求：所有分支添加 LGPL 3.0 并 push；采用 SPDX `LGPL-3.0-only`。
- 覆盖 11 个命名分支：原远端 3 个及原仅本地 8 个；未改 detached 历史快照。
- 根 `LICENSE` 使用 [GNU 官方 LGPL 3.0 全文](https://www.gnu.org/licenses/lgpl-3.0.txt)，`COPYING` 使用 [GNU 官方 GPL 3.0 全文](https://www.gnu.org/licenses/gpl-3.0.txt)。所有分支正文逐字一致。
- README 保留 PinkYuDeer 版权并说明适用范围；package.json 与 package-lock.json 根包标记 `LGPL-3.0-only`；保留 IdentityBridge MIT、第三方许可、商标及游戏素材声明。
- 9 个内测系分支同时将 COPYING 纳入根目录白名单及目录规则。许可提交仅改 5 个授权文件，内测系另改上述 2 个约束文件。

## 验证

在独立临时 worktree 用系统 Node v26.7.0 逐分支执行 `npm run test:smoke`，显式指定共享 ZOO_WORK_ROOT；共 1296/1296，零失败、超时或跳过。涉及白名单的 9 个分支另运行 `npm run check:source -- --base <原提交>`，全部 0 发现。

| 分支 | 许可提交 | 冒烟 | 目录检查 |
| --- | --- | --- | --- |
| beta | `447f1d41` | 25/25 | 通过，0 发现 |
| beta-task7-catalog-pages | `cf26bece` | 25/25 | 通过，0 发现 |
| g04-garden | `2f9f8dd0` | 25/25 | 通过，0 发现 |
| g06-workshop | `5d0a3dae` | 25/25 | 通过，0 发现 |
| master | `97866903` | 537/537 | 未涉及目录白名单 |
| worktree-agent-a05c0d34a575191b1 | `d46a2493` | 25/25 | 通过，0 发现 |
| worktree-agent-aabfc666ce5ca276c | `79a84d7d` | 534/534 | 未涉及目录白名单 |
| worktree-agent-abe3297ae97e014fa | `0bb8af5e` | 25/25 | 通过，0 发现 |
| worktree-agent-ae3b2e760422cbca1 | `e95a3c55` | 25/25 | 通过，0 发现 |
| worktree-agent-af178391725a9c5e6 | `3ce65e73` | 25/25 | 通过，0 发现 |
| mac-collector | `5b7b95fa` | 25/25 | 通过，0 发现 |

## 推送与现场保护

- 已通过 `git push --atomic` 推送全部 11 个分支，逐一核对远端提交与本地一致。
- 已检出工作区只快进新增授权提交；更新前后原有工作区差异及暂存差异完全一致。主站进度只提交本任务新增段落，其他会话修改保留。
- 历史分支保留原差异，依既有约定待调查后尽快合并；本项不合并业务代码。
- 原始验证与分支核对：共享 `zoo-work/logs/licensing/lgpl-all-branches/`。本次仅修改授权与记录，服务无需重启。
