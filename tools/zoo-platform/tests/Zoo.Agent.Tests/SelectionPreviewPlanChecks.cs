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
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
}
