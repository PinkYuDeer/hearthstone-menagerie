# Windows 本地界面

WinForms .NET 8 x64 前端，解析与 JSON 模型在跨平台 Zoo.Collector.Core。没有网站请求或上传功能。

## 当前本地测试版

使用采集器根目录下 artifacts/local-test/Zoo.BattleCollector.exe，完整说明见根目录 README.md。单 EXE 内嵌运行时与 x64 身份组件，不需要身份库目录。启动后每秒检查进程，按 PID 与启动时间识别新的炉石进程，每个进程自动读取一次身份；手动按钮可重试。身份栏支持完整 BattleTag 的选择和输入。

自动发现日志路径考虑运行进程、卸载注册表与常见安装路径。日志目录不存在、读取拒绝与游戏内存拒绝访问分别显示诊断。仅确有拒绝时考虑“管理员重试”，不永久要求管理员。

“检查日志配置”只读；“启用 Power 日志”备份配置并更新 Power 的 LogLevel=1、FilePrinting=True、Verbose=True。修改后重启炉石。

界面跟踪最新会话，从文件开头补读并保留来源和历史标识。“开战阵容”使用强类型行绑定，支持选择已采集历史回合。同一窗口停止/开始继续游标；重新启动尚不恢复旧解析器状态。

文件按 Windows 文件 ID 区分，替换、缩短、删除产生缺段事件。半行及跨边界 UTF-8 字符保留到换行，每轮最多读取 4 MB。

## 开发验证

支持 --log-dir、--battle-tag、--output、--auto-start。不再支持 --library-dir 界面参数。--smoke-ui 自动关闭测试窗口，可配合 --smoke-tab、--smoke-board-index、--smoke-state 与 --smoke-wait-ms，不保存测试参数到用户设置。

实际日志界面检查已确认第 12 回合 14 行随从、10 列、16 个回合选项（含跟随最新）。这不代表正常双击已通过 Windows 安全提示；完整内存身份读取与新对局仍需实机验收。
