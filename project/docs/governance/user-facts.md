# 项目事实与约定

- 主站和正式内测共用一个Git仓库，主线分别为master和codex/formal-room-companion-beta；主站规则为准，页面结构独立。
- 系统运行时是C:/Program Files/nodejs/node.exe，要求Node26+；过程根为两工作区同级zoo-work。
- 狮子从第10回合起声明、下一回合生效；目标是生效回合仍存活者中，按游戏真实榜单排最后的一人。
- project/docs只保已确认事实和用户约定，用最短明确句子维护；计划、过程和验收放project/records。
- project/data放经审查的贵重公开数据，project/assets放长期参考资产；真实数据和秘密保持受忽略隔离。
- 每次工作及时完善确认结论并清理无用文件；修改、测试与正式启用分别确认。
- 最新伴侣构建到内测release/companion/；其他构建放builds/<目标>/，不加latest层；同目标只保一个最新完整成功包，输入未变直接复用。
- 未合分支保留并标记尽快合并，先调查差异；不得因目录或分支整理丢失未提交工作。
- 生产库禁止直接试改；主站与内测服务原地重启，无需另获确认但须尽快恢复（2026-10-27）。
- 主站页面经publish.mjs压缩发布；内测页面在dist原地生效，伴侣发布到release/companion/供用户启动；合并后release/分pages/与companion/（2026-10-27）。
