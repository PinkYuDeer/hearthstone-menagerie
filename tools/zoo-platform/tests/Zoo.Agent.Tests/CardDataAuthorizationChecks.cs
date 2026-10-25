using System.Reflection;
using System.Text;
using System.Text.Json;
using Zoo.Agent;

internal static class CardDataAuthorizationChecks
{
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Header(string build) => "D 11:59:59.0000000 GameState.DebugPrintGame() - BuildNumber=" + build + "\n";
    private static string Line(string text) => "D 12:00:00.0000001 GameState.DebugPrintPower() - " + text + "\n";
    private static string Game => Line("CREATE_GAME") + Line("GameEntity EntityID=1") + Line("    tag=STATE value=RUNNING")
        + Line("    tag=TURN value=1") + Line("Player EntityID=2 PlayerID=8 GameAccountId=[hi=1 lo=8]")
        + Line("TAG_CHANGE Entity=GameEntity tag=TURN value=1");
    private static string Queue(SpoolStore store) => JsonSerializer.Serialize(store.NextObservations(true, 64).Select(row => row.Metadata), AgentJson.Options);
    private static void ReachPending(LocalSemanticCollector collector, string directory)
    {
        for (int i = 0; i < 10 && collector.PendingGameSessionId is null; i++) collector.Tick(directory);
        Require(collector.PendingGameSessionId is not null, "The new game did not reach native routing.");
    }
    private static void NoRaw(SpoolStore store) => Require(store.NextFrame() is null && store.SemanticJournal().Length == 0, "Authorized header handling stored raw replay.");

    public static Task ResetSkipsOldBytesAndYieldsAtNewHeader()
    {
        using var fixture = new Fixture(); string old = Header("999930") + Game, path = fixture.PowerFile(old);
        var options = fixture.Options with { FixtureInput = path, StartFromEnd = true, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options) { CardDataBoundariesEnabled = true };
        collector.ResetNativeUser(); collector.Tick(fixture.Directory);
        Require(collector.ObservedGameBuild is null && !collector.CurrentStatus.Active && store.PendingSemantic().Count == 0,
            "Reset imported a pre-consent header or game.");
        // A superficially similar line is not a header; only Core's exact grammar is eligible.
        string ignored = Line("TAG_CHANGE Entity=GameEntity tag=TURN value=13") + Header("999931").TrimEnd('\n') + " suffix\n";
        string header = Header("999932"); File.AppendAllText(path, ignored + header + Game, new UTF8Encoding(false));
        collector.Tick(fixture.Directory);
        Require(collector.ObservedGameBuild == "999932" && !collector.CurrentStatus.Active
            && collector.ConsumedInputBytes == Encoding.UTF8.GetByteCount(old + ignored + header) && store.PendingSemantic().Count == 0,
            "Reset lost an authorized header, parsed rejected tags, or crossed the header's newline before download.");
        collector.Tick(fixture.Directory);
        Require(collector.CurrentStatus.Active && collector.ObservedGameBuild == "999932", "The fresh game did not retain its eligible build.");
        var starts = store.NextObservations(true, 64).Select(row => row.Metadata.Payload.GetProperty("event")).Where(e => e.GetProperty("kind").GetString() == "game_started").ToArray();
        Require(starts.Length == 1 && starts[0].GetProperty("data").GetProperty("gameBuild").GetString() == "999932", "An old game leaked or the new start lost its build.");
        NoRaw(store); return Task.CompletedTask;
    }

