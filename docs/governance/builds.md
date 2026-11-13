# 构建规则

- C# 中间文件、编译输出和可重建打包缓存统一放受忽略的 `build/`。
- 伴侣项目文件用 `Agent.csproj`、`Contracts.csproj` 等短名，构建输出按项目短名分到 `build/bin/`、`build/obj/`；显式保留现有运行契约。
- C# 只经构建属性引用 `data/vendor/`；第三方 DLL 按 `config/vendor.json` 校验版本、SHA256、来源和授权状态，缺失或不符时明确失败，不回退到 `lib/` 或本机安装路径。
- 根 `lib/` 只放参考与依赖项目；按 `config/lib.json` 重建，代码和构建不得直接引用。
- 最新伴侣发布位置是 `run/companion/`（入口 `Zoo.exe`），页面版本位置是 `run/pages/`；更新源、卡牌资料与下载包在替换时完整保全。
- 伴侣包替换不代表重新打包、签名或实机登录验收，运行验收单独进行。
- 正式伴侣构建可直接结束该安装运行中的伴侣；同目标只保一个最新完整成功包，输入未变直接复用，不加 latest 层，不留重复 ZIP。
- 第三方 DLL 不提交 Git，分发前核对授权并经 `config/vendor.json` 校验。
- CI 自动编译六个无需私有 DLL 的 C# 项目：Core、Replay、Windows、Agent.Contracts、Agent、Desktop；不代表全部九项目通过。
- 完整九项目 CI 通过 `workflow_dispatch` 的 `full_vendor_build` 手动启用；先配置受保护的 `ZOO_VENDOR_ARCHIVE_URL` secret。
- ZIP 根目录按 `config/vendor.json` 的组提供 `identity/`、`identity-x86/`、`sakura/`，解压到 `data/vendor/` 后必须通过全部文件的哈希校验，才编译 `Companion.slnx`。
- 页面正式发布门禁保留 `npm run test:smoke`；冒烟未通过前不得正式发布，`--skip-smoke` 仅限 dry-run 或 build-only。
