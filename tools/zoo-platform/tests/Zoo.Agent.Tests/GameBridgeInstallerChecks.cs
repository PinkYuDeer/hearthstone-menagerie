using System.Diagnostics;
using System.ComponentModel;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Zoo.Agent;

internal static class GameBridgeInstallerChecks
{
    // Acceptance checklist:
    // [x] Only release-signed fixed bundled bridge; signature, bytes and SHA256 verified.
    // [x] Only identified Logs parent with Hearthstone and existing BepInEx; no arbitrary targets.
    // [x] Source/metadata/target reparse points and hard links rejected.
    // [x] Native fixture creation/cleanup supports long build-stage paths and reports exact Win32 failures.
    // [x] Matching file untouched; running/locked game waits; exit/unlock retries atomically without backup.
    // [x] Host consent/login/explicit capture gates; fixture/simulation/raw excluded; >=10 second retry.
    // [x] Installation failure preserves basic capture and exposes independent status/message.
    private static void Require(bool condition, string message) { if (!condition) throw new Exception(message); }
    private static string Hash(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));
    private sealed record ManifestFile(string Path, long Bytes, string Sha256);
    private sealed class Package : IDisposable
    {
        public readonly Fixture Fixture = new();
        public readonly RSA Key = RSA.Create(2048);
        public string App => Path.Combine(Fixture.Directory, "app");
        public string Game => Path.Combine(Fixture.Directory, "Hearthstone");
        public string Logs => Path.Combine(Game, "Logs");
        public string Loader => Path.Combine(Game, "BepInEx", "core", "BepInEx.dll");
        public string Target => Path.Combine(Game, "BepInEx", "plugins", "Zoo.GameBridge.dll");
        public string Source => Path.Combine(App, "bundled-plugins", "Zoo.GameBridge.dll");
        public string Envelope => Path.Combine(App, "update-installed.json");
        public string Deployment => Path.Combine(App, "deployment.json");
        public readonly byte[] NewBytes = "release-signed-bridge-fixture-v2"u8.ToArray();
        public readonly byte[] OldBytes = "old-installed-bridge-fixture-v1"u8.ToArray();
        public readonly List<string> Junctions = [];
        public bool Running;
        public GameBridgeInstaller Installer => new(App, () => Running);
        public Package()
        {
            Directory.CreateDirectory(Path.GetDirectoryName(Source)!);
            Directory.CreateDirectory(Logs); Directory.CreateDirectory(Path.GetDirectoryName(Loader)!);
            Directory.CreateDirectory(Path.GetDirectoryName(Target)!);
            File.WriteAllBytes(Source, NewBytes); File.WriteAllBytes(Target, OldBytes);
            File.WriteAllText(Path.Combine(Game, "Hearthstone.exe"), "fixture executable");
            File.WriteAllText(Loader, "fixture BepInEx loader");
            WriteKey(Key); Sign();
        }
        public void WriteKey(RSA key)
        {
            var parameters = key.ExportParameters(false);
            File.WriteAllText(Deployment, JsonSerializer.Serialize(new { serverUrl = "https://fixture.example", updatePublicKey = new
                { modulus = Convert.ToBase64String(parameters.Modulus!), exponent = Convert.ToBase64String(parameters.Exponent!) } }));
        }
        public ManifestFile Entry(string? path = null, long? bytes = null, string? hash = null) =>
            new(path ?? "bundled-plugins/Zoo.GameBridge.dll", bytes ?? NewBytes.Length, hash ?? Hash(NewBytes));
        public void Sign(ManifestFile[]? files = null, string product = "Zoo Companion")
        {
            byte[] payload = JsonSerializer.SerializeToUtf8Bytes(new { schemaVersion = 1, product, rid = "win-x64", channel = "stable",
                version = "0.1.9", build = 1792520000000L, releaseId = new string('a', 32), files = files ?? [Entry()] }, AgentJson.Options);
            File.WriteAllText(Envelope, JsonSerializer.Serialize(new { schemaVersion = 1, payload = Convert.ToBase64String(payload),
                signature = Convert.ToBase64String(Key.SignData(payload, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)) }));
        }
        public void AssertOld() => Require(File.ReadAllBytes(Target).SequenceEqual(OldBytes), "Rejected/deferred bridge update changed the old DLL.");
        public void Dispose()
        {
            Key.Dispose();
            foreach (string link in Junctions)
            {
                if (!Directory.Exists(link)) continue;
                if (OperatingSystem.IsWindows()) Require(RemoveDirectory(NativePath(link)), "Sandbox junction cleanup failed: " + Marshal.GetLastWin32Error());
                else Directory.Delete(link);
            }
            Fixture.Dispose();
        }
    }

    public static Task VerifiedInstallAndNoop()
    {
        using var p = new Package();
        string other = Path.Combine(Path.GetDirectoryName(p.Target)!, "OtherPlugin.dll"); File.WriteAllText(other, "leave this plugin alone");
        var updated = p.Installer.TryInstall(p.Logs);
        Require(updated.Status == "updated" && File.ReadAllBytes(p.Target).SequenceEqual(p.NewBytes), "Verified bridge did not reach the fixed plugin target: " + updated.Message);
        DateTime marker = new(2020, 1, 2, 3, 4, 5, DateTimeKind.Utc); File.SetLastWriteTimeUtc(p.Target, marker);
        p.Running = true;
        Require(p.Installer.TryInstall(p.Logs).Status == "current" && File.GetLastWriteTimeUtc(p.Target) == marker,
            "Matching installed bridge was rewritten or asked the user to exit unnecessarily.");
        Require(File.ReadAllText(other) == "leave this plugin alone" && File.ReadAllBytes(p.Source).SequenceEqual(p.NewBytes), "Install modified another plugin or its signed source.");
        Require(Directory.GetFiles(Path.GetDirectoryName(p.Target)!).Length == 2, "Atomic install left a backup or temporary DLL.");
        return Task.CompletedTask;
    }

    public static Task WaitAndRetry()
    {
        using var p = new Package(); p.Running = true;
        var waiting = p.Installer.TryInstall(p.Logs);
        Require(waiting.Status == "waiting_game_exit" && waiting.Message.Contains("退出炉石"), "Running game did not receive a clear exit instruction."); p.AssertOld();
        p.Running = false;
        using (var locked = new FileStream(p.Target, FileMode.Open, FileAccess.Read, FileShare.None))
            Require(p.Installer.TryInstall(p.Logs).Status == "waiting_game_exit", "Locked installed file was replaced or reported as installed.");
        p.AssertOld();
        Require(p.Installer.TryInstall(p.Logs).Status == "updated", "Exit/unlock did not allow a later automatic retry.");
        Require(!Directory.EnumerateFiles(Path.GetDirectoryName(p.Target)!).Any(f => f.EndsWith(".tmp") || f.EndsWith(".bak")), "Retry left staging/backup files.");

        using var launched = new Package(); int checks = 0;
        var raced = new GameBridgeInstaller(launched.App, () => ++checks > 1).TryInstall(launched.Logs);
        Require(raced.Status == "waiting_game_exit", "Game launch during staging was not checked again before replacement."); launched.AssertOld();
        Require(Directory.GetFiles(Path.GetDirectoryName(launched.Target)!).Length == 1, "Deferred commit left a temporary bridge.");
        return Task.CompletedTask;
    }

    public static Task SignatureAndManifestBoundaries()
    {
        (string Name, Action<Package> Change)[] cases = [
            ("DLL contents", p => File.AppendAllText(p.Source, "tampered")),
            ("signature", p => { var json = JsonNode.Parse(File.ReadAllText(p.Envelope))!.AsObject(); byte[] signature = Convert.FromBase64String(json["signature"]!.GetValue<string>()); signature[0] ^= 1; json["signature"] = Convert.ToBase64String(signature); File.WriteAllText(p.Envelope, json.ToJsonString()); }),
            ("payload", p => { var json = JsonNode.Parse(File.ReadAllText(p.Envelope))!.AsObject(); byte[] payload = Convert.FromBase64String(json["payload"]!.GetValue<string>()); payload[^1] ^= 1; json["payload"] = Convert.ToBase64String(payload); File.WriteAllText(p.Envelope, json.ToJsonString()); }),
            ("wrong key", p => { using var other = RSA.Create(2048); p.WriteKey(other); }),
            ("wrong length", p => p.Sign([p.Entry(bytes: p.NewBytes.Length + 1)])),
            ("wrong hash", p => p.Sign([p.Entry(hash: new string('0', 64))])),
            ("duplicate entry", p => p.Sign([p.Entry(), p.Entry()])),
            ("case alias", p => p.Sign([p.Entry(), p.Entry("BUNDLED-PLUGINS/Zoo.GameBridge.dll")])),
            ("traversal", p => p.Sign([p.Entry("bundled-plugins/../Zoo.GameBridge.dll")])),
            ("absolute path", p => p.Sign([p.Entry(p.Source)])),
            ("legacy plugins excluded", p => p.Sign([p.Entry("plugins/Zoo.GameBridge.dll")])),
            ("different product", p => p.Sign(product: "other app")),
            ("oversize bridge", p => { File.WriteAllBytes(p.Source, new byte[1024 * 1024]); p.Sign([p.Entry(bytes: 1024 * 1024, hash: Hash(new byte[1024 * 1024]))]); }),
            ("oversize envelope", p => File.WriteAllBytes(p.Envelope, new byte[4 * 1024 * 1024 + 1]))
        ];
        foreach (var test in cases)
        {
            using var p = new Package(); test.Change(p); var result = p.Installer.TryInstall(p.Logs);
            Require(result.Status == "blocked" && result.Message.Contains("完整伴侣安装包"), "Unsafe signed package accepted or unclear recovery for " + test.Name + ": " + result.Message); p.AssertOld();
        }
        return Task.CompletedTask;
    }

    public static Task InstallationBoundaries()
    {
        using (var p = new Package())
        {
            foreach (string? wrong in new[] { null, "Logs", p.Game, Path.Combine(p.Logs, "Hearthstone_2026_10_21"), p.Fixture.Directory })
            {
                var result = p.Installer.TryInstall(wrong);
                Require(result.Status == "unavailable", "Arbitrary game/session directory was accepted as identified Logs."); p.AssertOld();
            }
            File.Delete(Path.Combine(p.Game, "Hearthstone.exe"));
            Require(p.Installer.TryInstall(p.Logs).Status == "unavailable", "Bare Logs accepted without Hearthstone.exe."); p.AssertOld();
        }
        using (var p = new Package())
        {
            Directory.Delete(Path.Combine(p.Game, "BepInEx"), recursive: true);
            var ordinary = p.Installer.TryInstall(p.Logs);
            Require(ordinary.Status == "log_only" && ordinary.Message.Contains("标准游戏日志")
                && !ordinary.Message.Contains("安装") && !Directory.Exists(Path.Combine(p.Game, "BepInEx")),
                "Unmodified Hearthstone must use logs without requesting or installing BepInEx.");
        }
        using (var p = new Package())
        {
            Directory.Delete(Path.GetDirectoryName(p.Target)!, recursive: true);
            Require(p.Installer.TryInstall(p.Logs).Status == "updated" && File.Exists(p.Target), "Valid existing BepInEx could not receive its fixed plugin directory.");
        }
        return Task.CompletedTask;
    }

    public static Task LinksRejected()
    {
        foreach (string placement in new[] { "source", "plugins", "logs" })
        {
            using var p = new Package();
            string outside = Path.Combine(p.Fixture.Directory, "outside"); Directory.CreateDirectory(outside);
            string linked = placement == "source" ? Path.GetDirectoryName(p.Source)! : placement == "plugins" ? Path.GetDirectoryName(p.Target)! : p.Logs;
            Directory.Move(linked, Path.Combine(outside, "contents"));
            p.Junctions.Add(linked);
            Junction(linked, Path.Combine(outside, "contents"));
            var result = p.Installer.TryInstall(p.Logs);
            Require(result.Status == "blocked" && result.Message.Contains("链接"), "Directory reparse point was followed: " + placement);
            if (placement == "plugins") Require(File.ReadAllBytes(Path.Combine(outside, "contents", "Zoo.GameBridge.dll")).SequenceEqual(p.OldBytes), "Linked external target was changed.");
            else p.AssertOld();
        }
        if (OperatingSystem.IsWindows())
        {
            foreach (string placement in new[] { "source", "metadata", "target" })
            {
                using var p = new Package();
                string linked = placement == "source" ? p.Source : placement == "metadata" ? p.Deployment : p.Target;
                string outside = Path.Combine(p.Fixture.Directory, "hardlink-source"); File.Move(linked, outside);
                if (!CreateHardLink(NativePath(linked), NativePath(outside), IntPtr.Zero))
                {
                    int error = Marshal.GetLastWin32Error();
                    throw new Win32Exception(error, $"Sandbox hard-link fixture failed ({placement}, Win32={error}, linkLength={linked.Length}, sourceLength={outside.Length}).");
                }
                var result = p.Installer.TryInstall(p.Logs);
                Require(result.Status == "blocked" && result.Message.Contains("硬链接"), "File hard link was followed: " + placement);
                Require(File.ReadAllBytes(p.Target).SequenceEqual(p.OldBytes), "Hard-link rejection changed the old target.");
            }
        }
        return Task.CompletedTask;
    }

    private static void Junction(string link, string target)
    {
        if (!OperatingSystem.IsWindows()) { Directory.CreateSymbolicLink(link, target); return; }
        var start = new ProcessStartInfo("cmd.exe") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        foreach (string arg in new[] { "/d", "/c", "mklink", "/J", link, target }) start.ArgumentList.Add(arg);
        using var process = Process.Start(start)!;
        Require(process.WaitForExit(5000) && process.ExitCode == 0 && (File.GetAttributes(link) & FileAttributes.ReparsePoint) != 0,
            "Unable to construct a sandbox junction fixture: " + process.StandardError.ReadToEnd());
    }
    // Managed File/Directory APIs already support long acceptance output paths.
    // Raw Win32 calls need the extended prefix when build-stage roots exceed MAX_PATH.
    private static string NativePath(string path)
    {
        string full = Path.GetFullPath(path);
        if (full.StartsWith(@"\\?\", StringComparison.Ordinal)) return full;
        return full.StartsWith(@"\\", StringComparison.Ordinal) ? @"\\?\UNC\" + full[2..] : @"\\?\" + full;
    }
    [DllImport("kernel32.dll", EntryPoint = "CreateHardLinkW", ExactSpelling = true, CharSet = CharSet.Unicode, SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CreateHardLink(string fileName, string existingFileName, IntPtr securityAttributes);
    [DllImport("kernel32.dll", EntryPoint = "RemoveDirectoryW", CharSet = CharSet.Unicode, SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool RemoveDirectory(string path);

    private sealed class InstallerProbe : IGameBridgeInstaller
    {
        public int Calls;
        public bool Throw;
        public readonly List<string?> Directories = [];
        public BridgeUpdateResult Result = new("waiting_game_exit", "fixture wait for Hearthstone exit");
        public BridgeUpdateResult TryInstall(string? directory)
        {
            Calls++; Directories.Add(directory);
            if (Throw) throw new IOException("fixture installation failure");
            return Result;
        }
    }
    public static async Task HostAuthorizationAndRetry()
    {
        var auth = new DeviceCredential("fixture", "bridge-fixture", "epoch", "profile");
        foreach (string mode in new[] { "no-consent", "no-login", "unarmed-legacy", "fixture", "simulation", "raw" })
        {
            using var f = new Fixture(); string path = f.PowerFile("");
            var options = f.Options with { FixtureInput = mode == "fixture" ? path : null,
                SimulationRunId = mode == "simulation" ? "sandbox-simulation" : null, DiagnosticRaw = mode == "raw" };
            using (var seed = new SpoolStore(options))
            {
                if (mode != "no-consent")
                { seed.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion); seed.SetSetting("nativePrivacyServer", options.ServerUrl); }
            }
            var sessions = new MemoryAccountSessionStore();
            if (mode is not "no-login" and not "unarmed-legacy") sessions.Save(new("fixture-token", "fixture-account", "fixture", options.ServerUrl, AgentHost.PrivacyVersion));
            var probe = new InstallerProbe();
            using var handler = new Handler(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)));
            await using var host = new AgentHost(options, new MemoryCredentials(mode == "no-login" ? null : auth), handler,
                accountSessionStore: sessions, logLocator: () => null, bridgeInstaller: probe);
            await host.TickAsync(); Require(probe.Calls == 0, "Host installed bridge outside authorized production scope: " + mode);
        }

        using (var f = new Fixture())
        {
            f.PowerFile("");
            using (var seed = new SpoolStore(f.Options))
            { seed.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion); seed.SetSetting("nativePrivacyServer", f.Options.ServerUrl); }
            var sessions = new MemoryAccountSessionStore(); sessions.Save(new("fixture-token", "fixture-account", "fixture", f.Options.ServerUrl, AgentHost.PrivacyVersion));
            var probe = new InstallerProbe();
            using var handler = new Handler(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)));
            await using var loggedIn = new AgentHost(f.Options, new MemoryCredentials(null), handler,
                accountSessionStore: sessions, logLocator: () => null, bridgeInstaller: probe);
            await loggedIn.TickAsync();
            Require(probe.Calls == 1, "Consented logged-in user could not update the bridge while waiting for room connectivity.");
        }

        using var fixture = new Fixture();
        var normal = fixture.Options;
        fixture.PowerFile("");
        using (var seed = new SpoolStore(normal))
        { seed.SetSetting("nativePrivacyVersion", AgentHost.PrivacyVersion); seed.SetSetting("nativePrivacyServer", normal.ServerUrl); }
        var installer = new InstallerProbe(); DateTimeOffset clock = DateTimeOffset.UtcNow;
        using var http = new Handler(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            { Content = new StringContent("{\"tasks\":[]}", Encoding.UTF8, "application/json") }));
        await using var running = new AgentHost(normal, new MemoryCredentials(auth), http, logLocator: () => null,
            bridgeInstaller: installer, bridgeUpdateClock: () => clock);
        await running.ExecuteAsync("start", AgentJson.Element(new { authorized = true }));
        await running.TickAsync();
        Require(installer.Calls == 1 && installer.Directories.Single() == fixture.Directory, "Explicit authorized capture did not pass its identified directory.");
        clock = clock.AddSeconds(9); await running.TickAsync(); Require(installer.Calls == 1, "Bridge retry ran sooner than 10 seconds.");
        clock = clock.AddSeconds(1); installer.Result = new("updated", "fixture updated after exit"); await running.TickAsync();
        var status = await running.ExecuteAsync("getStatus", AgentJson.Element(new { }));
        Require(installer.Calls == 2 && status.GetProperty("bridgeUpdateStatus").GetString() == "updated"
            && status.GetProperty("bridgeUpdateMessage").GetString() == installer.Result.Message, "Timed retry did not publish independent bridge status.");
        clock = clock.AddSeconds(10); installer.Throw = true; await running.TickAsync();
        status = await running.ExecuteAsync("getStatus", AgentJson.Element(new { }));
        Require(status.GetProperty("captureEnabled").GetBoolean() && status.GetProperty("lastError").ValueKind == JsonValueKind.Null
            && status.GetProperty("bridgeUpdateStatus").GetString() == "blocked", "Installer failure stopped/poisoned basic capture.");
        clock = clock.AddSeconds(10); installer.Throw = false; installer.Result = new("current", "fixture ready"); await running.TickAsync();
        Require(installer.Calls == 4, "Installer failure stopped future retries.");
    }
}
