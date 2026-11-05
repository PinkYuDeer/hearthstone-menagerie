using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;
using Zoo.Collector.Core;

namespace Zoo.Collector.IdentityBridge;

// Reads the client's native race-count cache, never game methods, UI text or minion lists.
internal static class NativeWarbandSummaryReader
{
    internal sealed class Player
    {
        public int PlayerId { get; set; }
        public string Hi { get; set; } = "";
        public string Lo { get; set; } = "";
    }
    internal sealed class RaceCount
    {
        public int RaceId { get; set; }
        public int Count { get; set; }
    }
    internal sealed class Summary
    {
        public int PlayerId { get; set; }
        // Empty is an observed empty cache, not a mixed warband or a count of zero minions.
        public List<RaceCount> Races { get; set; } = new List<RaceCount>();
    }
    internal sealed class Snapshot
    {
        public string GameUuid { get; set; } = "";
        public List<Player> Players { get; } = new List<Player>();
        public List<Summary> Summaries { get; } = new List<Summary>();
        public string Signature => string.Join(";", Players.Select(p => $"{p.PlayerId}/{p.Hi}/{p.Lo}"))
            + "|" + string.Join(";", Summaries.Select(p => p.PlayerId + ":"
                + string.Join(",", p.Races.Select(r => $"{r.RaceId}/{r.Count}"))));
    }

    public static Snapshot? Read(object reader, string? expectedGameUuid, List<string> diagnostics)
    {
        try
        {
            var expectedText = string.IsNullOrEmpty(expectedGameUuid) ? UuidText(Root(reader)) : expectedGameUuid!;
            var expected = Uuid(expectedText);
            var first = ReadOnce(reader, expected);
            var second = ReadOnce(reader, expected);
            Require(first.Signature == second.Signature, "changed");
            second.GameUuid = expectedText; // Preserve existing exact protocol UUID representation.
            return second;
        }
        catch(Exception ex)
        {
            while(ex is TargetInvocationException && ex.InnerException != null) ex = ex.InnerException;
            diagnostics.Add("native_warband_summary:" + (ex is ReadException problem ? problem.Code : "unavailable"));
            return null;
        }
    }

    private static Snapshot ReadOnce(object reader, Guid expected)
    {
        const BindingFlags flags = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
        var root = Root(reader);
        var service = reader.GetType().GetMethod("GetService", flags, null, new[] { typeof(string) }, null);
        Require(service != null, "unsupported_reader");
        CheckSpectator(service!.Invoke(reader, new object[] { "GameMgr" }));
        Require(Uuid(UuidText(root)) == expected, "game_changed");
        var state = Field(Field(root, "GameState"), "s_instance");
        var roster = Map(Field(state, "m_playerInfoMap"), 8, 64, false);
        var result = new Snapshot();
        foreach(var pair in roster)
        {
            Require(pair.Key > 0 && pair.Key <= 32, "invalid_player");
            var account = Account(Field(pair.Value, "m_gameAccountId"));
            account.PlayerId = pair.Key;
            result.Players.Add(account);
        }
        Require(result.Players.Count >= 2 && result.Players.Select(p => p.Hi + ":" + p.Lo).Distinct().Count()
            == result.Players.Count, "invalid_roster");
        result.Players.Sort((a, b) => a.PlayerId.CompareTo(b.PlayerId));
        var ids = new HashSet<int>(result.Players.Select(p => p.PlayerId));
        var manager = Field(Field(root, "PlayerLeaderboardManager"), "s_instance");
        var teams = OptionalField(manager, "m_teams");
        if(teams != null)
        {
            foreach(var team in List(teams, 8))
            {
                if(team == null) continue;
                var members = OptionalField(team, "m_teamMembers");
                var cards = OptionalField(team, "m_playerLeaderboardCards");
                if(members == null)
                {
                    // Older team layouts expose only the valid card list. Never scan spare capacity.
                    foreach(var card in List(cards, 2)) AddCard(result, ids, card, null);
                    continue;
                }
                var initializedMembers = List(members, 2);
                List<object?>? initializedCards = null;
                for(var index = 0; index < initializedMembers.Count; index++)
                {
                    var member = initializedMembers[index];
                    if(member == null) continue;
                    var entry = OptionalField(member, "<Entry>k__BackingField") ?? OptionalField(member, "Entry");
                    var tile = OptionalField(member, "<TileInfo>k__BackingField") ?? OptionalField(member, "TileInfo");
                    var tileEntity = OptionalField(tile, "m_entity");
                    if(entry == null && tileEntity != null && cards != null)
                    {
                        initializedCards = initializedCards ?? List(cards, 2);
                        if(index < initializedCards.Count) entry = initializedCards[index];
                    }
                    AddCard(result, ids, entry, tileEntity);
                }
            }
        }
        else foreach(var tile in List(Field(manager, "m_playerTiles"), 8)) AddCard(result, ids, tile, null);
        result.Summaries.Sort((a, b) => a.PlayerId.CompareTo(b.PlayerId));
        Require(Uuid(UuidText(root)) == expected, "game_changed");
        CheckSpectator(service.Invoke(reader, new object[] { "GameMgr" }));
        return result;
    }

