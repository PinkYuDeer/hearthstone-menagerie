using System.Text.Json;
using System.Collections;
using System.Globalization;
using System.Reflection;
using Zoo.GameBridge;

var checks = 0;
void Check(bool condition, string reason)
{
    if (!condition) throw new InvalidOperationException(reason);
    checks++;
}
string? String(JsonElement item, string name) => item.GetProperty(name).GetString();
void CheckSerialization(Func<IdentitySnapshot, string> serialize, string runtime)
{
    var escaped = string.Concat(Enumerable.Range(0, 32).Select(number => (char)number)) + "\"\\/中文\u2028\u2029🦁";
    var value = new IdentitySnapshot
    {
        BattleTag = "测试🦁#1234", Diagnostic = escaped, GameProcessId = int.MaxValue,
        Account = new Account { Hi = "18446744073709551615", Lo = "9007199254740993" }, Active = true,
        Players = new List<Participant>
        {
            new() { PlayerId = 8, Name = escaped, FullBattleTag = "测试🦁#1234", Account = new Account { Hi = "1", Lo = "2" } },
            new() { PlayerId = 1 }
        }
    };
    var previousCulture = CultureInfo.CurrentCulture;
    try
    {
        CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo("ar-SA");
        using var json = JsonDocument.Parse(serialize(value));
        var root = json.RootElement;
        Check(root.GetProperty("diagnostic").GetString() == escaped, runtime + ": quotes, slash, controls, Unicode and surrogate pairs round trip");
        Check(root.GetProperty("players")[0].GetProperty("name").GetString() == escaped, runtime + ": nested strings use the same safe encoding");
        Check(root.GetProperty("battleTag").GetString() == value.BattleTag, runtime + ": supplementary characters preserve full tags");
        Check(root.GetProperty("account").GetProperty("hi").GetString() == value.Account.Hi
            && root.GetProperty("account").GetProperty("lo").GetString() == value.Account.Lo, runtime + ": exact account halves stay strings");
        Check(root.GetProperty("gameProcessId").GetInt32() == int.MaxValue && root.GetProperty("active").GetBoolean(), runtime + ": numbers and booleans are culture independent");
        Check(root.GetProperty("players").GetArrayLength() == 2 && root.GetProperty("players")[1].GetProperty("playerId").GetInt32() == 1,
            runtime + ": array order and actual player IDs survive");
        Check(root.GetProperty("players")[1].GetProperty("fullBattleTag").ValueKind == JsonValueKind.Null
            && root.GetProperty("isSpectating").ValueKind == JsonValueKind.Null, runtime + ": nested and nullable values remain explicit nulls");
    }
    finally { CultureInfo.CurrentCulture = previousCulture; }
    foreach (var spectator in new[] { false, true })
    {
        value.IsSpectating = spectator;
        using var json = JsonDocument.Parse(serialize(value));
        Check(json.RootElement.GetProperty("isSpectating").GetBoolean() == spectator, runtime + ": nullable boolean value survives");
    }
    value.Diagnostic = "\ud800x\udc00";
    using (var json = JsonDocument.Parse(serialize(value)))
        Check(json.RootElement.GetProperty("diagnostic").GetString() == "\ufffdx\ufffd", runtime + ": lone surrogates safely normalize to replacement characters");
    using (var json = JsonDocument.Parse(serialize(new IdentitySnapshot())))
        Check(json.RootElement.GetProperty("players").GetArrayLength() == 0
            && json.RootElement.GetProperty("account").ValueKind == JsonValueKind.Null, runtime + ": empty snapshot is publishable at plugin startup");
    value.Active = false; value.GameUuid = "finished-game-fixture";
    value.CombatHistory = [new() { Round = 12, Players = [
        new() { PlayerId = 1, OpponentPlayerId = 2, DamageTaken = 0 },
        new() { PlayerId = 2, OpponentPlayerId = 1, DamageTaken = 16, Dead = true, DiedThisRound = true },
        new() { PlayerId = 3, OpponentPlayerId = 0, DamageTaken = 0, Dead = true }
    ] }];
    using (var json = JsonDocument.Parse(serialize(value)))
    {
        var root = json.RootElement; var round = root.GetProperty("combatHistory")[0];
        Check(!root.GetProperty("active").GetBoolean() && root.GetProperty("gameUuid").GetString() == value.GameUuid,
            runtime + ": terminal history preserves exact same-game binding without marking the game active");
        Check(round.GetProperty("round").GetInt32() == 12 && round.GetProperty("mode").GetString() == "solo",
            runtime + ": round index and solo mode are explicit");
        var victim = round.GetProperty("players")[1];
        Check(victim.GetProperty("playerId").GetInt32() == 2 && victim.GetProperty("opponentPlayerId").GetInt32() == 1
            && victim.GetProperty("damageTaken").GetInt32() == 16 && victim.GetProperty("dead").GetBoolean()
            && victim.GetProperty("diedThisRound").GetBoolean(), runtime + ": terminal combat evidence survives the actual wire serializer");
        Check(round.GetProperty("players")[2].GetProperty("dead").GetBoolean()
            && !round.GetProperty("players")[2].GetProperty("diedThisRound").GetBoolean(), runtime + ": previously dead ghost remains distinct from this-round death");
    }
    value.CombatHistory = Enumerable.Range(1, 32).Select(round => new PublicCombatRound { Round = round,
        Players = Enumerable.Range(1, 8).Select(id => new PublicCombatPlayer { PlayerId = id, OpponentPlayerId = 9 - id,
            DamageTaken = 1000000, Dead = true, DiedThisRound = true }).ToList() }).ToList();
    Check(System.Text.Encoding.UTF8.GetByteCount(serialize(value)) < 65536, runtime + ": maximum retained 32-round solo history fits bounded snapshot");
    var rejectedUtf8Size = false;
    try { serialize(new IdentitySnapshot { Diagnostic = new string('界', 22000) }); }
    catch (Exception ex) when (ex is InvalidDataException || ex is TargetInvocationException { InnerException: InvalidDataException }) { rejectedUtf8Size = true; }
    Check(rejectedUtf8Size, runtime + ": publication bound counts UTF-8 bytes");
}
CheckSerialization(SnapshotJson.Serialize, "linked tests");
var privateMessage = "PRIVATE-PLAYER#99999 PRIVATE-ACCOUNT-9007199254740993";
var described = BridgeDiagnostics.Describe(new TargetInvocationException(new TypeLoadException(privateMessage)));
Check(!described.Contains(privateMessage) && !described.Contains("99999") && !described.Contains("9007199254740993"), "diagnostics omit exception messages and player/account data");
try { typeof(object).Assembly.GetType("System.UnavailableBridgeSerializer", throwOnError: true); }
catch (TypeLoadException ex) { described = BridgeDiagnostics.Describe(ex); }
Check(described.Contains("System.TypeLoadException") && described.Contains("hresult=0x"), "diagnostics identify runtime exception types and HRESULT");
Check(described.Length < 2048, "diagnostic symbol output stays bounded");