    public static Task ReceiverRolloverAndRejectedHeaders()
    {
        foreach (bool closed in new[] { false, true })
        {
            using var fixture = new Fixture(); string old = Header("999933") + Game, path = fixture.PowerFile(old);
            var options = fixture.Options with { FixtureInput = path, StartFromEnd = true, PersistSemanticJournal = false };
            using var store = new SpoolStore(options); store.BindCapture(new("old-device", "old-capture", "epoch", "profile"));
            using var collector = new LocalSemanticCollector(store, options) { CardDataBoundariesEnabled = true };
            collector.EnableNativeRouting("old-game"); collector.ArmNativeInput(fixture.Directory);
            if (closed) collector.RetireClosedNativeReceiver(fixture.Directory); else collector.RetireRejectedNativeReceiver(fixture.Directory);
            store.BindCapture(new("next-device", "next-capture", "epoch", "profile"), preserveLiveSource: true);
            collector.Tick(fixture.Directory);
            Require(collector.ObservedGameBuild is null && !collector.CurrentStatus.Active && store.PendingSemantic().Count == 0,
                "Receiver rollover imported the previous receiver's header or entities.");
            string header = Header("999934"); File.AppendAllText(path, header + Game, new UTF8Encoding(false));
            collector.Tick(fixture.Directory);
            Require(collector.ObservedGameBuild == "999934" && !collector.CurrentStatus.Active
                && collector.ConsumedInputBytes == Encoding.UTF8.GetByteCount(old + header) && store.PendingSemantic().Count == 0,
                "Receiver rollover lost the new eligible header boundary.");
            ReachPending(collector, fixture.Directory); string rejected = collector.PendingGameSessionId!;
            Require(store.PendingSemantic().Count == 0, "A new receiver's staged game committed before approval.");
            collector.RejectPendingNativeSession(rejected); collector.Tick(fixture.Directory);
            Require(collector.ObservedGameBuild is null && !collector.CurrentStatus.Active && store.PendingSemantic().Count == 0,
                "Rejected game header or facts returned after engine reset.");
            File.AppendAllText(path, Header("999935") + Game, new UTF8Encoding(false)); collector.Tick(fixture.Directory);
            Require(collector.ObservedGameBuild == "999935" && !collector.CurrentStatus.Active && store.PendingSemantic().Count == 0,
                "A fresh header after rejection was lost or replayed the rejected game.");
            ReachPending(collector, fixture.Directory); collector.CommitNativeSession(collector.PendingGameSessionId!);
            var events = store.NextObservations(true, 64).Select(row => row.Metadata.Payload.GetProperty("event")).ToArray();
            Require(events.Count(e => e.GetProperty("kind").GetString() == "game_started") == 1
                && events.All(e => e.GetProperty("sessionId").GetString() != rejected) && store.CaptureId == "next-capture",
                "A rejected game or old receiver entered the approved capture.");
            NoRaw(store);
        }
        return Task.CompletedTask;
    }

    public static Task RecoveryKeepsOldQueueUntilNewApproval()
    {
        using var fixture = new Fixture(); string path = fixture.PowerFile(Header("999936") + Game);
        var options = fixture.Options with { FixtureInput = path, PersistSemanticJournal = false };
        using var store = new SpoolStore(options); store.BindCapture(new("device", "original-capture", "epoch", "profile"));
        using var collector = new LocalSemanticCollector(store, options) { CardDataBoundariesEnabled = true };
        collector.EnableNativeRouting(); ReachPending(collector, fixture.Directory); collector.CommitNativeSession(collector.PendingGameSessionId!);
        var original = store.NextObservations(true, 64).Select(row => JsonSerializer.Serialize(row.Metadata, AgentJson.Options)).ToArray();
        typeof(LocalSemanticCollector).GetMethod("RecoverParserAfterFailure", BindingFlags.NonPublic | BindingFlags.Instance)!.Invoke(collector, [true]);
        string header = Header("999937"); File.AppendAllText(path, Line("TAG_CHANGE Entity=GameEntity tag=TURN value=15") + header + Game, new UTF8Encoding(false));
        collector.Tick(fixture.Directory);
        var afterHeader = store.NextObservations(true, 64).Select(row => row.Metadata).ToArray();
        Require(collector.ObservedGameBuild == "999937" && !collector.CurrentStatus.Active
            && afterHeader.Take(original.Length).Select(row => JsonSerializer.Serialize(row, AgentJson.Options)).SequenceEqual(original)
            && afterHeader.Skip(original.Length).All(row => row.Payload.GetProperty("event").GetProperty("kind").GetString() == "coverage_gap"),
            "Failure recovery lost the new header or flushed old state into the immutable queue.");
        string queue = Queue(store);
        ReachPending(collector, fixture.Directory);
        Require(Queue(store) == queue && store.CaptureId == "original-capture", "Failure recovery rebound or replayed previous-account evidence before approval.");
        NoRaw(store); return Task.CompletedTask;
    }
}
