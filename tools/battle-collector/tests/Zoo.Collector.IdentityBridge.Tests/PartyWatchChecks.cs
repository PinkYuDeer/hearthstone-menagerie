using Zoo.Collector.IdentityBridge;

/// <summary><c>--party-watch</c> change detection and loop, with a fake reader and clock.</summary>
internal static class PartyWatchChecks
{
    internal static void Run(Action<bool, string> check)
    {
        static PartyMemberDto Member(int slot, string status, string? name = "测试甲", bool readied = false, int? rating = null) => new()
        { Slot = slot, Status = status, Readied = readied, AccountHi = "7", AccountLo = (100 + slot).ToString(), Name = name, DuosRating = rating };
        static PartyWatchRead Ok(params PartyMemberDto[] members) => new() { Members = members.ToList() };

        var detector = new PartyChangeDetector();
        check(detector.ShouldEmit(Ok()), "first read always emits, even an empty roster");
        check(!detector.ShouldEmit(Ok()), "unchanged empty roster is silent");
        check(detector.ShouldEmit(Ok(Member(0, "leader"))), "member joining is a change");
        check(!detector.ShouldEmit(new PartyWatchRead { Members = [Member(0, "leader")], Diagnostic = "party_planner:X", ReadAt = DateTime.UtcNow.AddHours(1) }),
            "observedAt and soft diagnostics are not changes");
        check(detector.ShouldEmit(Ok(Member(0, "leader", readied: true))), "readied flag is a change");
        check(detector.ShouldEmit(Ok(Member(0, "leader", readied: true), Member(1, "joining", null))), "joining member is a change");
        check(detector.ShouldEmit(Ok(Member(0, "leader", readied: true), Member(1, "joined", null))), "status change is a change");
        check(detector.ShouldEmit(Ok(Member(0, "leader", readied: true), Member(1, "joined", "测试乙"))), "late planner name is a change");
        check(detector.ShouldEmit(Ok(Member(0, "leader", readied: true), Member(1, "joined", "测试乙", rating: 5000))), "rating is a change");
        check(!detector.ShouldEmit(Ok(Member(1, "joined", "测试乙", rating: 5000), Member(0, "leader", readied: true))), "slot order does not matter");
        check(detector.ShouldEmit(new PartyWatchRead { Failure = "party_members:X" }), "read failure is a change");
        check(!detector.ShouldEmit(new PartyWatchRead { Failure = "party_root_unavailable" }), "a failing reader emits only once");
        check(detector.ShouldEmit(Ok(Member(0, "leader", readied: true), Member(1, "joined", "测试乙", rating: 5000))), "recovery after failure re-emits");
        check(PartyChangeDetector.Key([Member(0, "leader", "a|b")]) != PartyChangeDetector.Key([new PartyMemberDto { Slot = 0, Status = "leader", AccountHi = "7", AccountLo = "100", Name = "a", BattleTag = "b" }]),
            "field boundaries cannot collide");

        // Loop: fake reads, only changed rosters are written, first immediately.
        var script = new Queue<Func<PartyWatchRead>>(new Func<PartyWatchRead>[]
        {
            () => Ok(),
            () => Ok(),
            () => Ok(Member(0, "leader")),
            () => Ok(Member(0, "leader")),
            () => throw new InvalidOperationException("memory"),
            () => throw new InvalidOperationException("memory"),
            () => Ok(Member(0, "leader")),
        });
        var lines = new List<PartyWatchRead>(); var sleeps = new List<int>();
        var emitted = PartyWatchLoop.Run(() => script.Dequeue()(), read => { lines.Add(read); return true; }, () => script.Count > 0, 500, sleeps.Add);
        check(emitted == 4 && lines.Count == 4, "watch loop emits only on change: " + emitted);
        check(lines[0].Members.Count == 0 && lines[1].Members.Count == 1 && lines[2].Failure == "party_watch_read:InvalidOperationException"
            && lines[2].Members.Count == 0 && lines[3].Members.Count == 1, "watch loop line sequence");
        check(sleeps.Count == 6 && sleeps.All(ms => ms is > 0 and <= 500), "watch loop sleeps the remaining interval between reads");

        var reads = 0;
        var stopped = PartyWatchLoop.Run(() => { reads++; return Ok(Member(0, "leader", rating: reads)); }, _ => false, () => true, 500, _ => { });
        check(stopped == 0 && reads == 1, "broken stdout stops the watch loop");
        var none = PartyWatchLoop.Run(() => { reads++; return Ok(); }, _ => true, () => false, 500, _ => { });
        check(none == 0 && reads == 1, "exited game/parent stops before reading");
    }
}
