using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Zoo.Desktop;

internal static class DataDirectoryMigrationChecks
{
    public static void Run(Action<bool, string> check)
    {
        SuccessfulMove(check);
        RestartFailure(check);
        CopyFailure(check);
        ConcurrentChanges(check);
        UnsafeLocations(check);
        ConfigurationEncoding(check);
        RestartAcknowledgement(check);
    }

    private static void SuccessfulMove(Action<bool, string> check)
    {
        using var fixture = new Fixture();
        var before = fixture.Snapshot();
        var originalConfiguration = File.ReadAllBytes(fixture.Configuration);
        var plan = fixture.Plan();
        var restarted = false;
        DataDirectoryMigration.Execute(plan, () =>
        {
            restarted = true;
            check(AgentExit.IsRunning(fixture.Source), "data migration holds the exact Agent lock through restart dispatch");
            using var config = JsonDocument.Parse(File.ReadAllBytes(fixture.Configuration));
            check(config.RootElement.GetProperty("dataDirectory").GetString() == fixture.Target,
                "restart sees the verified target directory in root configuration");
            check(config.RootElement.GetProperty("customSetting").GetString() == "preserve unknown properties",
                "data migration preserves unrelated root configuration properties");
            check(fixture.Matches(fixture.Target, before), "restart is dispatched only after every payload, database and credential byte matches");
        });
        check(restarted && !File.Exists(Path.Combine(fixture.Target, "agent.lock")),
            "migration launches once without copying the obsolete process lock");
        check(fixture.Matches(fixture.Source, before), "successful migration retains all original data as the fallback");
        using (var connection = new SqliteConnection("Data Source=" + Path.Combine(fixture.Target, "spool.db") + ";Pooling=False"))
        {
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = "SELECT payload FROM pending_events WHERE id = 1";
            check((string?)command.ExecuteScalar() == "pending-event-must-survive", "migrated SQLite database retains an unread pending event");
        }
        if (OperatingSystem.IsWindows())
        {
            var plain = ProtectedData.Unprotect(File.ReadAllBytes(Path.Combine(fixture.Target, "account.dpapi")), fixture.Entropy, DataProtectionScope.CurrentUser);
            check(plain.AsSpan().SequenceEqual("synthetic-account-only"u8), "moved DPAPI credential remains decryptable by the same Windows account");
            CryptographicOperations.ZeroMemory(plain);
        }
        using (var recovery = JsonDocument.Parse(File.ReadAllBytes(plan.RecoveryPath)))
        {
            var bytes = Convert.FromBase64String(recovery.RootElement.GetProperty("originalConfigurationBase64").GetString()!);
            check(bytes.AsSpan().SequenceEqual(originalConfiguration), "bounded recovery journal retains the exact original config bytes");
        }
        check(Rejects(() => DataDirectoryMigration.ThrowIfRetired(fixture.Source)), "retired source prevents an old overlay or explicit data argument from reconnecting");
        DataDirectoryMigration.ThrowIfRetired(fixture.Target);
        check(true, "new active directory remains available to the restarted companion");

        var secondTarget = Path.Combine(fixture.Root, "second-target");
        Directory.CreateDirectory(secondTarget);
        var second = DataDirectoryMigration.Prepare(fixture.App, fixture.Target, secondTarget);
        DataDirectoryMigration.Execute(second, () => { });
        check(Rejects(() => DataDirectoryMigration.ThrowIfRetired(fixture.Source)) && Rejects(() => DataDirectoryMigration.ThrowIfRetired(fixture.Target)),
            "a second move keeps every earlier source retired instead of reactivating stale pending events");
        check(Directory.GetFiles(Path.GetDirectoryName(fixture.Configuration)!, "Zoo.data-directory-recovery*").Length == 1,
            "repeated moves replace one recovery journal without accumulating config backups");

        File.WriteAllBytes(fixture.Configuration, originalConfiguration);
        DataDirectoryMigration.ThrowIfRetired(fixture.Source);
        check(true, "restoring the original configuration re-enables the intact fallback directory");
    }

    private static void RestartFailure(Action<bool, string> check)
    {
        using var fixture = new Fixture();
        var before = fixture.Snapshot();
        var config = File.ReadAllBytes(fixture.Configuration);
        var failed = Rejects(() => DataDirectoryMigration.Execute(fixture.Plan(), () => throw new IOException("synthetic launch failure")));
        check(failed && File.ReadAllBytes(fixture.Configuration).AsSpan().SequenceEqual(config), "restart failure restores the exact previous root config");
        check(fixture.Matches(fixture.Source, before), "restart failure preserves SQLite, encrypted credentials and pending payloads");
        check(!File.Exists(Path.Combine(fixture.Source, DataDirectoryMigration.RetirementFileName)), "rollback re-enables the original directory instead of leaving a stale retirement fence");
        check(!Directory.EnumerateFileSystemEntries(fixture.Target).Any() && !Directory.EnumerateDirectories(fixture.Root, ".zoo-data-move-*").Any(),
            "failed restart restores the selected empty directory and removes only the owned staging copy");
    }

