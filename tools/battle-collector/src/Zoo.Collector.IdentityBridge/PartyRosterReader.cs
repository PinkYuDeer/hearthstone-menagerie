using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;

namespace Zoo.Collector.IdentityBridge;

/// <summary>
/// Read-only Battlegrounds party roster: <c>BaconParty.s_instance.m_memberInfo</c> for
/// slot status/accounts and <c>m_partyPlanner.m_dataModels</c> for other members' names
/// and Duos ratings. Values are copied into plain inputs and mapped by
/// <see cref="PartyRosterMapping"/>.
/// </summary>
internal static class PartyRosterReader
{
    // A corrupt/incompatible view must not cause unbounded memory reads.
    private const uint MaxPlannerModels = 16;

    public sealed class Result
    {
        public List<PartyMemberDto> Members { get; } = new();
        /// <summary>True when the roster itself could not be read; members are then empty.</summary>
        public bool Failed { get; set; }
    }

    /// <summary>
    /// Reads the roster from a HearthMirror reflection object. No party UI is a normal empty
    /// result. Structural failures empty the roster; optional lookups (planner names, friend
    /// tags) only add bounded diagnostics. Diagnostics never contain names or accounts.
    /// </summary>
    /// <param name="tagCache">Optional per-session cache of friend-tag lookups (watch mode); null results are cached too.</param>
    public static Result Read(object reader, PartySelfInput? self, List<string> errors,
        Dictionary<Tuple<ulong, ulong>, string?>? tagCache = null)
    {
        var result = new Result();
        List<PartySlotInput> slots;
        object? instance;
        try
        {
            var mirror = reader.GetType().GetProperty("Mirror", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)
                ?.GetValue(reader, null);
            object? rootObject = mirror?.GetType().GetProperty("Root")?.GetValue(mirror, null);
            if (rootObject == null) { Fail(result, errors, "party_root_unavailable"); return result; }
            dynamic root = rootObject;
            object? partyClass = root["BaconParty"];
            if (partyClass == null) { Fail(result, errors, "party_class_unavailable"); return result; }
            instance = ((dynamic)partyClass)["s_instance"];
            // No party UI has been created: not an error.
            if (instance == null) return result;
            object? list = ((dynamic)instance)["m_memberInfo"];
            if (list == null) return result;
            slots = ReadSlots(list);
        }
        catch (Exception ex)
        {
            Fail(result, errors, "party_members:" + Name(ex));
            return result;
        }
        if (slots.Count == 0 || slots.All(s => PartyRosterMapping.MapStatus(s.Status) == null)) return result;

        var planner = new List<PartyPlannerInput>();
        try { planner = ReadPlanner(instance); }
        catch (Exception ex) { errors.Add("party_planner:" + Name(ex)); }

        var tagLookup = FriendTagLookup(reader, errors);
        if (tagLookup != null && tagCache != null)
        {
            var uncached = tagLookup;
            tagLookup = (hi, lo) =>
            {
                var key = Tuple.Create(hi, lo);
                if (tagCache.TryGetValue(key, out var known)) return known;
                var errorCount = errors.Count;
                var tag = uncached(hi, lo);
                // Failed lookups are retried on a later read; answers (including "not a friend") are kept.
                if (errors.Count == errorCount && tagCache.Count < 64) tagCache[key] = tag;
                return tag;
            };
        }
        try { result.Members.AddRange(PartyRosterMapping.Map(slots, planner, self, tagLookup)); }
        catch (Exception ex) { Fail(result, errors, "party_map:" + Name(ex)); }
        return result;
    }

    private static List<PartySlotInput> ReadSlots(object listObject)
    {
        dynamic list = listObject;
        object? sizeObject = list["_size"];
        object? itemsObject = list["_items"];
        var size = sizeObject == null ? 0 : Convert.ToInt32(sizeObject, CultureInfo.InvariantCulture);
        if (size < 0 || size > PartyRosterMapping.MaxSlots) throw new InvalidOperationException("party_member_list_size_invalid");
        var slots = new List<PartySlotInput>();
        if (size == 0) return slots;
        if (itemsObject == null) throw new InvalidOperationException("party_member_items_unavailable");
        dynamic items = itemsObject;
        for (uint index = 0; index < size; index++)
        {
            object? itemObject = items[index];
            if (itemObject == null) continue;
            dynamic item = itemObject;
            var slot = new PartySlotInput
            {
                Index = (int)index,
                Status = Int((object?)item["status"]),
                Readied = Bool((object?)item["readied"])
            };
            object? account = item["playerGameAccountId"];
            if (account != null)
            {
                object? entity = ((dynamic)account)["EntityId"];
                if (entity != null)
                {
                    slot.Hi = UInt64((object?)((dynamic)entity)["high_"]);
                    slot.Lo = UInt64((object?)((dynamic)entity)["low_"]);
                }
            }
            slots.Add(slot);
        }
        return slots;
    }

