using System.Security.Cryptography;
using System.Text.Json;
using Zoo.Desktop;
using Zoo.Update;

internal static class UpdateClientChecks
{
    public static void Run(Action<bool, string> check)
    {
        var downloading = new CompanionUpdateProgress(1024, 2048, "changed.dll", 1024, 1024 * 1024, 0, "downloading");
        var buffer = new UpdateProgressBuffer();
        for (var index = 0; index < 100000; index++) buffer.Report(downloading with { CompletedBytes = index });
        check(buffer.Take()?.CompletedBytes == 99999 && buffer.Take() is null,
            "a burst of download reads retains only the latest UI snapshot without a callback backlog");
        buffer.Report(downloading with { Phase = "retrying", CompletedBytes = 1234 });
        check(buffer.Take() is { Phase: "retrying", CompletedBytes: 1234 },
            "the final download snapshot can be flushed before cancellation or failure without losing transferred bytes");
        check(UpdatePresentation.ProgressDescription(downloading) ==
            UpdatePresentation.ProgressDescription(downloading with { CompletedBytes = 2048, ReusedBytes = 512 }),
            "download byte changes leave the explanatory paragraph stable while dedicated counters update");
        check(downloading.DownloadPercent == 50 && downloading.PreparationPercent < 1,
            "network progress uses download bytes independently from complete application preparation");
        check(downloading.Description.Contains($"已下载 {TaskPresentation.FormatBytes(1024)} / {TaskPresentation.FormatBytes(2048)}") &&
            !downloading.Description.Contains(TaskPresentation.FormatBytes(1024 * 1024)),
            "update description counts only actual network bytes instead of complete application size");
        var reused = new CompanionUpdateProgress(0, 0, "same.dll", 1024 * 1024, 1024 * 1024, 1024 * 1024, "ready");
        check(reused.DownloadPercent == 100 && reused.PreparationPercent == 100 && reused.Description.Contains("已下载 0 B / 0 B") && reused.Description.Contains($"本地复用 {TaskPresentation.FormatBytes(1024 * 1024)}"),
            "entirely cached updates finish at 100 percent and identify local reuse separately from downloads");
        check((reused with { Phase = "verifying" }).Description.Contains("正在校验"), "update verification has a distinct local phase");
        var retrying = downloading with { Phase = "retrying" };
        check(retrying.DownloadPercent == 50 && retrying.Description.Contains("正在重试当前文件") &&
            UpdatePresentation.PreparationProgressText(retrying).Contains("正在重试"),
            "automatic network retries retain byte counters and identify the retry phase in both update views");
        var preparing = downloading with { CompletedBytes = 2048, PreparedBytes = 512 * 1024, ReusedBytes = 510 * 1024, Phase = "preparing" };
        check(preparing.DownloadPercent == 100 && preparing.PreparationPercent == 50,
            "finishing the network download retains 100 percent while local file preparation continues");
        var cachedPreparation = reused with { PreparedBytes = 512 * 1024, Phase = "preparing" };
        check(cachedPreparation.DownloadPercent == 100 && cachedPreparation.PreparationPercent == 50 &&
            UpdatePresentation.DownloadProgressText(cachedPreparation).Contains("无需下载"),
            "zero network bytes do not leave cached-only updates stuck at zero download percent");
        var verifying = preparing with { PreparedBytes = preparing.ApplicationBytes, Phase = "verifying" };
        check(verifying.DownloadPercent == 100 && verifying.PreparationPercent == 100 &&
            UpdatePresentation.PreparationProgressText(verifying).Contains("正在校验") &&
            UpdatePresentation.PreparationProgressText(verifying with { Phase = "ready" }).Contains("已完成校验"),
            "complete preparation bytes distinguish verification from a ready-to-install update");
        foreach (var phase in new[] { "cancelled", "failed" })
        {
            var interrupted = downloading with { Phase = phase };
            check(interrupted.DownloadPercent == 50 && interrupted.PreparationPercent == downloading.PreparationPercent &&
                UpdatePresentation.PreparationProgressText(interrupted).Contains("可重试"),
                phase + " updates preserve each completed counter and explain retry");
        }
        var retry = new CompanionUpdateProgress(0, 1024, "", 512 * 1024, 1024 * 1024, 512 * 1024, "preparing");
        check(retry.DownloadPercent == 0 && retry.PreparationPercent == 50 && retry.ReusedBytes > 0,
            "retry starts a fresh network total and independently reports verified cached preparation");
        check((retry with { CompletedBytes = 2048, PreparedBytes = 2 * retry.ApplicationBytes }).DownloadPercent == 100 &&
            (retry with { CompletedBytes = 2048, PreparedBytes = 2 * retry.ApplicationBytes }).PreparationPercent == 100,
            "both progress values remain within the progress bar range");
        var fixtureRoot = Path.GetFullPath("outputs");
        var directory = Path.Combine(fixtureRoot, "zoo-update-client-" + Guid.NewGuid().ToString("N"));
        var app = Path.Combine(directory, "app");
        try
        {
            Directory.CreateDirectory(app);
            File.WriteAllText(Path.Combine(directory, "Zoo.exe"), "fixture");
            using var signer = RSA.Create(2048);
            var parameters = signer.ExportParameters(false);
            File.WriteAllText(Path.Combine(app, "deployment.json"), JsonSerializer.Serialize(new {
                serverUrl = "http://127.0.0.1:4175", updatePublicKey = new {
                    modulus = Convert.ToBase64String(parameters.Modulus!), exponent = Convert.ToBase64String(parameters.Exponent!) } }));
            var payload = JsonSerializer.SerializeToUtf8Bytes(new { schemaVersion = 1, product = "Zoo Companion", rid = "win-x64", channel = "stable",
                version = "0.1.1", build = 123456789L, releaseId = new string('a', 32),
                files = new[] { new { path = "Zoo.Desktop.exe", bytes = 1, sha256 = new string('a', 64) } } });
            File.WriteAllText(Path.Combine(app, "update-installed.json"), JsonSerializer.Serialize(new { schemaVersion = 1,
                payload = Convert.ToBase64String(payload), signature = Convert.ToBase64String(signer.SignData(payload, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)) }));
            var engine = new UpdateEngine(directory);
            check(!new CompanionUpdateClient(app, Path.Combine(app, "local-data")).IsAvailable,
                "application-local Agent data blocks updating before any data can be moved or discarded");
            using (engine.Acquire())
            {
                var client = new CompanionUpdateClient(app);
                check(client.IsAvailable && client.CurrentBuild == 123456789L, "newly started client reads verified version while installer still holds startup lock");
                check(client.ReadyVersion is null && client.CurrentVersion == "0.1.1", "newly installed version is not offered as another ready update");
            }
            new CompanionUpdateClient(app).RefreshLauncherAsync().WaitAsync(TimeSpan.FromSeconds(2)).GetAwaiter().GetResult();
            check(File.ReadAllText(Path.Combine(directory, "Zoo.exe")) == "fixture",
                "historical signed releases without a launcher keep their existing root unchanged");
            LauncherRefreshChecks(check, Path.Combine(directory, "launcher-refresh"));
            try { new CompanionUpdateClient(app).CheckAsync().GetAwaiter().GetResult(); check(false, "anonymous Desktop version check must reject"); }
            catch (InvalidOperationException error) { check(error.Message.Contains("登录"), "Desktop cannot inspect an update feed before account authentication supplies scoped access"); }
            AccessCancellationChecks(check, app, engine, null);
            var deploymentPath = Path.Combine(app, "deployment.json");
            var originalDeployment = File.ReadAllBytes(deploymentPath);
            var silent = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
            silent.Start();
            try
            {
                File.WriteAllText(deploymentPath, JsonSerializer.Serialize(new {
                    serverUrl = "http://127.0.0.1:" + ((System.Net.IPEndPoint)silent.LocalEndpoint).Port,
                    updatePublicKey = new { modulus = Convert.ToBase64String(parameters.Modulus!), exponent = Convert.ToBase64String(parameters.Exponent!) } }));
                using var cancellation = new CancellationTokenSource(TimeSpan.FromMilliseconds(200));
                var watch = System.Diagnostics.Stopwatch.StartNew();
                try
                {
                    new CompanionUpdateClient(app, downloadAccess: _ => Task.FromResult("zupdate_fixture-check"))
                        .CheckAsync(cancellation.Token).WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult();
                    check(false, "silent update peer must cancel");
                }
                catch (OperationCanceledException) { check(watch.Elapsed < TimeSpan.FromSeconds(2), "silent update peer cancels promptly instead of trapping initialization"); }
                using (engine.Acquire()) check(true, "cancelled version check releases the install lock for retry or exit");
            }
            finally { silent.Stop(); File.WriteAllBytes(deploymentPath, originalDeployment); }
            var peer = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
            peer.Start();
            byte[] Signed(long build, string version)
            {
                var manifest = JsonSerializer.SerializeToUtf8Bytes(new { schemaVersion = 1, product = "Zoo Companion", rid = "win-x64", channel = "stable",
                    version, build, releaseId = build.ToString("x32"), files = new[] { new { path = "Zoo.Desktop.exe", bytes = 1, sha256 = new string('a', 64) } } });
                return JsonSerializer.SerializeToUtf8Bytes(new { schemaVersion = 1, payload = Convert.ToBase64String(manifest),
                    signature = Convert.ToBase64String(signer.SignData(manifest, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)) });
            }
            var newer = Signed(123456791L, "0.1.3");
            var requestLines = new List<string>();
            var response = System.Threading.Tasks.Task.Run(async () =>
            {
                using var connection = await peer.AcceptTcpClientAsync();
                await using var stream = connection.GetStream();
                using var reader = new StreamReader(stream, leaveOpen: true);
                while (await reader.ReadLineAsync() is { Length: > 0 } line) requestLines.Add(line);
                var header = System.Text.Encoding.ASCII.GetBytes($"HTTP/1.1 200 OK\r\nContent-Length: {newer.Length}\r\nConnection: close\r\n\r\n");
                await stream.WriteAsync(header); await stream.WriteAsync(newer);
            });
            try
            {
                Directory.CreateDirectory(engine.Ready);
                File.WriteAllBytes(Path.Combine(engine.Ready, "update.json"), Signed(123456790L, "0.1.2"));
                File.WriteAllText(deploymentPath, JsonSerializer.Serialize(new {
                    serverUrl = "http://127.0.0.1:" + ((System.Net.IPEndPoint)peer.LocalEndpoint).Port,
                    updatePublicKey = new { modulus = Convert.ToBase64String(parameters.Modulus!), exponent = Convert.ToBase64String(parameters.Exponent!) } }));
                var accessRequests = 0;
                var client = new CompanionUpdateClient(app, downloadAccess: _ => { accessRequests++; return Task.FromResult("zupdate_fixture-check"); });
                check(client.ReadyVersion == "0.1.2", "previous verified download is initially available");
                var latest = client.CheckAsync().WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult();
                response.WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult();
                check(accessRequests == 1 && requestLines.Any(line => line == "Authorization: Bearer zupdate_fixture-check") &&
                    !requestLines[0].Contains("zupdate_"), "authenticated Desktop update checks use a scoped bearer header and never a URL credential");
                check(latest?.Version == "0.1.3" && client.ReadyVersion is null,
                    "newer signed server release exposes download instead of installing the stale prepared build");
                check(File.Exists(Path.Combine(engine.Ready, "update.json")), "superseded prepared bytes remain until a new download is actually requested");
                AccessCancellationChecks(check, app, engine, latest!);
            }
            finally { peer.Stop(); File.WriteAllBytes(deploymentPath, originalDeployment); }
            var changed = JsonSerializer.Deserialize<JsonElement>(File.ReadAllText(Path.Combine(app, "update-installed.json")));
            File.WriteAllText(Path.Combine(app, "update-installed.json"), JsonSerializer.Serialize(new {
                schemaVersion = 1, payload = changed.GetProperty("payload").GetString(), signature = Convert.ToBase64String(new byte[256]) }));
            check(!new CompanionUpdateClient(app).IsAvailable, "invalid installed signature disables updating without trusting replacement metadata");
        }
        finally
        {
            var expected = fixtureRoot.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!Path.GetFullPath(directory).StartsWith(expected, StringComparison.OrdinalIgnoreCase) ||
                !Path.GetFileName(directory).StartsWith("zoo-update-client-", StringComparison.Ordinal)) throw new IOException("Unsafe fixture cleanup path.");
            if (Directory.Exists(directory)) Directory.Delete(directory, true);
        }
    }

    private static void AccessCancellationChecks(Action<bool, string> check, string app,
        UpdateEngine engine, CompanionUpdateRelease? release)
    {
        var providerEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var pendingAccess = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var installed = File.ReadAllBytes(Path.Combine(app, "update-installed.json"));
        var client = new CompanionUpdateClient(app, downloadAccess: _ =>
        {
            providerEntered.SetResult();
            return pendingAccess.Task; // Deliberately ignores the supplied token.
        });
        using var cancellation = new CancellationTokenSource();
        Task operation = release is null ? client.CheckAsync(cancellation.Token)
            : client.PrepareAsync(release, null, cancellation.Token);
        try
        {
            providerEntered.Task.WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult();
            var watch = System.Diagnostics.Stopwatch.StartNew();
            cancellation.Cancel();
            try
            {
                operation.WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult();
                check(false, "a pending update access provider must cancel");
            }
            catch (OperationCanceledException)
            {
                check(watch.Elapsed < TimeSpan.FromSeconds(2),
                    (release is null ? "version check" : "file preparation") +
                    " cancels promptly while its update access provider ignores cancellation");
            }
            using (engine.Acquire()) check(true, "cancelled update authorization releases the install lock");
            check(File.ReadAllBytes(Path.Combine(app, "update-installed.json")).SequenceEqual(installed),
                "cancelled authorization leaves the installed signed release unchanged");
            if (release is not null)
                check(client.ReadyVersion is null && !File.Exists(Path.Combine(engine.Ready, "update.json")),
                    "cancelled file authorization cannot mark a release ready");
            pendingAccess.SetResult("zupdate_fixture-late-ticket");
            check(operation.IsCanceled, "a late update ticket cannot resume the cancelled operation");
        }
        finally { pendingAccess.TrySetResult("zupdate_fixture-late-ticket"); }
    }

    private static void LauncherRefreshChecks(Action<bool, string> check, string root)
    {
        // Startup launcher checklist, all in an isolated fixture:
        // [x] Read the new signed payload while the old installer observes startup.
        // [x] Wait asynchronously for the install lock, then refresh without account/network access.
        // [x] Bound/cancel lock retries; reject bad hashes/signatures immediately.
        // [x] Preserve locked roots, local configuration and deployment; create no backups.
        // [x] Keep the actual app-local Agent data directory blocked even when root config omits it.
        var app = Path.Combine(root, "app");
        Directory.CreateDirectory(app);
        using var signer = RSA.Create(2048);
        var parameters = signer.ExportParameters(false);
        var deploymentPath = Path.Combine(app, "deployment.json");
        var installedPath = Path.Combine(app, "update-installed.json");
        var sourcePath = Path.Combine(app, "Zoo.Launcher.exe");
        var rootPath = Path.Combine(root, "Zoo.exe");
        var configPath = Path.Combine(root, "Zoo.config.json");
        File.WriteAllText(deploymentPath, JsonSerializer.Serialize(new {
            serverUrl = "https://launcher-refresh.invalid", updatePublicKey = new {
                modulus = Convert.ToBase64String(parameters.Modulus!), exponent = Convert.ToBase64String(parameters.Exponent!) } }));
        File.WriteAllText(configPath, "{\"login\":\"preserve\",\"dataDirectory\":\"../external-data\"}");
        File.WriteAllText(Path.Combine(app, "Zoo.Desktop.exe"), "desktop fixture");
        byte[] Signed(long build, string launcher)
        {
            File.WriteAllText(sourcePath, launcher);
            var payload = JsonSerializer.SerializeToUtf8Bytes(new { schemaVersion = 1, product = "Zoo Companion", rid = "win-x64", channel = "stable",
                version = "0.1." + build, build, releaseId = build.ToString("x32"),
                files = new[] { Path.Combine(app, "Zoo.Desktop.exe"), sourcePath }.Select(path => new {
                    path = Path.GetFileName(path), bytes = new FileInfo(path).Length,
                    sha256 = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path))).ToLowerInvariant() }).ToArray() });
            return JsonSerializer.SerializeToUtf8Bytes(new { schemaVersion = 1, payload = Convert.ToBase64String(payload),
                signature = Convert.ToBase64String(signer.SignData(payload, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)) });
        }
        var originalDeployment = File.ReadAllText(deploymentPath);
        void Unchanged(string expectedRoot)
        {
            check(File.ReadAllText(rootPath) == expectedRoot && File.ReadAllText(configPath) == "{\"login\":\"preserve\",\"dataDirectory\":\"../external-data\"}" &&
                File.ReadAllText(deploymentPath) == originalDeployment,
                "launcher refresh preserves the expected root, user configuration and original local trust");
            check(Directory.GetFiles(root, "*", SearchOption.TopDirectoryOnly).Length == 2 &&
                !Directory.Exists(Path.Combine(root, ".update", "previous-app")) &&
                !File.Exists(Path.Combine(root, ".update", "launcher.next")),
                "launcher refresh leaves no root backup, previous application or temporary launcher");
        }
        File.WriteAllBytes(installedPath, Signed(1, "old signed launcher"));
        File.WriteAllText(rootPath, "old signed launcher");
        // Simulate one completed app switch by an older worker: its root entry
        // still has build 1 while Desktop's signed local payload is build 2.
        var installed = Signed(2, "new signed launcher");
        File.WriteAllBytes(installedPath, installed);
        File.WriteAllText(configPath, "{}");
        var unsafeData = Path.Combine(app, "user-data");
        Directory.CreateDirectory(unsafeData);
        File.WriteAllText(Path.Combine(unsafeData, "credentials.dat"), "preserve-local-user-data");
        var unsafeClient = new CompanionUpdateClient(app, unsafeData);
        var safetyError = unsafeClient.AvailabilityError;
        check(!unsafeClient.IsAvailable && safetyError?.Contains("数据目录") == true,
            "valid signed payload cannot enable updates with the actual Agent data directory inside app and an empty root config");
        var safetyWatch = System.Diagnostics.Stopwatch.StartNew();
        try { unsafeClient.RefreshLauncherAsync().GetAwaiter().GetResult(); check(false, "launcher refresh must retain actual Agent data safety refusal"); }
        catch (IOException error)
        {
            check(error.Message.Contains("数据目录") && safetyWatch.Elapsed < TimeSpan.FromSeconds(2),
                "startup revalidates the actual app-local data directory before root refresh or lock retries");
        }
        check(!unsafeClient.IsAvailable && unsafeClient.AvailabilityError == safetyError &&
            File.ReadAllText(rootPath) == "old signed launcher" && File.ReadAllText(configPath) == "{}" &&
            File.ReadAllText(deploymentPath) == originalDeployment &&
            File.ReadAllText(Path.Combine(unsafeData, "credentials.dat")) == "preserve-local-user-data" &&
            !Directory.Exists(Path.Combine(root, ".update")),
            "refused launcher refresh preserves disabled updates, the original root, empty config, trust and actual Agent user data without staging");
        File.WriteAllText(configPath, "{\"login\":\"preserve\",\"dataDirectory\":\"../external-data\"}");
        var engine = new UpdateEngine(root);
        var client = new CompanionUpdateClient(app, downloadAccess: _ => throw new Exception("Launcher refresh must not request account access."));
        Task refresh;
        var watch = System.Diagnostics.Stopwatch.StartNew();
        using (engine.Acquire())
        {
            refresh = client.RefreshLauncherAsync();
            check(watch.Elapsed < TimeSpan.FromMilliseconds(500), "startup launcher refresh yields without blocking the UI or installer observation");
            Task.Delay(300).GetAwaiter().GetResult();
            check(!refresh.IsCompleted && client.CurrentBuild == 2 && File.ReadAllText(rootPath) == "old signed launcher",
                "new Desktop waits for the observing installer's lock before changing the root launcher");
        }
        refresh.WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult();
        Unchanged("new signed launcher");
        File.Delete(rootPath);
        var missingRoot = new CompanionUpdateClient(app);
        check(!missingRoot.IsAvailable, "a missing root initially disables update installation");
        missingRoot.RefreshLauncherAsync().WaitAsync(TimeSpan.FromSeconds(2)).GetAwaiter().GetResult();
        check(missingRoot.IsAvailable, "a verified startup launcher refresh restores a missing root and update availability");
        Unchanged("new signed launcher");

        File.WriteAllText(rootPath, "locked original launcher");
        using (new FileStream(rootPath, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            watch.Restart();
            try
            {
                client.RefreshLauncherAsync().WaitAsync(TimeSpan.FromSeconds(10)).GetAwaiter().GetResult();
                check(false, "a persistently locked root must reject after bounded retries");
            }
            catch (IOException error)
            {
                var code = error.HResult & 0xffff;
                check((code == 32 || code == 33) && watch.Elapsed >= TimeSpan.FromSeconds(7) && watch.Elapsed < TimeSpan.FromSeconds(10),
                    "persistent root sharing conflicts stop within the startup retry bound");
            }
        }
        Unchanged("locked original launcher");
        using (engine.Acquire())
        using (var cancellation = new CancellationTokenSource(TimeSpan.FromMilliseconds(150)))
        {
            watch.Restart();
            try { client.RefreshLauncherAsync(cancellation.Token).GetAwaiter().GetResult(); check(false, "startup lock retries must cancel"); }
            catch (OperationCanceledException) { check(watch.Elapsed < TimeSpan.FromSeconds(2), "closing startup cancels lock retries promptly"); }
        }
        File.AppendAllText(sourcePath, "tampered");
        watch.Restart();
        try { client.RefreshLauncherAsync().GetAwaiter().GetResult(); check(false, "tampered launcher source must reject"); }
        catch (InvalidDataException) { check(watch.Elapsed < TimeSpan.FromSeconds(2), "launcher hash failures do not enter lock retries"); }
        Unchanged("locked original launcher");
        File.WriteAllText(sourcePath, "new signed launcher");
        var envelope = JsonSerializer.Deserialize<JsonElement>(installed);
        File.WriteAllText(installedPath, JsonSerializer.Serialize(new { schemaVersion = 1,
            payload = envelope.GetProperty("payload").GetString(), signature = Convert.ToBase64String(new byte[256]) }));
        watch.Restart();
        try { client.RefreshLauncherAsync().GetAwaiter().GetResult(); check(false, "invalid installed signatures must reject even after client construction"); }
        catch (InvalidDataException) { check(watch.Elapsed < TimeSpan.FromSeconds(2), "startup reloads local trust and rejects invalid signatures without retry"); }
        Unchanged("locked original launcher");
    }
}
