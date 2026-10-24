using Zoo.Collector.IdentityBridge;

internal static class PublicCombatCacheChecks
{
    internal static void Run(Action<bool, string> check)
    {
        const string uuid = "e39403f3-302b-4926-bdad-53b7fcfaf470";
        (PublicCombatCacheReader.Snapshot? Value, List<string> Errors) Read(Fixture fixture, string? expected = uuid)
        {
            var errors = new List<string>();
            return (PublicCombatCacheReader.Read(fixture.Reader, expected, errors), errors);
        }
        var sparse = new Fixture();
        var success = Read(sparse);
        check(success.Errors.Count == 0 && success.Value?.Players.Count == 2, "memory cache binds sparse actual player map");
        check(success.Value?.Players[0].PlayerId == 1 && success.Value.Players[1].PlayerId == 7, "memory IDs are map keys, not array order");
        check(success.Value?.Players[1].Hi == "18446744073709551614" && success.Value.Players[1].Lo == "77", "memory account retains both unsigned words exactly");
        check(success.Value?.Entries.Count == 2 && success.Value.Entries.All(e => e.ListOrdinal == 0), "memory cache keeps both owner views, zero based ordinals");
        check(success.Value?.Entries[0].Damage == 3 && success.Value.Entries[1].Damage == 5, "memory preserves asymmetric simultaneous damage");
        check(success.Value?.Entries[0].IsDefeated == true && success.Value.Entries[1].IsDefeated == true, "memory UI OR flag stays raw, no victim assertion");
        var absent = new Fixture();
        absent.RowA.Fields.Remove("damage"); absent.RowA.Fields.Remove("damageTarget"); absent.RowA.Fields.Remove("isDefeated");
        var unknown = Read(absent).Value?.Entries[0];
        check(unknown != null && unknown.Damage == null && unknown.DamageTarget == null && unknown.IsDefeated == null, "missing optional fields stay unknown");
        var zero = new Fixture(); zero.RowA.Fields["damage"] = 0; zero.RowA.Fields["damageTarget"] = 100000;
        check(Read(zero).Value?.Entries[0].Damage == 0, "observed zero and NO_DAMAGE_TARGET retained");
        check(Read(new Fixture(), null).Value?.GameUuid == uuid, "memory can read current UUID when legacy lobby API is unavailable");
        check(Read(new Fixture(), "bad").Value == null, "memory refuses malformed UUID");
        check(Read(new Fixture(), Guid.NewGuid().ToString()).Errors.SequenceEqual(new[] { "public_combat_cache:game_changed" }), "memory rejects wrong game");
        var backingUuid = new Fixture(); backingUuid.Entity.Fields.Remove("Uuid"); backingUuid.Entity.Fields["<Uuid>k__BackingField"] = uuid;
        check(Read(backingUuid).Value?.GameUuid == uuid, "memory supports actual UUID auto-property backing field");
        check(Read(backingUuid, null).Value?.GameUuid == uuid, "raw current UUID survives absent legacy lobby UUID");
        var conflictingUuid = new Fixture(); conflictingUuid.Entity.Fields["<Uuid>k__BackingField"] = Guid.NewGuid().ToString();
        check(Read(conflictingUuid).Value == null, "conflicting backing and legacy UUID fail closed");
        var missingUuid = new Fixture(); missingUuid.Entity.Fields.Remove("Uuid");
        check(Read(missingUuid, null).Value == null, "missing current UUID cannot establish cache association");
        var uppercase = new Fixture(); uppercase.Entity.Fields["Uuid"] = uuid.ToUpperInvariant();
        check(Read(uppercase, null).Value?.GameUuid == uuid.ToUpperInvariant(), "raw UUID representation is preserved when lobby API is absent");
        uppercase.RowA.Fields["ownerId"] = 7;
        check(Read(uppercase, uuid.ToUpperInvariant()).Value == null, "optional cache failure does not create a replacement UUID");
        uppercase.RowA.Fields["ownerId"] = 1;
        check(Read(uppercase, uuid.ToUpperInvariant()).Value?.GameUuid == uuid.ToUpperInvariant(), "cache recovery preserves prior uppercase ordinary identity UUID");
        var spectator = new Fixture(); spectator.Manager.Fields["m_spectator"] = true;
        check(Read(spectator).Value == null, "memory rejects spectator");
        var unknownSpectator = new Fixture(); unknownSpectator.Manager.Fields.Remove("m_spectator");
        check(Read(unknownSpectator).Value == null, "unknown spectator state never defaults false");
        var duo = new Fixture(); duo.RowA.Fields["ownerTeammateId"] = 2;
        check(Read(duo).Value == null, "memory rejects unsupported duo layout");
        var unknownMode = new Fixture(); unknownMode.RowA.Fields.Remove("opponentTeammateId");
        check(Read(unknownMode).Value == null, "memory requires known mode fields");
        var invalidOwner = new Fixture(); invalidOwner.RowA.Fields["ownerId"] = 7;
        check(Read(invalidOwner).Value == null, "memory rejects owner and map key disagreement");
        var unknownOpponent = new Fixture(); unknownOpponent.RowA.Fields["opponentId"] = 8;
        check(Read(unknownOpponent).Value == null, "memory rejects unbound opponent");
        var same = new Fixture(); same.RowA.Fields["opponentId"] = 1;
        check(Read(same).Value == null, "memory rejects self opponent");
        var negative = new Fixture(); negative.RowA.Fields["damage"] = -1;
        check(Read(negative).Value == null, "memory rejects negative damage");
        var nonInteger = new Fixture(); nonInteger.RowA.Fields["damage"] = true;
        check(Read(nonInteger).Value == null, "memory does not convert bool to numeric damage");
        var badTarget = new Fixture(); badTarget.RowA.Fields["damageTarget"] = 8;
        check(Read(badTarget).Value == null, "memory rejects damage target outside pair");
        var historyBound = new Fixture(); historyBound.ListA.Fields["_size"] = 33;
        check(Read(historyBound).Value == null, "memory limits each owner history to 32");
        var slotsBound = new Fixture(); slotsBound.History.Fields["touchedSlots"] = 65;
        check(Read(slotsBound).Value == null, "memory limits scanned map slots");
        var stale = new Fixture(); stale.History.Fields["count"] = 3;
        check(Read(stale).Value == null, "memory detects active count mismatch");
        var generation = new Fixture(); var reads = 0;
        generation.History.Override = key => key == "generation" ? (true, ++reads) : (false, null);
        check(Read(generation).Value == null, "memory rejects map mutation during read");
        var version = new Fixture(); var versionReads = 0;
        version.ListA.Override = key => key == "_version" ? (true, ++versionReads) : (false, null);
        check(Read(version).Value == null, "memory rejects list mutation during read");
        var uuidRace = new Fixture(); var uuidReads = 0;
        uuidRace.Entity.Override = key => key == "Uuid" ? (true, ++uuidReads == 1 ? uuid : Guid.NewGuid().ToString()) : (false, null);
        check(Read(uuidRace).Value == null, "memory rejects UUID transition during read");
        var mapReplacement = new Fixture(); var damageReads = 0;
        mapReplacement.RowA.Override = key => key == "damage" ? (true, ++damageReads) : (false, null);
        check(Read(mapReplacement).Value == null, "double read detects replacement without generation change");
        var duplicate = new Fixture(); duplicate.PlayerB.Fields["m_gameAccountId"] = duplicate.PlayerA.Fields["m_gameAccountId"];
        check(Read(duplicate).Value == null, "memory rejects duplicate account mappings");
        var backingAccount = new Fixture(); var rawAccount = (Node)backingAccount.PlayerA.Fields["m_gameAccountId"]!;
        rawAccount.Fields["<EntityId>k__BackingField"] = rawAccount.Fields["EntityId"]; rawAccount.Fields.Remove("EntityId");
        check(Read(backingAccount).Value?.Players[0].Lo == "11", "memory supports raw account auto-property backing field");
        var conflictingAccount = new Fixture(); var conflict = (Node)conflictingAccount.PlayerA.Fields["m_gameAccountId"]!;
        conflict.Fields["<EntityId>k__BackingField"] = new Node(("high_", 10UL), ("low_", 12UL));
        check(Read(conflictingAccount).Value == null, "memory refuses conflicting account alias values");
        var missing = new List<string>();
        check(PublicCombatCacheReader.Read(new object(), uuid, missing) == null && missing.Single() == "public_combat_cache:unsupported_reader", "unsupported reader is an optional fixed-code failure");
        var error = new Fixture(); error.RowA.Override = _ => throw new InvalidOperationException("private game data");
        var failure = Read(error);
        check(failure.Value == null && !string.Join(";", failure.Errors).Contains("private game data"), "memory diagnostics never expose native exception details");
    }

