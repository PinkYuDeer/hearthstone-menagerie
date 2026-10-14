using Zoo.Collector.Core;

var checks = 0;
void Check(bool condition, string name)
{
    if (!condition) throw new InvalidOperationException(name);
    checks++;
}
Check(CardDefinitionCatalog.Count == 115 && CardDefinitionCatalog.Build == "253932", "fixed source scope");
var talons = CardDefinitionCatalog.Resolve("BG36_MidGameEffect_000t13");
Check(talons?.Name == "鹰身人之爪" && talons.IsDarkGift, "revealed gift identity");
Check(talons?.Text == "圣盾。风怒", "plain text keywords");
Check(CardDefinitionCatalog.ResolveMechanics("BG36_MidGameEffect_000t13").SequenceEqual(["DIVINE_SHIELD", "WINDFURY"]), "defined mechanics");
Check(CardDefinitionCatalog.ResolveText("BG36_MidGameEffect_000t50") == "可永久保留战斗阶段获得的额外关键词和双倍属性值。", "preserve semantic effect description");
Check(CardDefinitionCatalog.ResolveText("BG36_MidGameEffect_000t11e") == "获取一张本随从的额外复制。", "enchantment description");
var echoes = CardDefinitionCatalog.Resolve("BG36_MidGameEffect_000t10");
Check(echoes?.Mechanics.Count == 0 && echoes.ReferencedTags.Contains("BATTLECRY"), "references are not granted keyword evidence");
Check(CardDefinitionCatalog.Resolve("unknown") is null && CardDefinitionCatalog.Resolve(null) is null, "unknown effects remain unknown");
Check(CardDefinitionCatalog.ResolveMechanics("unknown").Count == 0, "unknown mechanics not guessed");
Check(CardDefinitionCatalog.ResolveText("BG36_Button_DarkGift")?.Contains("#ALT") == true, "dynamic placeholders are not guessed");
Check(CardDefinitionCatalog.Resolve(" BG36_MidGameEffect_000t13 ")?.Name == talons?.Name, "trim ID");
Console.WriteLine($"{checks} card definition checks passed.");