    private static void CopyFailure(Action<bool, string> check)
    {
        using var fixture = new Fixture();
        var plan = fixture.Plan();
        var before = fixture.Snapshot();
        var config = File.ReadAllBytes(fixture.Configuration);
        var restarted = false;
        using (var heldFile = new FileStream(Path.Combine(fixture.Source, "pending", "events.jsonl"), FileMode.Open, FileAccess.ReadWrite, FileShare.None))
            check(Rejects(() => DataDirectoryMigration.Execute(plan, () => restarted = true)), "a locked payload aborts copying instead of skipping pending evidence");
        check(!restarted && fixture.Matches(fixture.Source, before) && File.ReadAllBytes(fixture.Configuration).AsSpan().SequenceEqual(config),
            "copy failure never launches a replacement or changes source evidence and root configuration");
        check(!Directory.EnumerateFileSystemEntries(fixture.Target).Any() && !Directory.EnumerateDirectories(fixture.Root, ".zoo-data-move-*").Any(),
            "copy failure leaves the selected target empty and cleans its private staging directory");

        using var agent = new FileStream(Path.Combine(fixture.Source, "agent.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        check(Rejects(() => DataDirectoryMigration.Execute(plan, () => restarted = true)) && !restarted,
            "a still-running Agent lock prevents migration before files or config are changed");
    }

    private static void ConcurrentChanges(Action<bool, string> check)
    {
        using (var fixture = new Fixture())
        {
            var plan = fixture.Plan();
            File.WriteAllText(Path.Combine(fixture.Target, "keep.txt"), "another application's file");
            var config = File.ReadAllBytes(fixture.Configuration);
            check(Rejects(() => DataDirectoryMigration.Execute(plan, () => throw new Exception("must not restart"))) &&
                File.ReadAllText(Path.Combine(fixture.Target, "keep.txt")) == "another application's file" &&
                File.ReadAllBytes(fixture.Configuration).AsSpan().SequenceEqual(config),
                "a target populated after folder selection is never overwritten");
        }
        using (var fixture = new Fixture())
        {
            var plan = fixture.Plan();
            File.WriteAllText(fixture.Configuration, JsonSerializer.Serialize(new { dataDirectory = fixture.Source, updatedElsewhere = true }));
            var config = File.ReadAllBytes(fixture.Configuration);
            check(Rejects(() => DataDirectoryMigration.Execute(plan, () => throw new Exception("must not restart"))) &&
                File.ReadAllBytes(fixture.Configuration).AsSpan().SequenceEqual(config), "concurrent root config changes are preserved and require a fresh migration plan");
        }
    }

    private static void UnsafeLocations(Action<bool, string> check)
    {
        using var fixture = new Fixture();
        foreach (var target in new[] { fixture.Source, Path.Combine(fixture.Source, "nested"), fixture.Root,
            Path.GetDirectoryName(fixture.App)!, Path.Combine(fixture.App, "data") })
            check(Rejects(() => DataDirectoryMigration.Prepare(fixture.App, fixture.Source, target)),
                "migration refuses overlapping source, target and installation paths: " + Path.GetFileName(target));
        File.WriteAllText(Path.Combine(fixture.Target, "existing.txt"), "keep");
        check(Rejects(() => fixture.Plan()) && File.ReadAllText(Path.Combine(fixture.Target, "existing.txt")) == "keep",
            "preflight refuses an occupied target and preserves its contents");
        File.Delete(Path.Combine(fixture.Target, "existing.txt"));
        var outside = Path.Combine(fixture.Root, "link-destination");
        Directory.CreateDirectory(outside);
        var link = Path.Combine(fixture.Source, "linked-data");
        try
        {
            Directory.CreateSymbolicLink(link, outside);
            fixture.Links.Add(link);
            check(Rejects(() => fixture.Plan()), "preflight rejects a reparse point inside source data");
            Directory.Delete(link); fixture.Links.Remove(link);
            link = Path.Combine(fixture.Root, "linked-target-parent");
            Directory.CreateSymbolicLink(link, outside); fixture.Links.Add(link);
            check(Rejects(() => DataDirectoryMigration.Prepare(fixture.App, fixture.Source, Path.Combine(link, "empty"))),
                "preflight rejects a reparse point in target ancestry");
        }
        catch (Exception error) when ((error.HResult & 0xffff) == 1314 || error is System.ComponentModel.Win32Exception { NativeErrorCode: 1314 })
        {
            Console.WriteLine("Skipped symbolic-link fixture: this test account cannot create symbolic links.");
        }
    }

    private static bool Rejects(Action action)
    {
        try { action(); return false; }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidOperationException) { return true; }
    }

