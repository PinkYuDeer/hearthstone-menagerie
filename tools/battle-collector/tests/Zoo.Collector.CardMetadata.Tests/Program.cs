using System.Text.Json;
using Zoo.Collector.Core;

var checks = 0;
void Check(bool condition, string name)
{
    if (!condition) throw new InvalidOperationException(name);
    checks++;
}
var none = new Dictionary<string, string>();
Check(CardMetadataCatalog.Count == 36390 && CardMetadataCatalog.Build == "254477", "complete current pinned catalog");
Check(CardMetadataCatalog.SourceSha256 == "7ff9627035798920ce2a842cf9d882b092190f001dd3b956cf4048e9ddfc3838", "current source integrity identity");
Check(CardMetadataCatalog.SourceFor("253932") is { Count: 36022, SourceSha256: "41d3047f6c8b43c36b21a4bc76a34eeeb5c949cd27d088cf7709356fe4db6b6e" }, "historical source retained independently");
Check(CardMetadataCatalog.Resolve("BE_002", "254477") != null && CardMetadataCatalog.Resolve("BE_002", "253932") == null, "IDs are versioned rather than merged");
Check(CardMetadataCatalog.Resolve("BG24_017", "999999") == null, "unsupported explicit catalog build cannot resolve");
var dual = CardMetadataCatalog.Resolve("BG20_HERO_103_Buddy");
Check(dual is { Race: "QUILBOAR", TavernTier: 3 } && dual.Races.SequenceEqual(["UNDEAD", "QUILBOAR"]), "primary race differs from list order");
Check(CardMetadataCatalog.Resolve("BG20_HERO_103_Buddy_G")?.Races.SequenceEqual(dual!.Races) == true, "golden dual race definition");
Check(CardMetadataCatalog.Resolve("BG24_017")?.Races.SequenceEqual(["ALL"]) == true, "ALL remains semantic ALL");
Check(CardMetadataCatalog.Resolve("AT_121") is { Races.Count: 0, Race: null, TavernTier: 3 }, "known race-less card");
Check(CardMetadataCatalog.Resolve("BG24_020")?.TavernTier == 2 && CardMetadataCatalog.Resolve("BG24_020_G")?.TavernTier == 6, "golden keeps own source tier");
Check(CardMetadataCatalog.Resolve("BG_BT_258_G")?.TavernTier == null, "absent golden tier is not inherited or defaulted");
Check(CardMetadataCatalog.Resolve("unknown") == null && CardMetadataCatalog.Resolve(null) == null, "unknown card stays unknown");
var unverified = EntityMetadataResolver.Resolve("BG24_017", none);
Check(unverified is { Race: "ALL", TavernTier: 4, CatalogVersionStatus: "game_build_unverified", GameBuild: null,
    Cost: null, BuyCost: null, SellValue: null }, "unverified static fallback never supplies costs");
Check(unverified?.CatalogBuild == "254477" && unverified.CatalogSourceSha256 == CardMetadataCatalog.SourceSha256, "fallback carries selected source build and hash");
Check(EntityMetadataResolver.Resolve("BG24_017", none, "253932")?.CatalogVersionStatus == "build_match", "matching game build");
Check(EntityMetadataResolver.Resolve("BG24_017", none, "254477") is { CatalogVersionStatus: "build_match", CatalogBuild: "254477" }, "real game build selects matching current catalog");
Check(EntityMetadataResolver.Resolve("BG24_017", none, "253932")?.CatalogSourceSha256 == CardMetadataCatalog.SourceFor("253932").SourceSha256, "historical metadata carries historical hash");
var mismatch = EntityMetadataResolver.Resolve("BG24_017", none, "253216");
Check(mismatch is { Race: null, Races: null, TavernTier: null, CatalogVersionStatus: "build_mismatch", GameBuild: "253216" }, "mismatch suppresses static metadata");
var live = new Dictionary<string, string> { ["CARDRACE"] = "MECHANICAL", ["TECH_LEVEL"] = "7", ["COST"] = "2", ["BACON_SELL_VALUE"] = "4" };
var overridden = EntityMetadataResolver.Resolve("BG24_017", live, "253216");
Check(overridden is { Race: "MECHANICAL", TavernTier: 7, Cost: 2, SellValue: 4, RaceSource: "log_primary_tag", TavernTierSource: "log_tag" }
    && overridden.Races!.SequenceEqual(["MECHANICAL"]), "observed tags win despite build mismatch");
Check(EntityMetadataResolver.Resolve("BG20_HERO_103_Buddy", new Dictionary<string, string> { ["CARDRACE"] = "QUILBOAR" })
    is { RaceSource: "log_primary_tag_with_catalog_races", Races.Count: 2 }, "matching primary preserves static secondary race");
