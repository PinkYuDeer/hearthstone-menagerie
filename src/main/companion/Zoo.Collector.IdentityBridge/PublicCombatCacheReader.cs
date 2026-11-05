using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;

namespace Zoo.Collector.IdentityBridge;

// An independently implemented, bounded adapter over an already-open HearthMirror reader.
// It only reads fixed Mono fields. It never calls game methods or touches packet queues.
internal static class PublicCombatCacheReader
{
    internal sealed class Player
    {
        public int PlayerId { get; set; }
        public string Hi { get; set; } = "";
        public string Lo { get; set; } = "";
    }

    internal sealed class Entry
    {
        public int OwnerId { get; set; }
        public int OpponentId { get; set; }
        public int ListOrdinal { get; set; }
        public int? Damage { get; set; }
        public int? DamageTarget { get; set; }
        // The game's UI flag means either participant died, not necessarily the owner.
        public bool? IsDefeated { get; set; }
    }

    internal sealed class Snapshot
    {
        public string GameUuid { get; set; } = "";
        public List<Player> Players { get; } = new List<Player>();
        public List<Entry> Entries { get; } = new List<Entry>();
        public string Signature => string.Join(";", Players.Select(p => $"{p.PlayerId}/{p.Hi}/{p.Lo}"))
            + "|" + string.Join(";", Entries.Select(e => $"{e.OwnerId}/{e.OpponentId}/{e.ListOrdinal}/{e.Damage}/{e.DamageTarget}/{e.IsDefeated}"));
    }

    public static Snapshot? Read(object reader, string? expectedGameUuid, List<string> diagnostics)
    {
        try
        {
            // Legacy lobby APIs may fail on an auto-property field rename. A
            // missing lobby UUID may be read directly from the current GameState;
            // a supplied conflicting/malformed UUID may never be replaced.
            var expectedText = string.IsNullOrEmpty(expectedGameUuid) ? ReadUuidText(Root(reader)) : expectedGameUuid!;
            var expected = ParseUuid(expectedText);
            // Read twice: replacing the whole map can leave its generation unchanged.
            // The cache itself has no game UUID; this binds the observation to the current
            // game, not a claim that every cached row was source-stamped with that UUID.
            var first = ReadOnce(reader, expected);
            var second = ReadOnce(reader, expected);
            if(first.Signature != second.Signature) throw new CacheReadException("changed");
            // Downstream identity/session guards currently compare UUID strings
            // exactly. An optional read must not change an existing representation.
            second.GameUuid = expectedText;
            return second;
        }
        catch(Exception ex)
        {
            while(ex is TargetInvocationException && ex.InnerException != null) ex = ex.InnerException;
            diagnostics.Add("public_combat_cache:" + (ex is CacheReadException problem ? problem.Code : "unavailable"));
            return null;
        }
    }

