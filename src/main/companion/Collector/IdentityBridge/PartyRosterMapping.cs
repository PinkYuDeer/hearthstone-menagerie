using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;

namespace Zoo.Collector.IdentityBridge;

/// <summary>One raw <c>BaconParty.m_memberInfo</c> slot, already copied out of game memory.</summary>
internal sealed class PartySlotInput
{
    public int Index { get; set; }
    public int? Status { get; set; }
    public bool Readied { get; set; }
    public ulong? Hi { get; set; }
    public ulong? Lo { get; set; }
}

/// <summary>One occupied <c>m_partyPlanner.m_dataModels</c> element (other members only).</summary>
internal sealed class PartyPlannerInput
{
    public ulong? Hi { get; set; }
    public ulong Lo { get; set; }
    public string? DisplayName { get; set; }
    public int? Rating { get; set; }
}

/// <summary>The local account and BattleTag reported by the reader.</summary>
internal sealed class PartySelfInput
{
    public ulong Hi { get; set; }
    public ulong Lo { get; set; }
    public string? Name { get; set; }
    public string? Number { get; set; }
}

/// <summary>Schema 1 party member, exactly as written to stdout.</summary>
internal sealed class PartyMemberDto
{
    public int Slot { get; set; }
    public string Status { get; set; } = "";
    public bool Readied { get; set; }
    public bool Self { get; set; }
    public string AccountHi { get; set; } = "";
    public string AccountLo { get; set; } = "";
    public string? Name { get; set; }
    public string? BattleTag { get; set; }
    public int? DuosRating { get; set; }
}

/// <summary>Pure roster mapping. No game memory, reflection or process access.</summary>
internal static class PartyRosterMapping
{
    public const int MaxSlots = 8;
    public const int MaxNameLength = 64;
    public const int MaxRating = 20000;
    private static readonly Regex Tag = new(@"^[^#\s]{1,24}#\d{3,8}$", RegexOptions.CultureInvariant);

    /// <summary>BaconPartyMemberInfo status: 1 Waiting, 2 Ready, 3 Leader, 5 NotReady, 6 Spectate; others are not members.</summary>
    public static string? MapStatus(int? status) => status switch
    {
        3 => "leader",
        2 or 5 => "joined",
        1 => "joining",
        6 => "spectating",
        _ => null
    };

    /// <summary>A complete <c>Name#Number</c> accepted by the website contract, else null.</summary>
    public static string? CompleteTag(string? name, string? number)
    {
        var full = ParticipantIdentityFallback.FullTag(name?.Trim(), number?.Trim());
        return full != null && Tag.IsMatch(full) ? full : null;
    }

    public static bool IsContractTag(string? tag) => tag != null && Tag.IsMatch(tag);

    /// <summary>
    /// Maps occupied slots to schema 1 members ordered by slot. The local member is
    /// identified only by both account words. Other names come from the planner model
    /// of the same account; a full tag is added only when <paramref name="friendTag"/>
    /// resolves that exact account (friends).
    /// </summary>
    public static List<PartyMemberDto> Map(IEnumerable<PartySlotInput> slots, IEnumerable<PartyPlannerInput> planner,
        PartySelfInput? self, Func<ulong, ulong, string?>? friendTag)
    {
        var models = planner.Where(model => model != null && model.Lo != 0).ToList();
        var members = new List<PartyMemberDto>();
        var seen = new HashSet<int>();
        foreach (var slot in slots.Where(s => s != null).OrderBy(s => s.Index))
        {
            var status = MapStatus(slot.Status);
            if (status == null || slot.Index < 0 || slot.Index >= MaxSlots || !seen.Add(slot.Index)) continue;
            if (slot.Lo is not ulong lo || lo == 0) continue;
            var hi = slot.Hi ?? 0;
            var member = new PartyMemberDto
            {
                Slot = slot.Index,
                Status = status,
                Readied = slot.Readied,
                AccountHi = hi.ToString(CultureInfo.InvariantCulture),
                AccountLo = lo.ToString(CultureInfo.InvariantCulture)
            };
            if (self != null && self.Lo != 0 && self.Hi == hi && self.Lo == lo && !members.Any(m => m.Self))
            {
                member.Self = true;
                member.Name = CleanName(self.Name);
                member.BattleTag = CompleteTag(self.Name, self.Number);
            }
            else
            {
                var matches = models.Where(model => model.Lo == lo && (model.Hi == null || model.Hi == hi)).ToList();
                if (matches.Count == 1)
                {
                    member.Name = CleanName(matches[0].DisplayName);
                    member.DuosRating = matches[0].Rating is int rating && rating >= 0 && rating <= MaxRating ? rating : null;
                }
                var tag = friendTag?.Invoke(hi, lo);
                member.BattleTag = IsContractTag(tag) ? tag : null;
            }
            // The canonical tag owns the name part whenever it is known.
            if (member.BattleTag != null) member.Name = member.BattleTag.Substring(0, member.BattleTag.LastIndexOf('#'));
            members.Add(member);
        }
        return members;
    }

    private static string? CleanName(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var text = new string(value!.Trim().Where(ch => !char.IsControl(ch)).ToArray());
        if (text.Length == 0) return null;
        if (text.Length <= MaxNameLength) return text;
        // Never split a surrogate pair at the bound.
        var cut = char.IsHighSurrogate(text[MaxNameLength - 1]) ? MaxNameLength - 1 : MaxNameLength;
        return text.Substring(0, cut);
    }
}
