using System.Text.Json;
using Zoo.Collector.Core;

namespace Zoo.Collector.Transport;

// Both the durable spool and v2 upload use this bounded public vocabulary.
// No names, account words, card entities or UI text cross this boundary.
internal static class NativeWarbandTransport
{
    private static readonly HashSet<int> RaceIds = [11, 14, 15, 17, 18, 20, 23, 24, 26, 43, 92, 126];
    internal static object Compact(object value)
    {
        var data = JsonSerializer.SerializeToElement(value, CollectorJson.Options);
        static string Text(JsonElement source, string key) => source.TryGetProperty(key, out var field)
            && field.ValueKind == JsonValueKind.String && field.GetString() is { Length: > 0 and <= 128 } text
                ? text : throw new InvalidDataException("Invalid native summary " + key);
        static int Number(JsonElement source, string key, int maximum) => source.TryGetProperty(key, out var field)
            && field.ValueKind == JsonValueKind.Number && field.TryGetInt32(out int number) && number >= 0 && number <= maximum
                ? number : throw new InvalidDataException("Invalid native summary " + key);
        if (data.ValueKind != JsonValueKind.Object || Text(data, "evidence") != "client_native_race_counts"
            || Text(data, "quality") != "supplementary" || Text(data, "roundAssociation") != "unknown"
            || !data.TryGetProperty("autoAdjudication", out var automatic) || automatic.ValueKind != JsonValueKind.False
            || !data.TryGetProperty("players", out var players) || players.ValueKind != JsonValueKind.Array
            || players.GetArrayLength() is < 1 or > 8)
            throw new InvalidDataException("Invalid native summary observation");
        var uuid = Text(data, "gameUuid");
        var ids = new HashSet<int>();
        var rows = new List<object>();
        foreach (var player in players.EnumerateArray())
        {
            if (player.ValueKind != JsonValueKind.Object) throw new InvalidDataException("Invalid native summary player");
            int id = Number(player, "playerId", 100);
            if (id == 0 || !ids.Add(id) || !player.TryGetProperty("races", out var races)
                || races.ValueKind != JsonValueKind.Array || races.GetArrayLength() > 32)
                throw new InvalidDataException("Invalid native summary races");
            var seen = new Dictionary<int, int>();
            var counts = new List<object>();
            foreach (var race in races.EnumerateArray())
            {
                if (race.ValueKind != JsonValueKind.Object) throw new InvalidDataException("Invalid native summary race");
                int raceId = Number(race, "raceId", 1000), count = Number(race, "count", 7);
                if (!RaceIds.Contains(raceId) || !seen.TryAdd(raceId, count))
                    throw new InvalidDataException("Unknown or duplicate native summary race");
                counts.Add(new { RaceId = raceId, Count = count });
            }
            int all = seen.GetValueOrDefault(26);
            if (seen.Any(row => row.Key != 26 && row.Value + all > 7))
                throw new InvalidDataException("Native summary combined race count exceeds board bound");
            rows.Add(new { PlayerId = id, Races = counts });
        }
        return new { GameUuid = uuid, Players = rows, Evidence = "client_native_race_counts", Quality = "supplementary",
            RoundAssociation = "unknown", AutoAdjudication = false };
    }
}
