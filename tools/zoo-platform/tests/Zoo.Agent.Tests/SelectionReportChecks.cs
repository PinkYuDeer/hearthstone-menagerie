using Zoo.Agent;
using Zoo.Collector.Core;

internal static class SelectionReportChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }

    // The website's live choice data (status heartbeat) keeps a chosen quest
    // and its latest progress for the whole game, however many later choices.
    public static Task ChosenQuestStaysWithLatestProgress()
    {
        using var fixture = new Fixture();
        using var store = new SpoolStore(fixture.Options);
        long sequence = 0;
        CollectorEvent Choice(string kind, int round, object data) => new($"choice-{++sequence}", sequence, kind, "session",
            round, "recruit", DateTimeOffset.UtcNow, null, "fixture", sequence, false, data);
        object Quest(int progress) => new { cardId = "BG24_Quest_314", entityId = 315, quest = new { progress, total = 45 } };
        store.CommitSemantic(null, null, [], [Choice("selection_snapshot", 1, new { category = "quest", choiceId = 2, playerId = 1,
            candidates = new[] { Quest(0) } })]);
        for (int progress = 0; progress <= 3; progress++)
            store.CommitSemantic(null, null, [], [Choice("selection_picked", 1 + progress, new { category = "quest", choiceId = 2, playerId = 1,
                candidates = new[] { Quest(0) }, selected = new[] { Quest(progress) } })]);
        for (int choice = 3; choice < 30; choice++)
            store.CommitSemantic(null, null, [], [Choice("selection_snapshot", 5, new { category = "discover", choiceId = choice, playerId = 1,
                candidates = new[] { new { cardId = "BGS_004", entityId = 400 + choice } } })]);
        var report = store.CurrentSelections();
        var quests = report.Where(value => value.GetProperty("data").GetProperty("category").GetString() == "quest").ToArray();
        Require(report.Count == 16, $"The choice report kept {report.Count} events.");
        Require(quests.Length == 2 && quests[0].GetProperty("kind").GetString() == "selection_snapshot"
            && quests[1].GetProperty("data").GetProperty("selected")[0].GetProperty("quest").GetProperty("progress").GetInt32() == 3,
            "The quest offer and only its latest progress must stay in the choice report.");
        return Task.CompletedTask;
    }
}
