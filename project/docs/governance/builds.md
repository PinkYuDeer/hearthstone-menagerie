# 构建规则

- 最新伴侣直接构建到本仓库 release/companion/（入口 Zoo.exe），构建时直接结束运行中的伴侣（以管理员运行时弹一次 UAC）；中间产物与其他构建放 zoo-work/builds/<目标>/，不加latest层。
- 同目标只保一个最新成功包，输入未变直接复用，禁止重复构建和完整包副本。
- 替换、占用保护和正式发布恢复遵循[主站构建规则](../../../../动物园里有什么/project/docs/governance/builds.md)。
