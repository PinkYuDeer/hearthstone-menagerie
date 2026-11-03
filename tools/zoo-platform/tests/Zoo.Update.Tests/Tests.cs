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
    private readonly Dictionary<string, long> responseBodyBytes = new Dictionary<string, long>();
    public readonly Dictionary<string, string> Authorizations = new Dictionary<string, string>();
    public string RequiredBlobAuthorization;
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
    public long BytesSent(string path) { lock (responseBodyBytes) { long result; return responseBodyBytes.TryGetValue(path, out result) ? result : 0; } }
    public long BlobBytesSent()
    {
        lock (responseBodyBytes)
        {
            long total = 0;
            foreach (KeyValuePair<string, long> response in responseBodyBytes)
                if (response.Key.StartsWith("/companion/v1/updates/blobs/", StringComparison.Ordinal)) total += response.Value;
            return total;
        }
    }
    private void WriteBody(NetworkStream stream, string path, byte[] content, int offset, int length)
    {
        stream.Write(content, offset, length);
        lock (responseBodyBytes)
        {
            long previous;
            responseBodyBytes.TryGetValue(path, out previous);
            responseBodyBytes[path] = previous + length;
        }
    }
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
                    string line, authorization = null;
                    while (!String.IsNullOrEmpty(line = reader.ReadLine()))
                        if (line.StartsWith("Authorization:", StringComparison.OrdinalIgnoreCase)) authorization = line.Substring(14).Trim();
                    lock (Authorizations) { Authorizations[path] = authorization; }
                    lock (Counts) { if (!Counts.ContainsKey(path)) Counts[path] = 0; Counts[path]++; }
                    if (RequiredBlobAuthorization != null && path.StartsWith("/companion/v1/updates/blobs/", StringComparison.Ordinal)
                        && authorization != RequiredBlobAuthorization)
                    {
                        byte[] denied = Encoding.ASCII.GetBytes("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                        stream.Write(denied, 0, denied.Length); continue;
                    }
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
                            WriteBody(stream, path, content, offset, Math.Min(1024, length - offset));
                            stream.Flush();
                            Thread.Sleep(15);
                        }
                    }
                    else WriteBody(stream, path, content, 0, length);
                }
            }
            catch (Exception) { if (closed) return; }
        }
    }
    public void Dispose() { closed = true; listener.Stop(); thread.Join(2000); }
}