    private static void ConfigurationEncoding(Action<bool, string> check)
    {
        using var fixture = new Fixture();
        var text = File.ReadAllText(fixture.Configuration);
        var encoding = new System.Text.UTF8Encoding(encoderShouldEmitUTF8Identifier: true);
        File.WriteAllBytes(fixture.Configuration, encoding.GetPreamble().Concat(encoding.GetBytes(text)).ToArray());
        var original = File.ReadAllBytes(fixture.Configuration);
        var plan = fixture.Plan();
        check(Rejects(() => DataDirectoryMigration.Execute(plan, () => throw new IOException("synthetic launch failure"))) &&
            File.ReadAllBytes(fixture.Configuration).AsSpan().SequenceEqual(original),
            "migration reads Windows BOM configuration and rollback preserves its original encoding bytes");
    }

    private static void RestartAcknowledgement(Action<bool, string> check)
    {
        DataDirectoryMigration.ConfirmRestart(_ => true, () => 0, _ => true);
        check(true, "restart succeeds only with a zero launcher exit and a ready replacement window");
        using (var fixture = new Fixture())
        {
            var original = File.ReadAllBytes(fixture.Configuration);
            check(Rejects(() => DataDirectoryMigration.Execute(fixture.Plan(), () =>
                DataDirectoryMigration.ConfirmRestart(_ => true, () => 1, _ => false))) &&
                File.ReadAllBytes(fixture.Configuration).AsSpan().SequenceEqual(original),
                "a failed launcher with no desktop handshake rolls back while keeping the old UI available");
        }
        foreach (var scenario in new[] { "launcher-timeout", "desktop-timeout", "desktop-ready-launcher-error" })
        {
            using var fixture = new Fixture();
            var before = fixture.Snapshot();
            var unconfirmed = false;
            try
            {
                DataDirectoryMigration.Execute(fixture.Plan(), () => DataDirectoryMigration.ConfirmRestart(
                    _ => scenario != "launcher-timeout", () => scenario == "desktop-ready-launcher-error" ? 1 : 0,
                    _ => scenario == "desktop-ready-launcher-error"));
            }
            catch (DataDirectoryRestartUnconfirmedException) { unconfirmed = true; }
            using var config = JsonDocument.Parse(File.ReadAllBytes(fixture.Configuration));
            check(unconfirmed && config.RootElement.GetProperty("dataDirectory").GetString() == fixture.Target &&
                fixture.Matches(fixture.Source, before) && fixture.Matches(fixture.Target, before) &&
                Rejects(() => DataDirectoryMigration.ThrowIfRetired(fixture.Source)),
                "uncertain restart preserves the verified target and retirement fence instead of risking two Agents: " + scenario);
        }
        using (var fixture = new Fixture())
        {
            File.Delete(Path.Combine(fixture.App, "Zoo.Desktop.exe"));
            check(Rejects(() => fixture.Plan()), "preflight refuses an incomplete application before stopping or changing data");
        }
        if (OperatingSystem.IsWindows())
        {
            using var fixture = new Fixture();
            var token = Guid.NewGuid().ToString("N");
            using var ready = DataDirectoryMigration.CreateRestartReadyEvent(token, fixture.Target);
            using var identity = System.Security.Principal.WindowsIdentity.GetCurrent();
            var security = ready.GetAccessControl();
            var rules = security.GetAccessRules(true, true, typeof(System.Security.Principal.SecurityIdentifier));
            check(identity.User!.Equals(security.GetOwner(typeof(System.Security.Principal.SecurityIdentifier))) &&
                security.AreAccessRulesProtected && rules.Count == 1 && identity.User.Equals(rules[0]?.IdentityReference),
                "restart event explicitly belongs to and permits only the current account SID");
            check(Rejects(() => { if (OperatingSystem.IsWindows()) DataDirectoryMigration.CreateRestartReadyEvent(token, fixture.Target).Dispose(); }),
                "restart refuses an existing event rather than trusting a reused signal");
            var arguments = new[] { DataDirectoryMigration.RestartTokenArgument, token, DataDirectoryMigration.RestartTargetArgument, fixture.Target };
            DataDirectoryMigration.SignalRestartReady(arguments, fixture.Source);
            check(!ready.WaitOne(0), "a replacement using the wrong directory cannot acknowledge a migration restart");
            DataDirectoryMigration.SignalRestartReady(arguments, fixture.Target);
            check(ready.WaitOne(0), "a replacement opened on the exact target acknowledges the unique restart event");
        }
    }

