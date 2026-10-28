using System.Text;
using Zoo.Collector.Core;

/// <summary>Party roster subprocess protocol: this test executable doubles as a fake bridge.</summary>
internal static class PartyRosterClientChecks
{
    private const string Hi = "144115211015832391";

    /// <summary>Handles a <c>--party</c> invocation by the client under test; the library dir names the fixture.</summary>
    public static bool TryRunFakeBridge(string[] args)
    {
        if (args.Contains("--party-watch") && args.Length >= 3 && args[0] == "--library-dir") { RunFakeWatch(args); return true; }
        if (!args.Contains("--party") || args.Length < 3 || args[0] != "--library-dir") return false;
        Console.OutputEncoding = new UTF8Encoding(false);
        var fixture = Path.GetFileName(args[1]);
        Console.WriteLine(fixture switch
        {
            "party-valid" => """
                {"schema":1,"observedAt":"2026-10-27T18:14:53Z","source":"hearthmirror_party","members":[
                {"slot":2,"status":"joined","readied":false,"self":false,"accountHi":"144115211015832391","accountLo":"1000000002","name":"陌生人","battleTag":null,"duosRating":8400},
                {"slot":0,"status":"leader","readied":false,"self":true,"accountHi":"144115211015832391","accountLo":"18446744073709551615","name":"本机","battleTag":"本机#1001","duosRating":null}]}
                """.Replace("\n", "").Replace("\r", ""),
            "party-empty" => """{"schema":1,"observedAt":"2026-10-27T18:14:53Z","source":"hearthmirror_party","diagnostic":"not_running","members":[]}""",
            "party-bad-tag" => Single("\"battleTag\":\"坏 名#1234\""),
            "party-bad-status" => Single("\"status\":\"left\""),
            "party-bad-slot" => Single("\"slot\":8"),
            "party-bad-rating" => Single("\"duosRating\":20001"),
            "party-bad-account" => Single("\"accountLo\":\"-1\""),
            "party-long-name" => Single("\"name\":\"" + new string('长', 65) + "\""),
            "party-wrong-schema" => """{"schema":2,"observedAt":"2026-10-27T18:14:53Z","source":"hearthmirror_party","members":[]}""",
            "party-nine" => """{"schema":1,"observedAt":"2026-10-27T18:14:53Z","source":"hearthmirror_party","members":[""" +
                string.Join(",", Enumerable.Range(0, 9).Select(i => Member(i % 8, ""))) + "]}",
            "party-duplicate" => """{"schema":1,"observedAt":"2026-10-27T18:14:53Z","source":"hearthmirror_party","members":[""" +
                Member(1, "") + "," + Member(1, "") + "]}",
            _ => "not json"
        });
        return true;
    }

