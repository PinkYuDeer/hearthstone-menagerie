# 本地萌友小酒馆

启动动物园的 4173 服务后，访问 `http://localhost:4173/meng`。
六位房间短码链接为 `http://localhost:4173/meng?r=ABC234`，进入后直接显示对应内战房间。
动物园图鉴与赛事继续使用 `/` 和 `/arena`。

小酒馆的页面从原项目 `src/web` 读取。房间 API 使用该项目的 Python 逻辑与独立 SQLite 数据库，由 4173 通过标准输入／输出管道调用；不启动 8764、8765 或其他 HTTP 端口。关闭 4173 时，小酒馆后台会随之退出。

本机配置位于 `data/meng-local.json`，该文件不进入版本库：

```json
{
  "project": "C:/path/to/wechat",
  "database": "data/web/tavern.db"
}
```

`project` 指向包含 `src/web` 和 `src/wechat_group_stats` 的项目根目录，`database` 相对该目录解析，也支持绝对路径。已有数据库应继续指定原路径，以保留房间、记录和登录会话。

默认使用原项目 `.venv` 的 Python；如需其他解释器，可增加 `python` 字段。原项目须已安装依赖。首次 API 请求自动启动后台，页面素材直接由 Node 流式提供。浏览器 Cookie、同源校验及房间短码保持原有行为。

本机验收：

```powershell
$env:ZOO_MENG_TEST_PROJECT = 'C:/path/to/wechat'
node --test tests/integration/meng-site.test.mjs tests/integration/server.test.mjs
```

验收使用临时数据库，不写入已有对局。
