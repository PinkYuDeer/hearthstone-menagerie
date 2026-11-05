> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 神谕之门三选一 checklist

- [x] L2 由服务端随机生成三枚动物按钮和目标题目；每项使用随机 ID，正确选项保存为 HMAC。
- [x] 每题只有一次选择机会；答错、并发重复与已用题目均不发通行凭证；Cap 拒绝、服务故障与 token 重放也耗尽本题。
- [x] 正确选择仍须通过 Cap，凭证继续绑定操作且只能使用一次；legacy `acknowledged: true` 不再通过。
- [x] 前端第一次点击即锁定三枚按钮，错误或中断后只能返回并重新提交原操作。
- [x] UI 回归覆盖键盘焦点、取消、三列触控布局、明暗主题样式与减少动画；真实公开站点的桌面/手机视觉验收由主任务执行。
- [x] 更新单元、HTTP 与 UI 回归并运行相关测试：2026-10-21 共 80 项通过、0 失败、0 跳过。
- [x] 兼容旧 SQLite 表，补充题目/答案列，并作废尚未完成的旧 seal 题目。
- [x] 本次仅修改正式内测工作区；登录验证弹窗不属于局中 UI，选手/裁判教程、自动演示与测试视角无需变更。
- [x] Oracle 静态资源仅对已有有效 Cookie、相同 IP/UA/账户且有当前挑战的请求开放；纯 SELECT，不创建会话或触发清理/计数写入。
- [x] Cap challenge/redeem 代理复用挑战访问约束，裸请求在读取请求体与调用上游前拒绝。
- [x] 资源使用 private/no-store 与 CORP same-origin，并通过 Origin/sec-fetch-site 明确拒绝跨站请求。
- [x] 更新并执行资源访问的单元、HTTP 与懒加载 UI 回归：缺失/无效/闲置会话、变更身份、过期/已消耗挑战、HEAD 与资源拒绝后重新提交。
- [x] 拒绝静态目录解码、大小写、Windows 别名或真实路径指向 Oracle backing files 的访问；正式动态加载路径继续按当前挑战授权。
- [x] 完整安装包与更新 blob 在 GET/HEAD/Range/ETag 文件处理前拒绝明确跨站来源；保留无浏览器来源头的原生授权与小型 manifest 兼容入口。
- [x] 补齐已登录无挑战、编码别名、跨站 GET/HEAD 与原生授权回归并执行受影响测试。
- [x] 普通非 HTML 静态资源、正式/演示附件统一拒绝明确跨站 GET/HEAD/Range/ETag，补充 CORP；保留正常 HTML 跨站链接与同源/原生读取。

资源访问补充验收：2026-10-21 共 86 项通过、0 失败、0 跳过。pending/verifying 使用挑战到期时间，verified 使用一次性凭证到期时间；失败或消耗后不再授权加载。真实站点浏览器验收由主任务继续执行。

验证命令：`node --test tests/unit/oracle-gate.test.mjs tests/unit/oracle-native-login.test.mjs tests/unit/oracle-deployment.test.mjs tests/integration/oracle-gate-http.test.mjs tests/ui/oracle-gate-ui.test.mjs`。

静态别名与跨站下载补充验收：2026-10-21，`node --test tests/integration/oracle-gate-http.test.mjs tests/integration/oracle-assets-auth.test.mjs tests/companion-updates.test.mjs` 共 25 项通过、0 失败、0 跳过。覆盖已登录无挑战和已有挑战的别名拒绝、目录 junction、编码斜杠/反斜杠、大小写、尾点/空格、NTFS stream、跨站 GET/HEAD/Range/ETag、原生 Bearer 与同源下载。

最终资源范围验收：上述命令追加 `tests/integration/attachments.test.mjs tests/integration/demo-rooms.test.mjs`，共 54 项通过、0 失败、0 跳过。普通 PDF/图片/CSS/动态动物脚本与正式/演示截图均覆盖明确跨站 GET/HEAD 拒绝；同源读取与 HTML 跨站链接正常。未扩展普通 JSON 查询 API 的来源策略。

以上为子任务交付记录：子任务没有部署或重启真实服务、修改账户数据或原生更新器。主任务随后已统一重载正式内测，完成 153 项相关回归、真实公网验证与全部 322 个静态文件的访问检查，见 `oracle-test-enablement-checklist.md`。
