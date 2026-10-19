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
