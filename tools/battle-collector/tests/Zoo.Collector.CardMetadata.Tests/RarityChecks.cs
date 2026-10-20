using System.Text.Json;
using Zoo.Collector.Core;

internal static class RarityChecks
{
    public static int Run()
    {
        int checks = 0;
        void Check(bool condition, string message)
        {
            if (!condition) throw new InvalidOperationException(message);
            checks++;
        }
        var none = new Dictionary<string, string>();
        foreach (var build in CardMetadataCatalog.AvailableBuilds)
        {
            Check(CardMetadataCatalog.Resolve("EX1_116", build)?.Rarity == "LEGENDARY", "source legendary rarity retained: " + build);
            Check(CardMetadataCatalog.Resolve("BG24_017", build)?.Rarity == null,
                "source absence does not infer rarity: " + build);
        }
        foreach (var tags in new[] { none, new Dictionary<string, string> { ["RARITY"] = "5" } })
        {
            var metadata = JsonSerializer.SerializeToElement(EntityMetadataResolver.Resolve("EX1_116", tags, "254477"), CollectorJson.Options);
            Check(!metadata.TryGetProperty("rarity", out _) && !metadata.TryGetProperty("raritySource", out _)
                && !metadata.GetProperty("evidence").EnumerateArray().Any(item => item.GetString()!.Contains("RARITY")),
                "static and observed rarity remain local catalog data without semantic fields or evidence");
        }
        Check(EntityMetadataResolver.Resolve("unknown", new Dictionary<string, string> { ["RARITY"] = "5" }, "254477") == null,
            "rarity alone does not create semantic metadata for unknown cards");
        return checks;
    }
}
