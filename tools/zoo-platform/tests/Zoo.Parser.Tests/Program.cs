using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Zoo.Parser.Worker;
using Zoo.Collector.Core;

var checks = 0;
void Assert(bool condition, string name) { if (!condition) throw new Exception(name); checks++; Console.WriteLine("PASS " + name); }
object Open(long seq = 1, long offset = 0) => new { inputSeq = seq.ToString(), kind = "observation", observation = new
    { kind = "source_opened", observedAt = "2026-10-15T08:00:00Z", payload = new { sourceEpoch = "source-a", initialOffset = offset.ToString(), initialCoverage = offset == 0 ? "complete" : "partial" } } };
object Frame(byte[] bytes, long start, long seq) => new { inputSeq = seq.ToString(), kind = "frame",
    metadata = new { sourceEpoch = "source-a", offsetStart = start.ToString(), offsetEnd = (start + bytes.Length).ToString(),
        rawSha256 = Convert.ToHexStringLower(SHA256.HashData(bytes)), observedAt = "2026-10-15T08:00:00Z" }, rawBase64 = Convert.ToBase64String(bytes) };
void Apply(StreamingParser parser, object input, bool suppressed = false) => parser.Apply(JsonSerializer.SerializeToElement(input), suppressed);
var fixture = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../../battle-collector/fixtures/replay-battle.powerlog"));
if (!File.Exists(fixture)) fixture = Path.GetFullPath("tools/battle-collector/fixtures/replay-battle.powerlog");
var raw = File.ReadAllBytes(fixture);
using var whole = new StreamingParser("run-a"); Apply(whole, Open()); Apply(whole, Frame(raw, 0, 2));
var expected = whole.DrainFacts().Select(x => (x.FactId, x.Kind, Value: JsonSerializer.Serialize(x.Payload))).ToArray();
using var split = new StreamingParser("run-a"); Apply(split, Open());
long position = 0, index = 2;
foreach (var slice in raw.Chunk(7)) { Apply(split, Frame(slice, position, index++)); position += slice.Length; }
var actual = split.DrainFacts().Select(x => (x.FactId, x.Kind, Value: JsonSerializer.Serialize(x.Payload))).ToArray();
Assert(expected.SequenceEqual(actual), "Arbitrary frame boundaries preserve Core facts and stable event identities");
Assert(expected.Length > 0, "Real repository fixture produces semantic observations");
using var shortParser = new StreamingParser("short", 64); Apply(shortParser, Open());
Apply(shortParser, Frame(Encoding.UTF8.GetBytes(new string('x', 4096) + "\n"), 0, 2));
Assert(shortParser.DrainFacts().Any(x => x.Kind == "coverage_gap" && x.Status == "incomplete"), "Long unterminated lines stay bounded and report coverage gaps");
using var partial = new StreamingParser("partial"); Apply(partial, Open(offset: 100));
Assert(partial.DrainFacts().All(x => x.Status == "incomplete"), "A nonzero bootstrap cannot claim full coverage");
using var recovery = new StreamingParser("run-a"); Apply(recovery, Open(), true); Apply(recovery, Frame(raw, 0, 2), true);
Assert(recovery.DrainFacts().Count == 0 && recovery.Status.Lines == whole.Status.Lines, "Replaying committed inputs rebuilds state without re-emitting facts");
bool gapRejected = false;
try { Apply(recovery, Frame([65, 10], raw.Length + 10, 3)); } catch (InvalidDataException) { gapRejected = true; }
Assert(gapRejected, "Input journal cannot silently jump an unrecorded byte gap");
using var unicode = new StreamingParser("utf8"); Apply(unicode, Open());
Apply(unicode, Frame([0xff, 10], 0, 2));
Assert(unicode.DrainFacts().Any(x => x.Kind == "coverage_gap"), "Invalid UTF-8 preserves an explicit incomplete state");
using var identityParser = new StreamingParser("identity"); Apply(identityParser, Open());
var firstGame = Encoding.UTF8.GetBytes("D 00:00:00.0000000 GameState.DebugPrintPower() - CREATE_GAME\n");
Apply(identityParser, Frame(firstGame, 0, 2)); Apply(identityParser, Frame(firstGame, firstGame.Length, 3));
var activeSession = identityParser.Status.SessionId;
var activeGameUuid = identityParser.Status.GameUuid;
identityParser.DrainFacts();
Apply(identityParser, new { inputSeq = "4", kind = "observation", observation = new { kind = "identity_observation", observedAt = "2026-10-15T08:00:00Z", relatedSourceWatermarks = new[] { new { sourceEpoch = "source-a", offset = firstGame.Length.ToString() } }, payload = new { gameUuid = "PREVIOUS-GAME", provider = "verified_bridge", associationLevel = "candidate" } } });
var identityFacts = identityParser.DrainFacts();
Assert(identityParser.Status.SessionId == activeSession && identityParser.Status.GameUuid == activeGameUuid && identityFacts.Single().Status == "pending_association", "A delayed identity candidate cannot relabel the current game");
Assert(JsonSerializer.Serialize(identityFacts.Single().Payload).Contains("relatedSourceWatermarks"), "Identity candidates retain association evidence for a later resolver");
using var duplicateTime = new StreamingParser("gap-time"); Apply(duplicateTime, Open());
for (var seq = 2; seq <= 3; seq++) Apply(duplicateTime, new { inputSeq = seq.ToString(), kind = "observation", observation = new { kind = "source_gap", observedAt = "2026-10-15T08:00:00Z", payload = new { sourceEpoch = "source-a", offsetStart = "0", offsetEnd = "0", reason = "source_missing" } } });
var gaps = duplicateTime.DrainFacts().Where(f => f.Kind == "coverage_gap").ToArray();
Assert(gaps.Length == 2 && gaps.Select(f => f.FactId).Distinct().Count() == 2, "Same-timestamp control gaps retain unique durable fact identities");
using var invalidLines = new StreamingParser("two-invalid-lines"); Apply(invalidLines, Open()); Apply(invalidLines, Frame([0xff, 10, 0xfe, 10], 0, 2));
var invalidGaps = invalidLines.DrainFacts().Where(f => f.Kind == "coverage_gap").ToArray();
Assert(invalidGaps.Length == 2 && invalidGaps.Select(f => f.FactId).Distinct().Count() == 2, "Multiple corrupt lines in one raw frame cannot collide on fact identity");
using var semanticDetails = new StreamingParser("raw-details"); Apply(semanticDetails, Open());
var detailCard = new EntitySnapshot(10, "Visible minion", "MINION_TEST", 1, null, "PLAY", 1, "MINION", 3, 4, 4, null, false,
    new Dictionary<string, string> { ["RAW_DEBUG"] = "never upload", ["DIVINE_SHIELD"] = "1", ["4204"] = "1" });
