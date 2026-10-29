# 赛前抽签刷新上限五次

- 日期：2026-10-28，America/Los_Angeles。证据根：`../zoo-work/logs/optimization/draw-refresh-limit-20261028/`。
- 主站源码`6bcf83f`、内测源码`d6f2f81`：首局揭晓后、准备开始前，每人最多5次、每次1币；同步计数、弹窗与教程。内测房间差异保留，教学模拟币仍2枚、选手教程仍练习1次。
- 两站各6份相关测试197/197、零失败/跳过；包括五次边界、独立额度、自动就绪/取消、动画等待、幂等、HTTP扣费/持久化/重启、四视角共享控件与教程。
- 主站smoke32/32文件、424/424，正式publish内置smoke再次424/424；内测发布前及重启后均32/32文件、423/423，零跳过。两站eslint通过；主站提交前source guard8源码0问题，内测提交后0变化0问题。未运行全量。
- 4174鉴权资源与源码逐字匹配、no-store和五次文案通过。主站原PID31084使用管理员权限，当前会话停止被Windows拒绝；用户确认手动重启后PID43516，内存演示HTTP实测remaining=5，未创建正式房间或消费真实币。
- `publish.mjs --id draw-refresh-limit-20261028`发布1030文件，previous=sponsorship-kinds-20261028；公网25项通过，包括页面、赛事实际入口与教程资源SHA256、Brotli/immutable和旧资源兼容。探测演示已关闭，登录会话均注销。
- 内测使用restart-live.mjs，空闲端口预检后原PID32448→40620；本机鉴权入口401符合预期，公网首页303、ingest健康200；沿用原网站/ingest数据目录，dist原地生效，无伴侣构建。
- 维护备份：主站`D:/zoo-backups/main-site-maintenance/snapshots/20261029T052523556Z-76fb853f-2fc8-4364-b630-a3f5a2fc2b04`（SQLite与3附件）；内测`D:/zoo-backups/beta-site-maintenance/snapshots/20261029T052926660Z-c066e3df-62a0-4d2f-9208-2128fdc8834b`（网站/ingest双SQLite）。均工具校验成功、quick_check=ok；未直接修改生产库。
- 独立只读审核无具体缺陷。主Agent仅暂存本任务文件，保留其他会话的`.claude/`等现场；提交与push结果见Git。

## 未通过尝试与纠正

- 首轮定向184/185：弹窗断言仍为“剩余2次”，修正后两站最终各197/197；首轮不计通过。
- 首次匿名4174资源请求401；改用既有管理登录鉴权后核对，非资源缺失。
- Windows PowerShell5读取无BOM中文脚本解析失败，未执行停止；PowerShell7执行后停止被系统拒绝。用户手动重启后实测新后端，原失败不计成功。
- 内测首次维护备份配置漏填ingest附件绝对路径，被工具拒绝；补全后双SQLite备份成功，未进入停服阶段。
- 公网脚本先误用`/tournament`、`/demo`（均404），改为真实`/arena`及`/arena?demo=player`；随后误把138字节兼容入口当作须压缩的实际赛事包。改验`js/tournament/main.js`与`js/demo-guide.js`后25项通过；原失败报告保留，未计为产品回归通过。