    private static List<PartyPlannerInput> ReadPlanner(object? instance)
    {
        var models = new List<PartyPlannerInput>();
        if (instance == null) return models;
        object? planner = ((dynamic)instance)["m_partyPlanner"];
        if (planner == null) return models;
        object? arrayObject = ((dynamic)planner)["m_dataModels"];
        if (arrayObject == null) return models;
        dynamic array = arrayObject;
        var count = Convert.ToUInt32(array.size(), CultureInfo.InvariantCulture);
        if (count > MaxPlannerModels) throw new InvalidOperationException("party_planner_size_invalid");
        for (uint index = 0; index < count; index++)
        {
            object? modelObject = array[index];
            if (modelObject == null) continue;
            dynamic model = modelObject;
            object? accountObject = model["m_GameAccountId"];
            if (accountObject == null) continue;
            dynamic account = accountObject;
            var lo = UInt64((object?)account["m_Low"]);
            if (lo is not ulong low || low == 0) continue;
            models.Add(new PartyPlannerInput
            {
                Hi = UInt64((object?)account["m_High"]),
                Lo = low,
                DisplayName = ((object?)model["m_DisplayName"])?.ToString(),
                Rating = Int((object?)model["m_BattlegroundsDuosRating"])
            });
        }
        return models;
    }

    /// <summary>
    /// HearthMirror's non-public <c>GetBattleTag(AccountId)</c> resolves friends from the
    /// local presence cache and returns null for non-friends. Only exact slot accounts are queried.
    /// </summary>
    private static Func<ulong, ulong, string?>? FriendTagLookup(object reader, List<string> errors)
    {
        var method = reader.GetType().GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)
            .FirstOrDefault(m => m.Name == "GetBattleTag" && m.GetParameters().Length == 1);
        if (method == null) return null;
        var accountType = method.GetParameters()[0].ParameterType;
        var hiProperty = accountType.GetProperty("Hi", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
        var loProperty = accountType.GetProperty("Lo", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
        if (hiProperty == null || loProperty == null) return null;
        var failed = false;
        return (hi, lo) =>
        {
            if (failed) return null;
            try
            {
                var account = Activator.CreateInstance(accountType)!;
                hiProperty.SetValue(account, Convert.ChangeType(hi, hiProperty.PropertyType, CultureInfo.InvariantCulture), null);
                loProperty.SetValue(account, Convert.ChangeType(lo, loProperty.PropertyType, CultureInfo.InvariantCulture), null);
                var tag = method.Invoke(reader, new[] { account });
                var name = tag?.GetType().GetProperty("Name")?.GetValue(tag, null)?.ToString();
                var number = tag?.GetType().GetProperty("Number")?.GetValue(tag, null)?.ToString();
                return PartyRosterMapping.CompleteTag(name, number);
            }
            catch (Exception ex)
            {
                // One bounded diagnostic; a broken optional lookup is not retried per member.
                failed = true;
                errors.Add("party_battle_tag_cache:" + Name(ex));
                return null;
            }
        };
    }

    private static void Fail(Result result, List<string> errors, string diagnostic)
    {
        result.Failed = true;
        result.Members.Clear();
        errors.Add(diagnostic);
    }

    private static string Name(Exception ex)
    {
        while (ex is TargetInvocationException && ex.InnerException != null) ex = ex.InnerException;
        return ex is InvalidOperationException && ex.Message.StartsWith("party_", StringComparison.Ordinal)
            ? ex.Message : ex.GetType().Name;
    }

    private static int? Int(object? value)
    {
        if (value == null) return null;
        try { return Convert.ToInt32(value, CultureInfo.InvariantCulture); }
        catch (Exception ex) when (ex is FormatException or InvalidCastException or OverflowException) { return null; }
    }

    private static bool Bool(object? value)
    {
        if (value == null) return false;
        try { return Convert.ToBoolean(value, CultureInfo.InvariantCulture); }
        catch (Exception ex) when (ex is FormatException or InvalidCastException) { return false; }
    }

    /// <summary>Mono reads may box account words as signed or unsigned integers.</summary>
    private static ulong? UInt64(object? value) => value switch
    {
        null => null,
        ulong u => u,
        long l => unchecked((ulong)l),
        uint u => u,
        int i => unchecked((ulong)(long)i),
        _ => ulong.TryParse(Convert.ToString(value, CultureInfo.InvariantCulture), NumberStyles.None, CultureInfo.InvariantCulture, out var parsed) ? parsed : null
    };
}
