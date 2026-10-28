# 主站架构

- 主站分支为 `master`，负责页面、账户、讨论、成就、动物资料与权威赛事规则。
- 采集器、伴侣、协议与平台由相邻内测分支负责；规则变更须移植并验证，禁止跨分支整文件覆盖规则或房间 UI。
- 内测架构及存储边界见[内测架构](../../../../动物园里有什么-正式内测/project/docs/architecture/architecture.md)，不得从主站文档推断其部署状态。
- 服务使用 Node `node:http`，正式端口 4173；系统 Node 必须为 26+，`ZOO_NODE_PATH` 必须是绝对路径。
- 页面源码在 `dist/`，赛事规则在 `lib/tournament.mjs`、`lib/skills.mjs`；房间通过 HTTP 动作与 SSE 同步可见性投影。
- 账户、讨论、成就、房间共用 SQLite WAL `data/rooms.json.sqlite`；附件在 `data/attachments/`。
- 工坊 PNG 与网站主题 ZIP 例外：以 BLOB 保存在共享 SQLite 中，与议题同事务并级联删除；只返回鉴权资源元数据，ZIP 作为附件下载、不执行。
- 数据库打开后、建表和迁移前必须执行 `VACUUM INTO` 启动快照，保留最近 10 份；失败即停止启动。
- 新业务使用稳定 `animalKey`；历史数字动物编号必须按对应规则版本映射。
- 浏览器赛事入口为 `dist/js/tournament/main.js`；runtime 保存共享状态和动作，composition 装配模块；经典脚本桥加载同一入口。
- 第二局起且已有已确认成绩才可提前完赛；结算阶段须先校验名次、上帝绑定、待处理登记及局后核对，再重算、归档和结束；其他阶段以最近已确认局结束。
- 普通确认、结算完赛与加赛共用 `lib/settlement-history.mjs`；统计按归档局号去重，保留 current 不得重复计分。
- 主站不提供采集器、伴侣下载、旧测试房或平台桥入口；模块退役不得删除历史数据，正式统计须排除历史测试房。

## 页面发布与传输

- 修改 `dist/` 后在回环预览端口 4174 验证，通过发布工具写入 `release/`。
- 发布先捕获完整 dist 快照，再用固定版 esbuild 合并静态 ESM，最后计算内容哈希及 br/gz。
- 打包只压缩空白，不做 tree shaking 或标识符压缩；懒加载模块保持外置并重定位引用。
- 模块只能从已捕获快照解析；包导入、缺失文件及越界路径必须失败。
- `release/pointer.json` 保存 current/previous 逻辑槽，版本文件在 `release/versions/`；指针原子切换，旧哈希资源须继续服务已打开页面。
- 无指针时读取 dist；指针损坏必须报错，不得静默回退源码。
- 预览读取 dist、no-store、不压缩，并共享真实账户、后端与数据库；写操作会产生真实业务效果。
- 正式 HTML 与动态 roles 使用 ETag；哈希资源 immutable 一年；认证与 Oracle 保持 no-store。
- 压缩侧车不得绕过授权；超过 1 KB 的 JSON 协商压缩，SSE gzip 须即时 flush。
- 动物历史、卡牌视觉数据与教程资料按需加载；教程共用正式控件和动画，模拟资产独立。
- 房间身份使用 HttpOnly 同源 Cookie，按房间与视角隔离；URL 只放公开视角选择符，兼容旧 token 时仍检查账户切换与吊销。

## 运行与资料

- 监督器只管理自身创建的子进程，拒绝端口或活跃锁冲突；IPC 断开时子进程退出。
- 原始日志与结构化事件日志分别按 5 MiB 轮转，各留 5 份历史；不得写参数、环境、令牌或原始错误。
- 日志或状态写入失败须关闭所属子进程并非零退出；任务入口异常后每 60 秒重试，最多 5 次，正常维护退出不重试。
- 产品规则见[产品索引](../product/README.md)，启动、维护和恢复见[运维入口](../operations/runbook.md)。
- 长期事实与约定存 `project/docs/`，进度与历史存 `project/records/`，过程产物按[目录规则](../governance/workspace-guide.md)外置。