    private sealed class Fixture : IDisposable
    {
        public string Root { get; } = Path.GetFullPath(Path.Combine("outputs", "zoo-data-directory-check-" + Guid.NewGuid().ToString("N")));
        public string Source => Path.Combine(Root, "source");
        public string Target => Path.Combine(Root, "target");
        public string App => Path.Combine(Root, "install", "app");
        public string Configuration => Path.Combine(Root, "install", "Zoo.config.json");
        public byte[] Entropy { get; } = "synthetic-migration-fixture"u8.ToArray();
        public List<string> Links { get; } = [];

        public Fixture()
        {
            Directory.CreateDirectory(Source); Directory.CreateDirectory(Target); Directory.CreateDirectory(App);
            Directory.CreateDirectory(Path.Combine(Source, "pending")); Directory.CreateDirectory(Path.Combine(Source, "empty"));
            Directory.CreateDirectory(Path.Combine(Source, "archive"));
            File.WriteAllText(Path.Combine(App, "deployment.json"), "{}");
            File.WriteAllText(Path.Combine(App, "Zoo.Desktop.exe"), "fixture only: never execute");
            File.WriteAllText(Path.Combine(Root, "install", "Zoo.exe"), "fixture only: never execute");
            File.WriteAllText(Configuration, JsonSerializer.Serialize(new { dataDirectory = Source, customSetting = "preserve unknown properties" }, new JsonSerializerOptions { WriteIndented = true }));
            File.WriteAllText(Path.Combine(Source, "settings.json"), "{\"rememberMe\":true,\"logDirectory\":\"synthetic-game-logs\"}");
            File.WriteAllText(Path.Combine(Source, "pending", "events.jsonl"), "{\"id\":\"pending-fixture-1\",\"mustDeliver\":true}\n");
            var account = OperatingSystem.IsWindows() ? ProtectedData.Protect("synthetic-account-only"u8.ToArray(), Entropy, DataProtectionScope.CurrentUser)
                : "opaque-encrypted-fixture"u8.ToArray();
            File.WriteAllBytes(Path.Combine(Source, "account.dpapi"), account);
            File.WriteAllBytes(Path.Combine(Source, "device.dpapi"), RandomNumberGenerator.GetBytes(193));
            File.WriteAllBytes(Path.Combine(Source, "archive", "retained.db-wal"), RandomNumberGenerator.GetBytes(311));
            File.WriteAllBytes(Path.Combine(Source, "archive", "retained.db-shm"), RandomNumberGenerator.GetBytes(97));
            using var connection = new SqliteConnection("Data Source=" + Path.Combine(Source, "spool.db") + ";Pooling=False");
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = "CREATE TABLE pending_events (id INTEGER PRIMARY KEY, payload TEXT NOT NULL); INSERT INTO pending_events VALUES (1, 'pending-event-must-survive')";
            command.ExecuteNonQuery();
        }

        public DataDirectoryMigrationPlan Plan() => DataDirectoryMigration.Prepare(App, Source, Target);
        public Dictionary<string, byte[]> Snapshot() => Directory.EnumerateFiles(Source, "*", SearchOption.AllDirectories)
            .Where(path => Path.GetFileName(path) != "agent.lock" && Path.GetFileName(path) != DataDirectoryMigration.RetirementFileName)
            .ToDictionary(path => Path.GetRelativePath(Source, path), File.ReadAllBytes);
        public bool Matches(string root, Dictionary<string, byte[]> expected) => Directory.Exists(Path.Combine(root, "empty")) &&
            expected.All(pair => File.Exists(Path.Combine(root, pair.Key)) && File.ReadAllBytes(Path.Combine(root, pair.Key)).AsSpan().SequenceEqual(pair.Value));

        public void Dispose()
        {
            foreach (var link in Links) if (Directory.Exists(link)) Directory.Delete(link, recursive: false);
            var absolute = Path.GetFullPath(Root);
            if (Path.GetDirectoryName(absolute) != Path.GetFullPath("outputs") ||
                !Path.GetFileName(absolute).StartsWith("zoo-data-directory-check-", StringComparison.Ordinal))
                throw new InvalidOperationException("Refusing cleanup outside the isolated migration fixture.");
            Directory.Delete(absolute, recursive: true);
        }
    }
}