if (args.Length != 0)
{
    if (args.Length != 2 || args[0] != "--plugin") throw new ArgumentException("Expected --plugin <net472 DLL>.");
    var plugin = Assembly.LoadFile(Path.GetFullPath(args[1]));
    var target = plugin.GetCustomAttributesData().Single(attribute => attribute.AttributeType.FullName == "System.Runtime.Versioning.TargetFrameworkAttribute");
    Check((string?)target.ConstructorArguments[0].Value == ".NETFramework,Version=v4.7.2", "the tested candidate is the actual net472 plugin");
    Check(!plugin.GetReferencedAssemblies().Any(reference => reference.Name is "System.Runtime.Serialization" or "System.Text.Json" or "System.Web.Extensions"),
        "the actual plugin has no unavailable desktop serializer dependency");
    object? CopyToPlugin(object? input, Type type)
    {
        if (input == null || type == typeof(string) || type.IsValueType) return input;
        var copy = Activator.CreateInstance(type)!;
        if (copy is IList list)
        {
            foreach (var item in (IEnumerable)input) list.Add(CopyToPlugin(item, type.GetGenericArguments()[0]));
        }
        else foreach (var property in type.GetProperties().Where(property => property.CanWrite))
            property.SetValue(copy, CopyToPlugin(input.GetType().GetProperty(property.Name)!.GetValue(input), property.PropertyType));
        return copy;
    }
    var targetSnapshot = plugin.GetType("Zoo.GameBridge.IdentitySnapshot", true)!;
    var serialize = plugin.GetType("Zoo.GameBridge.SnapshotJson", true)!.GetMethod("Serialize")!;
    CheckSerialization(value => (string)serialize.Invoke(null, new[] { CopyToPlugin(value, targetSnapshot) })!, "actual net472 DLL");
    var candidateOutputRoot = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "fixture-output"));
    var candidateDirectory = Path.Combine(candidateOutputRoot, "candidate-" + Guid.NewGuid().ToString("N"));
    var candidatePath = Path.Combine(candidateDirectory, "identity.json");
    try
    {
        var publisherType = plugin.GetType("Zoo.GameBridge.SnapshotPublisher", true)!;
        var candidatePublisher = Activator.CreateInstance(publisherType, candidatePath)!;
        var publish = publisherType.GetMethod("Publish")!;
        var candidateSnapshot = CopyToPlugin(new IdentitySnapshot(), targetSnapshot);
        var offsetTime = DateTimeOffset.Parse("2026-10-15T05:00:00-07:00", CultureInfo.InvariantCulture);
        Check((bool)publish.Invoke(candidatePublisher, new[] { candidateSnapshot, offsetTime, false })!, "actual net472 DLL publishes startup snapshot with native rename");
        using (var json = JsonDocument.Parse(File.ReadAllText(candidatePath)))
            Check(json.RootElement.GetProperty("observedAt").GetString() == "2026-10-15T12:00:00.0000000+00:00", "actual net472 DLL heartbeat retains UTC semantics");
        Check((bool)publish.Invoke(candidatePublisher, new[] { candidateSnapshot, offsetTime.AddSeconds(2), false })!, "actual net472 DLL atomically replaces existing snapshot");
        Check(Directory.GetFiles(candidateDirectory, "*.tmp").Length == 0, "actual net472 DLL cleans rename temporary files");
    }
    finally
    {
        if (!candidateDirectory.StartsWith(candidateOutputRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Candidate output escaped its isolated root.");
        if (Directory.Exists(candidateDirectory)) Directory.Delete(candidateDirectory, true);
    }
}
using var fixture = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fixtures", "lobby.json")));
var snapshot = new IdentitySnapshot { BridgeRunId = "fixture-run", GameProcessId = 123,
    GameInstanceId = "fixture-run:1", GameUuid = String(fixture.RootElement, "gameUuid"), Active = true };
foreach (var item in fixture.RootElement.GetProperty("players").EnumerateArray())
    snapshot.Players.Add(SnapshotRules.Player(item.GetProperty("playerId").GetInt32(), String(item, "name"),
        String(item, "battleTag"), SnapshotRules.AccountId(String(item, "hi"), String(item, "lo")), String(item, "heroCardId")));
Check(snapshot.Players.Count == 8, "all actual map entries survive");
var localIdentity = new IdentitySnapshot { IsSpectating = false, Players = snapshot.Players };
SnapshotRules.SetLocalIdentity(localIdentity, snapshot.Players[0].Account);
Check(localIdentity.Account == snapshot.Players[0].Account && localIdentity.BattleTag == snapshot.Players[0].FullBattleTag,
    "local identity requires exact participation in the actual lobby");
localIdentity.IsSpectating = true;
SnapshotRules.SetLocalIdentity(localIdentity, snapshot.Players[0].Account);
Check(localIdentity.Account == null && localIdentity.BattleTag == null, "spectator account is never exported as a participant, even if its account is in the map");
localIdentity.IsSpectating = false;
SnapshotRules.SetLocalIdentity(localIdentity, new Account { Hi = "1", Lo = "987654321" });
Check(localIdentity.Account == null && localIdentity.BattleTag == null, "an account outside this lobby cannot become the local player");
Check(snapshot.Players[0].PlayerId == 8 && snapshot.Players[6].PlayerId == 1, "actual IDs, never array position");
Check(snapshot.Players[0].Account!.Lo == "9007199254740993", "account precision survives");
Check(snapshot.Players[0].Account!.Hi == "18446744073709551600", "high account precision survives");
Check(snapshot.Players[0].FullBattleTag != snapshot.Players[1].FullBattleTag, "equal nicknames remain distinct");
Check(snapshot.Players[2].FullBattleTag == null && snapshot.Players[2].Name == "尚未缓存", "missing suffix keeps display name");
Check(snapshot.Players[3].FullBattleTag == null && snapshot.Players[4].FullBattleTag == null, "nickname and zero are not full tags");
Check(snapshot.Players[5].Name == null && snapshot.Players[5].FullBattleTag == null, "missing identity stays unknown");
Check(SnapshotRules.Player(9, "已有标签#9876", null, null, null).FullBattleTag == "已有标签#9876", "an observed full display tag is preserved");
foreach (var invalid in new[] { "甲#", "甲#0", "甲#-1", "甲#１２３", "甲#12x", "甲#1#2", "甲\n#12", "#12" })
    Check(SnapshotRules.FullBattleTag(invalid) == null, "reject invalid full tag: " + invalid);
Check(SnapshotRules.AccountId("1", "0") == null, "zero account is unknown");
Check(!SnapshotRules.AccountId("1", "2")!.SameAs(SnapshotRules.AccountId("2", "2")), "both account halves must match");
Check(!SnapshotRules.AccountId("1", "2")!.SameAs(SnapshotRules.AccountId("1", "3")), "low account half must match");

// Identity hydration is independent of round/combat state: the first live
// roster can contain nicknames, then a later presence poll supplies the tag.
var identities = new LobbyIdentityCache(); identities.Begin("game-before-first-combat");
var exactAccount = SnapshotRules.AccountId("10", "20")!;
var initiallyMissing = identities.Observe(SnapshotRules.Player(8, "好友昵称", null, exactAccount, "HERO_8"));
Check(initiallyMissing.FullBattleTag == null, "first-round nickname never invents a suffix");
var hydrated = identities.Observe(SnapshotRules.Player(8, "好友昵称", "好友昵称#1234", exactAccount, "HERO_8"));
Check(hydrated.FullBattleTag == "好友昵称#1234", "a later first-round presence poll publishes the full tag immediately");
identities.Begin("game-before-first-combat");
var retained = identities.Observe(SnapshotRules.Player(8, "好友昵称", null, SnapshotRules.AccountId("10", "20"), "HERO_8_B"));
Check(retained.FullBattleTag == hydrated.FullBattleTag && retained.Name == hydrated.FullBattleTag, "same lobby exact account survives temporary presence miss");
Check(retained.HeroCardId == "HERO_8_B", "identity cache retains current hero data");
Check(identities.Observe(SnapshotRules.Player(8, "好友昵称", null, SnapshotRules.AccountId("11", "20"), null)).FullBattleTag == null,
    "high account mismatch cannot reuse same-name full tag");
identities.Observe(hydrated);
Check(identities.Observe(SnapshotRules.Player(8, "好友昵称", null, SnapshotRules.AccountId("10", "21"), null)).FullBattleTag == null,
    "low account mismatch cannot reuse full tag");
identities.Observe(hydrated);
Check(identities.Observe(SnapshotRules.Player(8, "好友昵称", null, null, null)).FullBattleTag == null,
    "missing account cannot reuse full tag");
Check(identities.Observe(SnapshotRules.Player(8, "好友昵称", null, exactAccount, null)).FullBattleTag == null,
    "a missing account invalidates the previous association");
identities.Observe(hydrated);
identities.Complete(Array.Empty<Participant>());
Check(identities.Observe(SnapshotRules.Player(8, "好友昵称", null, exactAccount, null)).FullBattleTag == null,
    "removed lobby participant cannot reappear with stale identity");
identities.Observe(hydrated); identities.Begin("next-game");
Check(identities.Observe(SnapshotRules.Player(8, "好友昵称", null, exactAccount, null)).FullBattleTag == null,
    "game instance change clears all cached tags even for the same account");
identities.Observe(hydrated); identities.Clear(); identities.Begin("after-menu");
Check(identities.Observe(SnapshotRules.Player(8, "好友昵称", null, exactAccount, null)).FullBattleTag == null,
    "leaving gameplay clears cached tags");

var testOutputRoot = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "fixture-output"));
var directory = Path.GetFullPath(Path.Combine(testOutputRoot, Guid.NewGuid().ToString("N")));
var path = Path.Combine(directory, "identity.json");
try
{
    var publisher = new SnapshotPublisher(path);
    var now = DateTimeOffset.Parse("2026-10-15T12:00:00Z");
    Check(publisher.Publish(snapshot, now), "initial snapshot written");
    using (var json = JsonDocument.Parse(File.ReadAllText(path)))
    {
        var root = json.RootElement;
        Check(root.GetProperty("source").GetString() == "hsmod_presence_bridge", "explicit source");
        Check(root.GetProperty("observedAt").GetDateTimeOffset() == now, "ISO observedAt is a fresh standard field");
        Check(root.GetProperty("players")[0].GetProperty("account").GetProperty("lo").ValueKind == JsonValueKind.String, "account is a JSON string");
        Check(root.GetProperty("players")[2].GetProperty("fullBattleTag").ValueKind == JsonValueKind.Null, "unknown full tag serialized null");
        Check(root.GetProperty("account").ValueKind == JsonValueKind.Null && root.GetProperty("battleTag").ValueKind == JsonValueKind.Null, "no local identity guessed");
    }
    Check(!publisher.Publish(snapshot, now.AddMilliseconds(250)), "unchanged 250ms scan does not rewrite");
    Check(publisher.Publish(snapshot, now.AddSeconds(2)), "two second heartbeat rewrites");
    using (var json = JsonDocument.Parse(File.ReadAllText(path)))
        Check(json.RootElement.GetProperty("observedAt").GetDateTimeOffset() == now.AddSeconds(2), "heartbeat refreshes observation time");
    snapshot.Players[2] = SnapshotRules.Player(3, "尚未缓存", "后来确认#3000", snapshot.Players[2].Account, "HERO_3");
    Check(publisher.Publish(snapshot, now.AddMilliseconds(2250)), "presence enrichment writes immediately");
    var beforeLockedWrite = File.ReadAllText(path);
    snapshot.Diagnostic = "changed_while_reader_locked";
    var lockedWriteFailed = false;
    using (var locked = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
    {
        try { publisher.Publish(snapshot, now.AddMilliseconds(2300)); }
        catch (System.ComponentModel.Win32Exception) { lockedWriteFailed = true; }
        Check(lockedWriteFailed && File.ReadAllText(path) == beforeLockedWrite, "reader without delete sharing preserves previous complete snapshot on rename failure");
    }
    Check(publisher.Publish(snapshot, now.AddMilliseconds(2400)), "failed atomic rename retries unchanged content after reader releases file");
    var cleared = new IdentitySnapshot { BridgeRunId = "fixture-run", GameProcessId = 123, Diagnostic = "no_active_battlegrounds_lobby" };
    var previousFile = File.ReadAllText(path);
    using (var shared = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
    using (var previousReader = new StreamReader(shared))
    {
        Check(publisher.Publish(cleared, now.AddMilliseconds(2500)), "lobby exit overwrites previous identities while collector read handle is open");
        Check(previousReader.ReadToEnd() == previousFile, "in-flight collector reader sees the complete previous version across atomic rename");
    }
    using (var json = JsonDocument.Parse(File.ReadAllText(path)))
        Check(json.RootElement.GetProperty("players").GetArrayLength() == 0 && !json.RootElement.GetProperty("active").GetBoolean(), "empty snapshot clears lobby");
    var validFile = File.ReadAllText(path);
    var rejectedOversize = false;
    try { publisher.Publish(new IdentitySnapshot { Diagnostic = new string('x', 65536) }, now.AddSeconds(3)); }
    catch (InvalidDataException) { rejectedOversize = true; }
    Check(rejectedOversize && File.ReadAllText(path) == validFile, "oversize publication preserves the previous complete file");
    Check(Directory.GetFiles(directory, "*.tmp").Length == 0, "atomic write cleans temporary files");
}
finally
{
    if (!directory.StartsWith(testOutputRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
        throw new InvalidOperationException("Test output escaped its isolated root.");
    if (Directory.Exists(directory)) Directory.Delete(directory, true);
}
Console.WriteLine($"{checks} game bridge fixture and publisher checks passed.");
