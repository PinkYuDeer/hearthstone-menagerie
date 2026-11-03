using Zoo.Collector.IdentityBridge;

internal static class NativeWarbandSummaryChecks
{
    private const string Uuid = "e39403f3-302b-4926-bdad-53b7fcfaf470";
    public static void Run(Action<bool, string> check)
    {
        (NativeWarbandSummaryReader.Snapshot? Value, List<string> Errors) Read(Fixture f, string? expected = Uuid)
        {
            var errors = new List<string>();
            return (NativeWarbandSummaryReader.Read(f.Reader, expected, errors), errors);
        }
        var f = new Fixture(); var success = Read(f);
        check(success.Errors.Count == 0 && success.Value?.Summaries.Count == 2, "native summaries read multiple initialized team members without combat history");
        check(success.Value?.Players[0].PlayerId == 1 && success.Value.Players[1].PlayerId == 7
            && success.Value.Players[1].Hi == "18446744073709551614", "native roster keeps sparse actual IDs and unsigned exact accounts");
        check(success.Value?.Summaries[0].Races.Select(r => (r.RaceId, r.Count)).SequenceEqual(new[] { (17, 2), (20, 2), (26, 1) }) == true,
            "native raw mixed races and ALL survive enum value__ and active sparse slots sorted");
        check(success.Value?.Summaries[1].Races.Count == 0, "empty native map stays empty unknown, not fabricated mixed tribe");
        check(!success.Value!.Summaries[0].GetType().GetProperties().Any(p => p.Name is "MinionCount" or "Round" or "Tribe"),
            "native protocol has no fabricated minion total, source round or derived tribe");
        var directKeys = new Fixture(); directKeys.CardA.Fields["m_overlay"] = new Node(("m_raceCounts", Map((17, 0), (26, 7))));
        check(Read(directKeys).Value?.Summaries[0].Races.Select(r => r.Count).SequenceEqual(new[] { 0, 7 }) == true,
            "native integer race keys and actual zero counts retained");
        var legacy = new Fixture(); legacy.Leaderboard.Fields.Remove("m_teams");
        legacy.Leaderboard.Fields["m_playerTiles"] = SizedList(1, legacy.CardA, legacy.CardB);
        legacy.CardA.Fields["m_entity"] = legacy.CardA.Fields["m_playerHeroEntity"]; legacy.CardA.Fields.Remove("m_playerHeroEntity");
        legacy.CardA.Fields["m_raceCounts"] = legacy.Races; legacy.CardA.Fields.Remove("m_overlay");
        check(Read(legacy).Value?.Summaries.Count == 1, "legacy tiles and direct race map supported, spare list capacity ignored");
        var cardsOnly = new Fixture(); cardsOnly.TeamA.Fields.Remove("m_teamMembers");
        check(Read(cardsOnly).Value?.Summaries.Count == 2, "older team layout uses only initialized valid card-list entries");
        var entryFallback = new Fixture(); entryFallback.MemberA.Fields.Remove("<Entry>k__BackingField");
        check(Read(entryFallback).Value?.Summaries.Count == 2, "initialized TileInfo permits matching valid card fallback");
        var uninitialized = new Fixture(); uninitialized.MemberA.Fields.Remove("<Entry>k__BackingField"); uninitialized.MemberA.Fields.Remove("<TileInfo>k__BackingField");
        check(Read(uninitialized).Value?.Summaries.Count == 1, "allocated unused card cannot replace uninitialized team member");
        var emptyTeams = new Fixture(); emptyTeams.Leaderboard.Fields["m_teams"] = SizedList(0, emptyTeams.TeamA);
        emptyTeams.Leaderboard.Fields["m_playerTiles"] = SizedList(1, emptyTeams.CardA);
        check(Read(emptyTeams).Value?.Summaries.Count == 0, "present empty current teams do not resurrect old tiles");
        var nullHero = new Fixture(); nullHero.CardA.Fields["m_playerHeroEntity"] = null;
        check(Read(nullHero).Value?.Summaries.Count == 1, "null hero means uninitialized card");
        var mismatch = new Fixture(); mismatch.MemberA.Fields["<TileInfo>k__BackingField"] = new Node(("m_entity", Hero(7)));
        check(Read(mismatch).Value == null, "member TileInfo and Entry must identify same player");
        var duplicate = new Fixture(); duplicate.MemberB.Fields["<Entry>k__BackingField"] = duplicate.CardA;
        duplicate.MemberB.Fields.Remove("<TileInfo>k__BackingField");
        check(Read(duplicate).Value == null, "duplicate initialized player cards fail closed");
        var unknown = new Fixture(); unknown.CardA.Fields["m_playerHeroEntity"] = Hero(8);
        check(Read(unknown).Value == null, "card ID must belong to exact raw roster");
        var duplicateAccounts = new Fixture(); duplicateAccounts.PlayerB.Fields["m_gameAccountId"] = duplicateAccounts.PlayerA.Fields["m_gameAccountId"];
        check(Read(duplicateAccounts).Value == null, "duplicate raw accounts fail closed");
        foreach(var count in new object[] { -1, 8, true })
        {
            var bad = new Fixture(); bad.CardA.Fields["m_overlay"] = new Node(("m_raceCounts", Map((17, count))));
            check(Read(bad).Value == null, "invalid native count is optional read failure: " + count);
        }
        foreach(var raceId in new[] { -1, 0, 1, 127, 999 })
        {
            var unsupported = new Fixture(); unsupported.CardA.Fields["m_overlay"] = new Node(("m_raceCounts", Map((new Node(("value__", raceId)), 1))));
            var result = Read(unsupported);
            check(result.Value == null && result.Errors.SequenceEqual(new[] { "native_warband_summary:unsupported_race" }),
                "unknown/blank race fails optional capability explicitly, never fabricated empty map: " + raceId);
        }
        var everyRace = new Fixture(); everyRace.CardA.Fields["m_overlay"] = new Node(("m_raceCounts",
            Map(new[] { 11, 14, 15, 17, 18, 20, 23, 24, 26, 43, 92, 126 }.Select(id => ((object)id, (object)0)).ToArray())));
        check(Read(everyRace).Value?.Summaries[0].Races.Count == 12, "native race allowlist includes every agreed protocol race");
        var tooManyWithAll = new Fixture(); tooManyWithAll.CardA.Fields["m_overlay"] = new Node(("m_raceCounts", Map((26, 4), (20, 4))));
        check(Read(tooManyWithAll).Value == null, "ALL plus a concrete race cannot exceed seven slots");
        var multipleSpecifics = new Fixture(); multipleSpecifics.CardA.Fields["m_overlay"] = new Node(("m_raceCounts", Map((26, 2), (17, 5), (20, 5))));
        check(Read(multipleSpecifics).Value?.Summaries[0].Races.Count == 3, "capacity checks each concrete race plus ALL, not sum of dual-race counts");
        var badKey = new Fixture(); badKey.CardA.Fields["m_overlay"] = new Node(("m_raceCounts", Map((new Node(("value__", true)), 1))));
        check(Read(badKey).Value == null, "race enum backing field must be an integer");
        var duplicateRace = new Fixture(); duplicateRace.CardA.Fields["m_overlay"] = new Node(("m_raceCounts", Map((17, 1), (17, 2))));
        check(Read(duplicateRace).Value == null, "duplicate active race slots are rejected");
        var bound = new Fixture(); bound.Races.Fields["touchedSlots"] = 65;
        check(Read(bound).Value == null, "native race slot traversal is bounded");
        var countMismatch = new Fixture(); countMismatch.Races.Fields["count"] = 4;
        check(Read(countMismatch).Value == null, "race count must match live link slots");
        var generation = new Fixture(); int generationReads = 0;
        generation.Races.Override = key => key == "generation" ? (true, ++generationReads) : (false, null);
        check(Read(generation).Value == null, "native map mutation during a read rejected");
        var version = new Fixture(); int versionReads = 0;
        version.MembersA.Override = key => key == "_version" ? (true, ++versionReads) : (false, null);
        check(Read(version).Value == null, "member list mutation rejected");
        var replacement = new Fixture(); int raceReads = 0;
        replacement.CardA.Override = key => key == "m_overlay"
            ? (true, new Node(("m_raceCounts", Map((17, ++raceReads))))) : (false, null);
        check(Read(replacement).Value == null, "double-read detects replaced cache with same map generation");
        var reordered = new Fixture(); int orderReads = 0;
        reordered.Leaderboard.Override = key => key == "m_teams" ? (true, ++orderReads == 1
            ? SizedList(2, reordered.TeamA, reordered.TeamB) : SizedList(2, reordered.TeamB, reordered.TeamA)) : (false, null);
        check(Read(reordered).Value?.Summaries.Count == 2, "stable semantic snapshot survives leaderboard reordering");
        check(Read(new Fixture(), null).Value?.GameUuid == Uuid, "raw UUID works without legacy lobby API");
        check(Read(new Fixture(), "bad").Value == null && Read(new Fixture(), Guid.NewGuid().ToString()).Value == null,
            "malformed or different expected game rejected");
        var backing = new Fixture(); backing.Entity.Fields["<Uuid>k__BackingField"] = Uuid.ToUpperInvariant(); backing.Entity.Fields.Remove("Uuid");
        check(Read(backing, null).Value?.GameUuid == Uuid.ToUpperInvariant(), "backing-field UUID text preserved exactly");
        var uuidRace = new Fixture(); int uuidReads = 0;
        uuidRace.Entity.Override = key => key == "Uuid" ? (true, ++uuidReads == 1 ? Uuid : Guid.NewGuid().ToString()) : (false, null);
        check(Read(uuidRace).Value == null, "game change during native read rejected");
        var conflicting = new Fixture(); conflicting.Entity.Fields["<Uuid>k__BackingField"] = Guid.NewGuid().ToString();
        check(Read(conflicting).Value == null, "conflicting UUID aliases rejected");
        var spectator = new Fixture(); spectator.Manager.Fields["m_spectator"] = true;
        check(Read(spectator).Value == null, "spectator native memory rejected");
        var spectatorUnknown = new Fixture(); spectatorUnknown.Manager.Fields.Remove("m_spectator");
        check(Read(spectatorUnknown).Value == null, "missing spectator state not defaulted false");
        var failure = new Fixture(); failure.Races.Override = _ => throw new InvalidOperationException("private native data");
        var failed = Read(failure);
        check(failed.Value == null && failed.Errors.Count == 1 && !failed.Errors[0].Contains("private native data"), "reader failure emits bounded diagnostic without native details");
        var errors = new List<string>();
        check(NativeWarbandSummaryReader.Read(new object(), Uuid, errors) == null
            && errors.SequenceEqual(new[] { "native_warband_summary:unsupported_reader" }), "unsupported library stays an optional capability failure");
        var noSummary = new Fixture(); noSummary.CardA.Fields.Remove("m_overlay");
        check(Read(noSummary).Value == null && noSummary.PlayerA.Fields.ContainsKey("m_gameAccountId"), "missing summary capability cannot destroy ordinary identity fields");
    }

