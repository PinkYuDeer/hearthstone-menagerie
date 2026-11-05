# 等待期间打的天梯对局被当作第 1 回合同步（2026-10-31）

用户在等待内测时打了一局经典（非酒馆战棋）对局，采集器把它识别为第 1 回合，并自动同步进了房间。

## 清单

- [x] 查明原因（见下）。
- [x] 伴侣：会话自己的 GameType 行如果是其他模式，这局的事件一律不进上传队列；之后的酒馆战棋会话照常采集。
- [x] 服务端：采集报告了炉石游戏类型时，房间只接收 `GT_BATTLEGROUNDS*` 对局。其他模式不进房间；新开的对局在报告类型之前也先不进，酒馆战棋通常在开局同一秒、约 10 条事件内就报出类型。从不报告游戏类型的来源（测试夹具）不受影响。
- [x] 伴侣 0.1.28（`-ServerUrl https://test.pinkyudeer.asia`）：build `1793432979874`，releaseId `c720d8f7060ad992ce14500b77a92bb6`；包内网站地址为公网，线上更新清单为 0.1.28。发布脚本内 Agent 160/160、Desktop 657、identity cache 117、update 477 通过，两个符号链接子 fixture 因权限跳过，不计通过。用户正在运行的伴侣已由发布脚本重启。
- [ ] 用户复测：等待期间打天梯或休闲，房间不变化。

## 原因

- 服务端：新的采集摘要把天梯对局（`GT_RANKED` / `FT_STANDARD`，seq 7051 起）当成了当前对局，而且它开始于本回合之后，所以进了房间。
- 伴侣：上传闸门本身要求酒馆战棋类型，但为了在对局结束后清空积压，队列非空时会按上一局酒馆战棋的状态继续上传。天梯对局的事件已经在队列里，于是被一起上传。

## 验证

- `tests/ingest/capture-games.test.mjs` 新增：
  - 天梯对局不进房间；
  - 新对局在报告类型前不进房间；
  - 报告 `GT_BATTLEGROUNDS` 后进入房间；
  - 不报告类型的来源照常进入。
  ingest 184/184。
- Agent 可靠性 160/160，新增 `a ranked or casual match played while waiting is never captured`。
- eslint、源码体量 0 发现。smoke 33/33 文件、428/428（0 skip），证据 `../zoo-work/logs/optimization/beta/smoke-2026-10-31T07-45-51-641Z.json`。
- reducer 版本 `source-v2-6`。内测已重启：`BETA_RESTART_OK`，公网 303、ingest 200。
