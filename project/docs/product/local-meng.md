# 本地萌友小酒馆

- 入口为 `/meng`，六位短码使用 `/meng?r=ABC234`，由主站 4173 提供。
- 页面读取外部项目 `src/web`；Python 经 stdio 处理房间 API，使用独立 SQLite，不额外启动 HTTP 端口。
- 后台在首次 API 请求时启动，主站退出时随之退出。
- 私密配置保存在受忽略的 `data/meng-local.json`：

```json
{
  "project": "C:/path/to/wechat",
  "database": "data/web/tavern.db"
}
```

- project 必须包含 `src/web` 与 `src/wechat_group_stats`；database 相对该项目解析，也可用绝对路径，须沿用已有数据路径。
- 默认使用原项目 `.venv` Python，也可指定 python 字段；依赖须预先安装。
- 验证须设置 `ZOO_MENG_TEST_PROJECT`，使用临时数据库运行 `tests/integration/meng-site.test.mjs` 与 `tests/integration/server.test.mjs`，不得写已有对局。
