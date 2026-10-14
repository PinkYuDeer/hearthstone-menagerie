using Zoo.Collector.Core;

namespace Zoo.Collector.Windows;

internal static class ReplayTimelineAssociations
{
    // Choice packets precede the closing PLAY block in actual Power.log. Trace
    // publication order therefore cannot require that the opening be earlier.
    public static IReadOnlySet<long> DarkGiftOpenings(IEnumerable<CollectorEvent> events, IEnumerable<CollectorEvent> choices)
    {
        var openings = events.Where(e => e.Data is RecruitmentTrace { Action: "open_dark_gift" }).ToList();
        var matched = new HashSet<long>();
        foreach (var choice in choices.OrderBy(e => e.Sequence))
        {
            if (choice.Data is not SelectionFrame { Category: "dark_gift_discover", Origin: { Kind: "active_dark_gift", SourceEntityId: int button } }) continue;
            var opening = openings.Where(e => e.SessionId == choice.SessionId && e.GameRound == choice.GameRound
                && ((RecruitmentTrace)e.Data).ActorEntityId == button && !matched.Contains(e.Sequence))
                .MinBy(e => Math.Abs(e.Sequence - choice.Sequence));
            if (opening != null) matched.Add(opening.Sequence);
        }
        return matched;
    }
}