    private static void AddCard(Snapshot result, HashSet<int> ids, object? card, object? tileEntity)
    {
        if(card == null) return;
        var hero = OptionalField(card, "m_playerHeroEntity") ?? OptionalField(card, "m_entity");
        if(hero == null) return; // Allocated, uninitialized UI card is not a player.
        var id = PlayerId(hero);
        Require(ids.Contains(id), "unknown_player");
        Require(tileEntity == null || PlayerId(tileEntity) == id, "member_mismatch");
        Require(result.Summaries.All(p => p.PlayerId != id), "duplicate_player");
        var overlay = OptionalField(card, "m_overlay");
        var map = overlay != null ? Field(overlay, "m_raceCounts") : Field(card, "m_raceCounts");
        var races = Map(map, 32, 64, true).Select(pair =>
        {
            var count = Number(pair.Value);
            Require(NativeWarbandRaceRules.IsKnown(pair.Key), "unsupported_race");
            Require(count >= 0 && count <= 7, "invalid_race_count");
            return new RaceCount { RaceId = pair.Key, Count = count };
        }).OrderBy(r => r.RaceId).ToList();
        Require(NativeWarbandRaceRules.Valid(races.Select(r => new KeyValuePair<int, int>(r.RaceId, r.Count))), "invalid_race_count");
        result.Summaries.Add(new Summary { PlayerId = id, Races = races });
    }

    private static int PlayerId(object entity)
    {
        var values = Field(Field(entity, "m_tags"), "m_values");
        var count = Number(Field(values, "_count"));
        var version = Number(Field(values, "_version"));
        Require(count >= 0 && count <= 1024, "tag_bound");
        var entries = Field(values, "_entries");
        Require(count == 0 || Capacity(entries, 2048) >= count, "tag_bound");
        int? id = null;
        for(var index = 0; index < count; index++)
        {
            var row = At(entries, index);
            var hash = Field(row, "hashCode");
            // Older Mono uses signed negative hashes for free slots; newer layouts
            // use unsigned hashes and a next value below -1 for removed slots.
            if(hash is int signed && signed < 0) continue;
            Require(hash is int || hash is uint, "invalid_tag_slot");
            var next = OptionalField(row, "next");
            if(next != null && Number(next) < -1) continue;
            if(Number(Field(row, "key")) != 30) continue; // GAME_TAG.PLAYER_ID
            Require(!id.HasValue, "duplicate_player_tag");
            id = Number(Field(row, "value"));
        }
        Require(Number(Field(values, "_count")) == count && Number(Field(values, "_version")) == version, "changed");
        Require(id > 0 && id <= 32, "invalid_player");
        return id!.Value;
    }

    private static List<KeyValuePair<int, object>> Map(object? map, int maximum, int maximumSlots, bool enumKeys)
    {
        var count = Number(Field(map, "count"));
        var touched = Number(Field(map, "touchedSlots"));
        var generation = Number(Field(map, "generation"));
        Require(count >= 0 && count <= maximum && touched >= count && touched <= maximumSlots, "map_bound");
        var keys = Field(map, "keySlots"); var values = Field(map, "valueSlots"); var links = Field(map, "linkSlots");
        Require(touched == 0 || Capacity(keys, maximumSlots) >= touched && Capacity(values, maximumSlots) >= touched
            && Capacity(links, maximumSlots) >= touched, "map_bound");
        var result = new List<KeyValuePair<int, object>>();
        var seen = new HashSet<int>();
        for(var index = 0; index < touched; index++)
        {
            var hash = Number(Field(At(links, index), "HashCode"));
            if((unchecked((uint)hash) & 0x80000000U) == 0) continue;
            var rawKey = At(keys, index);
            var key = enumKeys && !IsNumber(rawKey) ? Number(Field(rawKey, "value__")) : Number(rawKey);
            var value = At(values, index);
            Require(value != null && seen.Add(key), "invalid_map_slot");
            result.Add(new KeyValuePair<int, object>(key, value!));
        }
        Require(result.Count == count && Number(Field(map, "generation")) == generation
            && Number(Field(map, "count")) == count && Number(Field(map, "touchedSlots")) == touched, "changed");
        return result;
    }

