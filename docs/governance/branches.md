# 分支规则

- `master` 与 `beta` 是两条长期主线；正式内测工作区检出 `beta`。
- 改动先在 `beta` 提交和验证，阶段 08 之前不修改 `master`。
- 主 Agent 统一审核、暂存、提交和 push；禁止整包重复合入，保护其他会话工作区。
- 完整分支与协作约束见 [协作约束](working-agreement.md)。
