# 构建规则

- 构建直接放zoo-work/builds/<目标>/，不加latest层；采集器入口为builds/collector/Zoo.exe。
- 同目标只保一个最新成功包，输入未变直接复用，禁止重复构建和完整包副本。
- 替换、占用保护和正式发布恢复遵循[主站构建规则](../../../../动物园里有什么/project/docs/governance/builds.md)。