    private static List<object?> List(object? list, int maximum)
    {
        var size = Number(Field(list, "_size")); var version = Number(Field(list, "_version"));
        Require(size >= 0 && size <= maximum, "list_bound");
        var items = Field(list, "_items");
        Require(size == 0 || Capacity(items, 32) >= size, "list_bound");
        var result = new List<object?>();
        for(var index = 0; index < size; index++) result.Add(At(items, index));
        Require(Number(Field(list, "_size")) == size && Number(Field(list, "_version")) == version, "changed");
        return result;
    }

    private static Player Account(object? source)
    {
        var backing = OptionalField(source, "<EntityId>k__BackingField");
        var legacy = OptionalField(source, "EntityId");
        var value = AccountWords(backing ?? legacy);
        if(backing != null && legacy != null)
        {
            var other = AccountWords(legacy);
            Require(other.Hi == value.Hi && other.Lo == value.Lo, "changed");
        }
        return value;
    }
    private static Player AccountWords(object? source)
    {
        var hi = Unsigned(Field(source, "high_")); var lo = Unsigned(Field(source, "low_"));
        Require(lo != 0, "invalid_account");
        return new Player { Hi = hi.ToString(CultureInfo.InvariantCulture), Lo = lo.ToString(CultureInfo.InvariantCulture) };
    }
    private static string UuidText(object root)
    {
        var entity = Field(Field(Field(root, "GameState"), "s_instance"), "m_gameEntity");
        var backing = OptionalField(entity, "<Uuid>k__BackingField"); var legacy = OptionalField(entity, "Uuid");
        Uuid(backing ?? legacy);
        if(backing != null && legacy != null) Require(Uuid(backing) == Uuid(legacy), "game_changed");
        return (string)(backing ?? legacy)!;
    }
    private static Guid Uuid(object? value)
    {
        Require(value is string text && Guid.TryParse(text, out var parsed) && parsed != Guid.Empty, "game_changed");
        return Guid.Parse((string)value!);
    }
    private static object Root(object reader)
    {
        const BindingFlags flags = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
        var mirror = reader.GetType().GetProperty("Mirror", flags)?.GetValue(reader, null);
        var root = mirror?.GetType().GetProperty("Root")?.GetValue(mirror, null);
        Require(root != null, "unsupported_reader");
        return root!;
    }
    private static void CheckSpectator(object? manager)
        => Require(Field(manager, "m_spectator") is bool spectator && !spectator, "spectator_or_unknown");
    private static object? Field(object? source, string field)
    {
        Require(source != null, "missing_field");
        var item = source!.GetType().GetProperty("Item", new[] { typeof(string) });
        Require(item != null, "missing_field");
        return item!.GetValue(source, new object[] { field });
    }
    private static object? OptionalField(object? source, string field)
    {
        try { return Field(source, field); }
        catch { return null; }
    }
    private static object? At(object? array, int index)
    {
        Require(array != null && index >= 0, "missing_array");
        var item = array!.GetType().GetProperty("Item", new[] { typeof(uint) });
        Require(item != null, "missing_array");
        return item!.GetValue(array, new object[] { (uint)index });
    }
    private static int Capacity(object? array, int maximum)
    {
        Require(array != null, "missing_array");
        var size = array!.GetType().GetMethod("size", Type.EmptyTypes);
        Require(size != null, "missing_array");
        var count = Number(size!.Invoke(array, null));
        Require(count >= 0 && count <= maximum, "array_bound");
        return count;
    }
    private static bool IsNumber(object? value) => value is sbyte || value is byte || value is short || value is ushort
        || value is int || value is uint || value is long || value is ulong;
    private static int Number(object? value)
    {
        Require(IsNumber(value), "invalid_integer");
        return checked((int)Convert.ToInt64(value, CultureInfo.InvariantCulture));
    }
    private static ulong Unsigned(object? value)
    {
        Require(IsNumber(value), "invalid_account");
        return Convert.ToUInt64(value, CultureInfo.InvariantCulture);
    }
    private static void Require(bool condition, string code) { if(!condition) throw new ReadException(code); }
    private sealed class ReadException : Exception
    {
        public string Code { get; }
        public ReadException(string code) { Code = code; }
    }
}
