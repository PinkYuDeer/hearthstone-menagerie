using System.Text.Json;
using Zoo.Desktop;

internal static class OverlayOrbPresentationChecks
{
    public static void Run(Action<bool, string> check)
    {
        var now = DateTimeOffset.Parse("2026-10-22T04:00:00Z");
        JsonElement Status(string connection = "in_game", string? account = "account-1", string room = "room-1", bool binding = true, bool privacy = true) =>
            JsonSerializer.SerializeToElement(new { accountId = account, roomId = room, privacyAccepted = privacy, connectionState = connection,
                taskBindingReady = binding, gameActive = true, gameSessionId = "game-1", gameRound = 7, gamePhase = "combat" });
        JsonElement Context(string account = "account-1", string room = "room-1", string player = "player-1", string phase = "playing",
            string lifecycle = "playing", string mode = "active", string state = "available", object[]? received = null) =>
            JsonSerializer.SerializeToElement(new { accountId = account, roomId = room, playerId = player, phase, lifecycleState = lifecycle,
                animalId = 9, animalName = "兔子", skillMode = mode, skillState = state, skillStateText = "服务器技能状态", receivedNotifications = received ?? [] });
        JsonElement Task(string id = "activation", string action = "legacy.request-skill", string? state = "open", string room = "room-1",
            string? account = null, string? player = null, string? deadline = null, object? window = null, int schema = 1, string widget = "info", int revision = 1) =>
            JsonSerializer.SerializeToElement(new { taskId = id, roomId = room, accountId = account, playerId = player, actionKey = action,
                status = state, taskSchemaVersion = schema, actionRevision = revision, deadline, receiptWindow = window,
                title = "发动技能", description = "服务器任务说明", fields = new[] { new { key = "instruction", widget, text = "下一回合请升级酒馆。" } } });
        OverlayOrbView Read(JsonElement[] tasks, JsonElement? status = null, JsonElement? context = null) =>
            OverlayOrbPresentation.Read(status ?? Status(), context ?? Context(), tasks, now);
        var activation = Task();
        var ack = Task(id: "ack", action: "legacy.acknowledge-skill");

        check(Read([]).Mode == OverlayOrbMode.Idle && Read([]).PendingCount == 0,
            "an empty current task feed leaves the orb blue even when context says available");
        check(Read([activation]).Mode == OverlayOrbMode.Ready && Read([activation]).PendingCount == 0,
            "an explicit current activation task makes the orb gold");
        check(Read([Task(action: "legacy.activate-skill")]).Mode == OverlayOrbMode.Ready,
            "both existing activation action keys can make the orb gold");
        check(Read([activation, ack]).Mode == OverlayOrbMode.Attention && Read([activation, ack]).PendingCount == 1,
            "a required skill acknowledgement takes priority over an available own skill");
        check(Read([ack, Task(id: "ack-2", action: "legacy.acknowledge-skill")]).PendingCount == 2,
            "the orb counts current skill acknowledgements");
        check(Read([ack]).Detail.Contains("下一回合请升级酒馆"),
            "hover details use the server instruction rather than a generic notification title");
        check(Read([Task(action: "future.action"), Task(id: "form", action: "legacy.report-result")]).Mode == OverlayOrbMode.Idle,
            "unknown and non-skill actions cannot light the orb even when their titles say activate skill");

        foreach (var state in new[] { "effective", "accepted", "processing", "sending", "unknown", "rejected", "closed", "expired", "" })
            check(Read([Task(state: state), Task(id: "ack", action: "legacy.acknowledge-skill", state: state)]).Mode == OverlayOrbMode.Idle,
                "non-open task or local receipt state cannot light the orb: " + state);
        check(Read([Task(state: null)]).Mode == OverlayOrbMode.Idle && Read([Task(revision: 0)]).Mode == OverlayOrbMode.Idle
            && Read([Task(id: "")]).Mode == OverlayOrbMode.Idle,
            "missing explicit open status, task identity or actionable revision never implies readiness");
        check(Read([Task(deadline: now.AddSeconds(-1).ToString("O")), Task(id: "ack", action: "legacy.acknowledge-skill", deadline: now.ToString("O"))]).Mode == OverlayOrbMode.Idle,
            "expired and exactly-at-deadline tasks do not light the orb");
        check(Read([Task(deadline: now.AddSeconds(1).ToString("O"))]).Mode == OverlayOrbMode.Ready
            && Read([Task(deadline: "not-a-date")]).Mode == OverlayOrbMode.Idle,
            "a future deadline remains valid while an unreadable deadline fails closed");
        foreach (var state in new[] { "upcoming", "expired", "closed", "unknown", "" })
            check(Read([Task(window: new { state, receiptRequired = true }),
                Task(id: "ack", action: "legacy.acknowledge-skill", window: new { state, receiptRequired = true })]).Mode == OverlayOrbMode.Idle,
                "the orb respects the server receipt window verdict: " + state);
        check(Read([Task(window: new { state = "active", receiptRequired = false })]).Mode == OverlayOrbMode.Idle
            && Read([Task(window: new { state = "active", receiptRequired = true, gameRound = 4, lastRound = 5 })]).Mode == OverlayOrbMode.Ready,
            "receiptRequired blocks closed windows and server active wins over the unrelated local round");

        foreach (var task in new[] { Task(room: "old-room"), Task(account: "other-account"), Task(player: "other-player"), Task(room: "") })
            check(Read([task]).Mode == OverlayOrbMode.Idle, "task identity must match the confirmed room, account and player");
        foreach (var context in new[] { Context(account: "other-account"), Context(room: "old-room"), Context(player: ""), default(JsonElement) })
            check(Read([activation, ack], context: context).Mode == OverlayOrbMode.Idle,
                "an absent or mismatched current room context cannot light the orb");
        foreach (var connection in new[] { "offline", "connecting", "waiting_room", "ambiguous_room", "paused", "authorization_required", "login_required", "consent_required", "future_state" })
        {
            var view = Read([activation, ack], status: Status(connection: connection));
            check(view.Mode == OverlayOrbMode.Idle && view.Detail.Length > 0 && view.PendingCount == 0,
                "disconnected, unbound or unauthorized status stays blue with a clear detail: " + connection);
        }
        check(Read([activation, ack], status: Status(binding: false)).Mode == OverlayOrbMode.Idle
            && Read([activation, ack], status: Status(account: null)).Mode == OverlayOrbMode.Idle
            && Read([activation, ack], status: Status(privacy: false)).Mode == OverlayOrbMode.Idle
            && Read([activation, ack], status: default(JsonElement)).Mode == OverlayOrbMode.Idle,
            "rebinding, missing login, missing consent and missing status suppress stale colors");
        check(Read([activation], status: Status(connection: "waiting_game"), context: Context(phase: "pregame", lifecycle: "pregame")).Mode == OverlayOrbMode.Ready,
            "a server pregame activation is available without requiring a locally active game");

        foreach (var mode in new[] { "passive", "automatic", "", "future_mode" })
            check(Read([activation], context: Context(mode: mode)).Mode == OverlayOrbMode.Idle,
                "a stale activation does not override the server's non-active mode: " + mode);
        foreach (var state in new[] { "pending", "used", "unavailable", "unassigned", "", "future_state" })
            check(Read([activation], context: Context(state: state)).Mode == OverlayOrbMode.Idle,
                "a stale activation does not override the server's unavailable skill state: " + state);
        foreach (var lifecycle in new[] { "postgame", "settlement", "finished", "eliminated_needs_info", "waiting_players" })
        {
            var view = Read([activation], context: Context(lifecycle: lifecycle));
            check(view.Mode == OverlayOrbMode.Idle && !view.Detail.Contains("兔子") && !view.Detail.Contains("服务器技能状态"),
                "the room lifecycle replaces the old animal and activation hint: " + lifecycle);
        }
        check(Read([activation], context: Context(phase: "postgame")).Mode == OverlayOrbMode.Idle,
            "authoritative postgame phase clears the skill even if lifecycle still says playing");
        check(Read([activation, ack], context: Context(phase: "postgame", lifecycle: "postgame")).Mode == OverlayOrbMode.Attention,
            "an explicitly open postgame acknowledgement can still be confirmed without reviving the old skill");

        foreach (var task in new[] { Task(schema: 2), Task(widget: "web-only") })
            check(Read([task]).Mode == OverlayOrbMode.Ready && Read([task]).Detail.Contains("网页"),
                "a valid activation with an unsupported form keeps its website fallback and ready reminder");
        var webAck = Task(id: "ack", action: "legacy.acknowledge-skill", widget: "future-widget");
        check(Read([webAck]).Mode == OverlayOrbMode.Attention && Read([webAck]).Detail.Contains("网页"),
            "a required acknowledgement using a future form remains visible through the website fallback");

        var completedAck = Task(id: "ack", action: "legacy.acknowledge-skill", state: "effective");
        check(Read([ack], context: Context(received: [completedAck])).Mode == OverlayOrbMode.Idle,
            "the server's received notification history clears an old open copy of that same task");
        check(Read([ack, ack]).PendingCount == 1 && Read([ack, completedAck]).Mode == OverlayOrbMode.Idle,
            "duplicate tasks count once and a later completed copy clears an older open copy");
        check(Read([activation, ack], context: Context(received: [completedAck])).Mode == OverlayOrbMode.Ready,
            "after confirmation the orb returns to gold only if the own activation is still available");
        check(Read([ack], context: Context(received: [Task(id: "ack", action: "legacy.acknowledge-skill", state: "effective", room: "other-room")])).Mode == OverlayOrbMode.Attention,
            "foreign-room receipt history cannot suppress a current acknowledgement");
        check(OverlayOrbPresentation.Filter(Status(), Context(), [activation, ack, Task(id: "closed", state: "effective")], now).Length == 2,
            "the shared filter keeps only scoped open tasks for the details surface");
        check(!OverlayOrbPresentation.IsOpen(default, now), "a missing task cannot become actionable");
    }
}
