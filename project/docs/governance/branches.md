# 分支、工作区与接续登记

更新：2026-10-27。两套工作区共用同一Git仓库，主Agent统一暂存/提交/push。分支名称不能代替合入或上线证据。新主题必须登记目的、基线与清理条件。

- **archive/test-repairs-pre-rebase-20261025**（1b9a950）：测试修复rebase前的历史安全引用；不用于新开发，bundle已有恢复副本，后续确认无审计依赖可收敛。
- **codex/formal-room-companion-beta**（本轮审计基线5de8bc9，当前以Git引用为准）：正式内测、采集器、伴侣、协议与平台；常驻主线。
- **master**（本轮审计基线acf407d，当前以Git引用为准）：主站页面、讨论、成就、账号与权威赛事规则；常驻主线。
- **scratch/beta-wip-integrated**（644b42a）：10-24 WIP与当时主线整合快照，尚有独有合并提交；与wip/beta-2026-10-24一起审核后再归档，禁止直接合全包。
- **topic/beta-account-delegation**（4ef21cf）：内测账号委托主站实验，尚未合入；本地与远端各有独有提交，先对比并rebase，不能覆盖远端。
- **topic/beta-companion-journal**（6412106）：journal/同库事务实验与隔离验收；尚未合入，workspaces/journal/wt干净，生产切线待独立决策。
- **topic/beta-projection-refactor**（bda0beb）：增量投影/150ms发布实验；容量门槛未验收，未合入。接续前读实时进度，避免重复压测。
- **topic/beta-reducer-perf**（8f463d7）：reducer跳过优化和严格效果等价守卫；workspaces/reducer/wt，尚有独有提交，保持隔离。
- **topic/beta-sqlite-cutover**（737df0b）：旧SQLite主题历史及切线方案，仍有独有提交；不得从分支名推定当前生产模式。
- **wip/beta-2026-10-24**（09ddf16）：内测原始WIP快照，仍有独有提交；八主题已拆分，保留原始审计基准，不再接续。
- **wip/codex-ea60-20261011**（d4fd392）：ea60旧工作区历史快照。ea60另有72项未提交修改，快照不能替代当前现场，保护原目录。
- **wip/main-2026-10-24**（1a2710c）：主站未提取账号委托等混合工作快照；仅提取未合部分，CI/Node/冒烟已入主线，不得重复合入。

## 本轮已清理

- topic/ingest-perf：本地 050d3a2，远端 050d3a2；已被保留主线包含，本地与远端均已删除。
- topic/ingest-v2：本地 392e5de，远端 392e5de；已被保留主线包含，本地与远端均已删除。
- topic/main-e：本地 200396e，远端 200396e；已被保留主线包含，本地与远端均已删除。
- topic/main-reducer-perf：本地 0bfec46，远端 0bfec46；已被保留主线包含，本地与远端均已删除。
- wip/beta-2026-10-26：本地 3fe5443，远端 3fe5443；已被保留主线包含，本地与远端均已删除。
- wip/beta-2026-10-27：本地 822a79f，远端 050d3a2；已被保留主线包含，本地与远端均已删除。
- wip/main-2026-10-26：本地 23fe3f8，远端 23fe3f8；已被保留主线包含，本地与远端均已删除。
- wip/beta-2026-10-25：本地 737df0b，远端 737df0b；与保留的SQLite主题完全相同，本地与远端均已删除。

main-reducer/wt已核对干净、仅忽略依赖，随后用git worktree remove移除。本轮两处project-organization临时worktree与两条codex/project-organization任务分支均已在合入并push后删除。当前保留12个本地分支、10个远端分支（不计origin/HEAD），5处worktree；未合历史和未提交现场不动。

## 恢复

清理前完整引用保存在 zoo-work/archive/git/pre-project-organization-20261027.bundle，git bundle verify通过；也包含本地/远端账号委托的不同引用。逐项操作证据在 zoo-work/logs/maintenance/project-organization-20261027/branch-cleanup.json。

恢复到新的隔离分支，不能覆盖现有分支：

```powershell
git bundle verify ../zoo-work/archive/git/pre-project-organization-20261027.bundle
git fetch ../zoo-work/archive/git/pre-project-organization-20261027.bundle refs/heads/<旧分支>:refs/heads/recovered/<明确用途>
```

不为已完成的工作每天长期增加WIP。未合源码与未提交现场保留；已合WIP清理前核对本地和远端都包含于主线，并保存恢复引用。
