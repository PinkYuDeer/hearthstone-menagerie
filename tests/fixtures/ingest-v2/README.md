# ingest-v2 匿名夹具

这些夹具是 corpusVersion 2 原始日志的连续短片段。仅选取不含玩家名称、BattleTag、账户 ID 或令牌的结构行，因此无需虚构玩家或替换事件。`sourceManifest.json` 记录完整原文件 SHA、原文件字节范围和行号；只归一化换行。

四个样本分别证明局中快照（初始 TURN=17）、观战开始标记、标准模式类型及 LoadingScreen 场景切换。truth 由片段逐行人工标注；没有证据的身份、英雄、观战对象、对手、名次等字段保持 unknown/null。TURN 是原始标签值，不直接冒充酒馆回合数；HERO_ENTITY 也不能作为 CardID。它们不是完整对局 oracle，C0.4 的全局 truth 仍须独立实现和验证。
