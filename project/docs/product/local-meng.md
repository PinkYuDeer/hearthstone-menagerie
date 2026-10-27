# 本地萌友小酒馆

- 主站通过 `/meng` 提供小酒馆，六位房间短码使用 `/meng?r=ABC234`；图鉴与赛事入口为 `/`、`/arena`。
- 页面读取原项目 `src/web`。房间 API 经标准输入/输出调用原项目 Python 与独立 SQLite，不增加 HTTP 端口；主站退出时关闭后台。
- 本机配置放受忽略的 `data/meng-local.json`，不得提交。
- `project` 指向包含 `src/web`、`src/wechat_group_stats` 的项目根目录；`database` 可为绝对路径或相对该目录的路径。
- 使用已有数据库时保留原路径，避免丢失房间、记录和登录会话。
- 默认使用原项目 `.venv` 的 Python，可用 `python` 字段指定其他解释器；原项目须已安装依赖。
- 首次 API 请求启动后台；页面素材由 Node 流式提供，保留 Cookie、同源校验与短码规则。
- 用 `ZOO_MENG_TEST_PROJECT` 指定隔离测试项目；集成测试不得写入已有对局。
