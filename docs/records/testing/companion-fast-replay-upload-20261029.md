# 伴侣：高倍速回放上传停滞（409 reset_required）与解析提速（2026-10-29）

用户反馈：feeder 20× 回放到第 10 回合时伴侣出现 `uploadState=error`、`ingest-v2 returned 409: reset_required`，ack 停在 864，待传帧持续增长。要求倍速下能处理多少就处理多少，不报错。

## 清单

- [x] 查明原因（见下）。
- [x] 解析积压期间每秒仍上传一次已提交的事件，不再等积压全部解析完。
- [x] 服务器要求重建压缩流（409 reset_required，空闲 60 秒或服务重启后出现）属于正常重同步：立即换新流重发，不计退避、不显示错误；连续 3 次仍被拒才按原退避报错。
- [x] 解析提速：逐行派生事件时不再构建完整选手列表，只有出现新对位时才读取。
- [ ] 用户 20× 回放复测。
- [ ] 其他选手之间的击杀：真实对局目测（见下"他人击杀"）。

## 原因

- 伴侣在解析有积压时会先解析到固定的终点，再上传。20× 时日志写入远快于解析，终点设在当时的文件末尾，导致数分钟没有任何上传。
- 服务器的压缩流空闲 60 秒后释放，下一帧被要求重建（409 reset_required），伴侣把它当失败处理并进入退避。积压仍未解析完，上传继续饿死。
- 解析只有约 100 KB/s（一个整核）：每行都调用一次完整状态，其中选手列表要为每名选手扫描全部实体。离线基准（同一份日志前 30 MB）：
  - 每行完整状态：0.28 MB/s；
  - 跳过选手列表：8.1 MB/s，约快 29 倍。
- 内测服务端正常：每帧归并约 5 ms，健康探测 1 ms 内返回。

## 他人击杀

- Power.log 只记录本人的战斗。其他选手的生命变化可见，但看不出谁打的。
- 游戏内排行榜的战斗历史来自内存，伴侣的内存桥已经读取（`public_combat_history`，含对位、受伤和本回合阵亡）。网站已据此显示他人战斗与击杀骷髅。
- 日志回放没有内存桥，无法覆盖，需真实对局验证。

## 验证

- Agent 可靠性测试 159/159，新增 `ingest-v2 reset_required resyncs at once, then backs off if it persists`；Collector 测试 336/336。
- 基准脚本 `../zoo-work/tooling/agent-bench/`，构建在 `../zoo-work/builds/agent-bench/`。
- 发布脚本（PowerShell 7）构建 0.1.26：build `1793293360258`，releaseId `7f73480bc70789dd50f0852dd08fd4f5`，包在 `release/companion/`，已发布应用内更新。脚本内复跑 Agent 159/159、Desktop 657、identity cache 117、Launcher 与 Windows update 477 项通过；Agent retirement symlink 与 Desktop symbolic-link 两个子 fixture 因当前账户无法创建符号链接而跳过，不计为通过。
- **0.1.26 发布失误**：发布时未传 `-ServerUrl`，脚本默认把网站固定为 `http://127.0.0.1:4175`（此前各版均为 `https://test.pinkyudeer.asia`）。用户打开后报 SERVER_SCOPE_MISMATCH，数据和凭据未改动。已用 `-ServerUrl https://test.pinkyudeer.asia` 重新发布 0.1.27：build `1793429431393`，releaseId `83c46e30c3c16aa53f736cb58944dca6`；包内 `app/deployment.json` 为公网地址，包内无 127.0.0.1:4175；线上更新清单为 0.1.27。脚本内复跑 Agent 159/159、Desktop 657、identity cache 117、update 477 通过，两个符号链接子 fixture 同样跳过。已装上 0.1.26 的他人无法自动更新（它向自己本机的 127.0.0.1 查更新），需从内测下载页重装；服务器不记录客户端版本，无法确认是否有人装上。
- 发布脚本停止了占用包的 feeder Agent，并自动拉起桌面伴侣；回放期间不应运行真实伴侣，已停止该桌面进程。feeder 需重新开始回放。
- smoke 33/33 文件、428/428（0 skip），证据 `../zoo-work/logs/optimization/beta/smoke-2026-10-29T17-03-38-560Z.json`；源码体量 0 发现。
