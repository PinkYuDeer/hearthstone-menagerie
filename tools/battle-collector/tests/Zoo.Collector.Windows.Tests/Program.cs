using System.Text;
using System.Text.Json;
using Zoo.Collector.Core;
using Zoo.Collector.Windows;

var root = Path.Combine(Environment.CurrentDirectory, "artifacts", "monitor-tests", Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(root);
var passed = 0;
try
{
    TestPartialUtf8AndResume();
    TestTruncateReplaceAndDelete();
    TestBudgetAcrossFiles();
    TestLatestSessionOnly();
    CurrentGameBootChecks.Run(root, Assert);
    TestIdentityLibraryDiscovery();
    TestMissingLogDirectory();
    TestRecordedNames();
    TestCombatPresentation();
    TestSparseCombatPresentation();
    TestHeroCombatPresentation();
    TestDarkGiftAssociations();
    TestPowerConfigEnable();
    LogObservationDisplayChecks.Run(Assert);
    BattlestreamDisplayChecks.Run(Assert);
    MetadataReadScheduleChecks.Run(Assert);
    Console.WriteLine($"PASS: {passed} Windows monitor assertions; no live game or settings accessed.");
}
finally { Directory.Delete(root, true); }

void Assert(bool condition, string message)
{
    if (!condition) throw new InvalidOperationException(message);
    passed++;
}
void TestPowerConfigEnable()
{
    var configDir = Path.Combine(root, "config"); Directory.CreateDirectory(configDir);
    var config = Path.Combine(configDir, "log.config");
    var original = "[Power]\r\nLogLevel=1\r\nFilePrinting=True\r\nVerbose=True\r\n[Other]\r\nVerbose=False\r\n";
    File.WriteAllText(config, original); var stamp = DateTime.UtcNow.AddDays(-2); File.SetLastWriteTimeUtc(config, stamp);
    var result = WindowsLogPlatform.EnablePowerLog(config, true);
    Assert(File.ReadAllText(config) == original && File.GetLastWriteTimeUtc(config) == stamp, "Already enabled config must not be rewritten.");
    Assert(Directory.GetFiles(configDir).Length == 1 && result.Contains("未修改"), "No-op must not create backups or report a new restart requirement.");
    File.WriteAllText(config, "[Power]\r\nLogLevel=1\r\nFilePrinting=True\r\nFilePrinting=False\r\nVerbose=True\r\n[Other]\r\nCustom=keep\r\n");
    result = WindowsLogPlatform.EnablePowerLog(config, true);
    Assert(result.Contains("本局结束后重启一次") && File.ReadAllText(config).Contains("Custom=keep"), "Real change during a running game requires a restart and preserves unrelated settings.");
    Assert(!File.ReadAllText(config).Contains("FilePrinting=False") && Directory.GetFiles(configDir, "*.backup-*").Length == 1, "Later disabled duplicate must be corrected and backed up once.");
    var fresh = Path.Combine(configDir, "fresh", "log.config"); result = WindowsLogPlatform.EnablePowerLog(fresh, false);
    Assert(result.Contains("下次正常启动") && !result.Contains("重启"), "Preparing config before launch must not ask for a redundant restart.");
    var repeated = WindowsLogPlatform.EnablePowerLog(fresh, false);
    Assert(repeated.Contains("未修改") && Directory.GetFiles(Path.GetDirectoryName(fresh)!).Length == 1, "Repeated enable is idempotent.");
}

void TestCombatPresentation()
{
    EntitySnapshot Card(int id, int side, int hp, int damage, string zone = "PLAY") => new(id, "同名随从", "BGS_004", side,
        null, zone, 1, "MINION", 3, hp, hp + damage, null, null,
        new Dictionary<string, string> { ["HEALTH"] = (hp + damage).ToString(), ["DAMAGE"] = damage.ToString(), ["ZONE"] = zone });
    var own = Card(10, 1, 8, 2); var enemy = Card(20, 2, 6, 1);
    var before = new BattleSnapshot(1, "combat", 1, 2, [own], [enemy], [], "test");
    var hurt = own with { Health = 5, Tags = new Dictionary<string,string>(own.Tags) { ["DAMAGE"] = "5" } };
    var dead = enemy with { Health = 0, Zone = "GRAVEYARD" };
    var spawn = Card(21, 2, 1, 0);
    var after = before with { FriendlyBoard = [hurt], OpponentBoard = [spawn] };
    var trace = new CombatTrace("attack", 10, 20, own.CardId, own.Name, enemy.CardId, enemy.Name, before, after, [], "test",
        [new(10, "damage", own, hurt, 20, "test", [new("start", "ATTACK", 1, 10,20)], "attack"),
         new(11,"death",enemy,dead,null,"combat_graveyard",[],"deaths"),
         new(12,"reborn",null,spawn,20,"has_been_reborn_tag",[],"reborn")]);
    var lines = CombatTracePresenter.Describe(trace);
    Assert(lines[0].Kind == "攻击碰撞" && lines[0].Description.Contains("对手") && lines[0].Name.Contains("己方"), "Collision must identify both sides.");
    Assert(lines.Single(line => line.Kind == "掉血").Description.Contains("本次掉血 3") && lines.Single(line => line.Kind == "掉血").Description.Contains("8 → 5"), "Damage must be incremental, not cumulative.");
    Assert(lines.Any(line => line.Kind == "死亡" && line.Side == "对手") && lines.Any(line => line.Kind == "复生" && line.Side == "对手"), "Death and rebirth must retain side.");
    Assert(lines.Where(line => line.Kind != "攻击碰撞").Select(line => line.ObservationOrder).SequenceEqual(new long?[] {10,11,12}), "Steps must expose stable ordering for parent/child dedup.");
    var fallback = trace with { Steps = null, Changes = [new(10,"tag",own.CardId,own.Name,null,"DAMAGE","5","2")] };
    Assert(CombatTracePresenter.Describe(fallback).Any(line => line.Description.Contains("本次掉血 3")), "Old recordings must preserve readable damage.");
}
void TestSparseCombatPresentation()
{
    var clean = new EntitySnapshot(10, "测试随从", "BGS_004", 1, null, "PLAY", 1, "MINION",
        3, 8, 8, null, null, new Dictionary<string, string> { ["HEALTH"] = "8" }, DefinitionComplete: true);
    var hurt = clean with { Health = 5, Tags = new Dictionary<string, string>(clean.Tags) { ["DAMAGE"] = "3" } };
    var taunt = clean with { Tags = new Dictionary<string, string>(clean.Tags) { ["TAUNT"] = "1" } };
    var battle = new BattleSnapshot(1, "combat", 1, 2, [clean], [], [], "test");
    CombatTrace Trace(params CombatStep[] steps) => new("trigger", 10, null, clean.CardId, clean.Name,
        null, null, battle, battle, [], "unclassified", steps);
    var lines = CombatTracePresenter.Describe(Trace(
        new(1, "left_board", clean, clean with { Zone = "GRAVEYARD" }, null, "test"),
        new(2, "damage", clean, hurt, null, "test"),
        new(3, "keyword_change", clean, taunt, null, "test"),
        new(4, "summoned", null, clean, null, "test")));
    Assert(lines[0].Description.Contains("累计受伤 0") && !lines[0].Description.Contains("?"), "Missing raw DAMAGE must use known max/current health.");
    Assert(lines[1].Description.Contains("本次掉血 3") && lines[1].Description.Contains("8 → 5") && lines[1].Description.Contains("累计受伤 3"), "Known damage and current health remain visible.");
    Assert(lines[2].Description.Contains("嘲讽 无 → 有") && !lines[2].Description.Contains("护甲"), "Complete definitions treat absent keyword as zero and omit irrelevant missing armor.");
    Assert(lines.All(line => !line.Description.Contains("来源：") && !line.Description.Contains("未推断") && !line.Description.Contains("未据此") && !line.Description.Contains("未确认")), "Unobserved source and inference commentary must be omitted.");
    var partial = clean with { DefinitionComplete = null };
    var partialLine = CombatTracePresenter.Describe(Trace(new CombatStep(5, "keyword_change", partial, taunt, null, "test"))).Single();
    Assert(partialLine.Description.Contains("嘲讽 有") && !partialLine.Description.Contains("→"), "Incomplete definitions must not invent a previous keyword value.");
    var missing = clean with { Attack = null, Health = null, MaxHealth = null, DefinitionComplete = null, Tags = new Dictionary<string, string>() };
    var missingLine = CombatTracePresenter.Describe(Trace(new CombatStep(6, "summoned", null, missing, null, "test"))).Single();
    Assert(missingLine.Description.Contains("攻击 未记录 / 生命 未记录") && !missingLine.Description.Contains("?"), "Truly missing key stats must be marked as unrecorded, never zero.");
    var fallback = Trace() with { Steps = null, Changes = [new(10, "tag", clean.CardId, clean.Name, 1, "DAMAGE", "3")] };
    Assert(CombatTracePresenter.Describe(fallback).Single().Description.Contains("本次掉血 3"), "Legacy delta display may derive prior damage from the known battle snapshot.");
    var sourced = CombatTracePresenter.Describe(Trace(new CombatStep(7, "damage", clean, hurt, null, "test",
        [new("start", "TRIGGER", 1, 10, null, "DEATHRATTLE", clean.Name, clean.CardId)], "deathrattle"))).Single();
    Assert(sourced.Description.Contains("来源：【亡语】 己方") && sourced.Description.Contains("DEATHRATTLE"), "Confirmed source and effect timing must remain visible.");
}
void TestHeroCombatPresentation()
{
    var own = new PlayerSnapshot(1, "己方玩家", null, 11, null, 30, 5, null, 4, 40, 10);
    var enemy = new PlayerSnapshot(2, "对手玩家", null, 22, null, 25, 0, null, 4, 40, 15);
    var battle = new BattleSnapshot(7, "combat", 1, 2, [], [], [own, enemy], "test");
    var trace = new CombatTrace("attack", 11, 22, null, "己方玩家", null, "对手玩家", battle, battle,
        [new(22, "tag", null, "对手玩家", 2, "DAMAGE", "23", "15"),
         new(11, "tag", null, "己方玩家", 1, "ARMOR", "0", "5")], "attack");
    var lines = CombatTracePresenter.Describe(trace);
    var damage = lines.Single(line => line.Kind == "掉血");
    Assert(damage.Side == "对手" && damage.Description.Contains("本次掉血 8") && damage.Description.Contains("生命 25 → 17"), "Hero damage uses player snapshot health and retains the opponent side.");
    Assert(lines.Single(line => line.Kind == "护甲变化").Description == "护甲 5 → 0", "Hero armor loss must show the known zero state.");
    Assert(lines[0].Name.Contains("己方") && lines[0].Description.Contains("对手") && lines.All(line => !line.Description.Contains("?")), "Hero attack participants must be identified without question placeholders.");
    var healthOnly = battle with { Players = [enemy with { MaxHealth = null, Damage = null }] };
    var healthOnlyTrace = trace with { Before = healthOnly, After = healthOnly, Changes = [new(22, "tag", null, "对手玩家", 2, "DAMAGE", "23", "15")] };
    Assert(CombatTracePresenter.Describe(healthOnlyTrace).Single(line => line.Kind == "掉血").Description.Contains("生命 25 → 17"), "Known hero health survives legacy recordings that omit maximum health.");
}
void TestDarkGiftAssociations()
{
    var state = new RecruitmentStateFrame(5, 1, [], [], [], null, null, "test", "test");
    var open = new RecruitmentTrace("open_dark_gift", "play_record", 1, 419, null, "BG36_Button_DarkGift", "黑暗发现", state, state, [], [], "test");
    var choice = new SelectionFrame(1, "dark_gift_discover", "GENERAL", 1, "测试", null, [], [], 1, 1, "test", "test",
        new("active_dark_gift", 419, "BG36_Button_DarkGift", "黑暗发现", 5, 1, "creator_chain"));
    CollectorEvent Event(long sequence, object data, string session = "same", int round = 5) =>
        new(sequence.ToString(), sequence, "test", session, round, "recruit", DateTimeOffset.UtcNow, null, "test", sequence, true, data);
    var lateOpen = Event(100, open); var earlyChoice = Event(50, choice);
    Assert(ReplayTimelineAssociations.DarkGiftOpenings([earlyChoice, lateOpen], [earlyChoice]).SetEquals([100L]), "Choice before PLAY completion must merge the later opening.");
    var hero = Event(60, choice with { Origin = new("hero_power", 136, "BG36_HERO_105p", "感受毁灭", 5, 1, "creator") });
    Assert(ReplayTimelineAssociations.DarkGiftOpenings([lateOpen, hero], [hero]).Count == 0, "Hero gift must not suppress an active opening.");
    var unknown = Event(60, choice with { Origin = null });
    Assert(ReplayTimelineAssociations.DarkGiftOpenings([lateOpen, unknown], [unknown]).Count == 0, "Unknown gift must not guess a button.");
    Assert(ReplayTimelineAssociations.DarkGiftOpenings([Event(100, open, "other"), Event(90, open, round: 6)], [earlyChoice]).Count == 0, "Opening association must stay in the same game and round.");
    var otherButton = Event(90, open with { ActorEntityId = 320 });
    Assert(ReplayTimelineAssociations.DarkGiftOpenings([otherButton, lateOpen], [earlyChoice]).SetEquals([100L]), "Different active buttons cannot be merged.");
}

void TestPartialUtf8AndResume()
{
    var logs = Path.Combine(root, "utf8"); var output = Path.Combine(root, "utf8-out");
    Directory.CreateDirectory(logs); Directory.CreateDirectory(output);
    var file = Path.Combine(logs, "Power.log");
    var text = Encoding.UTF8.GetBytes("首行\r\n中文😀\n");
    File.WriteAllBytes(file, text[..^3]);
    var lines = new List<LogInput>();
    using var monitor = new PowerLogMonitor(logs, output, lines.Add, (_, _, _) => { }, _ => { });
    monitor.Poll(CancellationToken.None);
    Assert(lines.Count == 1 && lines[0].Text == "首行", "Half UTF8 lines must not be delivered early.");
    using (var append = new FileStream(file, FileMode.Append)) append.Write(text[^3..]);
    monitor.Poll(CancellationToken.None);
    Assert(lines.Count == 2 && lines[1].Text == "中文😀", "UTF8 split across polls must survive without replacement characters.");
    Assert(lines[1].Offset == Encoding.UTF8.GetByteCount("首行\r\n"), "Offsets are bytes, not character positions.");
    Assert(lines[0].Historical && lines[1].Historical, "Partially available startup lines retain historical provenance.");
    monitor.Poll(CancellationToken.None);
    Assert(lines.Count == 2, "Unchanged logs must not replay lines on repeated polls / restart within one UI session.");
    using var checkpoints = JsonDocument.Parse(File.ReadAllText(Path.Combine(output, "file-checkpoints.json")));
    Assert(checkpoints.RootElement[0].GetProperty("committedOffset").GetInt64() == text.Length, "Only complete lines advance the committed checkpoint.");
}

void TestTruncateReplaceAndDelete()
{
    var logs = Path.Combine(root, "rotation"); var output = Path.Combine(root, "rotation-out");
    Directory.CreateDirectory(logs); Directory.CreateDirectory(output);
    var file = Path.Combine(logs, "Power.log");
    File.WriteAllText(file, "very long original line\n", new UTF8Encoding(false));
    var lines = new List<LogInput>(); var gaps = new List<string>();
    using var monitor = new PowerLogMonitor(logs, output, lines.Add, (_, _, reason) => gaps.Add(reason), _ => { });
    monitor.Poll(CancellationToken.None);
    File.WriteAllText(file, "short\n", new UTF8Encoding(false));
    monitor.Poll(CancellationToken.None);
    Assert(lines.Count == 2 && lines[1].Text == "short", "Same-path truncation is read from byte zero.");
    Assert(lines[0].SourceId != lines[1].SourceId && gaps.Contains("log_file_truncated"), "Truncation gets a distinct source generation and coverage event.");
    File.Move(file, Path.Combine(logs, "old.log"));
    File.WriteAllText(file, "replacement\n", new UTF8Encoding(false));
    monitor.Poll(CancellationToken.None);
    Assert(lines.Count == 3 && gaps.Contains("log_file_replaced"), "File IDs detect replacement even under the same path.");
    File.Delete(file);
    monitor.Poll(CancellationToken.None); monitor.Poll(CancellationToken.None);
    Assert(gaps.Count(g => g == "log_file_missing") == 1, "Missing files emit a single coverage event, not one each poll.");
}

void TestBudgetAcrossFiles()
{
    var logs = Path.Combine(root, "budget"); var output = Path.Combine(root, "budget-out");
    var first = Path.Combine(logs, "A", "Power.log"); var second = Path.Combine(logs, "B", "Power.log");
    Directory.CreateDirectory(Path.GetDirectoryName(first)!); Directory.CreateDirectory(Path.GetDirectoryName(second)!); Directory.CreateDirectory(output);
    using (var writer = new StreamWriter(first, false, new UTF8Encoding(false)))
        for (var i = 0; i < 6000; i++) writer.Write($"A:{i:D5}:" + new string('x', 1014) + "\n");
    File.WriteAllText(second, "B:00000\nB:00001\n", new UTF8Encoding(false));
    File.SetCreationTimeUtc(first, DateTime.UtcNow.AddDays(-2)); File.SetCreationTimeUtc(second, DateTime.UtcNow.AddDays(-1));
    var lines = new List<LogInput>();
    using var monitor = new PowerLogMonitor(logs, output, lines.Add, (_, _, _) => { }, _ => { });
    monitor.Poll(CancellationToken.None);
    Assert(lines.Count > 0 && lines.Count < 6000, "Large startup logs are processed with a bounded per-poll budget.");
    Assert(monitor.RemainingHistoricalBytes > 0, "UI must know that old game states are still being replayed.");
    for (var poll = 0; poll < 5 && lines.Count < 6002; poll++) monitor.Poll(CancellationToken.None);
    Assert(lines.Count == 6002, "All lines from multiple large files eventually arrive.");
    Assert(monitor.RemainingHistoricalBytes == 0, "Current-state UI can resume once the historical file boundary is reached.");
    Assert(lines[5999].Text.StartsWith("A:05999:") && lines[6000].Text == "B:00000", "Budget exhaustion does not interleave newer sessions before older replay is complete.");
    Assert(lines.Select(line => (line.SourceId, line.Offset)).Distinct().Count() == lines.Count, "Source ID plus byte offset is unique through budget boundaries.");
}

void TestLatestSessionOnly()
{
    var logs = Path.Combine(root, "live"); var output = Path.Combine(root, "live-out");
    var older = Path.Combine(logs, "old", "Power.log"); var current = Path.Combine(logs, "current", "Power.log");
    Directory.CreateDirectory(Path.GetDirectoryName(older)!); Directory.CreateDirectory(Path.GetDirectoryName(current)!); Directory.CreateDirectory(output);
    File.WriteAllText(older, "old-session\n"); File.WriteAllText(current, "current-session\n");
    File.SetCreationTimeUtc(older, DateTime.UtcNow.AddDays(-2)); File.SetCreationTimeUtc(current, DateTime.UtcNow.AddDays(-1));
    var lines = new List<LogInput>(); var gaps = new List<string>();
    using var monitor = new PowerLogMonitor(logs, output, lines.Add, (_, _, reason) => gaps.Add(reason), _ => { }, latestOnly: true);
    monitor.Poll(CancellationToken.None);
    Assert(lines.Count == 1 && lines[0].Text == "current-session", "Live mode must not replay previous game sessions before the active session.");
    var next = Path.Combine(logs, "next", "Power.log"); Directory.CreateDirectory(Path.GetDirectoryName(next)!); File.WriteAllText(next, "next-session\n");
    monitor.Poll(CancellationToken.None); monitor.Poll(CancellationToken.None);
    Assert(lines.Count == 2 && lines[1].Text == "next-session", "Live mode switches to a new session and does not replay the old source.");
    Assert(gaps.Count == 1 && gaps[0] == "log_file_discovered", "Switching sessions emits one source-change event, not a false missing-file event.");
}

void TestIdentityLibraryDiscovery()
{
    var app = Path.Combine(root, "identity-app"); var bundled = Path.Combine(app, "IdentityLibraries");
    var external = Path.Combine(root, "external-identity");
    Directory.CreateDirectory(external);
    File.WriteAllBytes(Path.Combine(external, "HearthMirror.dll"), []);
    File.WriteAllBytes(Path.Combine(external, "untapped-scry-dotnet.dll"), []);
    var previousExternal = Environment.GetEnvironmentVariable("ZOO_IDENTITY_LIBRARY_DIR");
    try
    {
        Environment.SetEnvironmentVariable("ZOO_IDENTITY_LIBRARY_DIR", external);
        Directory.CreateDirectory(bundled); File.WriteAllBytes(Path.Combine(bundled, "HearthMirror.dll"), []);
        Assert(IdentityLibraryLocator.Find(null, app) != bundled, "Incomplete identity dependency sets must not count as an available reader.");
        File.WriteAllBytes(Path.Combine(bundled, "untapped-scry-dotnet.dll"), []);
        Assert(IdentityLibraryLocator.Find(Path.Combine(root, "obsolete-saved-directory"), app) == external,
            "Obsolete settings fall back to the isolated external identity libraries before bundled copies.");
        var chosen = Path.Combine(root, "chosen-identity"); Directory.CreateDirectory(chosen);
        File.WriteAllBytes(Path.Combine(chosen, "HearthMirror.dll"), []); File.WriteAllBytes(Path.Combine(chosen, "untapped-scry-dotnet.dll"), []);
        Assert(IdentityLibraryLocator.Find(chosen, app) == chosen, "Explicit valid identity libraries remain usable before external defaults.");
        Assert(IdentityLibraryLocator.Find(null, app) == external, "A clean install discovers configured external libraries without copying them into the application.");
        Environment.SetEnvironmentVariable("ZOO_IDENTITY_LIBRARY_DIR", Path.Combine(root, "missing-external"));
        // The shared work root (ZOO_WORK_ROOT) is the only external default; never a drive-root folder.
        var workRoot = Environment.GetEnvironmentVariable("ZOO_WORK_ROOT");
        var defaultExternal = string.IsNullOrWhiteSpace(workRoot) ? null : Path.GetFullPath(Path.Combine(workRoot, "dependencies", "IdentityLibraries"));
        var expected = defaultExternal is not null && File.Exists(Path.Combine(defaultExternal, "HearthMirror.dll")) &&
            File.Exists(Path.Combine(defaultExternal, "untapped-scry-dotnet.dll")) ? defaultExternal : bundled;
        Assert(IdentityLibraryLocator.Find(null, app) == expected,
            "An unavailable configured external directory falls back to the complete default external set or bundled libraries.");
    }
    finally { Environment.SetEnvironmentVariable("ZOO_IDENTITY_LIBRARY_DIR", previousExternal); }
}

void TestMissingLogDirectory()
{
    var missing = Path.Combine(root, "not-created-yet"); var diagnostics = new List<string>();
    Assert(WindowsLogPlatform.FindPowerLogs(missing, diagnostics.Add).Count == 0, "Missing log directories should wait instead of aborting collection.");
    Assert(diagnostics.Count == 1 && diagnostics[0].Contains("尚未生成") && !diagnostics[0].Contains("访问被拒绝"), "A missing directory must not be misreported as an administrator permission requirement.");
}

void TestRecordedNames()
{
    var recordsRoot = Path.Combine(root, "names"); var old = Path.Combine(recordsRoot, "old");
    var current = Path.Combine(recordsRoot, "new"); Directory.CreateDirectory(old); Directory.CreateDirectory(current);
    var start = new LogInput("D 12:00:00.1234567 GameState.DebugPrintPower() - CREATE_GAME", "same-file", 123, DateTimeOffset.UtcNow);
    var status = new CollectorStatus("same-session", null, null, 1, 1, "recruit", true, 1, 0, 1, 1,
        [new PlayerSnapshot(1, "玩家#1234", new("1", "1"), 10, "BG36_HERO_105", 23, 2, null, 1)], null, null, []);
    RecordedPlayerNames.Save(old, start, status);
    Assert(RecordedPlayerNames.Load(recordsRoot, current, status.SessionId, start).Single().Name == "玩家#1234", "Same game can restore a confirmed name.");
    Assert(RecordedPlayerNames.Load(recordsRoot, current, "another-session", start).Count == 0, "Other games must not reuse names.");
    Assert(RecordedPlayerNames.Load(recordsRoot, current, status.SessionId, start with { Text = start.Text.Replace("12:00:00", "13:00:00") }).Count == 0,
        "Reused file/offset with another CREATE_GAME timestamp must reject stale names.");
    var legacy = Path.Combine(recordsRoot, "legacy"); Directory.CreateDirectory(legacy);
    File.WriteAllText(Path.Combine(legacy, "status.json"), CollectorJson.Serialize(status));
    var began = new CollectorEvent("start", 1, "game_started", status.SessionId, null, "unknown", start.ObservedAt, "12:00:00.1234567", start.SourceId, start.Offset, true, new { });
    File.WriteAllText(Path.Combine(legacy, "events.jsonl"), CollectorJson.Serialize(began) + "\n");
    File.WriteAllText(Path.Combine(legacy, "raw.jsonl"), CollectorJson.Serialize(start) + "\n");
    Assert(RecordedPlayerNames.Load(recordsRoot, old, status.SessionId, start).Single().Name == "玩家#1234", "Existing captures require and accept their original CREATE_GAME evidence.");
    using (var activeEvents = new FileStream(Path.Combine(legacy, "events.jsonl"), FileMode.Open, FileAccess.Write, FileShare.Read))
    using (var activeRaw = new FileStream(Path.Combine(legacy, "raw.jsonl"), FileMode.Open, FileAccess.Write, FileShare.Read))
        Assert(RecordedPlayerNames.Load(recordsRoot, old, status.SessionId, start).Single().Name == "玩家#1234",
            "Confirmed names can be restored while the original collector still holds its capture streams open.");
    File.WriteAllText(Path.Combine(legacy, "raw.jsonl"), CollectorJson.Serialize(start with { Text = start.Text.Replace("12:00:00", "13:00:00") }) + "\n");
    Assert(RecordedPlayerNames.Load(recordsRoot, old, status.SessionId, start).Count == 0, "Legacy metadata with a mismatched start cannot be loaded.");
}
