using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Zoo.Agent;
using Zoo.Collector.Core;

internal static class IngestV2WebRecoveryChecks
{
    private const string PairingId = "faea8818-bb17-493a-a440-f22f58c29055";
    private const string NewDeviceId = "21bf9240-02c4-489a-887e-5a3624a484fa";
    private const string OldDeviceId = "16304c68-bc7d-4455-aed4-102446a1addb";
    private const string OldCapture = "566bcf44-c94c-46bd-9e06-95501dbab7a1";
    private const string Owner = "retained-v2-owner";
    private const string OldToken = "original-device-capability-for-recovery-fixture";
    private const string NewToken = "pairing-device-capability-for-recovery-fixture";
    private const string OldSession = "original-device-session-for-recovery-fixture";
    private const string NewSession = "new-pairing-session-must-not-replace-old-device";
    private static readonly JsonElement Empty = AgentJson.Element(new { });
    private static JsonElement Login(bool remember = true) => AgentJson.Element(new {
        privacyAccepted = true, privacyVersion = AgentHost.PrivacyVersion, rememberMe = remember
    });

    public static async Task RestoresPendingV2DeviceWithoutRebinding()
    {
        foreach (bool remember in new[] { true, false }) await RestoresActualPendingShape(remember);
        await RetainsExistingTransportProgress();
        await RetainsLegacyAccountWrapperSources();
        foreach (string rejection in new[] { "wrong_owner", "revoked", "local_owner_conflict" })
            await RejectsUnsafeRecoveryWithoutMutation(rejection);
        await SavedAccountAndLocalOwnerMustBothMatch();
        await CancellationDuringOldDeviceProofCannotApply();
        await ShutdownDuringOldDeviceProofCannotApply();
    }

    private static void Require(bool condition, string message)
    { if (!condition) throw new Exception(message); }

