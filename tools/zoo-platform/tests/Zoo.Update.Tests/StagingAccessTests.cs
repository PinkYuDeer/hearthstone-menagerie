using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading;
using Zoo.Update;

internal static partial class Tests
{
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr LoadLibraryEx(string file, IntPtr reserved, uint flags);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool FreeLibrary(IntPtr module);

    private static void MappedDuplicateReadyContent()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            UpdateEngine engine = Installation("ready-mapped-duplicate-dll", server);
            // The compiled PE fixture can be image-mapped without requiring a
            // machine-wide VC runtime installation or executing its entry point.
            byte[] runtime = good;
            var files = new Dictionary<string, byte[]> {
                { "Zoo.Desktop.exe", good }, { "common/msvcp140.dll", runtime }, { "IdentityBridge/msvcp140.dll", runtime } };
            VerifiedRelease release = Publish(server, files, 2);
            foreach (var file in files)
            {
                string path = Path.Combine(engine.ReadyApp, file.Key.Replace('/', Path.DirectorySeparatorChar));
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                File.WriteAllBytes(path, file.Value);
            }
            File.WriteAllBytes(Path.Combine(engine.Ready, "update.json"), release.EnvelopeBytes);
            string target = Path.Combine(engine.ReadyApp, "IdentityBridge/msvcp140.dll");
            string original = TreeFingerprint(engine.App);
            // A mapped image remains readable/hashable but Windows denies its
            // deletion with error 5. The second identical content path must be
            // retained rather than overwritten from the first cached path.
            IntPtr mapped = LoadLibraryEx(target, IntPtr.Zero, 1);
            Assert(mapped != IntPtr.Zero, "The isolated ready DLL could not be mapped: " + Marshal.GetLastWin32Error());
            try
            {
                Assert(engine.Check(CancellationToken.None).DownloadBytes == 0,
                    "A mapped, verified ready DLL was counted as missing content.");
                engine.Prepare(release, null, CancellationToken.None);
                Assert(engine.Prepared().Manifest.Build == 2 && server.BlobBytesSent() == 0 && TreeFingerprint(engine.App) == original,
                    "A mapped matching duplicate DLL was rewritten, redownloaded, or changed the active application.");
            }
            finally { FreeLibrary(mapped); }
        }
    }
    private static void AssertAccessRefusal(IOException error, Stopwatch elapsed)
    {
        Assert(error != null && error.InnerException != null &&
            (error.InnerException.HResult & 0xffff) == (error.HResult & 0xffff),
            "Persistent staging access refusal lost its original exception/Windows code.");
        int code = error.InnerException.HResult & 0xffff;
        Assert(code == 5 || code == 32 || code == 33, "Unexpected persistent staging error.");
        Assert(error.Message.Contains("关闭") && error.Message.Contains("权限") && error.Message.Contains("重试"),
            "Staging access refusal omitted actionable retry guidance.");
        Assert(error.Message.Contains("Windows 错误代码：" + code), "The user-visible error omitted the original Windows access code.");
        Assert(elapsed.ElapsedMilliseconds >= 2500 && elapsed.ElapsedMilliseconds < 6500,
            "Persistent staging access retry was unbounded or did not wait for temporary locks.");
    }
    private static string DamageReusedReady(UpdateEngine engine, VerifiedRelease release)
    {
        PutReady(engine, release);
        string target = Path.Combine(engine.ReadyApp, "shared.dat");
        File.WriteAllText(target, "damaged ready reuse destination");
        return target;
    }
    private static void AssertCachedFilesRetained(UpdateEngine engine, string original, VerifiedRelease release)
    {
        Assert(TreeFingerprint(engine.App) == original, "Staging refusal/cancellation changed the active application.");
        Assert(Hash(File.ReadAllBytes(Path.Combine(engine.ReadyApp, "Zoo.Desktop.exe"))) == Hash(good) &&
            File.ReadAllText(Path.Combine(engine.ReadyApp, "new.dat")) == "new-content",
            "Staging refusal/cancellation discarded previously verified cache files.");
        Assert(UpdateSecurity.VerifyEnvelope(File.ReadAllBytes(Path.Combine(engine.Ready, "pending.json")), key).Manifest.ReleaseId == release.Manifest.ReleaseId &&
            !File.Exists(Path.Combine(engine.Ready, "update.json")), "Failed staging lost its retry marker or was falsely marked ready.");
    }
    private static void ReadOnlyStaging()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            UpdateEngine engine = Installation("ready-readonly", server);
            VerifiedRelease release = Publish(server, good, 2);
            PutReady(engine, release);
            string damaged = Path.Combine(engine.ReadyApp, "new.dat");
            string installedSource = Path.Combine(engine.App, "shared.dat");
            File.SetAttributes(installedSource, File.GetAttributes(installedSource) | FileAttributes.ReadOnly);
            string original = TreeFingerprint(engine.App);
            File.WriteAllText(damaged, "corrupt cache");
            File.SetAttributes(damaged, File.GetAttributes(damaged) | FileAttributes.ReadOnly);
            string retained = Path.Combine(engine.ReadyApp, "Zoo.Desktop.exe");
            File.SetAttributes(retained, File.GetAttributes(retained) | FileAttributes.ReadOnly);
            string pending = Path.Combine(engine.Ready, "pending.json");
            File.WriteAllBytes(pending, release.EnvelopeBytes);
            File.SetAttributes(pending, File.GetAttributes(pending) | FileAttributes.ReadOnly);
            File.SetAttributes(Path.Combine(engine.Ready, "update.json"), FileAttributes.ReadOnly);
            Assert(engine.Check(CancellationToken.None).DownloadBytes == Bytes("new-content").Length,
                "Read-only corrupt cache was counted as verified content.");
            engine.Prepare(release, null, CancellationToken.None);
            engine.VerifyTree(engine.ReadyApp, release, false);
            Assert(server.Count(BlobPath(Bytes("new-content"))) == 1 && server.Count(BlobPath(good)) == 0,
                "Read-only damaged staging repair redownloaded verified content or duplicated network bytes.");
            Assert(TreeFingerprint(engine.App) == original && (File.GetAttributes(installedSource) & FileAttributes.ReadOnly) != 0,
                "Staging cleanup changed read-only installed content.");
            Assert((File.GetAttributes(retained) & FileAttributes.ReadOnly) == 0,
                "Preparation would carry a read-only ready executable into the installed app.");

            // A different signed release must discard stale nested staging,
            // including read-only files/directories, without touching app/.
            string staleDirectory = Path.Combine(engine.ReadyApp, "stale/nested");
            Directory.CreateDirectory(staleDirectory);
            string stale = Path.Combine(staleDirectory, "msvcp140.dll");
            File.WriteAllText(stale, "stale fixture");
            File.SetAttributes(stale, FileAttributes.ReadOnly);
            File.SetAttributes(staleDirectory, File.GetAttributes(staleDirectory) | FileAttributes.ReadOnly);
            VerifiedRelease next = Publish(server, good, 3);
            engine.Prepare(next, null, CancellationToken.None);
            Assert(!Directory.Exists(Path.Combine(engine.ReadyApp, "stale")) && engine.Prepared().Manifest.Build == 3,
                "Read-only obsolete staging could not be rebuilt for the next signed release.");
            Assert(TreeFingerprint(engine.App) == original && (File.GetAttributes(installedSource) & FileAttributes.ReadOnly) != 0,
                "Rebuilding obsolete staging changed the installed source.");
        }
    }
    private static void ReadOnlyReadyAcrossTwoInstalls()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            UpdateEngine engine = Installation("ready-readonly-two-installs", server);
            VerifiedRelease release = Publish(server, good, 2);
            PutReady(engine, release);
            foreach (UpdateFile file in release.Manifest.Files)
            {
                string path = Path.Combine(engine.ReadyApp, file.Path);
                File.SetAttributes(path, File.GetAttributes(path) | FileAttributes.ReadOnly | FileAttributes.Archive);
            }
            engine.Prepare(release, null, CancellationToken.None);
            foreach (UpdateFile file in release.Manifest.Files)
            {
                FileAttributes attributes = File.GetAttributes(Path.Combine(engine.ReadyApp, file.Path));
                Assert((attributes & FileAttributes.ReadOnly) == 0 && (attributes & FileAttributes.Archive) != 0,
                    "Ready handoff retained ReadOnly or changed an unrelated attribute.");
            }
            Assert(Install(engine, "apply") == 0 && engine.Installed().Manifest.Build == 2,
                "The real installer could not apply the prepared read-only-cache release.");
            Assert((File.GetAttributes(Path.Combine(engine.App, "Zoo.Desktop.exe")) & FileAttributes.ReadOnly) == 0,
                "Installed executable retained the stale ready ReadOnly bit.");
            FinishFixture(engine);

            byte[] changed = Bytes("changed-third-update");
            VerifiedRelease next = Publish(server, new Dictionary<string, byte[]> {
                { "Zoo.Desktop.exe", good }, { "shared.dat", Bytes("unchanged") }, { "new.dat", changed } }, 3);
            engine.Prepare(next, null, CancellationToken.None);
            Assert(Install(engine, "apply") == 0 && engine.Installed().Manifest.Build == 3 &&
                File.ReadAllText(Path.Combine(engine.App, "new.dat")) == "changed-third-update",
                "The next real update could not unlock/delete the app installed from a previously read-only ready cache.");
            Assert(!Directory.Exists(engine.Previous) && !Directory.Exists(engine.Ready) && server.BlobBytesSent() == changed.Length,
                "Two read-only-cache update cycles retained a backup/staging tree or redownloaded verified content.");
            FinishFixture(engine);
        }
    }
    private static void TransientStagingLocks()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            UpdateEngine engine = Installation("check-ready-lock", server);
            VerifiedRelease release = Publish(server, good, 2);
            PutReady(engine, release);
            FileStream held = new FileStream(Path.Combine(engine.ReadyApp, "new.dat"), FileMode.Open, FileAccess.Read, FileShare.None);
            Thread unlock = new Thread(delegate() { Thread.Sleep(350); held.Dispose(); });
            unlock.Start();
            Stopwatch elapsed = Stopwatch.StartNew();
            try
            {
                Assert(engine.Check(CancellationToken.None).DownloadBytes == 0 && elapsed.ElapsedMilliseconds >= 200,
                    "Check did not wait for the exclusively locked verified ready cache.");
            }
            finally { unlock.Join(); held.Dispose(); }
            Assert(server.BlobBytesSent() == 0, "Checking a locked ready cache downloaded blobs.");

            UpdateEngine preparing = Installation("prepare-ready-lock", server);
            string target = DamageReusedReady(preparing, release);
            VerifiedRelease candidate = preparing.Check(CancellationToken.None);
            string original = TreeFingerprint(preparing.App);
            held = new FileStream(target, FileMode.Open, FileAccess.Read, FileShare.Read);
            unlock = new Thread(delegate() { Thread.Sleep(350); held.Dispose(); });
            unlock.Start();
            elapsed.Restart();
            long lastPrepared = 0, lastDownloaded = 0;
            try
            {
                preparing.Prepare(candidate, delegate(DownloadProgress progress)
                {
                    Assert(progress.PreparedBytes >= lastPrepared && progress.CompletedBytes >= lastDownloaded,
                        "A staging access retry moved progress backwards.");
                    lastPrepared = progress.PreparedBytes; lastDownloaded = progress.CompletedBytes;
                }, CancellationToken.None);
                Assert(elapsed.ElapsedMilliseconds >= 200, "Prepare did not wait for the locked local reuse destination.");
            }
            finally { unlock.Join(); held.Dispose(); }
            Assert(preparing.Prepared().Manifest.Build == 2 && server.BlobBytesSent() == 0 && TreeFingerprint(preparing.App) == original,
                "Transient target lock did not recover with unchanged active app and zero duplicate downloads.");
        }
    }
    private static void PersistentAndCancelledStagingLocks()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            VerifiedRelease release = Publish(server, good, 2);
            UpdateEngine engine = Installation("prepare-ready-persistent-lock", server);
            string target = DamageReusedReady(engine, release);
            VerifiedRelease candidate = engine.Check(CancellationToken.None);
            string original = TreeFingerprint(engine.App);
            Stopwatch elapsed = Stopwatch.StartNew();
            IOException refusal = null;
            using (FileStream held = new FileStream(target, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                try { engine.Prepare(candidate, null, CancellationToken.None); }
                catch (IOException error) { refusal = error; }
            }
            AssertAccessRefusal(refusal, elapsed);
            AssertCachedFilesRetained(engine, original, release);
            engine.Prepare(candidate, null, CancellationToken.None);
            Assert(engine.Prepared().Manifest.Build == 2 && server.BlobBytesSent() == 0,
                "Persistent target lock could not be retried from verified local cache after release.");

            UpdateEngine cancelled = Installation("prepare-ready-cancelled-lock", server);
            target = DamageReusedReady(cancelled, release);
            candidate = cancelled.Check(CancellationToken.None);
            original = TreeFingerprint(cancelled.App);
            bool cancellation = false;
            using (FileStream held = new FileStream(target, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (CancellationTokenSource cancel = new CancellationTokenSource())
            using (Timer timer = new Timer(delegate { cancel.Cancel(); }, null, 250, Timeout.Infinite))
            {
                elapsed.Restart();
                try { cancelled.Prepare(candidate, null, cancel.Token); }
                catch (OperationCanceledException) { cancellation = true; }
                Assert(cancellation && elapsed.ElapsedMilliseconds < 1500, "Cancelling an access retry was hidden or delayed by cleanup.");
            }
            AssertCachedFilesRetained(cancelled, original, release);
            cancelled.Prepare(candidate, null, CancellationToken.None);
            Assert(cancelled.Prepared().Manifest.Build == 2 && server.BlobBytesSent() == 0,
                "Cancelled target-lock retry lost usable cache or could not be retried.");
        }
    }
    private static void PersistentStagingAcl()
    {
        using (LoopbackServer server = new LoopbackServer())
        {
            UpdateEngine engine = Installation("prepare-ready-acl", server);
            VerifiedRelease release = Publish(server, good, 2);
            string target = DamageReusedReady(engine, release);
            VerifiedRelease candidate = engine.Check(CancellationToken.None);
            string original = TreeFingerprint(engine.App);
            string originalFile = File.GetAccessControl(target).GetSecurityDescriptorSddlForm(AccessControlSections.Access);
            string originalDirectory = Directory.GetAccessControl(engine.ReadyApp).GetSecurityDescriptorSddlForm(AccessControlSections.Access);
            SecurityIdentifier identity = WindowsIdentity.GetCurrent().User;
            try
            {
                FileSecurity deniedFile = File.GetAccessControl(target);
                deniedFile.AddAccessRule(new FileSystemAccessRule(identity,
                    FileSystemRights.Delete | FileSystemRights.WriteAttributes | FileSystemRights.WriteData, AccessControlType.Deny));
                File.SetAccessControl(target, deniedFile);
                DirectorySecurity deniedDirectory = Directory.GetAccessControl(engine.ReadyApp);
                deniedDirectory.AddAccessRule(new FileSystemAccessRule(identity, FileSystemRights.DeleteSubdirectoriesAndFiles,
                    InheritanceFlags.None, PropagationFlags.None, AccessControlType.Deny));
                Directory.SetAccessControl(engine.ReadyApp, deniedDirectory);
                bool fixtureDenied = false;
                try { File.Delete(target); } catch (UnauthorizedAccessException) { fixtureDenied = true; }
                Assert(fixtureDenied && File.Exists(target), "Isolated ACL fixture did not really deny deletion.");
                string fileAcl = File.GetAccessControl(target).GetSecurityDescriptorSddlForm(AccessControlSections.Access);
                string directoryAcl = Directory.GetAccessControl(engine.ReadyApp).GetSecurityDescriptorSddlForm(AccessControlSections.Access);
                Stopwatch elapsed = Stopwatch.StartNew();
                IOException refusal = null;
                try { engine.Prepare(candidate, null, CancellationToken.None); }
                catch (IOException error) { refusal = error; }
                AssertAccessRefusal(refusal, elapsed);
                Assert((refusal.InnerException.HResult & 0xffff) == 5, "Persistent ACL failure lost Windows access-denied diagnosis.");
                Assert(File.GetAccessControl(target).GetSecurityDescriptorSddlForm(AccessControlSections.Access) == fileAcl &&
                    Directory.GetAccessControl(engine.ReadyApp).GetSecurityDescriptorSddlForm(AccessControlSections.Access) == directoryAcl,
                    "Updater changed a persistent ACL instead of preserving it.");
                AssertCachedFilesRetained(engine, original, release);
            }
            finally
            {
                // Persist only explicitly restored access sections. A captured
                // unmodified FileSecurity object has no changes to persist.
                DirectorySecurity restoredDirectory = new DirectorySecurity();
                restoredDirectory.SetSecurityDescriptorSddlForm(originalDirectory, AccessControlSections.Access);
                Directory.SetAccessControl(engine.ReadyApp, restoredDirectory);
                FileSecurity restoredFile = new FileSecurity();
                restoredFile.SetSecurityDescriptorSddlForm(originalFile, AccessControlSections.Access);
                File.SetAccessControl(target, restoredFile);
            }
            engine.Prepare(candidate, null, CancellationToken.None);
            Assert(engine.Prepared().Manifest.Build == 2 && server.BlobBytesSent() == 0,
                "Staging could not be retried after the isolated ACL fixture was restored.");
        }
    }
    private static void StagingAccessFailures()
    {
        MappedDuplicateReadyContent();
        ReadOnlyStaging();
        ReadOnlyReadyAcrossTwoInstalls();
        TransientStagingLocks();
        PersistentAndCancelledStagingLocks();
        PersistentStagingAcl();
        Console.WriteLine("PASS: real read-only ready repair and two consecutive installs, Check/Prepare transient locks, bounded persistent locks/ACL denial, cancellation, cache/installed preservation and retry");
    }
}
