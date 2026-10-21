using System.Security.Cryptography;
using System.Text.Json;
using Zoo.Desktop;
using Zoo.Update;

internal static class UpdateClientChecks
{
    public static void Run(Action<bool, string> check)
    {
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
                    new CompanionUpdateClient(app).CheckAsync(cancellation.Token).WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult();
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
            var response = System.Threading.Tasks.Task.Run(async () =>
            {
                using var connection = await peer.AcceptTcpClientAsync();
                await using var stream = connection.GetStream();
                using var reader = new StreamReader(stream, leaveOpen: true);
                while (!string.IsNullOrEmpty(await reader.ReadLineAsync())) { }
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
                var client = new CompanionUpdateClient(app);
                check(client.ReadyVersion == "0.1.2", "previous verified download is initially available");
                var latest = client.CheckAsync().WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult();
                response.WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult();
                check(latest?.Version == "0.1.3" && client.ReadyVersion is null,
                    "newer signed server release exposes download instead of installing the stale prepared build");
                check(File.Exists(Path.Combine(engine.Ready, "update.json")), "superseded prepared bytes remain until a new download is actually requested");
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
}