var detailState = new RecruitmentStateFrame(1, 1, [detailCard], [], [detailCard with { Controller = 3 }], false, 1,
    "observed_entities", "fixture");
var detailBattle = new BattleSnapshot(1, "combat", 1, 2, [detailCard], [], [], "observed_combat");
CollectorEvent Detail(string kind, object data) => new("detail-" + kind, 1, kind, "game", 1, "recruit",
    DateTimeOffset.Parse("2026-10-15T08:00:00Z"), null, "source-a", 0, false, data);
semanticDetails.Write(Detail("shop_snapshot", new ShopSnapshot(1, 1, 3, [detailCard], "observed_entities", "fixture")));
semanticDetails.Write(Detail("recruitment_snapshot", detailState));
semanticDetails.Write(Detail("recruitment_trace", new RecruitmentTrace("board_position_change", "observed_position_change", 1,
    10, null, "MINION_TEST", "Visible minion", detailState, detailState,
    [new(10, "tag", "MINION_TEST", "Visible minion", 1, "ZONE_POSITION", "2", "1")], [], "fixture")));
semanticDetails.Write(Detail("combat_trace", new CombatTrace("attack", 10, 11, "MINION_TEST", "Visible minion", null, null,
    detailBattle, detailBattle, [], "attack_block_end", [new(1, "death", detailCard, detailCard with { Zone = "GRAVEYARD", Health = 0 }, 11, "combat_graveyard")])));
semanticDetails.Write(Detail("selection_picked", new SelectionFrame(1, "discover", "GENERAL", 1, "Player", detailCard,
    [detailCard], [detailCard], 1, 1, "observed", "chosen_packet")));
