# 解析样本

- 合成 powerlog 与 identity.json 是模拟数据，不能证明实机采集兼容。
- armor-combat 包含同名但不同 BattleTag/AccountId 的玩家，大整数账号必须保留字符串；身份需显式 --identity 指定，未指定时本方未知。
- 同回合招募与战斗分别使用奇偶 TURN；开战快照在准备闭合时固定，之后属性变化不回写。
- armor-combat 的战斗总承伤 9 包含护甲 5、生命 4；下一招募自伤 2 不计入该场战斗。
- unknown-combat 缺少英雄结算，结果必须 unknown，伤害保持缺失。
- 回放按 UTF-8 字节偏移支持 CRLF、中文和末尾无换行，历史输入标记 historical=true，不关联当前游戏进程 UUID。
- 实采片段的前置状态、脱敏与判定范围见各自说明，不得补造 CREATE_GAME 或完整覆盖。
- 测试使用已构建 Replay、隔离数据和外置输出，复用匹配构建，不在仓库生成 outputs。
