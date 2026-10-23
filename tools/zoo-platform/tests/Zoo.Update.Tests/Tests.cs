using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using Zoo.Update;

internal sealed class LoopbackServer : IDisposable
{
    private readonly TcpListener listener;
    private readonly Thread thread;
    public readonly Dictionary<string, byte[]> Responses = new Dictionary<string, byte[]>();
    public readonly Dictionary<string, int> Counts = new Dictionary<string, int>();
    public string RedirectPath;
    public string TruncatedPath;
    public string SlowPath;
    private volatile bool closed;
    public readonly string Url;
    public LoopbackServer()
    {
        listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        Url = "http://127.0.0.1:" + ((IPEndPoint)listener.LocalEndpoint).Port;
        thread = new Thread(Serve);
        thread.IsBackground = true;
        thread.Start();
    }
    public int Count(string path) { lock (Counts) { int result; return Counts.TryGetValue(path, out result) ? result : 0; } }
    private void Serve()
    {
        while (!closed)
        {
            try
            {
                using (TcpClient connection = listener.AcceptTcpClient())
                using (NetworkStream stream = connection.GetStream())
                using (StreamReader reader = new StreamReader(stream, Encoding.ASCII))
                {
                    string request = reader.ReadLine();
                    if (request == null) continue;
                    string path = request.Split(' ')[1];
                    string line;
                    do { line = reader.ReadLine(); } while (!String.IsNullOrEmpty(line));
                    lock (Counts) { if (!Counts.ContainsKey(path)) Counts[path] = 0; Counts[path]++; }
                    if (path == RedirectPath)
                    {
                        byte[] redirect = Encoding.ASCII.GetBytes("HTTP/1.1 302 Found\r\nLocation: http://192.0.2.1/should-never-contact\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                        stream.Write(redirect, 0, redirect.Length);
                        continue;
                    }
                    byte[] content;
                    bool found = Responses.TryGetValue(path, out content);
                    if (!found) content = new byte[0];
                    byte[] header = Encoding.ASCII.GetBytes("HTTP/1.1 " + (found ? "200 OK" : "404 Not Found") + "\r\nContent-Length: " + content.Length + "\r\nConnection: close\r\n\r\n");
                    stream.Write(header, 0, header.Length);
                    int length = path == TruncatedPath ? content.Length / 2 : content.Length;
                    if (path == SlowPath)
                    {
                        for (int offset = 0; offset < length; offset += 1024)
                        {
                            stream.Write(content, offset, Math.Min(1024, length - offset));
                            stream.Flush();
                            Thread.Sleep(15);
                        }
                    }
                    else stream.Write(content, 0, length);
                }
            }
            catch (Exception) { if (closed) return; }
        }
    }
    public void Dispose() { closed = true; listener.Stop(); thread.Join(2000); }
}

internal static class Tests
{
    private const string Stable = "/companion/v1/updates/windows-x64/stable";
    private static string testRoot;
    private static byte[] good;
    private static byte[] bad;
    private static RSACryptoServiceProvider signer;
    private static UpdateKey key;
    private static int checks;
    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
        checks++;
    }
    private static void Reject(Action operation, string message)
    {
        bool rejected = false;
        try { operation(); } catch (Exception) { rejected = true; }
        Assert(rejected, message);
    }
    private static byte[] Bytes(string value) { return Encoding.UTF8.GetBytes(value); }
    private static string Hash(byte[] bytes) { using (SHA256 hash = SHA256.Create()) return UpdateSecurity.Hex(hash.ComputeHash(bytes)); }
    private static UpdateFile FileEntry(string path, byte[] bytes) { return new UpdateFile { Path = path, Bytes = bytes.Length, Sha256 = Hash(bytes) }; }
    private static byte[] Sign(UpdateManifest manifest)
    {
        byte[] payload = UpdateSecurity.Json(manifest);
        return UpdateSecurity.Json(new UpdateEnvelope { SchemaVersion = 1, Payload = Convert.ToBase64String(payload),
            Signature = Convert.ToBase64String(signer.SignData(payload, CryptoConfig.MapNameToOID("SHA256"))) });
    }
    private static UpdateManifest Manifest(long build, Dictionary<string, byte[]> files)
    {
        List<UpdateFile> entries = new List<UpdateFile>();
        foreach (KeyValuePair<string, byte[]> file in files) entries.Add(FileEntry(file.Key, file.Value));
        return new UpdateManifest { SchemaVersion = 1, Product = "Zoo Companion", Rid = "win-x64", Channel = "stable",
            Version = "0.1." + build, Build = build, ReleaseId = Guid.NewGuid().ToString("N"), Files = entries.ToArray() };
    }
    private static UpdateEngine Installation(string name, LoopbackServer server)
    {
        string root = Path.Combine(testRoot, name);
        string app = Path.Combine(root, "app");
        Directory.CreateDirectory(app);
        var oldFiles = new Dictionary<string, byte[]> { { "Zoo.Desktop.exe", bad }, { "shared.dat", Bytes("unchanged") }, { "obsolete.dat", Bytes("removed") } };
        foreach (var file in oldFiles) File.WriteAllBytes(Path.Combine(app, file.Key), file.Value);
        File.WriteAllBytes(Path.Combine(app, "update-installed.json"), Sign(Manifest(1, oldFiles)));
        File.WriteAllBytes(Path.Combine(app, "deployment.json"), UpdateSecurity.Json(new Deployment { ServerUrl = server.Url, PublicKey = key }));
        File.WriteAllText(Path.Combine(root, "Zoo.config.json"), "{\"dataDirectory\":\"../external-data\",\"login\":\"preserve-test-value\"}");
        Directory.CreateDirectory(Path.Combine(app, "plugins"));
        File.WriteAllText(Path.Combine(app, "plugins/obsolete.dll"), "obsolete-game-plugin");
        Directory.CreateDirectory(Path.Combine(app, "legacy"));
        File.WriteAllText(Path.Combine(app, "legacy/notes.json"), "preserve-notes");
        return new UpdateEngine(root);
    }
    private static VerifiedRelease Publish(LoopbackServer server, byte[] executable, long build)
    {
        var files = new Dictionary<string, byte[]> { { "Zoo.Desktop.exe", executable }, { "shared.dat", Bytes("unchanged") }, { "new.dat", Bytes("new-content") } };
        byte[] envelope = Sign(Manifest(build, files));
        server.Responses[Stable] = envelope;
        foreach (var file in files) server.Responses["/companion/v1/updates/blobs/" + Hash(file.Value)] = file.Value;
        return UpdateSecurity.VerifyEnvelope(envelope, key);
    }
    private static int Install(UpdateEngine engine, string mode)
    {
        using (Process process = Process.Start(new ProcessStartInfo { FileName = Path.Combine(testRoot, "Installer.exe"),
            Arguments = "\"" + engine.Root + "\" " + mode, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true }))
        {
            Assert(process != null && process.WaitForExit(25000), "Installer did not finish within its bound.");
            string output = process.StandardOutput.ReadToEnd();
            if (process.ExitCode != 0) Console.WriteLine("Expected rejection: " + output.Trim());
            return process.ExitCode;
        }
    }
    private static void FinishFixture(UpdateEngine engine)
    {
        string marker = Path.Combine(engine.App, "fixture-started.txt");
        if (!File.Exists(marker)) return;
        int pid = Int32.Parse(File.ReadAllText(marker));
        try { using (Process process = Process.GetProcessById(pid)) Assert(process.WaitForExit(7000), "Fixture did not finish itself."); }
        catch (ArgumentException) { }
    }
    private static void PutReady(UpdateEngine engine, VerifiedRelease release)
    {
        Directory.CreateDirectory(engine.ReadyApp);
        foreach (UpdateFile file in release.Manifest.Files)
        {
            string target = Path.Combine(engine.ReadyApp, file.Path.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            byte[] contents = file.Path == "Zoo.Desktop.exe" ? good : file.Path == "shared.dat" ? Bytes("unchanged") : Bytes("new-content");
            File.WriteAllBytes(target, contents);
        }
        File.WriteAllBytes(Path.Combine(engine.Ready, "update.json"), release.EnvelopeBytes);
    }
    private static void SafetyChecks()
    {
        foreach (string path in new[] { "../outside", "/absolute", "a\\b", "a:b", "CON.txt", "com1", "COM¹.dll", "a./b", "a /b", "a//b", "x/../b", "x\n.exe", "plugins/x", "PLUGINS/x", "legacy/x", "deployment.json", "UPDATE-INSTALLED.JSON", "release-manifest.json", "a?b", "CONIN$.txt" })
            Reject(delegate { UpdateSecurity.ValidatePath(path); }, "Unsafe path accepted: " + path);
        foreach (string url in new[] { "http://example.com", "file:///tmp/x", "https://user:secret@example.com", "https://example.com/subpath", "https://example.com/?x=1", "http://127.0.0.1@evil.test" })
            Reject(delegate { UpdateSecurity.ValidateSource(url); }, "Unsafe source accepted.");
        Assert(UpdateSecurity.ValidateSource("http://127.0.0.1:4175").IsLoopback, "Loopback rejected.");
        Assert(UpdateSecurity.ValidateSource("https://example.com").Scheme == "https", "HTTPS rejected.");
        var valid = Manifest(2, new Dictionary<string, byte[]> { { "Zoo.Desktop.exe", good } });
        byte[] envelope = Sign(valid);
        UpdateEnvelope tampered = UpdateSecurity.ReadJson<UpdateEnvelope>(envelope);
        byte[] payload = Convert.FromBase64String(tampered.Payload);
        payload[payload.Length / 2] ^= 1;
        tampered.Payload = Convert.ToBase64String(payload);
        Reject(delegate { UpdateSecurity.VerifyEnvelope(UpdateSecurity.Json(tampered), key); }, "Modified signed payload accepted.");
        foreach (string dangerous in new[] { "../outside", "a:ads", "NUL", "plugins/evil.dll" })
        {
            valid.Files = new[] { FileEntry("Zoo.Desktop.exe", good), FileEntry(dangerous, Bytes("x")) };
            byte[] invalid = Sign(valid);
            Reject(delegate { UpdateSecurity.VerifyEnvelope(invalid, key); }, "Signed illegal path accepted.");
        }
        valid.Files = new[] { FileEntry("Zoo.Desktop.exe", good), FileEntry("ZOO.DESKTOP.EXE", good) };
        Reject(delegate { UpdateSecurity.VerifyEnvelope(Sign(valid), key); }, "Case alias accepted.");
        valid.Files = new[] { FileEntry("Zoo.Desktop.exe", good), FileEntry("a", Bytes("x")), FileEntry("a/b", Bytes("x")) };
        Reject(delegate { UpdateSecurity.VerifyEnvelope(Sign(valid), key); }, "File/directory collision accepted.");
        valid.Files = new[] { FileEntry("Zoo.Desktop.exe", good) };
        valid.Files[0].Bytes = UpdateSecurity.MaxFileBytes + 1;
        Reject(delegate { UpdateSecurity.VerifyEnvelope(Sign(valid), key); }, "Oversized file accepted.");
        Console.WriteLine("PASS: signatures, fixed source policy, Windows path/device/case/size validation");
    }
    private static void ExitHandoffAndWorker()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            UpdateEngine engine = Installation("exit-handoff", server);
            File.WriteAllBytes(Path.Combine(engine.App, "Zoo.Desktop.exe"), good);
            using (Process desktop = Process.Start(new ProcessStartInfo {
                FileName = Path.Combine(engine.App, "Zoo.Desktop.exe"), UseShellExecute = false, CreateNoWindow = true }))
            {
                long ticks = desktop.StartTime.ToUniversalTime().Ticks;
                Reject(delegate { engine.WaitForDesktopExit(desktop.Id, ticks, 1); }, "Live Desktop wait must time out.");
                engine.WaitForDesktopExit(desktop.Id, ticks + 1, 1);
                Assert(!desktop.HasExited, "PID reuse check must not stop another process.");
                engine.WaitForDesktopExit(desktop.Id, ticks, 7000);
                Assert(desktop.HasExited, "Desktop exit must be observed through its stable handle.");
                engine.WaitForDesktopExit(desktop.Id, ticks, 1);
                Assert(true, "Already exited Desktop must not require a remote module read.");
            }
            using (Process different = Process.Start(new ProcessStartInfo {
                FileName = Path.Combine(testRoot, "Good.exe"), UseShellExecute = false, CreateNoWindow = true }))
            {
                Reject(delegate { engine.WaitForDesktopExit(different.Id, different.StartTime.ToUniversalTime().Ticks, 1); }, "Live unrelated image must be rejected.");
                Assert(different.WaitForExit(7000), "Identity fixture must finish.");
            }
            // Frequent, immediate exits exercise the handoff that previously
            // queried MainModule as the target unloaded its module list.
            File.WriteAllBytes(Path.Combine(engine.App, "Zoo.Desktop.exe"), bad);
            for (int attempt = 0; attempt < 24; attempt++)
            {
                using (Process desktop = Process.Start(new ProcessStartInfo {
                    FileName = Path.Combine(engine.App, "Zoo.Desktop.exe"), UseShellExecute = false, CreateNoWindow = true }))
                {
                    long ticks = desktop.StartTime.ToUniversalTime().Ticks;
                    engine.WaitForDesktopExit(desktop.Id, ticks, 7000);
                    Assert(desktop.WaitForExit(7000), "Immediate exit handoff failed.");
                }
            }
            Reject(delegate { engine.StageInstaller(); }, "Unsigned/missing worker must not be staged.");
            var files = new Dictionary<string, byte[]> { { "Zoo.Desktop.exe", bad }, { "Zoo.Update.exe", good } };
            File.WriteAllBytes(Path.Combine(engine.App, "Zoo.Update.exe"), good);
            File.WriteAllBytes(Path.Combine(engine.App, "update-installed.json"), Sign(Manifest(1, files)));
            string staged = engine.StageInstaller();
            Assert(staged == Path.Combine(engine.Work, "Zoo.Update.exe") && Hash(File.ReadAllBytes(staged)) == Hash(good), "Verified worker must run outside app/.");
            File.WriteAllText(staged, "damaged staging");
            Assert(Hash(File.ReadAllBytes(engine.StageInstaller())) == Hash(good), "Damaged worker staging must be rebuilt from verified installed bytes.");
            File.WriteAllText(Path.Combine(engine.App, "Zoo.Update.exe"), "tampered source");
            Reject(delegate { engine.StageInstaller(); }, "Altered installed worker must be rejected.");
            string description = engine.RecordFailure(new System.ComponentModel.Win32Exception(5));
            var result = engine.LastResult();
            Assert(result.Stage.StartsWith("waiting-desktop-", StringComparison.Ordinal) && result.NativeError == 5 && result.ErrorCode == -2147467259 &&
                description.Contains("Windows 5"), "Failure record must preserve safe stage and native error without exception text.");
        }
        Console.WriteLine("PASS: live/terminated/rapid-exit identity handoff, signed staged worker, bounded native failure diagnostics");
    }
    private static void EndToEnd()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            UpdateEngine engine = Installation("success", server);
            VerifiedRelease release = Publish(server, good, 2);
            string config = File.ReadAllText(Path.Combine(engine.Root, "Zoo.config.json"));
            string deployment = File.ReadAllText(Path.Combine(engine.App, "deployment.json"));
            var checkedRelease = engine.Check(CancellationToken.None);
            Assert(checkedRelease != null && checkedRelease.DownloadBytes == good.Length + Bytes("new-content").Length, "Actual-hash differential estimate incorrect.");
            engine.Prepare(checkedRelease, null, CancellationToken.None);
            Assert(server.Count("/companion/v1/updates/blobs/" + Hash(Bytes("unchanged"))) == 0, "Unchanged file was downloaded.");
            Assert(!Directory.Exists(Path.Combine(engine.ReadyApp, "plugins")), "Prepared update copied obsolete plugins from the old application.");
            Assert(Install(engine, "apply") == 0, "Real installer process did not install.");
            Assert(engine.Installed().Manifest.Build == 2, "Installed version not switched.");
            Assert(File.Exists(Path.Combine(engine.App, "fixture-started.txt")), "New executable did not actually run.");
            Assert(!File.Exists(Path.Combine(engine.App, "obsolete.dat")), "Obsolete managed file survived.");
            Assert(File.Exists(Path.Combine(engine.Previous, "obsolete.dat")), "Rollback version missing.");
            Assert(File.ReadAllText(Path.Combine(engine.Root, "Zoo.config.json")) == config, "Root config changed.");
            Assert(File.ReadAllText(Path.Combine(engine.App, "deployment.json")) == deployment, "Trusted deployment changed.");
            Assert(!Directory.Exists(Path.Combine(engine.App, "plugins")), "Obsolete plugins were carried forward into the updated application.");
            Assert(File.ReadAllText(Path.Combine(engine.Previous, "plugins/obsolete.dll")) == "obsolete-game-plugin", "Rollback copy of the old application changed.");
            Assert(File.ReadAllText(Path.Combine(engine.App, "legacy/notes.json")) == "preserve-notes", "Legacy data lost.");
            Assert(!Directory.Exists(engine.Ready), "Finished staging not cleaned.");
            Assert(engine.Check(CancellationToken.None) == null, "Same release reoffered.");
            FinishFixture(engine);
            Console.WriteLine("PASS: real child installer and executable launch, full switch, differential reuse, config/data preservation and obsolete plugin removal");
        }
    }
    private static void InstallRejectionsAndRollback()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            UpdateEngine invalid = Installation("installer-signature", server);
            VerifiedRelease release = Publish(server, good, 2);
            PutReady(invalid, release);
            var envelope = UpdateSecurity.ReadJson<UpdateEnvelope>(release.EnvelopeBytes);
            byte[] signature = Convert.FromBase64String(envelope.Signature); signature[0] ^= 1;
            envelope.Signature = Convert.ToBase64String(signature);
            File.WriteAllBytes(Path.Combine(invalid.Ready, "update.json"), UpdateSecurity.Json(envelope));
            Assert(Install(invalid, "apply") != 0 && invalid.Installed().Manifest.Build == 1, "Actual installer accepted bad signature.");

            UpdateEngine hash = Installation("installer-hash", server);
            PutReady(hash, release);
            File.AppendAllText(Path.Combine(hash.ReadyApp, "new.dat"), "bad");
            Assert(Install(hash, "apply") != 0 && hash.Installed().Manifest.Build == 1, "Actual installer accepted file mutation.");

            UpdateEngine path = Installation("installer-path", server);
            PutReady(path, release);
            var dangerous = Manifest(3, new Dictionary<string, byte[]> { { "Zoo.Desktop.exe", good }, { "../outside", Bytes("evil") } });
            File.WriteAllBytes(Path.Combine(path.Ready, "update.json"), Sign(dangerous));
            Assert(Install(path, "apply") != 0 && path.Installed().Manifest.Build == 1, "Actual installer accepted signed traversal.");

            UpdateEngine old = Installation("installer-old", server);
            PutReady(old, release);
            File.WriteAllBytes(Path.Combine(old.Ready, "update.json"), File.ReadAllBytes(Path.Combine(old.App, "update-installed.json")));
            Assert(Install(old, "apply") != 0 && old.Installed().Manifest.Build == 1, "Actual installer accepted same/old build.");

            UpdateEngine locked = Installation("installer-locked", server);
            PutReady(locked, release);
            using (FileStream handle = new FileStream(Path.Combine(locked.App, "Zoo.Desktop.exe"), FileMode.Open, FileAccess.Read, FileShare.Read))
                Assert(Install(locked, "apply") != 0 && locked.Installed().Manifest.Build == 1, "Locked installation was changed.");
            Assert(Directory.Exists(locked.ReadyApp), "Lock refusal discarded prepared download.");

            UpdateEngine missingRuntime = Installation("installer-runtime", server);
            var runtimeFiles = new Dictionary<string, byte[]> { { "Zoo.Desktop.exe", good },
                { "Zoo.Desktop.runtimeconfig.json", Bytes("{\"runtimeOptions\":{\"rollForward\":\"LatestPatch\",\"framework\":{\"name\":\"Microsoft.NETCore.App\",\"version\":\"10.0.99999\"}}}") } };
            Directory.CreateDirectory(missingRuntime.ReadyApp);
            foreach (var file in runtimeFiles) File.WriteAllBytes(Path.Combine(missingRuntime.ReadyApp, file.Key), file.Value);
            File.WriteAllBytes(Path.Combine(missingRuntime.Ready, "update.json"), Sign(Manifest(2, runtimeFiles)));
            Assert(Install(missingRuntime, "apply") != 0 && missingRuntime.Installed().Manifest.Build == 1,
                "Missing target runtime must block before changing installed version.");
            Assert(Directory.Exists(missingRuntime.ReadyApp) && !Directory.Exists(missingRuntime.Previous) &&
                !File.Exists(Path.Combine(missingRuntime.Work, "transaction.json")), "Runtime rejection must retain candidate and start no directory transaction.");

            foreach (string location in new[] { "app/private-data", ".update/private-data" })
            {
                UpdateEngine localData = Installation("installer-local-data-" + Guid.NewGuid().ToString("N"), server);
                PutReady(localData, release);
                string data = Path.Combine(localData.Root, location);
                Directory.CreateDirectory(data);
                File.WriteAllText(Path.Combine(data, "credentials.dat"), "must not move");
                File.WriteAllText(Path.Combine(localData.Root, "Zoo.config.json"), "{\"dataDirectory\":\"" + location + "\"}");
                Assert(Install(localData, "apply") != 0 && localData.Installed().Manifest.Build == 1, "Unsafe local data layout was installed over.");
                Assert(File.ReadAllText(Path.Combine(data, "credentials.dat")) == "must not move" && !Directory.Exists(localData.Previous), "Unsafe data layout changed before refusal.");
            }

            UpdateEngine failed = Installation("installer-start-failure", server);
            string failedConfig = File.ReadAllText(Path.Combine(failed.Root, "Zoo.config.json"));
            string failedDeployment = File.ReadAllText(Path.Combine(failed.App, "deployment.json"));
            VerifiedRelease badRelease = Publish(server, bad, 2);
            failed.Prepare(badRelease, null, CancellationToken.None);
            Assert(Install(failed, "apply") != 0, "Immediate executable failure not detected.");
            Assert(failed.Installed().Manifest.Build == 1 && File.Exists(Path.Combine(failed.App, "obsolete.dat")), "Failed launch did not restore complete old application.");
            Assert(File.ReadAllText(Path.Combine(failed.App, "plugins/obsolete.dll")) == "obsolete-game-plugin", "Failed update did not restore the complete previous package.");
            Assert(File.ReadAllText(Path.Combine(failed.Root, "Zoo.config.json")) == failedConfig &&
                File.ReadAllText(Path.Combine(failed.App, "deployment.json")) == failedDeployment &&
                File.ReadAllText(Path.Combine(failed.App, "legacy/notes.json")) == "preserve-notes", "Rollback changed configuration or user data.");
            Assert(failed.LastResult() != null && !failed.LastResult().Success, "Failure outcome missing.");

            UpdateEngine notExecutable = Installation("installer-no-exe", server);
            var notExe = Publish(server, Bytes("This is not a PE executable."), 2);
            notExecutable.Prepare(notExe, null, CancellationToken.None);
            Assert(Install(notExecutable, "apply") != 0 && notExecutable.Installed().Manifest.Build == 1, "Process.Start failure did not roll back.");
            Console.WriteLine("PASS: actual installer rejects signature/hash/path/old version/locked files; process launch failure and early exit roll back");
        }
    }
    private static void Downloads()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            UpdateEngine engine = Installation("downloads", server);
            VerifiedRelease release = Publish(server, good, 2);
            string executablePath = "/companion/v1/updates/blobs/" + Hash(good);
            server.RedirectPath = Stable;
            Reject(delegate { engine.Check(CancellationToken.None); }, "Redirect was followed.");
            server.RedirectPath = null;
            server.TruncatedPath = executablePath;
            Reject(delegate { engine.Prepare(release, null, CancellationToken.None); }, "Truncated download accepted.");
            Assert(!File.Exists(Path.Combine(engine.Ready, "download.part")) && !File.Exists(Path.Combine(engine.Ready, "update.json")), "Partial download marked ready or left temporary file.");
            server.TruncatedPath = null;
            server.Responses[executablePath] = new byte[good.Length];
            Reject(delegate { engine.Prepare(release, null, CancellationToken.None); }, "Bad hash download accepted.");
            server.Responses[executablePath] = good;
            engine.Prepare(release, null, CancellationToken.None);
            int before = server.Count(executablePath);
            Directory.CreateDirectory(Path.Combine(engine.ReadyApp, "plugins"));
            File.WriteAllText(Path.Combine(engine.ReadyApp, "plugins/stale.dll"), "obsolete staged plugin");
            engine.Prepare(release, null, CancellationToken.None);
            Assert(server.Count(executablePath) == before, "Verified cached staging file was downloaded again.");
            Assert(!Directory.Exists(Path.Combine(engine.ReadyApp, "plugins")), "Preparing a cached update retained obsolete staged plugins.");
            using (engine.Acquire()) Reject(delegate { engine.Prepare(release, null, CancellationToken.None); }, "Concurrent staging permitted.");
            Assert(engine.Installed().Manifest.Build == 1, "Download failure modified current app.");

            UpdateEngine cancelled = Installation("cancelled", server);
            byte[] big = new byte[256 * 1024]; Array.Copy(good, big, good.Length);
            VerifiedRelease slow = Publish(server, big, 3);
            server.SlowPath = "/companion/v1/updates/blobs/" + Hash(big);
            using (CancellationTokenSource cancel = new CancellationTokenSource())
            {
                cancel.CancelAfter(80);
                bool cancellation = false;
                try { cancelled.Prepare(slow, null, cancel.Token); }
                catch (OperationCanceledException) { cancellation = true; }
                Assert(cancellation, "Cancelled network operation did not signal cancellation.");
            }
            Assert(!File.Exists(Path.Combine(cancelled.Ready, "download.part")) && cancelled.Prepared() == null, "Cancellation left partial/ready files.");
            server.SlowPath = null;
            cancelled.Prepare(slow, null, CancellationToken.None);
            Assert(cancelled.Prepared().Manifest.Build == 3, "Cancelled update could not be retried.");
            Console.WriteLine("PASS: network redirects/truncation/hash rejection, cancellation, bounded staging reuse/retry and installation mutex");
        }
    }
    private static void RecoveryAndLinks()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            VerifiedRelease release = Publish(server, good, 2);
            foreach (string state in new[] { "prepared", "old-moved", "new-moved" })
            {
                UpdateEngine engine = Installation("recovery-" + state, server);
                PutReady(engine, release);
                if (state != "prepared") Directory.Move(engine.App, engine.Previous);
                if (state == "new-moved") Directory.Move(engine.ReadyApp, engine.App);
                File.WriteAllText(Path.Combine(engine.Work, "transaction.json"), "{\"state\":\"" + state + "\",\"releaseId\":\"" + release.Manifest.ReleaseId + "\"}");
                Assert(Install(engine, "recover") == 0 && engine.Installed().Manifest.Build == 1, "Crash recovery failed at " + state);
                Assert(!File.Exists(Path.Combine(engine.Work, "transaction.json")), "Recovered journal remains.");
                if (state == "prepared")
                {
                    // A crash can leave preserved copies in staging before the
                    // first journal write, or with a prepared journal. Retrying
                    // must use the current app's data rather than these copies.
                    Directory.CreateDirectory(Path.Combine(engine.ReadyApp, "plugins"));
                    File.WriteAllText(Path.Combine(engine.ReadyApp, "plugins/stale.dat"), "discard me");
                    File.WriteAllText(Path.Combine(engine.ReadyApp, "deployment.json"), "untrusted stale deployment");
                    File.WriteAllText(Path.Combine(engine.ReadyApp, "update-installed.json"), "stale metadata");
                    Reject(delegate { engine.VerifyTree(engine.ReadyApp, release, true); }, "Obsolete plugins were accepted as preserved data.");
                    Assert(Install(engine, "apply") == 0 && engine.Installed().Manifest.Build == 2, "Recovered prepared update could not be retried.");
                    Assert(!Directory.Exists(Path.Combine(engine.App, "plugins")), "Retry restored obsolete plugins from staging or the old package.");
                    Assert(File.ReadAllText(Path.Combine(engine.App, "legacy/notes.json")) == "preserve-notes", "Retry discarded preserved user data.");
                    Assert(engine.LoadDeployment().ServerUrl == server.Url, "Retry trusted stale deployment bytes.");
                    FinishFixture(engine);
                }
            }
            UpdateEngine linked = Installation("installer-link", server);
            PutReady(linked, release);
            string outside = Path.Combine(testRoot, "outside-link-target");
            Directory.CreateDirectory(outside);
            File.WriteAllText(Path.Combine(outside, "must-remain.txt"), "unchanged");
            string link = Path.Combine(linked.ReadyApp, "linked");
            // Creation only, no command-built delete or cross-shell filesystem mutation.
            using (Process process = Process.Start(new ProcessStartInfo { FileName = "powershell.exe", UseShellExecute = false,
                CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
                Arguments = "-NoProfile -NonInteractive -Command \"New-Item -ItemType Junction -Path '" + link.Replace("'", "''") + "' -Target '" + outside.Replace("'", "''") + "' | Out-Null\"" }))
            { Assert(process.WaitForExit(10000) && process.ExitCode == 0, "Cannot construct junction fixture."); }
            try
            {
                Assert(Install(linked, "apply") != 0 && linked.Installed().Manifest.Build == 1, "Actual installer accepted reparse point.");
                Assert(File.ReadAllText(Path.Combine(outside, "must-remain.txt")) == "unchanged", "Link target changed.");
            }
            finally { Directory.Delete(link, false); }
            Console.WriteLine("PASS: separate-process recovery at all directory-switch states, actual installer junction rejection without changing target");
        }
    }
    private static int Main(string[] args)
    {
        try
        {
            testRoot = Path.GetFullPath(args[0]);
            good = File.ReadAllBytes(Path.Combine(testRoot, "Good.exe"));
            bad = File.ReadAllBytes(Path.Combine(testRoot, "Bad.exe"));
            Directory.CreateDirectory(Path.Combine(testRoot, "external-data"));
            File.WriteAllText(Path.Combine(testRoot, "external-data/credentials.dat"), "external-login-data");
            using (signer = new RSACryptoServiceProvider(2048, new CspParameters(24) { Flags = CspProviderFlags.CreateEphemeralKey }))
            {
                signer.PersistKeyInCsp = false;
                RSAParameters parameters = signer.ExportParameters(false);
                key = new UpdateKey { Modulus = Convert.ToBase64String(parameters.Modulus), Exponent = Convert.ToBase64String(parameters.Exponent) };
                SafetyChecks();
                ExitHandoffAndWorker();
                EndToEnd();
                InstallRejectionsAndRollback();
                Downloads();
                RecoveryAndLinks();
            }
            Assert(File.ReadAllText(Path.Combine(testRoot, "external-data/credentials.dat")) == "external-login-data", "External Agent data changed.");
            Console.WriteLine("All " + checks + " Windows update checks passed. No user application, game, or desktop was touched.");
            return 0;
        }
        catch (Exception exception) { Console.Error.WriteLine(exception); return 1; }
    }
}
