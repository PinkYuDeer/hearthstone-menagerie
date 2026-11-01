# 主站账户生命周期 UI 验证

- 日期：2026-11-01；仅主站；隔离 worktree `codex/account-lifecycle`。
- 运行时：系统 Node 26；数据：`zoo-work/tmp/account-lifecycle-ui` 独立 SQLite 与假账户，不涉及生产库。
- 实测入口：`http://127.0.0.1:9341`；工具：agent-browser 独立会话 `account-lifecycle-ui`。
- 证据目录：`zoo-work/evidence/account-lifecycle/ui/`。

## 真实浏览器结果

- 个人主页 → 账户 → 我的账户：两个按钮可见；账户改名表单显示战网 ID 与当前密码。
- 改名错误密码被拒绝，显示“当前密码不正确”，密码输入清空；正确密码改名成功；地址中的账户 UUID 保持 `178bd0bf-c977-4ade-b893-007502b5e48a`；议事厅旧议题显示新署名。
- 注销第一步显示约定警告，隐藏署名默认未选；第二步才出现当前密码与“确认永久注销”。错误密码拒绝注销，正确密码完成并退出。
- 勾选隐藏的原账户 `63250160-18c4-44f3-b23b-798f0d868b6e` 注销后，其旧个人主页在其他已登录身份访问时返回“个人主页不存在”。
- 同名重新注册弹出确认，说明继承议事厅署名、恢复旧议题与评论编辑权、赛事重新计算、旧隐藏署名继续隐藏。取消后留在注册表单；再次提交并确认后注册成功，新 UUID 为 `7a048ddd-9129-4a9f-a000-7f00deae798e`。
- 新账户在“我的议题”中能打开旧议题，实际修改正文并保存成功；旧署名继续显示“已注销账号”，没有主页链接。
- 新账户发布一条留言后再次注销，这次不勾选隐藏。另一位已登录玩家可见留言保留原署名，署名没有主页链接；更早已隐藏的议题依旧隐藏。
- 再次用相同战网 ID 注册，旧留言出现“编辑”，实际修改并保存成功；更早隐藏的议题仍显示“已注销账号”。
- 控制台错误列表为空。

证据：`account-actions.png`、`rename-wrong-password.png`、`rename-success.png`、`forum-renamed-attribution.png`、`deletion-first-confirmation.png`、`deletion-wrong-password.png`、`deleted-profile-authenticated.png`、`reregister-edit-hidden-topic.png`、`deleted-comment-visible-no-link.png`、`reregister-edit-old-comment.png`。

## 真实浏览器皮肤探针

隔离数据没有赛事房间，因此在真实 `/arena` 页面内插入一条明确标记为 deleted/skinDisabled 的排行榜 DOM 探针，交由正式 `dimensional-arena.js` 的 MutationObserver 处理。探针预先带旧皮肤装饰，用于确认清除能力。

- 结果：装饰节点数量 0、`skinAppearance` 与 `skinName` 清空、署名“已注销账号”、无 href。
- Resource Timing 中 `/api/skins/appearances` 请求为空；无该人的皮肤查询或皮肤素材请求。页面通用 CSS/JS 仍按页面基础资源加载。
- 证据：`deleted-leaderboard-synthetic-probe.png`。这是浏览器 DOM 探针，不能代替真实赛事数据的后端投影验收。

## 自动测试

- `tests/ui/account-assets.test.mjs` 初次全量回归 16/19：两项仍预期 `/p/名称`，现实现改为 `/u/账户ID`；一项仍预期旧 `:has(:focus-visible)`，现样式使用 `:focus-within` 并支持显式关闭。只更新这三处测试期望，保留原有 cookie 身份隔离、禁止错误账户兑换与 tooltip 交互断言。
- 修复后单文件 19/19，通过，无跳过。
- 生命周期、资产、图鉴署名、皮肤、议事厅、主页导航与主页 UI 共 7 文件：288/288，通过，无跳过（系统 Node `--test --test-concurrency=1`）。
- 后续历史归属复查发现：赛事履历补造的 God 裁判对象丢失后端身份元数据。已将该对象连同 `judgeIdentity` 保留，分局 God 成绩也优先使用该身份，防止未隐藏的已注销署名按名字链接到后来同名账户。
- 新增 `tests/ui/account-lifecycle-tournament.test.mjs`：删除/隐藏/活跃身份 × God结果/God配置 × 顶层/嵌套元数据 × 总计/分局视图；真实正式控件、四种模拟视角、皮肤和发布依赖图共 3 文件 23/23，通过，无跳过。

## 工具问题与限制

- agent-browser 的离屏点击曾报告 Done 但未触发按钮；显式 `scrollintoview` 后行为正常。初始 `actions-no-effect-*` 证据记录的是工具操作问题，没有列为产品缺陷。
- 原 19918 隔离服务已停止，复用原脚本重启为 9341。4174 当时由 PID 99280 占用，未中断该服务；本轮不宣称完成 4174 预览验收。
- 尚未发布或重启主站生产服务；未操作内测站。

## 主站合并后 4174 预览

- `master` 的 `63afc22` 在 `http://127.0.0.2:4174` 使用独立假账户 SQLite 启动；现有 `127.0.0.1:4174` 及 4173 的 PID 99280 保持运行，未访问生产写接口。
- agent-browser 实际登录、打开账户栏目、成功改名、查看注销原文和默认未勾选隐藏、勾选隐藏后进入第二步、验证当前密码并注销退出；控制台错误为空。
- 已目测截图：`main-4174-actions.png`、`main-4174-rename.png`、`main-4174-delete-confirm.png`、`main-4174-deleted.png`，保存在同一证据目录。
- PowerShell 未加引号的 `@e9` 曾被解析为参数缺失；重新获取 snapshot 并将 ref 加引号后通过，这是工具调用错误，未计为产品失败。
- 浏览器与隔离服务均已关闭；确认只剩原服务监听 4173/4174。正式启用仍待单独确认。
