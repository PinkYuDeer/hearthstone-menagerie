using System;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;

namespace Zoo.Collector.IdentityBridge;

/// <summary>Optional, read-only presence lookup for accounts already in the lobby.</summary>
internal sealed class PresenceIdentityReader
{
    private readonly object reader;
    private readonly Dictionary<object, Dictionary<Tuple<ulong, ulong>, object>> maps = new();
    private object? presence;
    private object? gameAccounts;
    private object? players;
    private bool initialized;
    private bool playersInitialized;

    public PresenceIdentityReader(object reader) => this.reader = reader;

    public string? Resolve(object account, out string source)
    {
        source = "unresolved";
        var hi = Convert.ToUInt64(account.GetType().GetProperty("Hi")?.GetValue(account, null), CultureInfo.InvariantCulture);
        var lo = Convert.ToUInt64(account.GetType().GetProperty("Lo")?.GetValue(account, null), CultureInfo.InvariantCulture);
        if (lo == 0) return null;
        if (!initialized)
        {
            initialized = true;
            var mirror = reader.GetType().GetProperty("Mirror", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)
                ?.GetValue(reader, null);
            dynamic? root = mirror?.GetType().GetProperty("Root")?.GetValue(mirror, null);
            presence = root == null ? null : root["BnetPresenceMgr"]?["s_instance"];
            if (presence != null) gameAccounts = ((dynamic)presence)["m_gameAccounts"];
        }
        if (presence == null) return null;
        var gameKey = Tuple.Create(hi, lo);
        dynamic? gameAccount = Find(gameAccounts, gameKey);
        if (gameAccount == null) return null;
        if (!Consistent((object?)gameAccount["m_id"], gameKey)) return null;
        var tag = ReadTag((object?)gameAccount["m_battleTag"]);
        if (tag != null) { source = "presence_game_account"; return tag; }

        // HSMod's copy path goes through the owner/player account. Friends may
        // have a tag on that account while the game-account tag is absent.
        var owner = Key((object?)gameAccount["m_ownerId"]);
        if (owner == null) return null;
        if (!playersInitialized)
        {
            playersInitialized = true;
            players = ((dynamic)presence)["m_players"];
        }
        dynamic? player = Find(players, owner);
        if (player == null) return null;
        if (!Consistent((object?)player["m_accountId"], owner)) return null;
        dynamic? playerAccount = player["m_account"];
        if (playerAccount != null)
        {
            if (!Consistent((object?)playerAccount["m_id"], owner)) return null;
            tag = ReadTag((object?)playerAccount["m_battleTag"]);
            if (tag != null && Consistent((object?)gameAccount["m_ownerId"], owner))
                { source = "presence_player_account"; return tag; }
        }
        // Only the exact observed game account can donate a fallback. Never
        // select the first game account or merge players by nickname/hero.
        dynamic? attachedGame = Find((object?)player["m_gameAccounts"], gameKey);
        if (attachedGame == null) return null;
        dynamic attached = attachedGame!;
        if (!Consistent((object?)attached["m_id"], gameKey)
            || !Consistent((object?)attached["m_ownerId"], owner)
            || !Consistent((object?)gameAccount["m_ownerId"], owner)) return null;
        tag = ReadTag((object?)attached["m_battleTag"]);
        if (tag != null) source = "presence_player_game_account";
        return tag;
    }

    private object? Find(object? mapObject, Tuple<ulong, ulong> key)
    {
        if (mapObject == null) return null;
        if (!maps.TryGetValue(mapObject, out var entries))
        {
            entries = new Dictionary<Tuple<ulong, ulong>, object>();
            var ambiguous = new HashSet<Tuple<ulong, ulong>>();
            dynamic map = mapObject;
            object? keySlots = map["keySlots"];
            object? valueSlots = map["valueSlots"];
            if (keySlots == null || valueSlots == null) return null;
            dynamic keys = keySlots;
            dynamic values = valueSlots;
            var count = Convert.ToUInt32(keys.size(), CultureInfo.InvariantCulture);
            // A corrupt/incompatible view must not cause unbounded memory reads.
            if (count > 8192 || count != Convert.ToUInt32(values.size(), CultureInfo.InvariantCulture))
                throw new InvalidOperationException("presence_map_size_invalid");
            for (uint index = 0; index < count; index++)
            {
                var entryKey = Key((object?)keys[index]);
                object? value = values[index];
                if (entryKey == null || value == null || !entryKey.Equals(Key((object?)keys[index]))) continue;
                if (entries.ContainsKey(entryKey)) ambiguous.Add(entryKey);
                else entries.Add(entryKey, value);
            }
            foreach (var duplicate in ambiguous) entries.Remove(duplicate);
            maps.Add(mapObject, entries);
        }
        return entries.TryGetValue(key, out var result) ? result : null;
    }

    private static bool Consistent(object? value, Tuple<ulong, ulong> expected) =>
        expected.Equals(Key(value));

    private static Tuple<ulong, ulong>? Key(object? valueObject)
    {
        if (valueObject == null) return null;
        dynamic value = valueObject;
        dynamic? entity = value["EntityId"];
        if (entity == null) return null;
        object? hi = entity["high_"];
        object? lo = entity["low_"];
        if (hi == null || lo == null) return null;
        var high = Convert.ToUInt64(hi, CultureInfo.InvariantCulture);
        var low = Convert.ToUInt64(lo, CultureInfo.InvariantCulture);
        return low == 0 ? null : Tuple.Create(high, low);
    }

    private static string? ReadTag(object? tagObject)
    {
        if (tagObject == null) return null;
        dynamic tag = tagObject;
        object? name = tag["m_name"];
        object? number = tag["m_number"];
        return ParticipantIdentityFallback.FullTag(name?.ToString(), number?.ToString());
    }
}
