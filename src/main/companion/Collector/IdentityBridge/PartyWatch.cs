using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Threading;

namespace Zoo.Collector.IdentityBridge;

/// <summary>One roster read inside <c>--party-watch</c>.</summary>
internal sealed class PartyWatchRead
{
    public DateTime ReadAt { get; set; } = DateTime.UtcNow;
    public List<PartyMemberDto> Members { get; set; } = new();
    /// <summary>Non-null when the roster could not be read; members are then empty.</summary>
    public string? Failure { get; set; }
    /// <summary>Optional-lookup diagnostics for a successful read. Never part of change detection.</summary>
    public string? Diagnostic { get; set; }
}

/// <summary>
/// Decides whether a read differs from the last emitted line. Members are compared field by
/// field; observedAt and soft diagnostics are ignored. Any failure is one state, so a failing
/// reader emits once, and the switch between read-ok and read-failed is always a change.
/// </summary>
internal sealed class PartyChangeDetector
{
    private const string FailedKey = "\u0000failed";
    private string? last;

    public bool ShouldEmit(PartyWatchRead read)
    {
        var key = read.Failure != null ? FailedKey : Key(read.Members);
        if (key == last) return false;
        last = key;
        return true;
    }

    internal static string Key(IEnumerable<PartyMemberDto> members)
    {
        var text = new StringBuilder();
        foreach (var m in members.OrderBy(m => m.Slot))
        {
            // Length-prefixed text fields cannot collide across field boundaries.
            text.Append(m.Slot.ToString(CultureInfo.InvariantCulture)).Append('|').Append(m.Status).Append('|')
                .Append(m.Readied ? '1' : '0').Append(m.Self ? '1' : '0').Append('|')
                .Append(m.AccountHi).Append('|').Append(m.AccountLo).Append('|');
            Field(text, m.Name); Field(text, m.BattleTag);
            text.Append(m.DuosRating?.ToString(CultureInfo.InvariantCulture) ?? "-").Append(';');
        }
        return text.ToString();
    }

    private static void Field(StringBuilder text, string? value) =>
        text.Append(value == null ? "-" : value.Length.ToString(CultureInfo.InvariantCulture) + ":" + value).Append('|');
}

/// <summary>The <c>--party-watch</c> loop with its reader, clock and output injected.</summary>
internal static class PartyWatchLoop
{
    public const int DefaultIntervalMs = 500;
    public const int MinimumIntervalMs = 200;

    /// <summary>
    /// Reads every <paramref name="intervalMs"/> while <paramref name="keepRunning"/> holds and emits
    /// only changed rosters (the first read immediately). Stops when <paramref name="emit"/> reports a
    /// broken output. Returns the number of emitted lines.
    /// </summary>
    public static int Run(Func<PartyWatchRead> read, Func<PartyWatchRead, bool> emit, Func<bool> keepRunning,
        int intervalMs, Action<int>? sleep = null)
    {
        sleep ??= Thread.Sleep;
        var detector = new PartyChangeDetector();
        var emitted = 0;
        var clock = new Stopwatch();
        while (keepRunning())
        {
            clock.Restart();
            PartyWatchRead current;
            try { current = read(); }
            catch (Exception ex) { current = new PartyWatchRead { Failure = "party_watch_read:" + ex.GetType().Name }; }
            if (current.Failure != null) current.Members.Clear();
            if (detector.ShouldEmit(current))
            {
                if (!emit(current)) break;
                emitted++;
            }
            var remaining = intervalMs - (int)Math.Min(intervalMs, clock.ElapsedMilliseconds);
            if (remaining > 0 && keepRunning()) sleep(remaining);
        }
        return emitted;
    }
}