    private static Snapshot ReadOnce(object reader, Guid expected)
    {
        const BindingFlags instance = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
        var root = Root(reader);
        var service = reader.GetType().GetMethod("GetService", instance, null, new[] { typeof(string) }, null);
        Require(service != null, "unsupported_reader");
        var gameMgr = service!.Invoke(reader, new object[] { "GameMgr" });
        Require(Field(gameMgr, "m_spectator") is bool spectator && !spectator, "spectator_or_unknown");
        CheckUuid(root!, expected);
        var state = Field(Field(root, "GameState"), "s_instance");
        var playerMap = Field(state, "m_playerInfoMap");
        var historyMap = Field(Field(Field(root, "PlayerLeaderboardManager"), "s_instance"), "m_combatHistory");
        var result = new Snapshot { GameUuid = expected.ToString("D") };
        foreach(var pair in Map(playerMap, 8))
        {
            var id = Number(pair.Key);
            Require(id > 0 && id <= 32, "invalid_player");
            var account = ReadAccount(Field(pair.Value, "m_gameAccountId"));
            account.PlayerId = id;
            result.Players.Add(account);
        }
        Require(result.Players.Count >= 2 && result.Players.Select(p => p.Hi + ":" + p.Lo).Distinct().Count() == result.Players.Count, "invalid_roster");
        result.Players.Sort((a, b) => a.PlayerId.CompareTo(b.PlayerId));
        var ids = new HashSet<int>(result.Players.Select(p => p.PlayerId));
        foreach(var pair in Map(historyMap, 8))
        {
            var owner = Number(pair.Key);
            Require(ids.Contains(owner), "unknown_owner");
            var list = pair.Value;
            var version = Number(Field(list, "_version"));
            var size = Number(Field(list, "_size"));
            Require(size >= 0 && size <= 32, "history_bound");
            var items = Field(list, "_items");
            Require(size == 0 || Capacity(items) >= size, "history_bound");
            for(var ordinal = 0; ordinal < size; ordinal++)
            {
                var row = At(items, ordinal);
                var rowOwner = Number(Field(row, "ownerId"));
                var opponent = Number(Field(row, "opponentId"));
                Require(rowOwner == owner && opponent != owner && ids.Contains(opponent), "invalid_combatant");
                // This adapter handles individual battlegrounds only. Missing mode fields
                // do not silently become zero and admit a different layout or duos game.
                Require(Number(Field(row, "ownerTeammateId")) == 0 && Number(Field(row, "opponentTeammateId")) == 0, "unsupported_mode");
                var damage = OptionalNumber(row, "damage");
                var target = OptionalNumber(row, "damageTarget");
                Require(!damage.HasValue || damage.Value >= 0 && damage.Value <= 1000000, "invalid_damage");
                Require(!target.HasValue || target.Value == owner || target.Value == opponent || target.Value == 100000, "invalid_damage_target");
                var defeated = OptionalField(row, "isDefeated");
                Require(defeated == null || defeated is bool, "invalid_defeated_flag");
                result.Entries.Add(new Entry { OwnerId = owner, OpponentId = opponent, ListOrdinal = ordinal,
                    Damage = damage, DamageTarget = target, IsDefeated = defeated as bool? });
            }
            Require(Number(Field(list, "_version")) == version && Number(Field(list, "_size")) == size, "changed");
        }
        result.Entries.Sort((a, b) => a.OwnerId != b.OwnerId ? a.OwnerId.CompareTo(b.OwnerId) : a.ListOrdinal.CompareTo(b.ListOrdinal));
        CheckUuid(root!, expected);
        var finalMgr = service.Invoke(reader, new object[] { "GameMgr" });
        Require(Field(finalMgr, "m_spectator") is bool finalSpectator && !finalSpectator, "spectator_or_unknown");
        return result;
    }

    private static void CheckUuid(object root, Guid expected)
    {
        Require(ReadUuid(root) == expected, "game_changed");
    }

    private static object Root(object reader)
    {
        const BindingFlags instance = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
        var mirror = reader.GetType().GetProperty("Mirror", instance)?.GetValue(reader, null);
        var root = mirror?.GetType().GetProperty("Root")?.GetValue(mirror, null);
        Require(root != null, "unsupported_reader");
        return root!;
    }

    private static Guid ReadUuid(object root)
        => ParseUuid(ReadUuidText(root));

    private static string ReadUuidText(object root)
    {
        var entity = Field(Field(Field(root, "GameState"), "s_instance"), "m_gameEntity");
        // These are fixed field names, not remote property invocation. Current
        // clients expose a compiler backing field; older adapters used Uuid.
        var backing = OptionalField(entity, "<Uuid>k__BackingField");
        var legacy = OptionalField(entity, "Uuid");
        var uuid = ParseUuid(backing ?? legacy);
        if(backing != null && legacy != null) Require(ParseUuid(legacy) == uuid, "game_changed");
        return (string)(backing ?? legacy)!;
    }

    private static Guid ParseUuid(object? value)
    {
        Require(value is string text && Guid.TryParse(text, out var parsed) && parsed != Guid.Empty, "game_changed");
        return Guid.Parse((string)value!);
    }

