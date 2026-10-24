using System.Text.Json;
using Avalonia.Controls;
using Avalonia.LogicalTree;
using Zoo.Desktop;

internal static class RoomLifecycleChecks
{
    public static void Run(Action<bool, string> check)
    {
        JsonElement Status(string account = "preview-account", string room = "preview-room", string connection = "in_game") =>
            JsonSerializer.SerializeToElement(new { accountId = account, roomId = room, privacyAccepted = true,
                connectionState = connection, gameActive = true, gameSessionId = "stale-local-game", gamePhase = "combat", gameRound = 10 });
        var live = Status();
        foreach (var scene in new[] { "eliminated-needs-info", "waiting-players", "postgame", "settlement", "finished" })
        {
            var context = RoomLifecyclePreview.Context(scene);
            var view = RoomLifecyclePresentation.Read(live, context)!;
            check(view is not null && view.Standings.Length == 8 && view.Standings.Single(row => row.IsOwn).Total == 22m,
                scene + " retains server ranking, fractional scores and the matching own row");
            check(view!.OwnPlacement == 6 && view.Standings.Single(row => row.IsOwn).Rank == 3 && view.Hint.Contains("第 6 名"),
                scene + " distinguishes own game placement from cumulative room rank");
            check(RoomLifecyclePresentation.Read(Status(account: "other"), context) is null &&
                RoomLifecyclePresentation.Read(Status(room: "other"), context) is null &&
                RoomLifecyclePresentation.Read(Status(connection: "authorization_required"), context) is null,
                scene + " cannot expose another account, room or expired session standings");
            check(RoomLifecyclePresentation.Read(Status(account: ""), context) is null && RoomLifecyclePresentation.Read(live, default) is null,
                scene + " clears lifecycle after logout or a missing context response");
            var final = scene is "postgame" or "settlement" or "finished";
            check(RoomLifecyclePresentation.ClearsAnimal(context) == final &&
                (HomePresentation.ContextAnimal(live, context) == "") == final,
                scene + " follows room authority even when local combat and old animal fields remain");
            if (final)
            {
                var summary = JsonSerializer.SerializeToElement(new { roomId = "preview-room", gameSessionId = "stale-local-game", animalName = "旧动物" });
                check(HomePresentation.Animal(live, summary, context) == "等待确认" && HomePresentation.SkillDescription(live, context) == "",
                    scene + " cannot revive an old animal or skill through a local match summary");
            }
        }
        var needs = RoomLifecyclePresentation.Read(live, RoomLifecyclePreview.Context("eliminated-needs-info"))!;
        var waiting = RoomLifecyclePresentation.Read(live, RoomLifecyclePreview.Context("waiting-players"))!;
        check(needs.NeedsInformation && needs.PendingInformationCount == 2 && needs.Hint.Contains("2 项") && needs.Stage.Contains("待补资料"),
            "elimination exposes the exact own supplement count and a concrete next step");
        check(!waiting.NeedsInformation && waiting.PendingInformationCount == 0 && waiting.Stage == "等待其他玩家" && !waiting.Hint.Contains("资料已补齐"),
            "waiting follows the server state without inventing information completion evidence");
        foreach (var countJson in new[] { "null", "-1", "2.5", "\"4\"" })
        {
            var context = JsonSerializer.Deserialize<JsonElement>("""{"accountId":"preview-account","roomId":"preview-room","playerId":"preview-player","lifecycleState":"eliminated_needs_info","pendingOwnInformationCount":COUNT}""".Replace("COUNT", countJson));
            var view = RoomLifecyclePresentation.Read(live, context)!;
            check(view.PendingInformationCount is null && !view.Hint.Contains("项"), "invalid pending count " + countJson + " never becomes a fabricated number");
        }
        var noCounts = JsonSerializer.Deserialize<JsonElement>("""{"accountId":"preview-account","roomId":"preview-room","playerId":"preview-player","lifecycleState":"eliminated_needs_info"}""");
        check(RoomLifecyclePresentation.Read(live, noCounts) is { PendingInformationCount: null, OwnPlacement: null, NeedsInformation: true },
            "missing pending count and placement stay unknown while the server can still request supplements");
        var nextRound = JsonSerializer.SerializeToElement(new { accountId = "preview-account", roomId = "preview-room", playerId = "preview-player",
            roundNumber = 3, phase = "playing", lifecycleState = "playing", standings = RoomLifecyclePreview.Context("settlement").GetProperty("standings") });
        check(RoomLifecyclePresentation.Read(live, nextRound) is null,
            "new playing round hides old settlement standings even if a snapshot still includes cumulative rows");
        check(RoomLifecyclePresentation.Score(29.5m) == "29.5" && RoomLifecyclePresentation.Score(1.125m) == "1.125" && RoomLifecyclePresentation.Score(null) == "—" && RoomLifecyclePresentation.Score(0) == "0",
            "score formatting preserves fractional, zero and unknown values distinctly");
        foreach (var phase in new[] { "postgame", "settlement", "finished" })
        {
            var stale = JsonSerializer.SerializeToElement(new { accountId = "preview-account", roomId = "preview-room", playerId = "preview-player",
                phase, lifecycleState = "playing", animalId = 9, animalName = "兔子" });
            check(HomePresentation.ContextAnimal(live, stale) == "" && RoomLifecyclePresentation.Read(live, stale)?.State == phase,
                phase + " clears animals and stage even if lifecycleState is stale");
        }
        var legacy = JsonSerializer.SerializeToElement(new { accountId = "preview-account", roomId = "preview-room", playerId = "preview-player", phase = "settlement" });
        check(RoomLifecyclePresentation.Read(live, legacy)?.State == "settlement", "room phase remains a valid settlement fallback during contract rollout");
        var partial = JsonSerializer.Deserialize<JsonElement>("""{"accountId":"preview-account","roomId":"preview-room","playerId":"preview-player","lifecycleState":"settlement","standingsProvisional":true,"standings":[{"playerId":"preview-player","name":"我","rank":2,"total":0},{"playerId":"other","name":"别人","rank":3,"total":null},{"name":"无归属"}]}""");
        var partialView = RoomLifecyclePresentation.Read(live, partial)!;
        check(partialView.Provisional && partialView.Standings.Length == 2 && partialView.Standings[0].RoundScore is null && partialView.Standings[1].Total is null,
            "partial provisional standings do not invent missing scores or include unscoped rows");

        // Constructing the production control needs no window, UI automation or live Agent.
        var panel = new RoomStandingsPanel();
        var settlement = RoomLifecyclePreview.Context("settlement");
        panel.Render(live, settlement);
        check(panel.IsVisible && panel.GetLogicalDescendants().OfType<TextBlock>().Any(label => label.Text == "小鹿#5210 · 我"),
            "shared production standings renders the own player without a desktop window");
        var original = panel.Child;
        panel.Render(live, settlement);
        check(ReferenceEquals(panel.Child, original), "unchanged standing snapshots reuse their existing controls");
        foreach (var (status, context, boundary) in new[]
        {
            (live, default(JsonElement), "missing context"), (Status(account: "other"), settlement, "account change"),
            (Status(room: "other"), settlement, "room change"), (Status(account: ""), settlement, "logout"),
            (live, nextRound, "new round")
        })
        {
            panel.Render(live, settlement);
            panel.Render(status, context);
            check(!panel.IsVisible && panel.Child is null, "shared standings clears child controls after " + boundary);
        }
        panel.Render(live, partial);
        check(panel.GetLogicalDescendants().OfType<TextBlock>().Any(label => label.Text == "暂定 · 同步中") &&
            panel.GetLogicalDescendants().OfType<TextBlock>().Any(label => label.Text == "—"),
            "shared standings distinguishes provisional results and unknown score values");
    }
}