    public static void Run(Action<string, Action> run)
    {
        var client = new IdentityBridgeClient();
        PartyRosterObservation Read(string fixture) => client.ReadPartyAsync(Environment.ProcessPath!,
            Path.Combine(Path.GetTempPath(), fixture)).GetAwaiter().GetResult();
        run("组队名单 subprocess 往返保留大整数账号、中文与空编号，按槽位排序", () =>
        {
            var party = Read("party-valid");
            Check(party.Diagnostic is null && party.Schema == 1 && party.Source == "hearthmirror_party", "valid party has no diagnostic");
            Check(party.Members.Select(m => m.Slot).SequenceEqual(new[] { 0, 2 }), "members sorted by slot");
            Check(party.Members[0].Self && party.Members[0].AccountLo == "18446744073709551615" && party.Members[0].BattleTag == "本机#1001"
                && party.Members[0].DuosRating is null, "self member preserved");
            Check(party.Members[1].Name == "陌生人" && party.Members[1].BattleTag is null && party.Members[1].DuosRating == 8400, "nonfriend member preserved");
            Check(party.ObservedAt == DateTimeOffset.Parse("2026-10-27T18:14:53Z"), "observedAt parsed");
        });
        run("组队名单无队伍时保留诊断并返回空名单", () =>
        {
            var party = Read("party-empty");
            Check(party.Members.Count == 0 && party.Diagnostic == "not_running", "empty roster keeps bridge diagnostic");
        });
        run("组队名单违反协议时整体丢弃且不抛出", () =>
        {
            foreach (var (fixture, reason) in new[] { ("party-bad-tag", "battle_tag"), ("party-bad-status", "status"), ("party-bad-slot", "slot"),
                ("party-bad-rating", "rating"), ("party-bad-account", "account"), ("party-long-name", "name"),
                ("party-nine", "member_count"), ("party-duplicate", "slot") })
            {
                var party = Read(fixture);
                Check(party.Members.Count == 0 && party.Diagnostic == "party_protocol_invalid:" + reason, fixture + " rejected: " + party.Diagnostic);
            }
            Check(Read("party-wrong-schema").Diagnostic == "party_protocol_invalid", "schema 2 rejected");
            Check(Read("party-garbage").Diagnostic == "party_protocol_invalid:JsonException", "non-JSON rejected");
        });
        run("组队名单常驻监视逐行校验并在身份桥退出时返回", () =>
        {
            var rosters = new List<PartyRosterObservation>();
            var watch = client.WatchPartyAsync(Environment.ProcessPath!, Path.Combine(Path.GetTempPath(), "watch-two"), rosters.Add);
            Check(watch.Wait(TimeSpan.FromSeconds(30)), "watch returns when the bridge exits");
            Check(rosters.Count == 2 && rosters[0].Diagnostic is null && rosters[0].Members.Single().Status == "joining"
                && rosters[1].Diagnostic is null && rosters[1].Members.Count == 0, "two watch lines delivered in order: " + rosters.Count);
            rosters.Clear();
            client.WatchPartyAsync(Environment.ProcessPath!, Path.Combine(Path.GetTempPath(), "watch-invalid"), rosters.Add).GetAwaiter().GetResult();
            Check(rosters.Count == 2 && rosters[0].Diagnostic == "party_protocol_invalid:status" && rosters[0].Members.Count == 0
                && rosters[1].Members.Count == 1, "an invalid line reports a failure and later lines continue");
        });
        run("组队名单常驻监视取消时结束身份桥", () =>
        {
            using var cancel = new CancellationTokenSource();
            var first = new TaskCompletionSource();
            var watch = client.WatchPartyAsync(Environment.ProcessPath!, Path.Combine(Path.GetTempPath(), "watch-hang"),
                _ => first.TrySetResult(), cancel.Token);
            Check(first.Task.Wait(TimeSpan.FromSeconds(30)), "first watch line arrives before exit");
            Check(!watch.IsCompleted, "watch keeps running while the bridge runs");
            cancel.Cancel();
            Check(watch.Wait(TimeSpan.FromSeconds(10)), "cancel returns and kills the bridge");
            var missing = new List<PartyRosterObservation>();
            client.WatchPartyAsync(Path.Combine(Path.GetTempPath(), Guid.NewGuid() + ".exe"), AppContext.BaseDirectory, missing.Add).GetAwaiter().GetResult();
            Check(missing.Single().Diagnostic == "bridge_missing", "missing watch bridge reports once");
        });
        run("组队名单身份桥不存在时提供诊断", () =>
        {
            var party = client.ReadPartyAsync(Path.Combine(Path.GetTempPath(), Guid.NewGuid() + ".exe"), AppContext.BaseDirectory)
                .GetAwaiter().GetResult();
            Check(party.Members.Count == 0 && party.Diagnostic == "bridge_missing", "missing bridge diagnostic");
        });
    }

    /// <summary>Fake <c>--party-watch</c>: requires the interval and parent pid, then prints its fixture lines.</summary>
    private static void RunFakeWatch(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        int Value(string name) => Array.IndexOf(args, name) is var i and >= 0 && i + 1 < args.Length && int.TryParse(args[i + 1], out var v) ? v : -1;
        if (Value("--interval-ms") != 500 || Value("--parent-pid") <= 0) { Console.WriteLine("missing watch arguments"); return; }
        switch (Path.GetFileName(args[1]))
        {
            case "watch-two":
                Console.WriteLine(Single("\"status\":\"joining\""));
                Console.Out.Flush();
                Thread.Sleep(100);
                Console.WriteLine("""{"schema":1,"observedAt":"2026-10-27T18:14:54Z","source":"hearthmirror_party","members":[]}""");
                break;
            case "watch-invalid":
                Console.WriteLine(Single("\"status\":\"left\""));
                Console.WriteLine(Single(""));
                break;
            case "watch-hang":
                Console.WriteLine(Single(""));
                Console.Out.Flush();
                Thread.Sleep(Timeout.Infinite);
                break;
        }
    }

    private static string Member(int slot, string replacement)
    {
        var json = "{\"slot\":" + slot + ",\"status\":\"joined\",\"readied\":false,\"self\":false,\"accountHi\":\"" + Hi
            + "\",\"accountLo\":\"" + (100 + slot) + "\",\"name\":\"名字\",\"battleTag\":null,\"duosRating\":6000}";
        if (replacement.Length == 0) return json;
        var key = replacement.Substring(0, replacement.IndexOf(':') + 1);
        var start = json.IndexOf(key, StringComparison.Ordinal);
        var end = json.IndexOfAny(new[] { ',', '}' }, start + key.Length);
        return json.Substring(0, start) + replacement + json.Substring(end);
    }

    private static string Single(string replacement) =>
        """{"schema":1,"observedAt":"2026-10-27T18:14:53Z","source":"hearthmirror_party","members":[""" + Member(1, replacement) + "]}";

    private static void Check(bool ok, string message)
    {
        if (!ok) throw new InvalidOperationException(message);
    }
}