    private static Player ReadAccount(object? source)
    {
        var backing = OptionalField(source, "<EntityId>k__BackingField");
        var legacy = OptionalField(source, "EntityId");
        var account = ReadAccountWords(backing ?? legacy);
        if(backing != null && legacy != null)
        {
            var other = ReadAccountWords(legacy);
            Require(other.Hi == account.Hi && other.Lo == account.Lo, "changed");
        }
        return account;
    }

    private static Player ReadAccountWords(object? entityId)
    {
        var hi = Unsigned(Field(entityId, "high_"));
        var lo = Unsigned(Field(entityId, "low_"));
        Require(lo != 0, "invalid_account");
        return new Player { Hi = hi.ToString(CultureInfo.InvariantCulture), Lo = lo.ToString(CultureInfo.InvariantCulture) };
    }

    private static List<KeyValuePair<int, object>> Map(object? map, int maximumCount)
    {
        var count = Number(Field(map, "count"));
        var touched = Number(Field(map, "touchedSlots"));
        var generation = Number(Field(map, "generation"));
        Require(count >= 0 && count <= maximumCount && touched >= count && touched <= 64, "map_bound");
        var keys = Field(map, "keySlots");
        var values = Field(map, "valueSlots");
        var links = Field(map, "linkSlots");
        Require(touched == 0 || Capacity(keys) >= touched && Capacity(values) >= touched && Capacity(links) >= touched, "map_bound");
        var result = new List<KeyValuePair<int, object>>();
        var seen = new HashSet<int>();
        for(var index = 0; index < touched; index++)
        {
            var hash = Number(Field(At(links, index), "HashCode"));
            if((unchecked((uint)hash) & 0x80000000U) == 0) continue;
            var key = Number(At(keys, index));
            var value = At(values, index);
            Require(value != null && seen.Add(key), "invalid_map_slot");
            result.Add(new KeyValuePair<int, object>(key, value!));
        }
        Require(result.Count == count && Number(Field(map, "generation")) == generation
            && Number(Field(map, "count")) == count && Number(Field(map, "touchedSlots")) == touched, "changed");
        return result;
    }

    private static object? Field(object? source, string field)
    {
        Require(source != null, "missing_field");
        var indexer = source!.GetType().GetProperty("Item", new[] { typeof(string) });
        Require(indexer != null, "missing_field");
        return indexer!.GetValue(source, new object[] { field });
    }

    private static object? OptionalField(object? source, string field)
    {
        try { return Field(source, field); }
        catch { return null; } // Not observed is distinct from false or zero.
    }

    private static object? At(object? array, int index)
    {
        Require(array != null && index >= 0, "missing_array");
        var item = array!.GetType().GetProperty("Item", new[] { typeof(uint) });
        Require(item != null, "missing_array");
        return item!.GetValue(array, new object[] { (uint)index });
    }

    private static int Capacity(object? array)
    {
        Require(array != null, "missing_array");
        var size = array!.GetType().GetMethod("size", Type.EmptyTypes);
        Require(size != null, "missing_array");
        var value = Number(size!.Invoke(array, null));
        Require(value >= 0 && value <= 256, "array_bound");
        return value;
    }

    private static int? OptionalNumber(object? row, string field)
    {
        var value = OptionalField(row, field);
        return value == null ? (int?)null : Number(value);
    }

    private static int Number(object? value)
    {
        Require(value is sbyte || value is byte || value is short || value is ushort || value is int || value is uint || value is long || value is ulong, "invalid_integer");
        // HashCode is signed Int32; do not coerce a missing/boolean field into zero.
        return checked((int)Convert.ToInt64(value, CultureInfo.InvariantCulture));
    }

    private static ulong Unsigned(object? value)
    {
        Require(value is sbyte || value is byte || value is short || value is ushort || value is int || value is uint || value is long || value is ulong, "invalid_account");
        return Convert.ToUInt64(value, CultureInfo.InvariantCulture);
    }

    private static void Require(bool valid, string code) { if(!valid) throw new CacheReadException(code); }
    private sealed class CacheReadException : Exception
    {
        public string Code { get; }
        public CacheReadException(string code) { Code = code; }
    }
}
