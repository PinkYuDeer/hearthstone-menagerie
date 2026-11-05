using System.Collections.Generic;

namespace Zoo.Collector.Core;

// This small protocol allowlist is shared as source with the net472 memory bridge.
// Unknown game enum values are an unavailable capability until all receivers agree.
internal static class NativeWarbandRaceRules
{
    private static readonly HashSet<int> KnownRaces = new HashSet<int>
        { 11, 14, 15, 17, 18, 20, 23, 24, 26, 43, 92, 126 };

    internal static bool IsKnown(int raceId) => KnownRaces.Contains(raceId);

    internal static bool Valid(IEnumerable<KeyValuePair<int, int>> races)
    {
        var seen = new HashSet<int>();
        var all = 0;
        var largestSpecific = 0;
        foreach(var race in races)
        {
            if(!IsKnown(race.Key) || race.Value < 0 || race.Value > 7 || !seen.Add(race.Key)) return false;
            if(race.Key == 26) all = race.Value;
            else if(race.Value > largestSpecific) largestSpecific = race.Value;
        }
        // ALL contributes to every concrete race in the native UI. Its sum with
        // any individual race cannot describe more than seven board slots.
        return all + largestSpecific <= 7;
    }
}
