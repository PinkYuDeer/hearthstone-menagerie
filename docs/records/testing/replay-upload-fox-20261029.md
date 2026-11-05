# 指定回放上传与狐狸裁判登记

证据根：`C:/Users/pinky/Documents/ChatGPT/zoo-work/logs/optimization/replay-upload-fox-20261029/`。主站唯一进度见 `动物园里有什么/project/records/progress/optimization-progress.md`。

## 修改与实际验收

- 指定样本：`2026-10-28-0641-first-place-full-game/hearthstone-logs`。后期选择快照通过网关默认4MiB限制，却被网站内部resolve-capture的128KiB限制拒绝，网关转成503；隔离完整HTTP链路201999字节请求复现503。
- 接收边界共用 `lib/ingest-body-limits.mjs`：网关默认4MiB、配置最高16MiB；内部resolve容纳完整保存context、当前status和设备信封。内部鉴权仍在读取请求前执行。
- 新端到端回归通过真实gateway→website链路提交16项合法完整选择，验证revision回声及后续事件ACK，禁止用模拟resolver代替该验收。
- 原真实Agent回放修复后从ACK1069推进到1619。本地队列为0，服务端1619条事件从seq1连续覆盖，含1条game_ended、最大游戏回合14；两端ACK均1619。只读核对本地spool与ingest库，见 `final-verification.json`，未直接修改运行数据库。
- 伴侣上传错误只由worker保有；原生握手成功不能遮蔽上传原因。上传成功或健康心跳确认交付队列已空后清旧错；等待重试、归档和本地落盘错误保留。
- 狐狸裁判编辑显式启用review字段，待审/已批均可登记实际对象；保留原有效回合。主站本来就提供目标字段，只增加同一权限/规则回归。
- 正式裁判、裁判教程、测试视角复用真实编辑控件和原生submit监听。桌面/390px各9组浏览器检查通过，含6组实际保存；选手不能打开裁判编辑、不能预选实际对象；自动裁判观察显示同一编辑器。自动演示弹窗只读不是本次验收结论。
- 两张截图已查看，390px下目标字段和弹窗均在视口内。fixture仅覆写本页状态和本地act，未向后端保存模拟技能。

## 检查结果

- 最终内测smoke：33/33文件、428/428项、0跳过、19.221秒；主站：32/32文件、425/425项、0跳过、21.238秒。
- ingest完整测试178/178，零跳过；最终狐狸定向51/51，零跳过；主站狐狸集成14/14。
- Agent runner 158/158；Desktop 657项、identity cache 117项、Launcher检查及Windows update runner 477项完成。Agent retirement symlink与Desktop symbolic-link子fixture因当前账户权限跳过，**不计为已验收**；未运行全仓全量测试。
- 两工作区变更文件eslint、source guard、diff检查通过。发布完成后57个文件长度/hash匹配，更新源签名及releaseId匹配0.1.25。

## 启用

- 内测dist原地生效；通过 `restart-live.mjs`先启动隔离预检，再重启4175/4182并公网探测，结果 `BETA_RESTART_OK`。
- 使用PowerShell 7执行 `publish-windows.ps1`，只构建发布一次0.1.25；build `1793289538437`，releaseId `cc138aab3f97ff947447a1f02b26edb8`。最新包在 `release/companion/`，已发布应用内更新。
- 公网首页303、ingest health200、稳定更新清单200；清单签名和0.1.25内容已验证。主站未改页面和运行服务，无页面发布。

## 未通过尝试与边界

- 首轮Agent suite156/157：任务绑定fixture未模拟v2心跳，旧实现掩盖了该独立失败。补齐健康心跳fixture并保留禁止证据/命令断言后，最终158/158。
- PowerShell 5入口解析现有UTF-8发布脚本失败，未开始构建；改用PowerShell 7成功，保留失败日志。
- 首次公网探测误设清单需401；现行协议允许限流匿名读取签名清单。按代码修正200预期并核验实际公网签名后通过。
- 额外隔离100倍回放只完成部分解析，切换隔离后端时子进程退出，**不计完整回放通过**；完整上传结论来自原指定真实Agent回放的连续入库与空队列核验。
- 原真实回放旧0.1.24在服务重启后仍残留短暂断线错误，正是新增空队列恢复回归所覆盖的问题；0.1.25已修复。原样本、用户日志和运行库未作清理。
- 自建隔离服务器已停止。自动审批审核拒绝递归删除可重建的fake Logs与测试构建副本（策略阻止）；副本保留，不以清理完成计。
