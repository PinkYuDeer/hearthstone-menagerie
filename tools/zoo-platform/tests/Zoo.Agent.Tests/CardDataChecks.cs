using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class CardDataChecks
{
    private const string Origin = "https://card-data-fixture.example";
    private static readonly JsonElement Empty = AgentJson.Element(new { });
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    private static string Hash(byte[] value) => Convert.ToHexStringLower(SHA256.HashData(value));
    private static T Field<T>(AgentHost host, string name) => (T)typeof(AgentHost).GetField(name, BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(host)!;
    private sealed class Package : IDisposable
    {
        public readonly string Root = Path.Combine(Environment.GetEnvironmentVariable("ZOO_WORK_ROOT") is { Length: > 0 } work
            ? Path.Combine(work, "tests") : Path.GetTempPath(), "card-data-csharp-" + Guid.NewGuid().ToString("N"));
        public readonly RSA Key = RSA.Create(2048);
        public string App => Path.Combine(Root, "app");
        public string Cache => Path.Combine(Root, "cache");
        public Package()
        {
            Directory.CreateDirectory(App); var key = Key.ExportParameters(false);
            File.WriteAllBytes(Path.Combine(App, "deployment.json"), JsonSerializer.SerializeToUtf8Bytes(new { serverUrl = Origin,
                updatePublicKey = new { modulus = Convert.ToBase64String(key.Modulus!), exponent = Convert.ToBase64String(key.Exponent!) } }));
        }
        public (byte[] Metadata, byte[] Definitions) Catalogs(string build, string race = "DRAGON", bool mismatch = false)
        {
            string sourceUrl = $"https://api.hearthstonejson.com/v1/{build}/zhCN/cards.json", sourceSha256 = new('a', 64);
            var metadata = JsonSerializer.SerializeToUtf8Bytes(new { schemaVersion = 2, build, locale = "zhCN", sourceUrl, sourceSha256, sourceCardCount = 2,
                groups = new[] { new { race, races = new[] { race, "BEAST" }, tavernTier = 4, rarity = "EPIC", cardIds = new[] { "NEW_CARD", "NEW_GIFT" } } } });
            var definitions = JsonSerializer.SerializeToUtf8Bytes(new { build, locale = "zhCN", sourceUrl, sourceSha256 = mismatch ? new string('b', 64) : sourceSha256,
                sourceCardCount = 2, definitions = new Dictionary<string, object> { ["NEW_GIFT"] = new { name = "新卡", text = "第一行\n第二行", mechanics = new[] { "TAUNT" }, referencedTags = Array.Empty<string>(), isDarkGift = true } } });
            return (metadata, definitions);
        }
        public byte[] Envelope(string build, int revision = 1, RSA? signer = null, bool badHash = false, bool mismatch = false, string race = "DRAGON")
        {
            var catalogs = Catalogs(build, race, mismatch);
            object Catalog(byte[] raw) => new { bytes = raw.Length, sha256 = badHash ? new string('0', 64) : Hash(raw), data = Convert.ToBase64String(raw) };
            byte[] payload = JsonSerializer.SerializeToUtf8Bytes(new { schemaVersion = 1, product = "Zoo Card Data", build, revision,
                issuedAt = "2026-10-24T00:00:00.000Z", metadata = Catalog(catalogs.Metadata), definitions = Catalog(catalogs.Definitions) });
            return JsonSerializer.SerializeToUtf8Bytes(new { schemaVersion = 1, payload = Convert.ToBase64String(payload),
                signature = Convert.ToBase64String((signer ?? Key).SignData(payload, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)) });
        }
        public void Dispose() { Key.Dispose(); Directory.Delete(Root, true); }
    }
    private static HttpResponseMessage Response(byte[] bytes, HttpStatusCode status = HttpStatusCode.OK) => new(status) { Content = new ByteArrayContent(bytes) };

    public static async Task DownloadCacheAndRollback()
    {
        using var package = new Package(); string build = "999911"; byte[] current = package.Envelope(build, 2); bool offline = false; int calls = 0;
        using var handler = new Handler(request =>
        {
            calls++; Require(request.RequestUri!.AbsolutePath == "/collector/v1/card-data/" + build && request.Headers.Authorization is null, "Card-data request leaked auth or used a different build.");
            if (offline) throw new HttpRequestException("offline fixture");
            var response = Response(current); response.RequestMessage = request; return Task.FromResult(response);
        });
        using (var client = new CardDataClient(package.App, package.Cache, handler))
        {
            var result = await client.EnsureAsync(Origin, build, default);
            Require(result.Status.Matched && result.Bundle?.Revision == 2, "A valid exact-build signed package was not accepted.");
            CardDataCatalogs.Install(result.Bundle!);
            Require(EntityMetadataResolver.Resolve("NEW_CARD", new Dictionary<string, string>(), build)?.CatalogVersionStatus == "build_match", "Downloaded metadata did not become exact-build evidence.");
            using (CardDataCatalogs.UseBuild(build)) Require(CardDefinitionCatalog.ResolveText("NEW_GIFT") == "第一行\n第二行", "Definitions were not installed atomically with metadata.");
            current = package.Envelope(build, 1);
            result = await client.EnsureAsync(Origin, build, default);
            Require(result.Status.Matched && result.Bundle?.Revision == 2 && result.Status.Status == "cached", "A server rollback replaced the newer cache.");
            current = package.Envelope(build, 2, race: "MURLOC");
            result = await client.EnsureAsync(Origin, build, default);
            Require(result.Bundle?.Revision == 2 && result.Bundle.Source.Build == build && result.Status.Status == "cached", "Same-revision changed data was accepted.");
        }
        offline = true;
        using (var reopened = new CardDataClient(package.App, package.Cache, handler))
        {
            var restored = await reopened.EnsureAsync(Origin, build, default);
            Require(restored.Status.Matched && restored.Bundle?.Revision == 2, "A restart lost the verified cache.");
        }
        Require(calls == 4, "Cache test did not exercise real HTTP request paths.");
    }
    public static async Task RejectionAndScope()
    {
        foreach (string failure in new[] { "signature", "hash", "build", "source", "oversized", "redirect" })
        {
            using var package = new Package(); using var wrong = RSA.Create(2048); string build = "999912";
            byte[] envelope = package.Envelope(failure == "build" ? "999913" : build, signer: failure == "signature" ? wrong : null,
                badHash: failure == "hash", mismatch: failure == "source");
            if (failure == "oversized") envelope = new byte[4 * 1024 * 1024 + 1];
            using var handler = new Handler(request => { var response = Response(envelope, failure == "redirect" ? HttpStatusCode.Redirect : HttpStatusCode.OK); response.RequestMessage = request; return Task.FromResult(response); });
            using var client = new CardDataClient(package.App, package.Cache, handler);
            var result = await client.EnsureAsync(Origin, build, default);
            Require(!result.Status.Matched && result.Bundle is null && !Directory.Exists(package.Cache), failure + " installed untrusted data.");
        }
        using (var package = new Package())
        {
            int calls = 0; using var handler = new Handler(_ => { calls++; return Task.FromResult(Response(package.Envelope("999914"))); });
            using var client = new CardDataClient(package.App, package.Cache, handler);
            Require(!(await client.EnsureAsync("https://unrelated.example", "999914", default)).Status.Matched && calls == 0, "A deployment root was used against another website.");
            Require(!(await client.EnsureAsync(Origin, "../999914", default)).Status.Matched && calls == 0, "A build became an arbitrary path.");
        }
    }
    public static Task AtomicCatalogsAndObservationPrecedence()
    {
        using var package = new Package(); string build = "999915";
        var oldData = package.Catalogs(build); var old = CardDataBundle.Parse(oldData.Metadata, oldData.Definitions, build, 1); CardDataCatalogs.Install(old);
        using (CardDataCatalogs.UseBuild(build))
        {
            var next = package.Catalogs(build, "MURLOC"); CardDataCatalogs.Install(CardDataBundle.Parse(next.Metadata, next.Definitions, build, 2));
            Require(CardMetadataCatalog.Resolve("NEW_CARD", build)?.Race == "DRAGON" && CardDefinitionCatalog.Build == build, "One parsing scope observed a partially replaced catalog pair.");
        }
        Require(CardMetadataCatalog.Resolve("NEW_CARD", build)?.Race == "MURLOC", "New parsing scopes did not see the installed pair.");
        var bad = package.Catalogs(build, mismatch: true); bool rejected = false;
        try { CardDataCatalogs.Install(CardDataBundle.Parse(bad.Metadata, bad.Definitions, build, 3)); } catch (InvalidDataException) { rejected = true; }
        Require(rejected && CardMetadataCatalog.Resolve("NEW_CARD", build)?.Race == "MURLOC", "Invalid definitions partially changed metadata.");
        var observed = EntityMetadataResolver.Resolve("NEW_CARD", new Dictionary<string, string> { ["CARDRACE"] = "ALL", ["TECH_LEVEL"] = "6", ["COST"] = "3" }, build)!;
        Require(observed.Race == "ALL" && observed.Races!.SequenceEqual(new[] { "ALL" }) && observed.TavernTier == 6 && observed.Cost == 3, "Static data overwrote observed tags.");
        Require(EntityMetadataResolver.Resolve("NEW_CARD", new Dictionary<string, string>(), "999916") is null, "An unsupported build borrowed downloaded metadata.");
        try { CardDataCatalogs.Install(old); throw new Exception("Registry accepted revision rollback."); } catch (InvalidDataException) { }
        return Task.CompletedTask;
    }
    public static Task HeaderBoundaryAndOfflineContinuation()
    {
        using var fixture = new Fixture();
        string header = "D 11:59:59.0000000 GameState.DebugPrintGame() - BuildNumber=999917\n";
        string input = header + File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "semantic-fixtures", "armor-combat.powerlog"));
        string power = fixture.PowerFile(input); var options = fixture.Options with { FixtureInput = power, FrameBytes = 262144 };
        using var store = new SpoolStore(options); using var collector = new LocalSemanticCollector(store, options) { CardDataBoundariesEnabled = true };
        collector.Tick(fixture.Directory);
        Require(collector.ObservedGameBuild == "999917" && collector.ConsumedInputBytes == Encoding.UTF8.GetByteCount(header) && !collector.CurrentStatus.Active,
            "A new-build boundary consumed entities before the download opportunity.");
        for (int i = 0; i < 20 && !collector.CaughtUp; i++) collector.Tick(fixture.Directory);
        Require(collector.CaughtUp && store.PendingSemantic().Count > 0 && store.NextFrame() is null, "An unavailable package blocked capture or caused raw fallback.");
        collector.ResetNativeUser();
        Require(collector.ObservedGameBuild is null, "A reset engine inherited an earlier engine's observed build.");
        return Task.CompletedTask;
    }
    private sealed class DeferredClient : ICardDataClient
    {
        public readonly TaskCompletionSource Entered = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public bool EnabledFor(string serverUrl) => true;
        public async Task<CardDataResult> EnsureAsync(string serverUrl, string build, CancellationToken ct)
        { Entered.TrySetResult(); await Task.Delay(Timeout.Infinite, ct); return new(new()); }
        public void Dispose() { }
    }
    public static async Task DownloadDoesNotHoldControlGate()
    {
        using var fixture = new Fixture(); string power = fixture.PowerFile("D 11:59:59.0000000 GameState.DebugPrintGame() - BuildNumber=999918\n");
        var deferred = new DeferredClient(); await using var host = new AgentHost(fixture.Options with { FixtureInput = power }, cardDataClient: deferred);
        var reader = Field<LocalSemanticCollector>(host, "collector"); reader.CardDataBoundariesEnabled = true; reader.Tick(fixture.Directory);
        Task download = host.TickAsync(); await deferred.Entered.Task.WaitAsync(TimeSpan.FromSeconds(1));
        var status = await host.ExecuteAsync("getStatus", Empty).WaitAsync(TimeSpan.FromSeconds(1));
        Require(status.GetProperty("cardData").GetProperty("status").GetString() == "checking", "Download status was not backward-compatible IPC data.");
        await host.ExecuteAsync("stop", Empty).WaitAsync(TimeSpan.FromSeconds(1));
        await download.WaitAsync(TimeSpan.FromSeconds(1));
        Require(!Field<bool>(host, "captureEnabled"), "A cancelled card download undid stop.");
    }
    public static async Task ExternalPublisherPackage(string directory, string build)
    {
        string app = Path.Combine(directory, "app"), cache = Path.Combine(directory, "cache");
        using var deployment = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(app, "deployment.json")));
        string origin = deployment.RootElement.GetProperty("serverUrl").GetString()!;
        using var handler = new Handler(request => { var response = Response(File.ReadAllBytes(Path.Combine(directory, build + ".json"))); response.RequestMessage = request; return Task.FromResult(response); });
        using var client = new CardDataClient(app, cache, handler);
        var result = await client.EnsureAsync(origin, build, default);
        Require(result.Status.Matched && result.Bundle?.Source.Count >= 30000, "The actual Node-published package was not accepted by the Agent verifier.");
        CardDataCatalogs.Install(result.Bundle!);
        using (CardDataCatalogs.UseBuild(build)) Require(CardDefinitionCatalog.Count > 0 && CardDefinitionCatalog.Build == build, "The actual Node catalog pair was not installed.");
    }
}