internal static partial class Tests
{
    // Delta-update regression checklist (isolated test fixtures only):
    // [x] Count actual response bodies and requests; unchanged large files use no network.
    // [x] Verify network/prepared/application/reused progress, phases, and cached retries.
    // [x] Reuse renamed hashes and download duplicate missing hashes once.
    // [x] Never create a previous-app backup during new successful or failed installs.
    // [x] Keep the old app untouched on prevalidation/lock failure; preserve user data.
    // [x] Keep failed newly installed apps and give the fixed-site full-package repair URL.
    // [x] Recover interrupted installing/installed replacements without old code or launching.
    // [x] Retain historical transaction compatibility and guarded old-success cleanup.
    // [x] Refresh the signed root launcher; root locks/tampering refuse before app replacement.
    // [x] Refresh the new release's root launcher after one app update; preserve config without backups.
    // [x] Run the Windows fixture suite in an isolated temporary directory.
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
    private static string BlobPath(byte[] bytes) { return "/companion/v1/updates/blobs/" + Hash(bytes); }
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
        return Installation(name, server, new Dictionary<string, byte[]> {
            { "Zoo.Desktop.exe", bad }, { "shared.dat", Bytes("unchanged") }, { "obsolete.dat", Bytes("removed") } });
    }
    private static UpdateEngine Installation(string name, LoopbackServer server, Dictionary<string, byte[]> oldFiles)
    {
        string root = Path.Combine(testRoot, name);
        string app = Path.Combine(root, "app");
        Directory.CreateDirectory(app);
        foreach (var file in oldFiles)
        {
            string target = Path.Combine(app, file.Key.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            File.WriteAllBytes(target, file.Value);
        }
        File.WriteAllBytes(Path.Combine(app, "update-installed.json"), Sign(Manifest(1, oldFiles)));
        File.WriteAllBytes(Path.Combine(app, "deployment.json"), UpdateSecurity.Json(new Deployment { ServerUrl = server.Url, PublicKey = key }));
        File.WriteAllText(Path.Combine(root, "Zoo.config.json"), "{\"dataDirectory\":\"../external-data\",\"login\":\"preserve-test-value\"}");
        Directory.CreateDirectory(Path.Combine(app, "plugins"));
        File.WriteAllText(Path.Combine(app, "plugins/custom.dat"), "preserve-plugin");
        Directory.CreateDirectory(Path.Combine(app, "legacy"));
        File.WriteAllText(Path.Combine(app, "legacy/notes.json"), "preserve-notes");
        return new UpdateEngine(root);
    }
    private static VerifiedRelease Publish(LoopbackServer server, byte[] executable, long build)
    {
        var files = new Dictionary<string, byte[]> { { "Zoo.Desktop.exe", executable }, { "shared.dat", Bytes("unchanged") }, { "new.dat", Bytes("new-content") } };
        return Publish(server, files, build);
    }
    private static VerifiedRelease Publish(LoopbackServer server, Dictionary<string, byte[]> files, long build)
    {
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
        foreach (string path in new[] { "../outside", "/absolute", "a\\b", "a:b", "CON.txt", "com1", "COM¹.dll", "a./b", "a /b", "a//b", "x/../b", "x\n.exe", "plugins/x", "legacy/x", "deployment.json", "UPDATE-INSTALLED.JSON", "release-manifest.json", "a?b", "CONIN$.txt" })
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
    private static UpdateEngine LauncherInstallation(string name, LoopbackServer server)
    {
        UpdateEngine engine = Installation(name, server);
        var files = new Dictionary<string, byte[]> { { "Zoo.Desktop.exe", bad }, { "shared.dat", Bytes("unchanged") },
            { "obsolete.dat", Bytes("removed") }, { "Zoo.Launcher.exe", good }, { "Zoo.Update.exe", bad } };
        File.WriteAllBytes(Path.Combine(engine.App, "Zoo.Launcher.exe"), good);
        File.WriteAllBytes(Path.Combine(engine.App, "Zoo.Update.exe"), bad);
        File.WriteAllBytes(Path.Combine(engine.App, "update-installed.json"), Sign(Manifest(1, files)));
        File.WriteAllBytes(Path.Combine(engine.Root, "Zoo.exe"), Bytes("old root launcher fixture, never executed"));
        return engine;
    }
    private static string TreeFingerprint(string directory)
    {
        string[] files = Directory.GetFiles(directory, "*", SearchOption.AllDirectories);
        Array.Sort(files, StringComparer.OrdinalIgnoreCase);
        StringBuilder fingerprint = new StringBuilder();
        foreach (string file in files)
            fingerprint.Append(file.Substring(directory.Length)).Append(':').Append(Hash(File.ReadAllBytes(file))).Append('\n');
        return fingerprint.ToString();
    }
    private static void AssertNoLauncherBackupOrTemporary(UpdateEngine engine)
    {
        Assert(!Directory.Exists(engine.Previous) && !File.Exists(Path.Combine(engine.Work, "launcher.next")),
            "Launcher refresh retained an old application backup or temporary launcher.");
        string[] roots = Directory.GetFiles(engine.Root, "*", SearchOption.TopDirectoryOnly);
        Assert(roots.Length == 2 && File.Exists(Path.Combine(engine.Root, "Zoo.exe")) &&
            File.Exists(Path.Combine(engine.Root, "Zoo.config.json")), "Launcher refresh created a root backup file.");
    }
    private static void SignedLauncherRefresh()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            foreach (string initialRoot in new[] { "old-root", "missing-root" })
            {
                UpdateEngine engine = LauncherInstallation("launcher-refresh-" + initialRoot, server);
                if (initialRoot == "missing-root") File.Delete(Path.Combine(engine.Root, "Zoo.exe"));
                string app = TreeFingerprint(engine.App);
                string config = File.ReadAllText(Path.Combine(engine.Root, "Zoo.config.json"));
                string staged = engine.StageInstaller();
                Assert(Hash(File.ReadAllBytes(Path.Combine(engine.Root, "Zoo.exe"))) == Hash(good),
                    "Signed installed launcher did not replace the old or missing root entry.");
                Assert(staged == Path.Combine(engine.Work, "Zoo.Update.exe") && Hash(File.ReadAllBytes(staged)) == Hash(bad),
                    "Launcher refresh changed the distinct signed staged worker.");
                Assert(TreeFingerprint(engine.App) == app && File.ReadAllText(Path.Combine(engine.Root, "Zoo.config.json")) == config,
                    "Staging a signed launcher/worker changed the application or root configuration.");
                AssertNoLauncherBackupOrTemporary(engine);
            }

            VerifiedRelease release = Publish(server, good, 2);
            foreach (string operation in new[] { "stage", "apply", "refresh" })
            {
                foreach (string failure in new[] { "locked-root", "tampered-source" })
                {
                    UpdateEngine engine = LauncherInstallation("launcher-refusal-" + operation + "-" + failure, server);
                    PutReady(engine, release);
                    if (failure == "tampered-source") File.AppendAllText(Path.Combine(engine.App, "Zoo.Launcher.exe"), "tampered");
                    string app = TreeFingerprint(engine.App);
                    string ready = TreeFingerprint(engine.Ready);
                    byte[] root = File.ReadAllBytes(Path.Combine(engine.Root, "Zoo.exe"));
                    FileStream rootLock = failure == "locked-root"
                        ? new FileStream(Path.Combine(engine.Root, "Zoo.exe"), FileMode.Open, FileAccess.Read, FileShare.Read) : null;
                    try
                    {
                        if (operation == "stage") Reject(delegate { engine.StageInstaller(); }, "Launcher refresh accepted " + failure + " during staging.");
                        else if (operation == "apply") Assert(Install(engine, "apply") != 0, "Launcher refresh accepted " + failure + " before app replacement.");
                        else Reject(delegate { engine.RefreshInstalledLauncher(); }, "Installed launcher refresh accepted " + failure + ".");
                    }
                    finally { if (rootLock != null) rootLock.Dispose(); }
                    Assert(TreeFingerprint(engine.App) == app && engine.Installed().Manifest.Build == 1,
                        "Launcher refresh refusal changed installed app files.");
                    Assert(TreeFingerprint(engine.Ready) == ready && engine.Prepared().Manifest.ReleaseId == release.Manifest.ReleaseId,
                        "Launcher refresh refusal discarded or modified the verified prepared candidate.");
                    Assert(Hash(File.ReadAllBytes(Path.Combine(engine.Root, "Zoo.exe"))) == Hash(root) &&
                        !File.Exists(Path.Combine(engine.Work, "transaction.json")), "Launcher refresh refusal changed root or started a destructive transaction.");
                    AssertNoLauncherBackupOrTemporary(engine);
                }
            }
            Assert(server.BlobBytesSent() == 0, "Refreshing the signed local launcher downloaded application blobs.");
            Console.WriteLine("PASS: signed root launcher replacement without backup, separate staged worker, root-lock/tampered-source refusal preserves app and prepared files");
        }
    }
    private static void LauncherAfterSingleUpdate()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            UpdateEngine engine = LauncherInstallation("launcher-after-single-update", server);
            VerifiedRelease release = Publish(server, new Dictionary<string, byte[]> {
                { "Zoo.Desktop.exe", good }, { "shared.dat", Bytes("unchanged") },
                { "Zoo.Launcher.exe", bad } }, 2);
            string config = File.ReadAllText(Path.Combine(engine.Root, "Zoo.config.json"));
            string deployment = File.ReadAllText(Path.Combine(engine.App, "deployment.json"));
            engine.Prepare(release, null, CancellationToken.None);
            Assert(Install(engine, "apply") == 0 && engine.Installed().Manifest.Build == 2,
                "The first app update did not install the new signed launcher payload.");
            Assert(Hash(File.ReadAllBytes(Path.Combine(engine.Root, "Zoo.exe"))) == Hash(good),
                "Fixture must reproduce an older worker leaving the previous signed root launcher.");
            engine.RefreshInstalledLauncher();
            Assert(Hash(File.ReadAllBytes(Path.Combine(engine.Root, "Zoo.exe"))) == Hash(bad),
                "One app update did not refresh the root from the newly installed signed payload.");
            Assert(File.ReadAllText(Path.Combine(engine.Root, "Zoo.config.json")) == config &&
                File.ReadAllText(Path.Combine(engine.App, "deployment.json")) == deployment,
                "Post-update root launcher refresh changed local configuration or deployment trust.");
            AssertNoLauncherBackupOrTemporary(engine);
            FinishFixture(engine);
            Console.WriteLine("PASS: one app update refreshes the new signed root without another download, configuration changes or backups");
        }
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
            Assert(Install(engine, "apply") == 0, "Real installer process did not install.");
            Assert(engine.Installed().Manifest.Build == 2, "Installed version not switched.");
            Assert(File.Exists(Path.Combine(engine.App, "fixture-started.txt")), "New executable did not actually run.");
            Assert(!File.Exists(Path.Combine(engine.App, "fixture-backup-observed.txt")), "New update created a previous-app backup before launching.");
            Assert(!File.Exists(Path.Combine(engine.App, "obsolete.dat")), "Obsolete managed file survived.");
            Assert(!Directory.Exists(engine.Previous), "Committed update retained the previous application and obsolete files.");
            Assert(File.ReadAllText(Path.Combine(engine.Root, "Zoo.config.json")) == config, "Root config changed.");
            Assert(File.ReadAllText(Path.Combine(engine.App, "deployment.json")) == deployment, "Trusted deployment changed.");
            Assert(File.ReadAllText(Path.Combine(engine.App, "plugins/custom.dat")) == "preserve-plugin", "Plugin lost.");
            Assert(File.ReadAllText(Path.Combine(engine.App, "legacy/notes.json")) == "preserve-notes", "Legacy data lost.");
            Assert(!Directory.Exists(engine.Ready), "Finished staging not cleaned.");
            Assert(!File.Exists(Path.Combine(engine.Work, "transaction.json")), "Committed update retained its transaction journal.");
            Assert(engine.LastResult() != null && engine.LastResult().Success, "Successful commit outcome missing.");
            Assert(engine.Check(CancellationToken.None) == null, "Same release reoffered.");
            FinishFixture(engine);
            Console.WriteLine("PASS: real child installer and executable launch, full switch, differential reuse, config/data/plugin preservation");
        }
    }
    private static void AssertOriginalApplication(UpdateEngine engine)
    {
        Assert(engine.Installed().Manifest.Build == 1 &&
            Hash(File.ReadAllBytes(Path.Combine(engine.App, "Zoo.Desktop.exe"))) == Hash(bad) &&
            File.ReadAllText(Path.Combine(engine.App, "obsolete.dat")) == "removed" &&
            File.ReadAllText(Path.Combine(engine.App, "plugins/custom.dat")) == "preserve-plugin",
            "Prevalidation or lock failure modified the original application.");
        Assert(!Directory.Exists(engine.Previous) && !File.Exists(Path.Combine(engine.Work, "transaction.json")),
            "Prevalidation or lock failure created a backup or destructive transaction.");
    }
    private static void AssertRepairMessage(UpdateEngine engine, string serverUrl)
    {
        UpdateResult result = engine.LastResult();
        Assert(result != null && !result.Success && result.Message != null &&
            result.Message.Contains(serverUrl + "/companion/download"), "Failed update omitted its fixed-site full-package repair entry.");
        Assert(!result.Message.Contains("已恢复原版本") && !result.Message.Contains("回滚"), "Failed update claimed to restore a previous application.");
    }
    private static void AssertFullPackageRepair(UpdateEngine engine, string serverUrl)
    {
        AssertRepairMessage(engine, serverUrl);
        Assert(!Directory.Exists(engine.Previous) && !Directory.Exists(engine.Ready) &&
            !File.Exists(Path.Combine(engine.Work, "transaction.json")), "Failed update retained a backup or unresolved candidate transaction.");
    }
    private static void InstallRejectionsAndRepair()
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
            AssertOriginalApplication(invalid);

            UpdateEngine hash = Installation("installer-hash", server);
            PutReady(hash, release);
            File.AppendAllText(Path.Combine(hash.ReadyApp, "new.dat"), "bad");
            Assert(Install(hash, "apply") != 0 && hash.Installed().Manifest.Build == 1, "Actual installer accepted file mutation.");
            AssertOriginalApplication(hash);

            UpdateEngine path = Installation("installer-path", server);
            PutReady(path, release);
            var dangerous = Manifest(3, new Dictionary<string, byte[]> { { "Zoo.Desktop.exe", good }, { "../outside", Bytes("evil") } });
            File.WriteAllBytes(Path.Combine(path.Ready, "update.json"), Sign(dangerous));
            Assert(Install(path, "apply") != 0 && path.Installed().Manifest.Build == 1, "Actual installer accepted signed traversal.");
            AssertOriginalApplication(path);

            UpdateEngine old = Installation("installer-old", server);
            PutReady(old, release);
            File.WriteAllBytes(Path.Combine(old.Ready, "update.json"), File.ReadAllBytes(Path.Combine(old.App, "update-installed.json")));
            Assert(Install(old, "apply") != 0 && old.Installed().Manifest.Build == 1, "Actual installer accepted same/old build.");
            AssertOriginalApplication(old);

            UpdateEngine locked = Installation("installer-locked", server);
            PutReady(locked, release);
            using (FileStream handle = new FileStream(Path.Combine(locked.App, "Zoo.Desktop.exe"), FileMode.Open, FileAccess.Read, FileShare.Read))
                Assert(Install(locked, "apply") != 0 && locked.Installed().Manifest.Build == 1, "Locked installation was changed.");
            Assert(Directory.Exists(locked.ReadyApp), "Lock refusal discarded prepared download.");
            AssertOriginalApplication(locked);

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
            VerifiedRelease badRelease = Publish(server, bad, 2);
            failed.Prepare(badRelease, null, CancellationToken.None);
            Assert(Install(failed, "apply") != 0, "Immediate executable failure not detected.");
            Assert(failed.Installed().Manifest.Build == 2 && !File.Exists(Path.Combine(failed.App, "obsolete.dat")), "Failed launch restored the old application instead of retaining the new files.");
            Assert(Hash(File.ReadAllBytes(Path.Combine(failed.App, "Zoo.Desktop.exe"))) == Hash(bad) &&
                File.ReadAllText(Path.Combine(failed.App, "plugins/custom.dat")) == "preserve-plugin" &&
                File.ReadAllText(Path.Combine(failed.App, "legacy/notes.json")) == "preserve-notes", "Failed launch changed the signed new executable or preserved local files.");
            Assert(!File.Exists(Path.Combine(failed.App, "fixture-backup-observed.txt")), "Failed startup observed a previous-app backup.");
            AssertFullPackageRepair(failed, server.Url);

            UpdateEngine notExecutable = Installation("installer-no-exe", server);
            var notExe = Publish(server, Bytes("This is not a PE executable."), 2);
            notExecutable.Prepare(notExe, null, CancellationToken.None);
            Assert(Install(notExecutable, "apply") != 0 && notExecutable.Installed().Manifest.Build == 2,
                "Process.Start failure restored the previous release.");
            Assert(!File.Exists(Path.Combine(notExecutable.App, "obsolete.dat")) &&
                Hash(File.ReadAllBytes(Path.Combine(notExecutable.App, "Zoo.Desktop.exe"))) == Hash(Bytes("This is not a PE executable.")),
                "Process.Start failure did not retain the signed new application.");
            AssertFullPackageRepair(notExecutable, server.Url);
            Console.WriteLine("PASS: prevalidation/locks preserve original app; failed new startup keeps new files without backup and offers the full package");
        }
    }
    private static void RecordProgress(List<DownloadProgress> history, DownloadProgress value)
    {
        history.Add(new DownloadProgress { FileName = value.FileName, CompletedBytes = value.CompletedBytes,
            TotalBytes = value.TotalBytes, PreparedBytes = value.PreparedBytes, ApplicationBytes = value.ApplicationBytes,
            ReusedBytes = value.ReusedBytes, Phase = value.Phase });
    }
    private static void AssertProgress(List<DownloadProgress> history, long networkBytes, long applicationBytes)
    {
        Assert(history.Count > 0, "Preparation did not report progress.");
        Assert(history[0].Phase == "preparing" && history[history.Count - 1].Phase == "ready", "Preparation phases did not begin with preparing and end with ready.");
        long downloaded = 0, prepared = 0, reused = 0;
        bool downloading = false, verifying = false;
        foreach (DownloadProgress progress in history)
        {
            Assert(progress.Phase == "preparing" || progress.Phase == "downloading" || progress.Phase == "verifying" || progress.Phase == "ready", "Unknown preparation phase.");
            Assert(progress.TotalBytes == networkBytes && progress.ApplicationBytes == applicationBytes, "Progress mixed application bytes with the network download total.");
            Assert(progress.CompletedBytes >= downloaded && progress.CompletedBytes <= networkBytes, "Network progress was non-monotonic or included reused content.");
            Assert(progress.PreparedBytes >= prepared && progress.PreparedBytes <= applicationBytes &&
                progress.ReusedBytes >= reused && progress.ReusedBytes <= progress.PreparedBytes, "Prepared/reused progress was inconsistent.");
            downloaded = progress.CompletedBytes; prepared = progress.PreparedBytes; reused = progress.ReusedBytes;
            if (progress.Phase == "downloading") downloading = true;
            if (progress.Phase == "verifying")
            {
                verifying = true;
                Assert(downloaded == networkBytes && prepared == applicationBytes, "Verification began before all application content was prepared.");
            }
        }
        DownloadProgress ready = history[history.Count - 1];
        Assert(ready.CompletedBytes == networkBytes && ready.PreparedBytes == applicationBytes &&
            ready.ReusedBytes == applicationBytes - networkBytes, "Ready progress did not separate downloaded and locally reused application bytes.");
        Assert(verifying && (networkBytes == 0 || downloading), "Preparation omitted its download or verification phase.");
    }
    private static void DifferentialDownloadsAndProgress()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            byte[] unchanged = new byte[2 * 1024 * 1024];
            for (int index = 0; index < unchanged.Length; index++) unchanged[index] = (byte)(index % 251);
            byte[] renamed = Bytes("same signed content under another application path");
            byte[] added = new byte[96 * 1024];
            for (int index = 0; index < added.Length; index++) added[index] = (byte)(17 + index % 197);
            UpdateEngine engine = Installation("differential-progress", server, new Dictionary<string, byte[]> {
                { "Zoo.Desktop.exe", bad }, { "large.dat", unchanged }, { "before-name.dat", renamed }, { "obsolete.dat", Bytes("removed") } });
            var files = new Dictionary<string, byte[]> { { "Zoo.Desktop.exe", good }, { "large.dat", unchanged },
                { "renamed/after-name.dat", renamed }, { "new-one.dat", added }, { "nested/new-two.dat", added } };
            VerifiedRelease release = Publish(server, files, 2);
            long networkBytes = good.Length + added.Length;
            long applicationBytes = good.Length + unchanged.Length + renamed.Length + 2L * added.Length;
            VerifiedRelease candidate = engine.Check(CancellationToken.None);
            Assert(candidate != null && candidate.DownloadBytes == networkBytes, "Differential estimate counted renamed, unchanged, or duplicate content as separate downloads.");
            List<DownloadProgress> progress = new List<DownloadProgress>();
            engine.Prepare(candidate, delegate(DownloadProgress value) { RecordProgress(progress, value); }, CancellationToken.None);
            AssertProgress(progress, networkBytes, applicationBytes);
            Assert(server.Count(BlobPath(unchanged)) == 0 && server.BytesSent(BlobPath(unchanged)) == 0, "Unchanged large application file consumed network traffic.");
            Assert(server.Count(BlobPath(renamed)) == 0 && server.BytesSent(BlobPath(renamed)) == 0, "Renaming verified installed content caused a download.");
            Assert(server.Count(BlobPath(good)) == 1 && server.BytesSent(BlobPath(good)) == good.Length, "Changed executable traffic differed from its real response body.");
            Assert(server.Count(BlobPath(added)) == 1 && server.BytesSent(BlobPath(added)) == added.Length &&
                server.BlobBytesSent() == networkBytes, "Duplicate missing content was downloaded more than once or progress hid network bytes.");
            engine.VerifyTree(engine.ReadyApp, release, false);

            // A completed ready tree remains reusable even if only its final
            // signed metadata survived, rather than the in-progress marker.
            File.Delete(Path.Combine(engine.Ready, "pending.json"));
            candidate = engine.Check(CancellationToken.None);
            Assert(candidate != null && candidate.DownloadBytes == 0, "Check ignored a verified complete ready cache.");
            progress.Clear();
            engine.Prepare(candidate, delegate(DownloadProgress value) { RecordProgress(progress, value); }, CancellationToken.None);
            AssertProgress(progress, 0, applicationBytes);
            Assert(server.BlobBytesSent() == networkBytes && server.Count(BlobPath(good)) == 1 &&
                server.Count(BlobPath(added)) == 1, "Prepared-cache retry downloaded a blob again.");

            // Interrupted preparation keeps only pending metadata and verified
            // completed files. It must produce the same zero-network estimate.
            File.WriteAllBytes(Path.Combine(engine.Ready, "pending.json"), release.EnvelopeBytes);
            File.Delete(Path.Combine(engine.Ready, "update.json"));
            Assert(engine.Prepared() == null, "Pending content was advertised as a fully prepared update.");
            candidate = engine.Check(CancellationToken.None);
            Assert(candidate != null && candidate.DownloadBytes == 0, "Check ignored valid same-release pending content.");
            progress.Clear();
            engine.Prepare(candidate, delegate(DownloadProgress value) { RecordProgress(progress, value); }, CancellationToken.None);
            AssertProgress(progress, 0, applicationBytes);
            Assert(server.BlobBytesSent() == networkBytes, "Pending-cache retry consumed blob bytes.");

            // Size alone must not make a damaged cache reusable, and both bad
            // copies of one hash still require only one replacement download.
            File.WriteAllBytes(Path.Combine(engine.ReadyApp, "new-one.dat"), new byte[added.Length]);
            File.WriteAllBytes(Path.Combine(engine.ReadyApp, "nested/new-two.dat"), new byte[added.Length]);
            candidate = engine.Check(CancellationToken.None);
            Assert(candidate != null && candidate.DownloadBytes == added.Length, "Damaged duplicate cache files were trusted or counted twice.");
            progress.Clear();
            engine.Prepare(candidate, delegate(DownloadProgress value) { RecordProgress(progress, value); }, CancellationToken.None);
            AssertProgress(progress, added.Length, applicationBytes);
            Assert(server.Count(BlobPath(added)) == 2 && server.BytesSent(BlobPath(added)) == 2L * added.Length &&
                server.BlobBytesSent() == networkBytes + added.Length, "Repair did not download each missing content hash exactly once.");
            engine.VerifyTree(engine.ReadyApp, release, false);
            Assert(engine.Installed().Manifest.Build == 1 && File.Exists(Path.Combine(engine.App, "obsolete.dat")), "Preparation changed the active installation.");
            Console.WriteLine("PASS: actual blob body bytes, unchanged large files, renamed/duplicate hashes, separate progress phases and verified ready/pending retries");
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
            Assert(server.Count(Stable) == 1, "Redirected metadata was retried.");
            server.RedirectPath = null;
            server.TruncatedPath = executablePath;
            DownloadProgress lastProgress = null;
            long lastDownloaded = 0;
            int retries = 0;
            Reject(delegate { engine.Prepare(release, delegate(DownloadProgress value) {
                Assert(value.CompletedBytes >= lastDownloaded && value.CompletedBytes <= value.TotalBytes,
                    "Retry network progress rolled back or exceeded its adjusted total.");
                lastDownloaded = value.CompletedBytes; lastProgress = value;
                if (value.Phase == "retrying") retries++;
            }, CancellationToken.None); }, "Truncated download accepted.");
            Assert(server.Count(executablePath) == 3 && server.BytesSent(executablePath) == 3L * (good.Length / 2),
                "Loopback traffic must count all three actual truncated response bodies, not their declared Content-Length.");
            Assert(retries == 2 && lastDownloaded == server.BytesSent(executablePath) &&
                lastProgress.TotalBytes == good.Length + Bytes("new-content").Length + 2L * (good.Length / 2),
                "Retry progress did not account for actual received bytes and both discarded partial bodies.");
            Assert(!File.Exists(Path.Combine(engine.Ready, "download.part")) && !File.Exists(Path.Combine(engine.Ready, "update.json")), "Partial download marked ready or left temporary file.");
            server.TruncatedPath = null;
            server.Responses[executablePath] = new byte[good.Length];
            Reject(delegate { engine.Prepare(release, null, CancellationToken.None); }, "Bad hash download accepted.");
            Assert(server.Count(executablePath) == 4, "Signed hash mismatch was retried.");
            server.Responses[executablePath] = good;
            engine.Prepare(release, null, CancellationToken.None);
            int before = server.Count(executablePath);
            engine.Prepare(release, null, CancellationToken.None);
            Assert(server.Count(executablePath) == before, "Verified cached staging file was downloaded again.");
            using (engine.Acquire()) Reject(delegate { engine.Prepare(release, null, CancellationToken.None); }, "Concurrent staging permitted.");
            Assert(engine.Installed().Manifest.Build == 1, "Download failure modified current app.");

            UpdateEngine cancelled = Installation("cancelled", server);
            byte[] big = new byte[256 * 1024]; Array.Copy(good, big, good.Length);
            VerifiedRelease slow = Publish(server, big, 3);
            server.SlowPath = "/companion/v1/updates/blobs/" + Hash(big);
            using (CancellationTokenSource cancel = new CancellationTokenSource())
            {
                bool cancellation = false;
                // Cancel after bytes actually arrive, exercising response-body
                // abort rather than racing a timer against connection headers.
                try { cancelled.Prepare(slow, delegate(DownloadProgress value)
                    { if (value.Phase == "downloading" && value.CompletedBytes > 0) cancel.Cancel(); }, cancel.Token); }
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
    private static void AuthenticatedDownloads()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            UpdateEngine engine = Installation("authenticated-downloads", server);
            VerifiedRelease release = Publish(server, good, 2);
            server.RequiredBlobAuthorization = "Bearer zupdate_fixture-download-only";
            Assert(engine.Check(CancellationToken.None) != null, "Signed metadata must remain available to an old logged-out client.");
            Assert(server.Authorizations[Stable] == null, "Manifest inspection sent a download capability.");
            bool denied = false;
            try { engine.Prepare(release, null, CancellationToken.None); }
            catch (IOException error) { denied = error.Message.Contains("登录") && error.Message.Contains("完整新版"); }
            Assert(denied && engine.Prepared() == null, "Old anonymous downloads did not produce a recoverable login/full-package message.");
            Assert(server.Count("/companion/v1/updates/blobs/" + Hash(good)) == 1, "Authentication denial was retried.");
            int accessRequests = 0;
            engine.DownloadAccessProvider = delegate { accessRequests++; return "zupdate_fixture-download-only"; };
            Assert(engine.Check(CancellationToken.None) != null && server.Authorizations[Stable] == server.RequiredBlobAuthorization,
                "Authenticated manifest inspection omitted its scoped capability header.");
            engine.Prepare(release, null, CancellationToken.None);
            Assert(accessRequests > 0 && engine.Prepared().Manifest.Build == 2, "Authorized downloads could not prepare the signed update.");
            Assert(server.Authorizations["/companion/v1/updates/blobs/" + Hash(good)] == server.RequiredBlobAuthorization, "Blob download omitted its scoped capability.");
            Assert(!File.ReadAllText(Path.Combine(engine.Ready, "update.json")).Contains("zupdate_"), "Download capability was persisted in update metadata.");
            UpdateEngine refreshed = Installation("authenticated-refresh", server);
            int refreshedRequests = 0;
            int initialBlobRequests = server.Count(BlobPath(good));
            refreshed.DownloadAccessProvider = delegate
            {
                refreshedRequests++;
                return refreshedRequests == 1 ? "zupdate_stale-fixture" : "zupdate_fixture-download-only";
            };
            refreshed.Prepare(release, null, CancellationToken.None);
            Assert(refreshed.Prepared().Manifest.Build == 2 && refreshedRequests == 3,
                "Expired download authorization was not refreshed once through the existing login.");
            Assert(server.Count(BlobPath(good)) == initialBlobRequests + 2,
                "Refreshing authorization did not retry the rejected file exactly once.");
            UpdateEngine rejected = Installation("authenticated-rejected", server);
            int rejectedRequests = 0;
            rejected.DownloadAccessProvider = delegate { rejectedRequests++; return "zupdate_rejected-fixture"; };
            string rejection = null;
            try { rejected.Prepare(release, null, CancellationToken.None); }
            catch (IOException error) { rejection = error.Message; }
            Assert(rejectedRequests == 2 && rejection != null && rejection.Contains("当前登录") && !rejection.Contains("重新登录"),
                "Persistent ticket rejection retried without a bound or incorrectly required another account login.");
            Assert(rejected.Prepared() == null && !File.Exists(Path.Combine(rejected.Ready, "download.part")),
                "Rejected authorization left a partial or ready update.");
            Console.WriteLine("PASS: legacy denial, scoped headers, silent bounded authorization refresh and no persisted capability");
        }
    }
    private static void PutSwitchedInstallation(UpdateEngine engine, VerifiedRelease release)
    {
        PutReady(engine, release);
        Directory.Move(engine.App, engine.Previous);
        Directory.Move(engine.ReadyApp, engine.App);
        File.Copy(Path.Combine(engine.Previous, "deployment.json"), Path.Combine(engine.App, "deployment.json"));
        File.WriteAllBytes(Path.Combine(engine.App, "update-installed.json"), release.EnvelopeBytes);
        File.Delete(Path.Combine(engine.Ready, "update.json"));
        Directory.Delete(engine.Ready, false);
    }
    private static void PreviousCleanupAndCommitRecovery()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            VerifiedRelease release = Publish(server, good, 2);
            UpdateEngine historical = Installation("historical-success-cleanup", server);
            PutSwitchedInstallation(historical, release);
            historical.WriteResult(true, "Historical successful installation fixture.");
            Assert(historical.Check(CancellationToken.None) == null && !Directory.Exists(historical.Previous), "A signed older previous application remained after an already successful historical install.");
            Assert(historical.Installed().Manifest.ReleaseId == release.Manifest.ReleaseId &&
                Hash(File.ReadAllBytes(Path.Combine(historical.App, "Zoo.Desktop.exe"))) == Hash(good), "Historical cleanup changed the current signed application.");
            Assert(File.ReadAllText(Path.Combine(historical.Root, "Zoo.config.json")).Contains("preserve-test-value"), "Historical cleanup changed root configuration.");

            foreach (string reason in new[] { "missing-result", "failed-result", "same-build", "newer-build", "unsigned-previous" })
            {
                UpdateEngine retain = Installation("historical-retain-" + reason, server);
                PutSwitchedInstallation(retain, release);
                if (reason != "missing-result") retain.WriteResult(reason != "failed-result", "Historical retention fixture.");
                string previousMetadata = Path.Combine(retain.Previous, "update-installed.json");
                if (reason == "same-build" || reason == "newer-build")
                    File.WriteAllBytes(previousMetadata, Sign(Manifest(reason == "same-build" ? 2 : 3,
                        new Dictionary<string, byte[]> { { "Zoo.Desktop.exe", bad }, { "shared.dat", Bytes("unchanged") }, { "obsolete.dat", Bytes("removed") } })));
                if (reason == "unsigned-previous") File.WriteAllText(previousMetadata, "not signed metadata");
                retain.Check(CancellationToken.None);
                Assert(File.Exists(Path.Combine(retain.Previous, "obsolete.dat")) && retain.Installed().Manifest.Build == 2,
                    "Historical cleanup removed a recovery copy without sufficient signed success evidence: " + reason);
            }

            UpdateEngine uncommitted = Installation("uncommitted-success-result", server);
            PutSwitchedInstallation(uncommitted, release);
            uncommitted.WriteResult(true, "An unrelated earlier successful installation.");
            string journal = Path.Combine(uncommitted.Work, "transaction.json");
            File.WriteAllText(journal, "{\"state\":\"new-moved\",\"releaseId\":\"" + release.Manifest.ReleaseId + "\"}");
            uncommitted.Check(CancellationToken.None);
            Assert(File.Exists(Path.Combine(uncommitted.Previous, "obsolete.dat")) && File.Exists(journal), "Historical success cleanup destroyed an uncommitted transaction recovery path.");
            Assert(Install(uncommitted, "recover") == 0 && uncommitted.Installed().Manifest.Build == 1 &&
                File.Exists(Path.Combine(uncommitted.App, "obsolete.dat")), "Uncommitted transaction did not restore the complete old application.");
            Assert(!File.Exists(journal) && uncommitted.LastResult() != null && !uncommitted.LastResult().Success,
                "Recovered uncommitted transaction remained active or retained its stale success outcome.");

            UpdateEngine committed = Installation("committed-cleanup-recovery", server);
            PutSwitchedInstallation(committed, release);
            Directory.CreateDirectory(committed.Ready);
            File.WriteAllText(Path.Combine(committed.Ready, "cleanup-marker.dat"), "obsolete staging");
            File.WriteAllText(Path.Combine(committed.Work, "transaction.json"), "{\"state\":\"committed\",\"releaseId\":\"" + release.Manifest.ReleaseId + "\"}");
            Assert(Install(committed, "recover") == 0 && committed.Installed().Manifest.Build == 2, "Durable committed transaction was rolled back during recovery.");
            Assert(!Directory.Exists(committed.Previous) && !Directory.Exists(committed.Ready) &&
                !File.Exists(Path.Combine(committed.Work, "transaction.json")), "Committed recovery did not finish cleaning previous, ready, and journal.");
            Assert(Hash(File.ReadAllBytes(Path.Combine(committed.App, "Zoo.Desktop.exe"))) == Hash(good), "Committed recovery changed the accepted executable.");
            Assert(server.BlobBytesSent() == 0, "Cleanup or transaction recovery downloaded application blobs.");
            Console.WriteLine("PASS: guarded historical cleanup, stale-success uncommitted rollback, and durable committed cleanup recovery");
        }
    }
    private static void WriteReplacementTransaction(UpdateEngine engine, string state, VerifiedRelease release, Deployment deployment)
    {
        File.WriteAllText(Path.Combine(engine.Work, "transaction.json"), "{\"state\":\"" + state +
            "\",\"releaseId\":\"" + release.Manifest.ReleaseId + "\",\"deployment\":" +
            Encoding.UTF8.GetString(UpdateSecurity.Json(deployment)) + "}");
    }
    private static Deployment PutReplacementReady(UpdateEngine engine, VerifiedRelease release)
    {
        Deployment deployment = engine.LoadDeployment();
        PutReady(engine, release);
        File.WriteAllBytes(Path.Combine(engine.ReadyApp, "update-installed.json"), release.EnvelopeBytes);
        File.WriteAllBytes(Path.Combine(engine.ReadyApp, "deployment.json"), UpdateSecurity.Json(deployment));
        foreach (string preserved in new[] { "plugins/custom.dat", "legacy/notes.json" })
        {
            string target = Path.Combine(engine.ReadyApp, preserved);
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            File.Copy(Path.Combine(engine.App, preserved), target);
        }
        return deployment;
    }
    private static void DeleteFixtureApplication(UpdateEngine engine)
    {
        string app = Path.GetFullPath(engine.App);
        string fixturePrefix = Path.GetFullPath(testRoot).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        if (!app.StartsWith(fixturePrefix, StringComparison.OrdinalIgnoreCase) ||
            !String.Equals(app, Path.Combine(engine.Root, "app"), StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Refusing to remove a non-fixture application directory.");
        UpdateSecurity.AssertTreeNoLinks(app);
        Directory.Delete(app, true);
    }
    private static void ReplacementRecovery()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            VerifiedRelease release = Publish(server, good, 2);
            foreach (string interruption in new[] { "installing-partial", "installing-deleted", "installing-moved", "installed" })
            {
                UpdateEngine engine = Installation("replacement-" + interruption, server);
                string config = File.ReadAllText(Path.Combine(engine.Root, "Zoo.config.json"));
                Deployment deployment = PutReplacementReady(engine, release);
                string state = interruption == "installed" ? "installed" : "installing";
                WriteReplacementTransaction(engine, state, release, deployment);
                if (interruption == "installing-partial")
                {
                    File.Delete(Path.Combine(engine.App, "Zoo.Desktop.exe"));
                    File.Delete(Path.Combine(engine.App, "deployment.json"));
                }
                else DeleteFixtureApplication(engine);
                if (interruption == "installed" || interruption == "installing-moved") Directory.Move(engine.ReadyApp, engine.App);
                else File.WriteAllText(Path.Combine(engine.ReadyApp, "deployment.json"), "untrusted interrupted staging deployment");
                Assert(!Directory.Exists(engine.Previous), "New replacement fixture unexpectedly required an old application backup.");
                Assert(Install(engine, "recover") == 0 && engine.Installed().Manifest.Build == 2,
                    "Interrupted new replacement did not complete at " + interruption);
                Assert(Hash(File.ReadAllBytes(Path.Combine(engine.App, "Zoo.Desktop.exe"))) == Hash(good) &&
                    !File.Exists(Path.Combine(engine.App, "obsolete.dat")), "Interrupted replacement retained old managed code.");
                Assert(File.ReadAllText(Path.Combine(engine.App, "plugins/custom.dat")) == "preserve-plugin" &&
                    File.ReadAllText(Path.Combine(engine.App, "legacy/notes.json")) == "preserve-notes", "Interrupted replacement lost preserved local files.");
                Assert(engine.LoadDeployment().ServerUrl == server.Url &&
                    engine.LoadDeployment().PublicKey.Modulus == key.Modulus, "Interrupted replacement trusted staging deployment instead of its saved trusted deployment.");
                Assert(File.ReadAllText(Path.Combine(engine.Root, "Zoo.config.json")) == config, "Interrupted replacement changed root configuration.");
                Assert(!File.Exists(Path.Combine(engine.App, "fixture-started.txt")) &&
                    !File.Exists(Path.Combine(engine.App, "fixture-backup-observed.txt")), "Recovery launched the application or created a backup.");
                AssertFullPackageRepair(engine, server.Url);
            }

            foreach (string state in new[] { "installing", "installed" })
            {
                UpdateEngine damaged = Installation("replacement-damaged-" + state, server);
                Deployment deployment = PutReplacementReady(damaged, release);
                WriteReplacementTransaction(damaged, state, release, deployment);
                if (state == "installed")
                {
                    DeleteFixtureApplication(damaged);
                    Directory.Move(damaged.ReadyApp, damaged.App);
                }
                string candidateApp = state == "installing" ? damaged.ReadyApp : damaged.App;
                File.WriteAllText(Path.Combine(candidateApp, "new.dat"), "damaged candidate");
                Assert(Install(damaged, "recover") != 0, "Recovery accepted damaged new application content at " + state);
                AssertRepairMessage(damaged, server.Url);
                Assert(!Directory.Exists(damaged.Previous) && File.Exists(Path.Combine(damaged.Work, "transaction.json")),
                    "Failed replacement recovery created an old backup or lost interruption metadata.");
                Assert(damaged.Installed().Manifest.Build == (state == "installing" ? 1 : 2),
                    "Damaged recovery changed application version or restored an old application.");
                Assert(!File.Exists(Path.Combine(damaged.App, "fixture-started.txt")), "Damaged recovery started an executable.");
            }
            Assert(server.BlobBytesSent() == 0, "Local replacement recovery downloaded application blobs.");
            Console.WriteLine("PASS: no-backup installing/installed interruption completion, trusted deployment/local data preservation, repair guidance and damaged-content refusal");
        }
    }
    private static void LegacyRecoveryAndLinks()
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
                    engine.VerifyTree(engine.ReadyApp, release, true);
                    Assert(Install(engine, "apply") == 0 && engine.Installed().Manifest.Build == 2, "Recovered prepared update could not be retried.");
                    Assert(!File.Exists(Path.Combine(engine.App, "plugins/stale.dat")) &&
                        File.ReadAllText(Path.Combine(engine.App, "plugins/custom.dat")) == "preserve-plugin", "Retry trusted stale staging instead of current preserved files.");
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
            Console.WriteLine("PASS: legacy-only recovery compatibility at old directory-switch states, actual installer junction rejection without changing target");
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
                SignedLauncherRefresh();
                LauncherAfterSingleUpdate();
                EndToEnd();
                InstallRejectionsAndRepair();
                DifferentialDownloadsAndProgress();
                StagingAccessFailures();
                Downloads();
                AuthenticatedDownloads();
                PreviousCleanupAndCommitRecovery();
                ReplacementRecovery();
                LegacyRecoveryAndLinks();
            }
            Assert(File.ReadAllText(Path.Combine(testRoot, "external-data/credentials.dat")) == "external-login-data", "External Agent data changed.");
            Console.WriteLine("All " + checks + " Windows update checks passed. No user application, game, or desktop was touched.");
            return 0;
        }
        catch (Exception exception) { Console.Error.WriteLine(exception); return 1; }
    }
}
