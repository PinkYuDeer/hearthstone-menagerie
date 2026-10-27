using System.Globalization;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Zoo.Collector.Core;

/// <summary>One occupied Battlegrounds party slot (bridge protocol schema 1).</summary>
public sealed record PartyRosterMember(int Slot, string Status, bool Readied, bool Self, string AccountHi, string AccountLo,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] string? Name,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] string? BattleTag,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] int? DuosRating);

/// <summary>
/// Pre-game party roster read by the identity bridge (<c>--party</c>). Empty members
/// mean no party UI or a failed read; <see cref="Diagnostic"/> explains failures.
/// </summary>
public sealed record PartyRosterObservation(int Schema, DateTimeOffset ObservedAt, string Source,
    IReadOnlyList<PartyRosterMember> Members, string? Diagnostic = null)
{
    public const string BridgeSource = "hearthmirror_party";

    public static PartyRosterObservation Failure(string diagnostic) =>
        new(1, DateTimeOffset.UtcNow, BridgeSource, Array.Empty<PartyRosterMember>(), diagnostic);
}

/// <summary>Validates bridge output against the website's party contract before it leaves the machine.</summary>
public static partial class PartyRosterValidation
{
    public const int MaxMembers = 8;
    public const int MaxNameLength = 64;
    public const int MaxRating = 20000;
    private static readonly HashSet<string> Statuses = new(StringComparer.Ordinal) { "leader", "joined", "joining", "spectating" };

    [GeneratedRegex(@"^[^#\s]{1,24}#\d{3,8}$", RegexOptions.CultureInvariant)]
    private static partial Regex BattleTagPattern();

    [GeneratedRegex(@"^\d{1,20}$", RegexOptions.CultureInvariant)]
    private static partial Regex DecimalPattern();

    /// <summary>Returns the normalized roster (slot ascending), or a failure observation. Never throws.</summary>
    public static PartyRosterObservation Validate(PartyRosterObservation? observation)
    {
        if (observation is null || observation.Schema != 1 || observation.Source != PartyRosterObservation.BridgeSource
            || observation.Members is null) return PartyRosterObservation.Failure("party_protocol_invalid");
        var members = observation.Members;
        if (members.Count > MaxMembers) return PartyRosterObservation.Failure("party_protocol_invalid:member_count");
        var slots = new HashSet<int>();
        foreach (var member in members)
        {
            var reason = Invalid(member, slots);
            if (reason is not null) return PartyRosterObservation.Failure("party_protocol_invalid:" + reason);
        }
        if (members.Count(member => member.Self) > 1) return PartyRosterObservation.Failure("party_protocol_invalid:self");
        var diagnostic = observation.Diagnostic is { Length: > 400 } text ? text[..400] : observation.Diagnostic;
        return observation with { Members = members.OrderBy(member => member.Slot).ToArray(), Diagnostic = diagnostic };
    }

    private static string? Invalid(PartyRosterMember? member, HashSet<int> slots)
    {
        if (member is null) return "member";
        if (member.Slot is < 0 or >= MaxMembers || !slots.Add(member.Slot)) return "slot";
        if (member.Status is null || !Statuses.Contains(member.Status)) return "status";
        if (member.Name is not null && (member.Name.Length is 0 or > MaxNameLength || member.Name.Any(char.IsControl))) return "name";
        if (member.BattleTag is not null && !BattleTagPattern().IsMatch(member.BattleTag)) return "battle_tag";
        if (member.DuosRating is < 0 or > MaxRating) return "rating";
        if (!Decimal(member.AccountHi) || !Decimal(member.AccountLo)
            || !ulong.TryParse(member.AccountLo, NumberStyles.None, CultureInfo.InvariantCulture, out var lo) || lo == 0) return "account";
        return null;
    }

    private static bool Decimal(string? value) => value is not null && DecimalPattern().IsMatch(value)
        && ulong.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out _);
}