semanticDetails.Write(Detail("economy_snapshot", new { playerId = 1, resources = 8, coinCap = (int?)null }));
semanticDetails.Write(Detail("combat_start_protection", new { players = new[] { new { playerId = 1, iceBlock = (bool?)null } } }));
semanticDetails.Write(Detail("player_outcome", new { playerId = 1, eliminated = true, placementStatus = "leaderboard_with_terminal_playstate" }));
semanticDetails.Write(Detail("replay_entity_delta", new { tag = "RAW_DEBUG", value = "never upload" }));
var detailFacts = semanticDetails.DrainFacts();
Assert(detailFacts.Count == 8 && detailFacts.Any(f => f.Kind == "recruitment_trace") && detailFacts.Any(f => f.Kind == "combat_trace"),
    "Raw compatibility worker retains observable snapshots, selections, economy, outcomes and compact action deltas");
JsonElement Payload(ParsedFact fact) => JsonSerializer.SerializeToElement(fact.Payload, CollectorJson.Options).GetProperty("data");
var compactAction = Payload(detailFacts.Single(f => f.Kind == "recruitment_trace"));
var compactAttack = Payload(detailFacts.Single(f => f.Kind == "combat_trace"));
Assert(!compactAction.TryGetProperty("before", out _) && !compactAction.TryGetProperty("after", out _)
    && compactAction.GetProperty("changes")[0].GetProperty("field").GetString() == "position"
    && compactAttack.GetProperty("steps")[0].GetProperty("kind").GetString() == "death",
    "Raw compatibility actions carry compact semantic movement and death deltas");
Assert(!JsonSerializer.Serialize(detailFacts).Contains("RAW_DEBUG", StringComparison.Ordinal)
    && Payload(detailFacts.Single(f => f.Kind == "selection_picked")).GetProperty("selected")[0].GetProperty("tags").EnumerateObject().Count() == 0,
    "Raw compatibility semantic payloads omit raw card tags and replay diagnostics");
Assert(Payload(detailFacts.Single(f => f.Kind == "selection_picked")).GetProperty("selected")[0].GetProperty("keywordFlags").GetString() == "11"
    && Payload(detailFacts.Single(f => f.Kind == "recruitment_snapshot")).GetProperty("board")[0].GetProperty("keywordFlags").GetString() == "11"
    && Payload(detailFacts.Single(f => f.Kind == "shop_snapshot")).GetProperty("offers")[0].GetProperty("keywordFlags").GetString() == "11",
    "Raw compatibility snapshots retain observed keyword hex flags without raw tag names");
Assert(detailFacts.All(f => !JsonSerializer.SerializeToElement(f.Coverage).GetProperty("windowComplete").GetBoolean()),
    "Positive semantic details never certify a complete negative-condition window");
var settlement = new EliminationSettlement("settled-12", 12, [new(4, 7, 6, 11), new(6, 6, 7, 11)]);
semanticDetails.Write(Detail("player_outcome", new PlayerOutcome(4, 104, null, true, 7, "final",
    ["complete_eight_player_settled_eliminations"], 7, settlement)) with { GameRound = 12 });
var settledData = Payload(semanticDetails.DrainFacts().Single());
Assert(settledData.GetProperty("settlement").GetProperty("players")[0].GetProperty("eliminationRound").GetInt32() == 11
    && settledData.GetProperty("settlement").GetProperty("players")[0].GetProperty("previousRank").GetInt32() == 6,
    "Raw compatibility worker retains settled elimination group and its separate original death round");
using (var contractFixture = JsonDocument.Parse(File.ReadAllText("tests/fixtures/semantic-continuation-v1.json")))
{
    foreach (var sample in contractFixture.RootElement.EnumerateArray())
    {
        using var semanticParser = new StreamingParser(sample.GetProperty("runId").GetString()!);
        semanticParser.Apply(sample.GetProperty("input"));
        var semanticFact = semanticParser.DrainFacts().Single();
        Assert(JsonElement.DeepEquals(JsonSerializer.SerializeToElement(semanticFact, CollectorJson.Options), sample.GetProperty("expected")),
            "Worker semantic output matches the server continuation contract including Unicode identities and exact offsets");
    }
}
Console.WriteLine($"{checks} parser invariants passed.");
