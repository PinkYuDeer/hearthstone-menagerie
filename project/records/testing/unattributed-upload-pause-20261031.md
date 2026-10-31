# 单人验证：对局进行中网页卡在选择英雄（上传被一条无归属事件暂停）（2026-10-31）

用户第二次单人验证（伴侣 0.1.28）：游戏已到第 1 回合招募，网页仍停在选择英雄；其他选手没有出现，英雄的任务也没有显示。伴侣窗口底部提示 `ingest-v2 event visibility is missing`。

## 清单

- [x] 查明原因（见下）。
- [x] 上传时遇到无法决定可见性的排队事件（本人视角事件在本人座位确定之前读出），在本地丢弃，并释放其后尚未确认的传输编号，其余事件连续上传，不再暂停整个队列。新版本启动时会自动解除旧版本留下的这类暂停。
- [x] 伴侣 0.1.29（`-ServerUrl https://test.pinkyudeer.asia`）：build `1793435434176`，releaseId `b6d1181a1b375cc6d90f27f4dc094e4d`；包内网站地址为公网，线上更新清单为 0.1.29。发布脚本内 Agent 161/161、Desktop 657、identity cache 117、update 477 通过，两个符号链接子 fixture 因权限跳过，不计通过。用户伴侣已重启，暂停已解除；积压按现行闸门在下一局酒馆战棋开始时上传。
- [x] 保存这局的选任务、做任务日志作为示例：`../zoo-work/workspaces/动物园里有什么-正式内测/outputs/private-game-logs/2026-10-31-quest-hero-game/`（含 README、日志原样复制和伴侣快照，不含凭据）。
- [x] 任务的识别与展示：用户确认后已实现（伴侣 0.1.32），见 `quest-display-20261031.md`。
- [ ] 用户复测：更新到 0.1.29 后新开一局，网页随对局推进。

## 原因

- 队列里第一条无归属事件是 00:38:16（天梯局，0.1.28 之前排入）的空 `recruitment_snapshot`，`viewPlayerId` 为空、质量为 `view_identity_unknown`。它属于本人视角的私有类型，但看不出是谁的视角，映射时抛错。
- 上传工作器把映射错误当作"事件来源缺失"，暂停整个队列（`ingest-v2_event_provenance_required`）。服务器 ack 停在 7332，其后 1758 条（包括这局酒馆战棋）都没有上传，网页因此停在选择英雄。

## 验证

- Agent 可靠性 161/161，新增 `an own-view event nobody can be shown never blocks the upload queue`。它模拟旧版本已编号的无归属行：先丢弃，再连续上传其余事件，不暂停。
- 曾尝试在入队时就丢弃这类事件，但会改变两项既有检查（测试夹具在本人身份未知时的棋盘细节、合并语义），已撤回，只在上传时处理。
- smoke 33/33 文件、428/428（0 skip），证据 `../zoo-work/logs/optimization/beta/smoke-2026-10-31T08-27-46-228Z.json`。