Check(EntityMetadataResolver.Resolve("BG20_HERO_103_Buddy", live)?.Races!.SequenceEqual(["MECHANICAL"]) == true, "changed primary does not retain old secondary tribes");
Check(EntityMetadataResolver.Resolve("BG24_017", new Dictionary<string, string> { ["CARDRACE"] = "BLANK" }) is { Races.Count: 0 }, "observed blank overrides ALL");
Check(EntityMetadataResolver.Resolve("BG24_017", new Dictionary<string, string> { ["CARDRACE"] = "25" })?.Races!.SequenceEqual(["25"]) == true,
    "numeric race enum is preserved without cross-version decoding");
Check(EntityMetadataResolver.Resolve("BG24_017", new Dictionary<string, string> { ["TECH_LEVEL"] = "bad" })
    is { TavernTier: null, TavernTierSource: "log_tag" }, "invalid explicit tier does not silently fallback");
Check(EntityMetadataResolver.Resolve("unknown", live) is { CatalogVersionStatus: "card_unknown", TavernTier: 7 }, "unknown cards still allow direct observations");
Check(EntityMetadataResolver.Resolve(null, live) == null, "hidden identities never expose metadata");

// Headers can precede CREATE_GAME or arrive after it. Source changes must not
// inherit a previous log's build. Replay uses serialized protocol data as well.
var sink = new Sink();
var engine = new CollectorEngine(sink);
long offset = 0;
void Feed(string payload, string source = "source-a", string method = "DebugPrintPower") => engine.Feed(new(
    $"D 12:00:00.0000000 GameState.{method}() - {payload}", source, ++offset, DateTimeOffset.UtcNow));
Feed("BuildNumber=253932", method: "DebugPrintGame");
Feed("CREATE_GAME");
var start = JsonSerializer.SerializeToElement(sink.Events.Last(e => e.Kind == "game_started").Data, CollectorJson.Options);
Check(start.GetProperty("gameBuild").GetString() == "253932", "pre-create header is retained");
Feed("FULL_ENTITY - Creating ID=40 CardID=BG24_017");
Feed("tag=COST value=9"); Feed("tag=CARDRACE value=DEMON"); Feed("definition_end");
var replay = new ReplayState();
foreach (var observation in sink.Events)
    replay.Apply(observation with { Data = JsonSerializer.SerializeToElement(observation.Data, CollectorJson.Options) });
Check(replay.GameBuild == "253932" && replay.GetEntities().Single(e => e.EntityId == 40).Metadata is
    { CatalogVersionStatus: "build_match", Race: "DEMON", Cost: 9 }, "serialized build and entity events replay");
Feed("HIDE_ENTITY - Entity=40 tag=ZONE value=HAND");
Feed("SHOW_ENTITY - Updating Entity=40 CardID=BG24_017"); Feed("definition_end");
foreach (var observation in sink.Events) replay.Apply(observation);
Check(replay.GetEntities().Single(e => e.EntityId == 40).Metadata is { Race: "ALL", Cost: null }, "hide/reveal clears old metadata tags");
Feed("TAG_CHANGE Entity=40 tag=CARDRACE value=DEMON");
Feed("CHANGE_ENTITY - Updating Entity=40 CardID=BG24_017"); Feed("definition_end");
foreach (var observation in sink.Events) replay.Apply(observation);
Check(replay.GetEntities().Single(e => e.EntityId == 40).Metadata?.Race == "ALL", "same-card transformation clears old metadata tags");
Feed("CREATE_GAME", "source-b");
Feed("FULL_ENTITY - Creating ID=40 CardID=BG24_017", "source-b"); Feed("definition_end", "source-b");
foreach (var observation in sink.Events) replay.Apply(observation);
Check(replay.GameBuild == null && replay.GetEntities().Single(e => e.EntityId == 40).Metadata?.CatalogVersionStatus == "game_build_unverified", "new source never inherits old build");
Feed("BuildNumber=253216", "source-b", "DebugPrintGame");
foreach (var observation in sink.Events) replay.Apply(observation);
Check(replay.GetEntities().Single(e => e.EntityId == 40).Metadata is { Race: null, TavernTier: null, CatalogVersionStatus: "build_mismatch" }, "late build header can invalidate fallback");
Check(sink.Events.Count(e => e.Kind == "game_build_observed") == 2, "one event per source build observation");
Feed("CREATE_GAME", "source-b");
foreach (var observation in sink.Events) replay.Apply(observation);
Check(replay.GameBuild == "253216", "same-source next game retains verified header");
replay.Reset();
Check(replay.GameBuild == null, "explicit reset drops build context");
checks += RarityChecks.Run();
Console.WriteLine($"{checks} card metadata checks passed.");

sealed class Sink : IEventSink
{
    public List<CollectorEvent> Events { get; } = [];
    public void Write(CollectorEvent value) => Events.Add(value);
}