    private sealed class Fixture
    {
        public FakeReader Reader { get; }
        public Node Manager { get; } = new(("m_spectator", false));
        public Node Entity { get; } = new(("Uuid", Uuid));
        public Node PlayerA { get; } = Player(10, 11);
        public Node PlayerB { get; } = Player(18446744073709551614, 77);
        public Node Races { get; } = Map((new Node(("value__", 26)), 1), (new Node(("value__", 20)), 2), (new Node(("value__", 17)), 2));
        public Node CardA { get; }
        public Node CardB { get; }
        public Node MemberA { get; }
        public Node MemberB { get; }
        public Node MembersA { get; }
        public Node TeamA { get; }
        public Node TeamB { get; }
        public Node Leaderboard { get; }
        public Fixture()
        {
            var heroA = Hero(1); var heroB = Hero(7);
            CardA = new Node(("m_playerHeroEntity", heroA), ("m_overlay", new Node(("m_raceCounts", Races))));
            CardB = new Node(("m_playerHeroEntity", heroB), ("m_overlay", new Node(("m_raceCounts", Map()))));
            MemberA = new Node(("<Entry>k__BackingField", CardA), ("<TileInfo>k__BackingField", new Node(("m_entity", heroA))));
            MemberB = new Node(("<Entry>k__BackingField", CardB), ("<TileInfo>k__BackingField", new Node(("m_entity", heroB))));
            var poison = new Node(); // Spare capacity is deliberately unreadable.
            MembersA = SizedList(1, MemberA, poison);
            TeamA = new Node(("m_teamMembers", MembersA), ("m_playerLeaderboardCards", SizedList(1, CardA, poison)));
            TeamB = new Node(("m_teamMembers", SizedList(1, MemberB, poison)), ("m_playerLeaderboardCards", SizedList(1, CardB, poison)));
            Leaderboard = new Node(("m_teams", SizedList(2, TeamB, TeamA, poison)));
            var root = new Node(("GameState", new Node(("s_instance", new Node(("m_gameEntity", Entity),
                ("m_playerInfoMap", Map((7, PlayerB), (1, PlayerA))))))),
                ("PlayerLeaderboardManager", new Node(("s_instance", Leaderboard))));
            Reader = new FakeReader(root, Manager);
        }
    }
    private static Node Player(ulong hi, ulong lo) => new(("m_gameAccountId", new Node(("<EntityId>k__BackingField", new Node(("high_", hi), ("low_", lo))))));
    private static Node Hero(int id) => new(("m_tags", new Node(("m_values", new Node(("_count", 2), ("_version", 1),
        ("_entries", new Slots(new Node(("hashCode", -1), ("key", 30), ("value", 99)),
            new Node(("hashCode", 30), ("key", 30), ("value", id)))))))));
    private static Node SizedList(int size, params object?[] items) => new(("_size", size), ("_version", 1), ("_items", new Slots(items)));
    private static Node Map(params (object Key, object Value)[] pairs)
    {
        var keys = new List<object?>(); var values = new List<object?>(); var links = new List<object?>();
        foreach(var pair in pairs)
        {
            keys.Add(999); values.Add(null); links.Add(new Node(("HashCode", 0)));
            keys.Add(pair.Key); values.Add(pair.Value); links.Add(new Node(("HashCode", int.MinValue | 1)));
        }
        return new Node(("count", pairs.Length), ("touchedSlots", keys.Count), ("generation", 1),
            ("keySlots", new Slots(keys.ToArray())), ("valueSlots", new Slots(values.ToArray())), ("linkSlots", new Slots(links.ToArray())));
    }
    private sealed class FakeReader
    {
        private MirrorObject Mirror { get; }
        private readonly Node manager;
        public FakeReader(Node root, Node manager) { Mirror = new MirrorObject(root); this.manager = manager; }
        private Node? GetService(string name) => name == "GameMgr" ? manager : null;
    }
    private sealed class MirrorObject(Node root) { public Node Root { get; } = root; }
    private sealed class Node
    {
        public Dictionary<string, object?> Fields { get; } = new();
        public Func<string, (bool Used, object? Value)>? Override { get; set; }
        public Node(params (string Key, object? Value)[] values) { foreach(var pair in values) Fields[pair.Key] = pair.Value; }
        public object? this[string key] { get { var result = Override?.Invoke(key); return result?.Used == true ? result.Value.Value : Fields[key]; } }
    }
    private sealed class Slots(params object?[] items)
    {
        public object? this[uint index] => items[index];
        public uint size() => (uint)items.Length;
    }
}
