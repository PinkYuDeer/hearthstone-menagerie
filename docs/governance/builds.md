# 构建规则

- C# 中间文件、编译输出和可重建打包缓存统一放受忽略的 `build/`。
- 伴侣项目文件用 `Agent.csproj`、`Contracts.csproj` 等短名，构建输出按项目短名分到 `build/bin/`、`build/obj/`；程序集、命名空间与嵌入资源名显式保留现有运行契约。
- C# 只经构建属性引用 `data/vendor/`；第三方 DLL 按 `config/vendor.json` 校验版本、SHA256、来源和授权状态，缺失或不符时明确失败，不回退到 `lib/` 或本机安装路径。
- 根 `lib/` 只放参考与依赖项目；按 `config/lib.json` 重建，代码和构建不得直接引用。
- 最新伴侣发布位置是 `run/companion/`（入口 `Zoo.exe`），页面版本位置是 `run/pages/`。伴侣根的 `updates/`、`card-data/`、完整下载 ZIP 及回执属于持久发布内容，替换应用目录时必须完整保全。
- 目录切换只复用现有伴侣包，不代表重新打包、签名或实际登录上传验收；这些步骤按 P4 单独记录。
- 正式伴侣构建可直接结束该安装运行中的伴侣；同目标只保一个最新完整成功包，输入与完整产物未变直接复用，不加 latest 层，不留重复 ZIP。
- 第三方 DLL 不提交 Git，分发前核对授权；随后以自有读取器替代的要求见[用户约定](user-agreements.md)。
- CI 自动编译六个无需私有 DLL 的 C# 项目：Core、Replay、Windows、Agent.Contracts、Agent、Desktop；此结果不代表全部九项目或运行验收通过。
- 完整九项目 CI 通过 `workflow_dispatch` 的 `full_vendor_build` 手动启用；先配置受保护的 `ZOO_VENDOR_ARCHIVE_URL` secret。ZIP 根目录按 `config/vendor.json` 的组提供 `identity/`、`identity-x86/`、`sakura/`，解压到 `data/vendor/` 后必须通过全部文件的哈希校验，才编译 `Companion.slnx`。
- 页面正式发布门禁保留 `npm run test:smoke`；待办 T 恢复测试与冒烟入口并验收前不得正式 publish。静态检查和编译不替代冒烟，`--skip-smoke` 仅允许 dry-run 或 build-only，不能用于正式发布。
