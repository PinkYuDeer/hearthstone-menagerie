# ingest-v2 多伴侣测试手册

这份手册用于本机端到端验收。测试数据、日志和归档包只写入
`$W/corpus/` 或 `$W/runtime/`，不要使用仓库 `data/`。

## 准备

1. 使用 `node tools/dev/start-local.mjs --website-port 4390 --ingest-port 4391 --data-dir "$W/runtime/multi-companion"` 启动隔离网站和 ingest。
2. 为每个设备创建一次配对码，在网站侧确认账号，再由 Agent 换取 session token。
3. 为每个来源准备匿名化 fixture。manifest 必须记录 `roomId`、`gameUuid`、来源分类、角色、视角所有者和 fixture 是否模拟。
4. 开启测试局归档后，保留服务端 archive manifest、每个来源的 seq/ack 和本地压缩文件路径。

## 两伴侣

- 一名选手和一名观战者绑定到同一测试局。
- 检查双方的网页状态、分类、游戏状态、视角所有者和覆盖率。
- 观战者不在房间时，来源必须保持 `paired_idle`，不得产生事实；进入房间后从本局开头补传。
- 重复发送同一 seq 必须幂等，内容不同必须隔离 capture 并返回 409。

## 八伴侣

- 八个选手来源各绑定一个席位，依次发送上下文、身份、回合和终局事件。
- 每次 seal 后核对 `room_events` cursor、领域状态和来源 ack；重启 ingest 后从 checkpoint 继续。
- 缺少一个席位、掉线后重连和掉线不回分别执行一次，覆盖率必须显示本人、他人补全和缺失。
- 裁判可以对缺失事实提交手动登记；手动值与摘要冲突时显示 review，不覆盖已生效值。

## 九伴侣

- 在八名选手外增加一名观战来源，分别测试观战对象在房间内和不在房间内。
- 检查同一回合切换观战对象后，事件仍按发生时的视角归属，不能把 B 的观察回填到 A。
- 局中进入网页房间的来源必须补传本局开头；离开房间后停止上传但保留本地未发送事件。

## 掉线与恢复

1. 在发送一个已确认回合后停止 ingest，继续产生本地事件。
2. 重启 ingest，确认 ack 从 `ack+1` 续传，重复 frame 不增加 `room_events`。
3. 比较不中断运行与重启运行的 room 状态、事件 key/value/evidence 和最终 coverage；逐条相同才算通过。

## 归档收齐

1. `POST /api/ingest/v2/archive` 将测试局开关设为 `enabled=true`。
2. 对局结束后读取服务端 manifest，按来源请求分块，记录每个 chunk 的 offset、hash 和 ack。
3. 直到所有来源均达到 manifest 长度，再运行 `assemble-multisource.mjs` 写入 `$W/corpus/assembled/`。
4. 用离线回放工具回放组装结果，与实时运行的 room_events 和最终状态逐项比较；任何缺块、重复或 hash 不一致均失败。
5. 测试结束关闭归档开关并停止服务，保留恢复命令和证据路径。

## 记录模板

每场测试写一个 JSON manifest，至少包括：`scenario`、`roomId`、`sources`、`startAt`、`endAt`、`acks`、`eventCount`、`coverage`、`archive`、`restartCount`、`result` 和 `evidence`。真实 BattleTag 与令牌只保存在 `$W` 的受忽略目录。