    private static T Field<T>(object owner, string name) => (T)owner.GetType()
        .GetField(name, BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(owner)!;

    private static HttpResponseMessage Json(object body, HttpStatusCode status = HttpStatusCode.Created) => new(status) {
        Content = new StringContent(JsonSerializer.Serialize(body, AgentJson.Options), Encoding.UTF8, "application/json")
    };

    private static object Approved(string accountId, bool original, string? sessionToken = null) => new {
        sessionToken = sessionToken ?? (original ? OldSession : NewSession),
        sessionId = original ? "original-session-id" : "new-session-id",
        deviceId = original ? OldDeviceId : NewDeviceId,
        accountId, expiresAt = DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeMilliseconds()
    };

    private static void NoCapabilities(JsonElement result)
    {
        string json = result.GetRawText();
        Require(new[] { OldToken, NewToken, OldSession, NewSession }.All(secret => !json.Contains(secret, StringComparison.Ordinal)),
            "Recovery exposed a private device or session capability to Desktop IPC.");
    }

    private static async Task RestoresActualPendingShape(bool remember)
    {
        using var fixture = new RecoveryFixture();
        var credentials = new Credentials(fixture.Original);
        var accounts = new Accounts();
        using var server = new RecoveryServer();
        await using var host = new AgentHost(fixture.Options, credentials, server, logLocator: () => null,
            accountSessionStore: accounts);
        var store = Field<SpoolStore>(host, "store");
        var transport = Field<IngestV2Session>(host, "ingestV2Session");
        Require(store.PendingSemantic().Count == 3 && !store.IsDrained && store.SemanticJournal().Length == 0
            && accounts.Load() is null && store.GetSetting("nativeAccountId") is null,
            "Recovery fixture must match the device-only, ownerless, three-game-event production shape.");
        string before = fixture.ProgressSnapshot(store);
        var begin = await host.ExecuteAsync("beginWebLogin", Login(remember));
        Require(begin.GetProperty("status").GetString() == "web_authorization_required"
            && begin.GetProperty("verificationUri").GetString()!.Contains("collector-pairing.html?code=", StringComparison.Ordinal),
            "Pending original v2 events still block opening the website authorization page.");
        Require(fixture.ProgressSnapshot(store) == before && credentials.Saves == 0 && accounts.Saves == 0,
            "Beginning browser authorization mutated the old device or durable evidence.");

        var status = await host.ExecuteAsync("pollWebLogin", Empty);
        AssertRestored(host, credentials, accounts, store, transport, remember);
        Require(fixture.ProgressSnapshot(store) == before,
            "Same-device recovery changed event bytes, source cursors, capture, ACK or pending transport state.");
        Require(server.LoginTokens.SequenceEqual(new[] { NewToken, OldToken }) && server.Pairings == 1 && server.OtherCalls == 0,
            "Pending recovery did not prove both the browser account and original v2 device before applying login.");
        Require(status.GetProperty("accountId").GetString() == Owner
            && status.GetProperty("connectionState").GetString() is not ("login_required" or "authorization_required"),
            "Verified original-device recovery still blocks the Desktop workspace.");
        NoCapabilities(begin); NoCapabilities(status);
    }

    private static void AssertRestored(AgentHost host, Credentials credentials, Accounts accounts, SpoolStore store,
        IngestV2Session transport, bool remember)
    {
        Require(credentials.Load()!.DeviceToken == OldToken && credentials.Load()!.CaptureId == OldCapture
            && credentials.Saves == 0 && ReferenceEquals(Field<IngestV2Session>(host, "ingestV2Session"), transport),
            "Recovering a pending capture replaced its original credential or transport instance.");
        var session = Field<AccountSessionCredential>(host, "accountSession");
        Require(session.AccountId == Owner && session.SessionToken == OldSession && session.Protocol == "ingest-v2"
            && session.RememberMe == remember,
            "Recovered account credentials used the new pairing's session instead of the original device proof.");
        Require(remember ? accounts.Load() == session : accounts.Load() is null,
            "Original-device recovery ignored the remember-me boundary.");
        Require(store.GetSetting("nativeAccountId") == Owner && store.GetSetting("nativeRoomId") == "original-room"
            && store.GetSetting("nativeGameSessionId") == "original-game",
            "Recovery changed retained capture ownership or cleared the original room/game binding.");
    }

    private static async Task RetainsExistingTransportProgress()
    {
        using var fixture = new RecoveryFixture(assigned: true);
        var credentials = new Credentials(fixture.Original); var accounts = new Accounts();
        using var server = new RecoveryServer { AllowCapture = true, SeedTransport = true };
        await using var host = new AgentHost(fixture.Options, credentials, server, logLocator: () => null,
            accountSessionStore: accounts);
        var store = Field<SpoolStore>(host, "store");
        var transport = Field<IngestV2Session>(host, "ingestV2Session");
        await transport.LoginAsync();
        await transport.EnsureCaptureAsync(OldCapture, "agent-" + OldCapture, new { provider = "zoo-agent" });
        transport.StartTransport(store.IngestV2BaselinePlayers());
        var encoder = Field<IngestV2StreamEncoder>(transport, "encoder");
        var uploader = Field<IngestV2UploadWorker>(host, "ingestV2Uploader");
        uploader.EnqueueArchive(new GameArchiveBoundary("original-source", "original-source-epoch", "original-game", 0, 77,
            DateTimeOffset.UtcNow));
        object archives = Field<object>(uploader, "pendingArchives");
        server.AllowCapture = false;
        string before = fixture.ProgressSnapshot(store);
        long ack = transport.Ack; string? capture = transport.CaptureId, token = transport.SessionToken;
        await host.ExecuteAsync("beginWebLogin", Login());
        var status = await host.ExecuteAsync("pollWebLogin", Empty);
        AssertRestored(host, credentials, accounts, store, transport, true);
        Require(ack == 7 && transport.Ack == ack && transport.CaptureId == capture && transport.SessionToken == OldSession
            && transport.SessionToken != token && ReferenceEquals(Field<IngestV2StreamEncoder>(transport, "encoder"), encoder)
            && ReferenceEquals(Field<IngestV2UploadWorker>(host, "ingestV2Uploader"), uploader)
            && ReferenceEquals(Field<object>(uploader, "pendingArchives"), archives)
            && fixture.ProgressSnapshot(store) == before && fixture.IngestSequences().SequenceEqual(new long?[] { 8, 9, 10 }),
            "Browser recovery restarted transport or reassigned the original capture's pending sequence range.");
        NoCapabilities(status);
    }

    private static async Task RetainsLegacyAccountWrapperSources()
    {
        using var fixture = new RecoveryFixture(savedPrivacy: true);
        var credentials = new Credentials(fixture.Original); var accounts = new Accounts();
        accounts.Save(new AccountSessionCredential("legacy-ui-session", Owner, "fixture#2026", fixture.Options.ServerUrl,
            AgentHost.PrivacyVersion));
        using var server = new RecoveryServer();
        await using var host = new AgentHost(fixture.Options, credentials, server, logLocator: () => null,
            accountSessionStore: accounts);
        var store = Field<SpoolStore>(host, "store");
        var collector = Field<LocalSemanticCollector>(host, "collector");
        string before = fixture.ProgressSnapshot(store);
        Require(Field<bool>(collector, "nativeRouting"), "Legacy account wrapper fixture did not enable legacy parser routing.");
        await host.ExecuteAsync("beginWebLogin", Login());
        await host.ExecuteAsync("pollWebLogin", Empty);
        Require(Field<bool>(collector, "nativeRouting") && fixture.ProgressSnapshot(store) == before,
            "Recovering an existing v2 device through a legacy account wrapper reset parser/source recovery metadata.");
        server.AllowIdleTick = true;
        await host.TickAsync();
        Require(!Field<bool>(collector, "nativeRouting") && fixture.ProgressSnapshot(store) == before
            && credentials.Saves == 0 && credentials.Load() == fixture.Original && server.OtherCalls == 0,
            "The first normal tick after v2 recovery kept legacy routing or cleared the old scope while switching protocols.");
    }

    private static async Task SavedAccountAndLocalOwnerMustBothMatch()
    {
        foreach (bool conflictingSavedAccount in new[] { true, false })
        {
            using var fixture = new RecoveryFixture(savedPrivacy: true);
            var credentials = new Credentials(fixture.Original); var accounts = new Accounts();
            var previous = new AccountSessionCredential("saved-original-account-session",
                conflictingSavedAccount ? "different-saved-owner" : Owner, "fixture#2026", fixture.Options.ServerUrl,
                AgentHost.PrivacyVersion) { Protocol = "ingest-v2" };
            accounts.Save(previous);
            using var server = new RecoveryServer();
            await using var host = new AgentHost(fixture.Options, credentials, server, logLocator: () => null,
                accountSessionStore: accounts);
            var store = Field<SpoolStore>(host, "store");
            // Startup normally projects the saved account into this setting.
            // Preserve an explicit contradictory local ownership record to
            // prove recovery independently checks both nonempty identities.
            string localOwner = conflictingSavedAccount ? Owner : "different-local-owner";
            store.SetSetting("nativeAccountId", localOwner);
            string before = fixture.ProgressSnapshot(store); int saves = accounts.Saves;
            await host.ExecuteAsync("beginWebLogin", Login());
            try { NoCapabilities(await host.ExecuteAsync("pollWebLogin", Empty)); }
            catch (Exception error) when (error is InvalidOperationException or HttpRequestException or InvalidDataException) { }
            Require(Field<AccountSessionCredential>(host, "accountSession") == previous && accounts.Load() == previous
                && accounts.Saves == saves && credentials.Saves == 0 && credentials.Load() == fixture.Original
                && fixture.ProgressSnapshot(store) == before && store.GetSetting("nativeAccountId") == localOwner,
                "Recovery ignored one of the conflicting saved-account/local-owner identities or rewrote retained evidence.");
            Require(server.LoginTokens.SequenceEqual(new[] { NewToken, OldToken }) && server.OtherCalls == 0,
                "Conflicting local identities bypassed original-device proof or triggered unrelated requests.");
        }
    }

    private static async Task RejectsUnsafeRecoveryWithoutMutation(string rejection)
    {
        using var fixture = new RecoveryFixture(knownOwner: rejection == "local_owner_conflict" ? "different-local-owner" : null);
        var credentials = new Credentials(fixture.Original); var accounts = new Accounts();
        using var server = new RecoveryServer { OldOwner = rejection == "wrong_owner" ? "different-device-owner" : Owner,
            RevokeOldDevice = rejection == "revoked" };
        await using var host = new AgentHost(fixture.Options, credentials, server, logLocator: () => null,
            accountSessionStore: accounts);
        var store = Field<SpoolStore>(host, "store");
        string before = fixture.ProgressSnapshot(store), owner = store.GetSetting("nativeAccountId") ?? "";
        var original = credentials.Load();
        await host.ExecuteAsync("beginWebLogin", Login());
        try { NoCapabilities(await host.ExecuteAsync("pollWebLogin", Empty)); }
        catch (Exception error) when (error is InvalidOperationException or HttpRequestException or InvalidDataException) { }
        Require(Field<AccountSessionCredential?>(host, "accountSession") is null && accounts.Load() is null
            && accounts.Saves == 0 && credentials.Saves == 0 && credentials.Load() == original
            && fixture.ProgressSnapshot(store) == before && (store.GetSetting("nativeAccountId") ?? "") == owner,
            "Unsafe original-device recovery changed credentials, owner or queued evidence: " + rejection);
        Require(server.Pairings == 1 && server.LoginTokens.Contains(NewToken) && server.OtherCalls == 0,
            "Rejected recovery used an unrelated endpoint or tried to create/upload another capture: " + rejection);
        var status = await host.ExecuteAsync("getStatus", Empty);
        Require(status.GetProperty("accountId").ValueKind == JsonValueKind.Null && !status.GetProperty("captureEnabled").GetBoolean(),
            "Rejected original-device proof unlocked collection or authenticated the workspace: " + rejection);
        NoCapabilities(status);
    }

    private static async Task CancellationDuringOldDeviceProofCannotApply()
    {
        using var fixture = new RecoveryFixture();
        var credentials = new Credentials(fixture.Original); var accounts = new Accounts();
        using var server = new RecoveryServer { DelayOldProof = true };
        await using var host = new AgentHost(fixture.Options, credentials, server, logLocator: () => null,
            accountSessionStore: accounts);
        var store = Field<SpoolStore>(host, "store");
        string before = fixture.ProgressSnapshot(store);
        var begin = await host.ExecuteAsync("beginWebLogin", Login());
        var poll = host.ExecuteAsync("pollWebLogin", Empty);
        await server.OldProofStarted.Task.WaitAsync(TimeSpan.FromSeconds(5));
        try
        {
            var cancelled = await host.ExecuteAsync("cancelWebLogin", AgentJson.Element(new {
                authorizationId = begin.GetProperty("authorizationId").GetString()
            })).WaitAsync(TimeSpan.FromSeconds(2));
            Require(cancelled.GetProperty("status").GetString() == "cancelled",
                "Cancelling delayed original-device verification was blocked by network I/O.");
        }
        finally { server.OldProofRelease.TrySetResult(true); }
        var late = await poll.WaitAsync(TimeSpan.FromSeconds(5));
        Require(late.GetProperty("status").GetString() == "cancelled"
            && Field<AccountSessionCredential?>(host, "accountSession") is null && accounts.Load() is null
            && accounts.Saves == 0 && credentials.Saves == 0 && fixture.ProgressSnapshot(store) == before,
            "A late original-device proof defeated cancellation or changed retained evidence.");
        NoCapabilities(late);
    }

    private static async Task ShutdownDuringOldDeviceProofCannotApply()
    {
        using var fixture = new RecoveryFixture();
        var credentials = new Credentials(fixture.Original); var accounts = new Accounts();
        using var server = new RecoveryServer { DelayOldProof = true };
        await using var host = new AgentHost(fixture.Options, credentials, server, logLocator: () => null,
            accountSessionStore: accounts);
        var store = Field<SpoolStore>(host, "store");
        string before = fixture.ProgressSnapshot(store);
        await host.ExecuteAsync("beginWebLogin", Login());
        var poll = host.ExecuteAsync("pollWebLogin", Empty);
        await server.OldProofStarted.Task.WaitAsync(TimeSpan.FromSeconds(5));
        try
        {
            var exit = await host.ExecuteAsync("shutdown", Empty).WaitAsync(TimeSpan.FromSeconds(2));
            Require(exit.GetProperty("shuttingDown").GetBoolean() && !exit.GetProperty("captureEnabled").GetBoolean(),
                "Ordinary shutdown waited for an in-flight original-device proof or retained capture reads.");
        }
        finally { server.OldProofRelease.TrySetResult(true); }
        var late = await poll.WaitAsync(TimeSpan.FromSeconds(5));
        int requests = server.Pairings + server.LoginTokens.Count + server.OtherCalls;
        await host.TickAsync();
        var status = await host.ExecuteAsync("getStatus", Empty);
        Require(late.GetProperty("status").GetString() == "cancelled"
            && Field<AccountSessionCredential?>(host, "accountSession") is null && accounts.Load() is null
            && accounts.Saves == 0 && credentials.Saves == 0 && fixture.ProgressSnapshot(store) == before
            && !status.GetProperty("captureEnabled").GetBoolean()
            && server.Pairings + server.LoginTokens.Count + server.OtherCalls == requests,
            "A delayed original-device proof saved credentials, resumed reading or uploaded after acknowledged shutdown.");
        NoCapabilities(late); NoCapabilities(status);
    }

    private sealed class RecoveryServer : HttpMessageHandler
    {
        internal readonly List<string> LoginTokens = [];
        internal readonly TaskCompletionSource<bool> OldProofStarted = new(TaskCreationOptions.RunContinuationsAsynchronously);
        internal readonly TaskCompletionSource<bool> OldProofRelease = new(TaskCreationOptions.RunContinuationsAsynchronously);
        internal bool RevokeOldDevice, DelayOldProof, AllowCapture, SeedTransport, AllowIdleTick;
        internal string OldOwner = Owner;
        internal int Pairings, OtherCalls;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            string path = request.RequestUri!.AbsolutePath;
            Require(path.StartsWith("/ingest/v2/", StringComparison.Ordinal), "Recovery called a retired endpoint: " + path);
            if (path == "/ingest/v2/pairings")
            {
                Pairings++;
                return Json(new { pairingId = PairingId, code = "123456ABCDEF", deviceId = NewDeviceId,
                    deviceToken = NewToken, expiresAt = DateTimeOffset.UtcNow.AddMinutes(5).ToUnixTimeMilliseconds() });
            }
            if (path == "/ingest/v2/sessions")
            {
                Require(request.Method == HttpMethod.Post && request.Headers.Authorization is null,
                    "Recovery sent a legacy account bearer to device authentication.");
                using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct));
                string token = body.RootElement.GetProperty("deviceToken").GetString()!;
                Require(body.RootElement.EnumerateObject().Count() == 1 && token is OldToken or NewToken,
                    "Recovery sent unexpected credentials or account selectors.");
                LoginTokens.Add(token);
                if (token == NewToken) return Json(Approved(Owner, false));
                if (SeedTransport) { SeedTransport = false; return Json(Approved(OldOwner, true, "previous-original-session")); }
                OldProofStarted.TrySetResult(true);
                if (DelayOldProof) await OldProofRelease.Task.WaitAsync(ct);
                if (RevokeOldDevice) return Json(new { error = "invalid_device" }, HttpStatusCode.Unauthorized);
                return Json(Approved(OldOwner, true));
            }
            if (AllowCapture && path == "/ingest/v2/captures")
            {
                Require(request.Headers.Authorization?.Parameter == "previous-original-session", "Existing capture was opened with another device session.");
                return Json(new { captureId = OldCapture, ack = 7, webState = new { state = "paired_idle" } }, HttpStatusCode.OK);
            }
            if (AllowIdleTick && path is "/ingest/v2/status" or "/ingest/v2/captures")
            {
                Require(request.Headers.Authorization?.Parameter == OldSession,
                    "The first v2 recovery tick used the new pairing device's session.");
                if (path == "/ingest/v2/captures")
                {
                    using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct));
                    Require(body.RootElement.GetProperty("captureId").GetString() == OldCapture,
                        "The first recovered v2 tick opened another device's capture.");
                }
                return Json(new { captureId = OldCapture, ack = 0, webState = new { state = "paired_idle" } }, HttpStatusCode.OK);
            }
            OtherCalls++;
            throw new Exception("Browser recovery performed unrelated capture/status/upload I/O: " + path);
        }
    }

    private sealed class Credentials(DeviceCredential original) : ICredentialStore
    {
        private DeviceCredential value = original;
        internal int Saves;
        public DeviceCredential Load() => value;
        public void Save(DeviceCredential credential) { Saves++; value = credential; }
    }

    private sealed class Accounts : IAccountSessionStore
    {
        private AccountSessionCredential? value;
        internal int Saves;
        public AccountSessionCredential? Load() => value;
        public void Save(AccountSessionCredential session) { Saves++; value = session; }
        public void Clear() => value = null;
    }

    private sealed class RecoveryFixture : IDisposable
    {
        private readonly string directory = Path.Combine(Environment.GetEnvironmentVariable("ZOO_WORK_ROOT")
            ?? "C:/Users/pinky/Documents/ChatGPT/zoo-work", "tests", "ingest-v2-web-recovery", Guid.NewGuid().ToString("N"));
        internal AgentOptions Options => new() { DataDirectory = directory, LogDirectory = directory,
            PollInterval = TimeSpan.FromMilliseconds(20), PersistSemanticJournal = false };
        internal DeviceCredential Original => new(OldToken, OldCapture, "ingest-v2", "ingest-v2-semantic-v1");

        internal RecoveryFixture(bool assigned = false, string? knownOwner = null, bool savedPrivacy = false)
        {
            Directory.CreateDirectory(directory);
            using var seed = new SpoolStore(Options);
            seed.BindCapture(Original); seed.SetSetting("serverUrl", Options.ServerUrl);
            seed.SetSetting("nativeMode", "true"); seed.SetSetting("captureEnabled", "false");
            seed.SetSetting("nativeRoomId", "original-room"); seed.SetSetting("nativeGameSessionId", "original-game");
            seed.SetSetting("nativePlayerId", "original-player");
            if (savedPrivacy)
            {
                seed.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion);
                seed.SetSetting("nativePrivacyServer", Options.ServerUrl);
            }
            if (knownOwner is not null) seed.SetSetting("nativeAccountId", knownOwner);
            var source = seed.OpenSemanticSource(Path.Combine(directory, "Power.log"), "power-log", "original-file", "original-head", 17, false);
            var now = DateTimeOffset.UtcNow;
            string[] kinds = ["game_started", "round_changed", "game_ended"];
            var events = kinds.Select((kind, i) => new CollectorEvent("retained-event-" + i, 0, kind, "original-game", 1,
                "unknown", now.AddSeconds(i), null, source.Epoch, 20 + i, false, new { reason = "original-evidence", marker = i })).ToArray();
            seed.CommitSemantic(source, source with { Offset = 77, CursorFingerprint = "3:original-tail" }, [], events);
            seed.SetSetting("semanticSavedBoundaryRecoveryRevoked", "false");
            using var db = OpenDatabase(readOnly: false);
            using (var signature = db.CreateCommand())
            {
                signature.CommandText = "INSERT INTO semantic_snapshot_signatures(scope,signature,epoch) VALUES('retained-scope','retained-signature',7)";
                signature.ExecuteNonQuery();
            }
            if (!assigned) return;
            seed.SetSetting("ingestV2Ack", "7"); seed.SetSetting("ingestV2Epoch", "retained-epoch");
            seed.SetSetting("ingestV2Chunk", "3"); seed.SetSetting("ingestV2BaselinePlayers", "[{\"playerId\":8}]");
            seed.SetSetting("ingestV2PendingCapture", OldCapture); seed.SetSetting("ingestV2PendingFrom", "8");
            seed.SetSetting("ingestV2PendingThrough", "10"); seed.SetSetting("ingestV2PendingBaselinePlayers", "[{\"playerId\":9}]");
            seed.AssignIngestV2Sequences(seed.NextObservations(true, 64), 8);
        }

        private SqliteConnection OpenDatabase(bool readOnly)
        {
            var db = new SqliteConnection(new SqliteConnectionStringBuilder {
                DataSource = Path.Combine(directory, "spool", "spool.db"), Pooling = false,
                Mode = readOnly ? SqliteOpenMode.ReadOnly : SqliteOpenMode.ReadWrite
            }.ToString());
            db.Open(); return db;
        }

        internal string ProgressSnapshot(SpoolStore store)
        {
            string[] settings = ["captureId", "profileDigest", "serverRecoveryEpoch", "controlSeq", "semanticEventSeq",
                "semanticCoalesceEpoch", "semanticLiveStateEpoch", "semanticSkipResume", "semanticSavedBoundaryRecoveryRevoked",
                "capturePlan", "nativeRoomId", "nativePlayerId", "nativeGameSessionId", "ingestV2Ack", "ingestV2Epoch",
                "ingestV2Chunk", "ingestV2BaselinePlayers", "ingestV2PendingCapture", "ingestV2PendingFrom",
                "ingestV2PendingThrough", "ingestV2PendingBaselinePlayers", "uploadPausedReason", "recoveryRequired"];
            var snapshot = new Dictionary<string, object?> {
                ["settings"] = settings.ToDictionary(key => key, store.GetSetting)
            };
            using var db = OpenDatabase(readOnly: true);
            foreach (string table in new[] { "observations", "frames", "sources", "semantic_sources", "semantic_journal",
                "semantic_snapshot_signatures", "capture_archive", "game_archive_ranges" })
            {
                using var query = db.CreateCommand(); query.CommandText = "SELECT * FROM " + table + " ORDER BY rowid";
                using var reader = query.ExecuteReader(); var rows = new List<object?[]>();
                while (reader.Read()) rows.Add(Enumerable.Range(0, reader.FieldCount)
                    .Select(column => reader.IsDBNull(column) ? null : reader.GetValue(column)).ToArray());
                snapshot[table] = rows;
            }
            return JsonSerializer.Serialize(snapshot, AgentJson.Options);
        }

        internal long?[] IngestSequences()
        {
            using var db = OpenDatabase(readOnly: true);
            using var query = db.CreateCommand(); query.CommandText = "SELECT ingest_seq FROM observations ORDER BY seq";
            using var reader = query.ExecuteReader(); var result = new List<long?>();
            while (reader.Read()) result.Add(reader.IsDBNull(0) ? null : reader.GetInt64(0));
            return result.ToArray();
        }

        public void Dispose() { try { Directory.Delete(directory, true); } catch (IOException) { } }
    }
}
