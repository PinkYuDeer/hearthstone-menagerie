using Zoo.Agent;
using Zoo.Collector.Core;

internal static class SelectionPreviewPlanChecks
{
    public static Task CategoryAndPhaseBoundaries()
    {
        var plan = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "formal",
            selectionCategories = new[] { "hero_selection", "trinket", "dark_gift_discover" } }));
        CollectorEvent Choice(string category, string phase, int round, string kind = "selection_snapshot") =>
            new("selection", 1, kind, "session", round, phase, DateTimeOffset.UtcNow, null, "power", 1, false,
                new SelectionFrame(1, category, "GENERAL", 1, null, null, [], [], 1, 1, "disclosed_candidates", "fixture"));
        foreach (string kind in new[] { "selection_snapshot", "selection_picked" })
        {
            Require(plan.Allows(Choice("hero_selection", "hero_selection", 0, kind)), "Disclosed hero choices were not requested before round one.");
            foreach (string category in new[] { "trinket", "dark_gift_discover" })
                Require(plan.Allows(Choice(category, "recruit", 6, kind)), "Recruit choice preview was not requested: " + category);
        }
        foreach (var value in new[] { Choice("discover", "recruit", 6), Choice("hero_selection", "combat", 1),
            Choice("hero_selection", "hero_selection", 1), Choice("trinket", "combat", 6), Choice("trinket", "recruit", 0),
            Choice("trinket", "recruit", 101), Choice("trinket", "recruit", 1, "shop_snapshot") })
            Require(!plan.Allows(value), "Preview request admitted unrelated or incorrectly timed private data.");
        var unknown = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "formal",
            selectionCategories = new[] { "discover", "future" } }));
        Require(!unknown.Allows(Choice("discover", "recruit", 6)) && !unknown.Allows(Choice("trinket", "recruit", 6)),
            "Unknown categories broadened collection.");
        var old = SemanticCapturePlan.Parse(AgentJson.Element(new { schemaVersion = 1, mode = "formal" }));
        Require(!old.Allows(Choice("hero_selection", "hero_selection", 0)), "Absent preview request silently enabled collection.");
        return Task.CompletedTask;
    }

    public static Task HeroLockTransport()
    {
        var card = new EntitySnapshot(101, "Candidate", "BG_TEST", 1, null, "HAND", 1, "HERO", null, 30, 30,
            10, null, new Dictionary<string, string> { ["BACON_LOCKED_MULLIGAN_HERO"] = "1" }, HeroSelectionLocked: true);
        var frame = new SelectionFrame(1, "hero_selection", "MULLIGAN", 1, "Player", null,
            [card, card with { EntityId = 102, HeroSelectionLocked = false }, card with { EntityId = 103, HeroSelectionLocked = null }],
            [card with { EntityId = 102, HeroSelectionLocked = false }], 1, 1, "disclosed_candidates", "fixture");
        foreach (var kind in new[] { "selection_snapshot", "selection_picked" })
        {
            var original = new CollectorEvent(kind, 1, kind, "game", 0, "hero_selection", DateTimeOffset.UtcNow, null, "power", 1, false, frame);
            var compact = SemanticCapturePlan.Compact(original);
            var payload = AgentJson.Element(compact.Data);
            var candidates = payload.GetProperty("candidates");
            Require(candidates[0].GetProperty("heroSelectionLocked").GetBoolean()
                && !candidates[1].GetProperty("heroSelectionLocked").GetBoolean()
                && !candidates[2].TryGetProperty("heroSelectionLocked", out _), "Compaction lost the true/false/unknown hero lock contract.");
            Require(!payload.GetProperty("selected")[0].GetProperty("heroSelectionLocked").GetBoolean(), "Confirmed hero lock state was lost.");
            Require(!candidates[0].GetProperty("tags").EnumerateObject().Any(), "Raw locking tags were uploaded instead of the bounded boolean.");
            Require(payload.GetRawText() == AgentJson.Element(SemanticCapturePlan.Compact(compact).Data).GetRawText(), "Repeated compaction changed hero locks.");
        }
        return Task.CompletedTask;
    }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
}