    private sealed class Fixture
    {
        public FakeReader Reader { get; }
        public Node Manager { get; } = new(("m_spectator", false));
        public Node Entity { get; } = new(("Uuid", "e39403f3-302b-4926-bdad-53b7fcfaf470"));
        public Node RowA { get; } = Row(1, 7, 3, 1);
        public Node RowB { get; } = Row(7, 1, 5, 7);
        public Node PlayerA { get; } = Player(10, 11);
        public Node PlayerB { get; } = Player(18446744073709551614UL, 77);
        public Node ListA { get; }
        public Node History { get; }
        public Fixture()
        {
            ListA = List(RowA);
            // Active slots deliberately occur beyond count; stale slot 0 is ignored.
            History = Map(1, ListA, 7, List(RowB));
            var players = Map(7, PlayerB, 1, PlayerA);
            var root = new Node(("GameState", new Node(("s_instance", new Node(("m_gameEntity", Entity), ("m_playerInfoMap", players))))),
                ("PlayerLeaderboardManager", new Node(("s_instance", new Node(("m_combatHistory", History))))));
            Reader = new FakeReader(root, Manager);
        }
        private static Node Row(int owner, int opponent, int damage, int target) => new(("ownerId", owner), ("opponentId", opponent),
            ("ownerTeammateId", 0), ("opponentTeammateId", 0), ("damage", damage), ("damageTarget", target), ("isDefeated", true));
        private static Node Player(ulong hi, ulong lo) => new(("m_gameAccountId", new Node(("EntityId", new Node(("high_", hi), ("low_", lo))))));
        private static Node List(params object[] rows) => new(("_size", rows.Length), ("_version", 1), ("_items", new Slots(rows)));
        private static Node Map(int keyA, object a, int keyB, object b) => new(("count", 2), ("touchedSlots", 4), ("generation", 1),
            ("keySlots", new Slots(99, keyA, 98, keyB)), ("valueSlots", new Slots(null, a, null, b)),
            ("linkSlots", new Slots(new Node(("HashCode", 0)), new Node(("HashCode", int.MinValue | keyA)),
                new Node(("HashCode", 0)), new Node(("HashCode", int.MinValue | keyB)))));
    }

    private sealed class FakeReader
    {
        private FakeMirror Mirror { get; }
        private readonly Node manager;
        public FakeReader(Node root, Node manager) { Mirror = new FakeMirror(root); this.manager = manager; }
        private Node? GetService(string name) => name == "GameMgr" ? manager : null;
    }
    private sealed class FakeMirror
    {
        public Node Root { get; }
        public FakeMirror(Node root) { Root = root; }
    }
    private sealed class Node
    {
        public Dictionary<string, object?> Fields { get; } = new();
        public Func<string, (bool Used, object? Value)>? Override { get; set; }
        public Node(params (string Key, object? Value)[] values) { foreach(var v in values) Fields[v.Key] = v.Value; }
        public object? this[string key] { get { var result = Override?.Invoke(key); return result?.Used == true ? result.Value.Value : Fields[key]; } }
    }
    private sealed class Slots
    {
        private readonly object?[] items;
        public Slots(params object?[] items) { this.items = items; }
        public object? this[uint index] => items[index];
        public uint size() => (uint)items.Length;
    }
}
