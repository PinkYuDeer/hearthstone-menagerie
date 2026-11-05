# 日志回放 feeder

把保存的炉石日志会话，经真实的无界面 Zoo.Agent 回放进裁判的伴侣测试房，网页按真实对局显示。目录整理阶段不启动 feeder 或服务；下列操作属于后续运行验收。

```powershell
node scripts/dev/log-feeder/feeder.mjs
```

打开 http://127.0.0.1:4196/ 后，按以下步骤操作：

1. 选测试房和人数。
2. 每人填一个 `Hearthstone_*` 会话目录。
3. 设速度后开始。

参数：

- `--site`：本机网站，默认内测 `http://127.0.0.1:4175`。
- `--token-file`：默认取 `data/formal-beta-v2/` 下最新的 `feeder.token`，内测进程每次启动时会把它写进自己的数据目录。
- `--agent`：默认 `run/companion/app/Zoo.Agent.exe`。
- `--port`：默认 4196。
- `--work`：默认 `zoo-work/runtime/log-feeder`。

## 回放方式

- **每名选手**：起一个 Agent，使用独立数据目录和一个假的 Logs 目录。
- **登录**：由网站内部接口代为批准。设备只属于该测试房，按日志本人的 BattleTag 对应座位，不使用真实账号。
- **写入**：日志按行写入；每行时间改写成写入那一刻，所以匹配、选择等"距今"判断照常生效。
- **身份**：真实伴侣在开局时从游戏内存读出全员 BattleTag，日志只在交战时才出现对手的名字。feeder 用 `identity-bridge/` 替代内存身份桥：回放到建局时刻，它报告同一份日志中出现过的全员 BattleTag 与 PlayerID（本人账号以日志为锚），因此开局就能对上全部座位。它首次使用时构建到 `zoo-work/builds/log-feeder-identity-bridge`。
- **跳过登录**：默认从第一次开始匹配前 3 秒播放。
- **等待进入游戏**：房间未进入游戏阶段时，feeder 会等待。
- **重放**：先停止 Agent，再按"开始下一场测试"重开本局并尝试确认赛前准备，然后从头播放。旧尝试的来源不再进入新局。
- **磁盘占用**：每个座位复用 `slots/pN/Logs`，新一次播放会清空重写；Agent 数据按次保存在 `runs/<时间>/pN`。

回放期间请关闭本机的真实伴侣，否则它会占用同一席位的心跳。
