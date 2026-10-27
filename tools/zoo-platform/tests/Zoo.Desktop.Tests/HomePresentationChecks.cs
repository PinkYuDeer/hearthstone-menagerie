using System.Text.Json;
using Zoo.Desktop;

internal static class HomePresentationChecks
{
    public static void Run(Action<bool, string> check)
    {
        JsonElement Status(string connection = "waiting_game", bool active = false, string? session = null,
            int round = 0, string phase = "waiting", string? account = "account-1", bool privacy = true,
            string room = "room-1") => JsonSerializer.SerializeToElement(new
        {
            accountId = account, privacyAccepted = privacy, connectionState = connection,
            roomId = room, gameActive = active, gameSessionId = session, gameRound = round, gamePhase = phase
        });
        JsonElement Summary(string session = "game-1", string room = "room-1", string? animal = "猫头鹰",
            string[]? aliases = null) => JsonSerializer.SerializeToElement(new
        {
            gameSessionId = session, roomId = room, animalName = animal, gameSessionAliases = aliases ?? []
        });
        JsonElement Task(string id, string? key, string title = "房间任务", int schema = 1) => JsonSerializer.SerializeToElement(new
        {
            taskId = id, actionKey = key, title, taskSchemaVersion = schema,
            fields = new[] { new { widget = "info", key = "instruction", text = "服务端任务" } }
        });

        check(HomePresentation.Page(false, Status()) == "loading"
            && HomePresentation.Page(true, default) == "loading"
            && HomePresentation.Page(true, JsonSerializer.SerializeToElement(new { })) == "loading",
            "home waits for an authorization result instead of briefly showing the login form");
        check(HomePresentation.Page(true, Status(connection: "offline")) == "home",
            "an authenticated offline account retains its workspace");
        check(HomePresentation.Page(true, Status(account: null, connection: "login_required")) == "login"
            && HomePresentation.Page(true, Status(privacy: false, connection: "consent_required")) == "login"
            && HomePresentation.Page(true, Status(connection: "authorization_required")) == "login",
            "missing identity, missing consent and expired authorization return to login");

        foreach (var state in new[] { "waiting_room", "ambiguous_room", "waiting_game", "reading_current_game", "in_game" })
            check(HomePresentation.Connection(Status(connection: state)) == "已连接",
                "website connection remains distinct from game readiness in " + state);
        var disconnected = new[] { "connecting", "consent_required", "login_required", "authorization_required", "paused", "offline", "future_state" }
            .Select(state => HomePresentation.Connection(Status(connection: state))).ToArray();
        check(disconnected.Distinct().Count() == disconnected.Length && !disconnected.Contains("已连接"),
            "pending connection, login, pause, failure and unknown states remain explicit");

        var live = Status(connection: "in_game", active: true, session: "game-1", round: 4, phase: "combat");
        check(HomePresentation.Stage(live) == "第 4 回合 · 战斗阶段"
            && HomePresentation.Phase(live) == "战斗阶段",
            "home uses the observed Agent round and phase");
        check(HomePresentation.Stage(Status(connection: "in_game", active: true, session: "game-1", phase: "hero_selection")) == "选择英雄"
            && MatchPresentation.Phase("hero_selection") == "选择英雄",
            "an observed round zero is hero selection before recruitment");
        check(HomePresentation.Stage(Status(connection: "waiting_game", round: 4, phase: "combat")) == "等待开局"
            && HomePresentation.Stage(Status(connection: "in_game", active: true, round: 4, phase: "combat")) == "等待开局",
            "stale rounds and a missing game session cannot imply a current game");
        check(HomePresentation.Stage(Status(active: true, session: "game-1", phase: "future_phase")) == "状态更新中"
            && HomePresentation.Stage(Status(session: "game-1", phase: "complete", round: 4)) == "本局结束",
            "unknown phases do not invent progress and completed games do not retain a current round");
        check(HomePresentation.Phase(Status(phase: "recruitment")) == "招募阶段"
            && HomePresentation.Phase(Status(connection: "offline", phase: "combat")) == "战斗阶段",
            "phase translation does not infer a game phase from website connectivity");

        check(HomePresentation.Animal(live, Summary()) == "猫头鹰",
            "home shows the server animal only for its observed current game");
        check(HomePresentation.Animal(live, Summary(session: "old-game")) == "等待确认"
            && HomePresentation.Animal(live, Summary(room: "old-room")) == "等待确认"
            && HomePresentation.Animal(live, Summary(animal: "  ")) == "等待确认"
            && HomePresentation.Animal(live, default) == "等待确认",
            "missing, stale and cross-room animal summaries stay unknown");
        check(HomePresentation.Animal(live, Summary(session: "original-game", aliases: ["game-1"])) == "猫头鹰",
            "a server-verified reconnect alias retains the current animal");
        check(HomePresentation.Animal(Status(session: "game-1", phase: "complete"), Summary()) == "等待确认"
            && HomePresentation.Animal(Status(connection: "authorization_required", active: true, session: "game-1"), Summary()) == "等待确认",
            "completed games and expired authorization cannot retain an animal in the current home slot");

        var tasks = new[]
        {
            Task("ack", "legacy.acknowledge-skill"),
            Task("unknown", "future.action", title: "发动技能"),
            Task("missing", null),
            Task("request", "legacy.request-skill"),
            Task("activate", "legacy.activate-skill", schema: 2)
        };
        var confirmations = HomePresentation.ConfirmationTasks(tasks);
        var activations = HomePresentation.ActivationTasks(tasks);
        check(confirmations.Select(task => task.Text("taskId")).SequenceEqual(new[] { "ack", "unknown", "missing" })
            && activations.Select(task => task.Text("taskId")).SequenceEqual(new[] { "request", "activate" }),
            "task partition uses only explicit action keys and preserves every unknown task");
        check(!TaskPresentation.CanRender(activations[1])
            && HomePresentation.ActivationTasks([tasks[0], tasks[1], tasks[2]]).Length == 0,
            "activation placement preserves whole-form web fallback and never treats a notification title as activation");
        check(HomePresentation.ConfirmationTasks([]).Length == 0 && HomePresentation.ActivationTasks([]).Length == 0,
            "empty server tasks create no local operations");
        JsonElement Context(string account = "account-1", string room = "room-1", string phase = "playing", object? animalId = null) =>
            JsonSerializer.SerializeToElement(new { accountId = account, roomId = room, playerId = "player-1", phase, animalId = animalId ?? 23, animalName = "猫头鹰" });
        check(HomePresentation.ContextAnimal(Status(), Context()) == "猫头鹰",
            "current room assignment can show an animal before Hearthstone starts");
        var keyedContext = JsonSerializer.SerializeToElement(new { accountId = "account-1", roomId = "room-1",
            playerId = "player-1", phase = "playing", animalKey = "owl", animalName = "猫头鹰" });
        check(HomePresentation.ContextAnimal(Status(), keyedContext) == "猫头鹰"
            && HomePresentation.Animal(Status(), default, keyedContext) == "猫头鹰",
            "ingest-v2 website animalKey assignment displays before local game evidence without numeric animal IDs");
        check(HomePresentation.ContextAnimal(Status(room: "other-room"), keyedContext) == ""
            && HomePresentation.ContextAnimal(Status(account: "other-account"), keyedContext) == "",
            "ingest-v2 stable animal assignment remains scoped to the authenticated account and room");
        foreach (var state in new[] { "waiting_room", "ambiguous_room", "connecting" })
        {
            var recovering = JsonSerializer.SerializeToElement(new { accountId = "account-1", privacyAccepted = true,
                connectionState = state, roomId = "room-1", taskBindingReady = false });
            check(ConnectionPresentation.CanEnterWorkspace(recovering) && !ConnectionPresentation.CanQueryTasks(recovering)
                && !ConnectionPresentation.HasTaskBinding(recovering) && !HomePresentation.MatchesContext(recovering, Context()),
                "membership recovery keeps the account workspace but revokes stale task and animal context in " + state);
        }
        check(ConnectionPresentation.CanQueryTasks(Status()) && ConnectionPresentation.CanQueryTasks(live)
            && !ConnectionPresentation.CanQueryTasks(Status(connection: "offline")),
            "older confirmed room snapshots remain compatible while disconnected task actions stay paused");
        var feedback = new TaskFeedStatus();
        const string membershipFailure = "任务暂时无法更新。active_player_membership_required";
        feedback.Record(membershipFailure);
        check(feedback.Recover(membershipFailure) && !feedback.Recover(membershipFailure),
            "a successful feed recovery clears its own membership footer once");
        feedback.Record(membershipFailure); feedback.Forget();
        check(!feedback.Recover("日志目录已保存。"), "task feed recovery preserves newer user operation feedback");
        feedback.Record(membershipFailure);
        check(!feedback.Recover("设备授权已撤销。device_revoked"), "task feed recovery cannot clear a different real authorization rejection");
        check(HomePresentation.ContextAnimal(Status(), Context(account: "other")) == ""
            && HomePresentation.ContextAnimal(Status(), Context(room: "old-room")) == ""
            && HomePresentation.ContextAnimal(Status(), Context(phase: "finished")) == ""
            && HomePresentation.ContextAnimal(Status(), Context(animalId: 0)) == "",
            "room animal context cannot cross account, room, finished tournament or invalid identity boundaries");
        check(HomePresentation.Animal(live, Summary(), Context(phase: "finished")) == "等待确认",
            "authoritative cleared animal cannot fall back to an earlier live-test summary");
        var skill = JsonSerializer.SerializeToElement(new { accountId = "account-1", roomId = "room-1", playerId = "player-1", skillDescription = "服务器技能说明", skillStateText = "服务器判定时机", skillMode = "active" });
        check(HomePresentation.SkillDescription(Status(), skill) == "服务器技能说明" && HomePresentation.SkillStatus(Status(), skill) == "服务器判定时机",
            "skill rules and availability labels come from the current server context");
        check(HomePresentation.SkillDescription(Status(room: "another-room"), skill) == "", "skill descriptions do not cross room scope");
        var owlUsed = JsonSerializer.SerializeToElement(new { accountId = "account-1", roomId = "room-1", playerId = "player-1", skillMode = "active", skillState = "used", skillStages = new[] { "pre" }, skillStateText = "赛前技能 · 已发动" });
        check(HomePresentation.SkillStatus(Status(), owlUsed) == "赛前技能 · 已发动" && HomePresentation.SkillHint(Status(), owlUsed) == "",
            "a completed pre-game skill keeps its server label without inventing a later timing prompt");
        check(HomePresentation.SkillHint(Status(room: "another-room"), owlUsed).Contains("连接确认"),
            "stale skill context cannot show a final-use hint in another room");
    }
}
