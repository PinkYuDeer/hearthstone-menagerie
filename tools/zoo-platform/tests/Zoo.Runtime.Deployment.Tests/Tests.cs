using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Zoo.Update;

internal static class RuntimeDeploymentTests
{
    private static string scratch;
    private static int passed;

    private static void Assert(bool value, string message)
    {
        if (!value) throw new Exception(message);
    }

    private static void Reject(Action action)
    {
        try { action(); }
        catch (InvalidDataException) { return; }
        throw new Exception("Expected invalid runtime deployment to be rejected.");
    }

    private static void Run(string name, Action test)
    {
        test(); passed++; Console.WriteLine("PASS " + name);
    }

    private static string Case()
    {
        string path = Path.Combine(scratch, Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(path); return path;
    }

    private static void Write(string root, string relative, byte[] bytes)
    {
        string path = Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(path)); File.WriteAllBytes(path, bytes);
    }

    private static byte[] Image(ushort architecture)
    {
        byte[] bytes = new byte[80];
        using (BinaryWriter writer = new BinaryWriter(new MemoryStream(bytes)))
        {
            writer.Write((ushort)0x5a4d); writer.BaseStream.Position = 60; writer.Write(64);
            writer.Write((uint)0x00004550); writer.Write(architecture);
        }
        return bytes;
    }

    private static void Runtime(string root, string version, ushort architecture)
    {
        byte[] image = Image(architecture);
        Write(root, "dotnet.exe", image);
        Write(root, "host/fxr/" + version + "/hostfxr.dll", image);
        string framework = "shared/Microsoft.NETCore.App/" + version + "/";
        Write(root, framework + "coreclr.dll", image);
        Write(root, framework + "hostpolicy.dll", image);
        Write(root, framework + "System.Private.CoreLib.dll", Encoding.UTF8.GetBytes("fixture core library"));
        Write(root, framework + "Microsoft.NETCore.App.deps.json", Encoding.UTF8.GetBytes("{}"));
        Write(root, framework + "Microsoft.NETCore.App.runtimeconfig.json", Encoding.UTF8.GetBytes("{}"));
    }

    private static void Configs(string app, string minimum)
    {
        byte[] json = Encoding.UTF8.GetBytes("{\"runtimeOptions\":{\"tfm\":\"net10.0\",\"rollForward\":\"LatestPatch\",\"framework\":{\"name\":\"Microsoft.NETCore.App\",\"version\":\"" + minimum + "\"}}}");
        Write(app, "Zoo.Desktop.runtimeconfig.json", json);
        Write(app, "Zoo.Agent.runtimeconfig.json", json);
        Write(app, "runtime-layout.json", Encoding.UTF8.GetBytes("{\"minimumVersion\":\"" + minimum + "\",\"bundledVersion\":\"10.0.10\"}"));
    }

    private static VerifiedRelease Release(string app)
    {
        List<UpdateFile> files = new List<UpdateFile>();
        foreach (string path in Directory.GetFiles(app, "*", SearchOption.AllDirectories))
        {
            byte[] bytes = File.ReadAllBytes(path);
            using (SHA256 sha = SHA256.Create()) files.Add(new UpdateFile {
                Path = path.Substring(app.Length + 1).Replace('\\', '/'), Bytes = bytes.Length, Sha256 = UpdateSecurity.Hex(sha.ComputeHash(bytes)) });
        }
        return new VerifiedRelease(new UpdateManifest { Runtime = new UpdateRuntime { MinimumVersion = "10.0.0", BundledVersion = "10.0.10" }, Files = files.ToArray() }, new byte[0]);
    }

    private static VerifiedRelease Fixture(out string app, out string global)
    {
        string root = Case(); app = Path.Combine(root, "app"); global = Path.Combine(root, "global");
        Configs(app, "10.0.0"); Runtime(Path.Combine(app, ".runtime"), "10.0.10", 0x8664); Runtime(global, "10.0.9", 0x8664);
        return Release(app);
    }

    private static string Snapshot(string path)
    {
        return String.Join("\n", Directory.GetFiles(path, "*", SearchOption.AllDirectories).OrderBy(file => file).Select(file => file + ":" + Convert.ToBase64String(File.ReadAllBytes(file))));
    }

    private static int Main(string[] args)
    {
        try
        {
            scratch = Path.GetFullPath(args[0]); Directory.CreateDirectory(scratch);
            Run("optional prefix excludes IdentityBridge and lookalikes", delegate {
                Assert(RuntimeDeployment.IsRuntimeFile(new UpdateFile { Path = ".runtime/coreclr.dll" }), "Runtime prefix not recognized.");
                foreach (string path in new[] { "IdentityBridge/vcruntime140.dll", "vcruntime140.dll", ".runtime-other/file", "nested/.runtime/file" })
                    Assert(!RuntimeDeployment.IsRuntimeFile(new UpdateFile { Path = path }), "Unowned file considered optional: " + path);
            });
            Run("metadata validates stable compatible .NET 10 versions", delegate {
                string app, global; VerifiedRelease release = Fixture(out app, out global); RuntimeDeployment.Validate(release.Manifest);
                foreach (string version in new[] { "10.0.0-preview.1", "11.0.0", "10.1.0", "10.0", "10.0.01" })
                { release.Manifest.Runtime.MinimumVersion = version; Reject(delegate { RuntimeDeployment.Validate(release.Manifest); }); }
                release.Manifest.Runtime.MinimumVersion = "10.0.11"; Reject(delegate { RuntimeDeployment.Validate(release.Manifest); });
            });
            Run("optional runtime needs metadata and complete signed inventory", delegate {
                string app, global; VerifiedRelease release = Fixture(out app, out global);
                UpdateRuntime runtime = release.Manifest.Runtime; release.Manifest.Runtime = null; Reject(delegate { RuntimeDeployment.Validate(release.Manifest); });
                release.Manifest.Runtime = runtime;
                release.Manifest.Files = release.Manifest.Files.Where(file => file.Path != ".runtime/dotnet.exe").ToArray();
                Reject(delegate { RuntimeDeployment.Validate(release.Manifest); });
            });
            Run("legacy releases retain mandatory runtime semantics", delegate {
                UpdateManifest manifest = new UpdateManifest { Files = new UpdateFile[0] };
                RuntimeDeployment.Validate(manifest); Assert(!RuntimeDeployment.UseGlobal(manifest, Case()), "Legacy release changed semantics.");
            });
            Run("runtime declaration must match both signed configs and layout", delegate {
                string app, global; VerifiedRelease release = Fixture(out app, out global); RuntimeDeployment.ValidateApp(app, release);
                Configs(app, "10.0.1"); release = Release(app);
                Reject(delegate { RuntimeDeployment.ValidateApp(app, release); });
                Configs(app, "10.0.0"); release = Release(app);
                Write(app, "runtime-layout.json", Encoding.UTF8.GetBytes("{\"minimumVersion\":\"10.0.0\",\"bundledVersion\":\"10.0.9\"}"));
                release = Release(app); Reject(delegate { RuntimeDeployment.ValidateApp(app, release); });
            });
            Run("tampered config blocks cleanup without deleting files", delegate {
                string app, global; VerifiedRelease release = Fixture(out app, out global); Configs(app, "10.0.1"); string before = Snapshot(app);
                Reject(delegate { RuntimeDeployment.CleanupBundled(app, release, global); }); Assert(before == Snapshot(app), "Rejected cleanup changed files.");
            });
            Run("compatible global removes signed cohort and preserves VC++ bridge", delegate {
                string app, global; VerifiedRelease release = Fixture(out app, out global);
                Write(app, "IdentityBridge/vcruntime140.dll", Encoding.UTF8.GetBytes("VC++ dependency"));
                Write(app, "IdentityBridge/msvcp140.dll", Encoding.UTF8.GetBytes("VC++ C++ dependency"));
                Assert(RuntimeDeployment.UseGlobal(release.Manifest, global), "Compatible x64 global runtime not detected.");
                Assert(RuntimeDeployment.CleanupBundled(app, release, global), "Runtime not cleaned.");
                Assert(!Directory.Exists(Path.Combine(app, ".runtime")), "Runtime subtree remains.");
                Assert(File.ReadAllText(Path.Combine(app, "IdentityBridge/vcruntime140.dll")) == "VC++ dependency", "VC++ dependency changed.");
                Assert(File.Exists(Path.Combine(app, "IdentityBridge/msvcp140.dll")), "VC++ dependency removed.");
                Assert(!RuntimeDeployment.CleanupBundled(app, release, global), "Second cleanup was not idempotent.");
            });
            Run("missing or x86 global keeps the bundled runtime", delegate {
                string app, global; VerifiedRelease release = Fixture(out app, out global); string before = Snapshot(app);
                Assert(!RuntimeDeployment.CleanupBundled(app, release, Case()), "Missing global permitted cleanup.");
                Runtime(global, "10.0.9", 0x014c);
                Assert(!RuntimeDeployment.CleanupBundled(app, release, global), "x86 global permitted cleanup.");
                Assert(before == Snapshot(app), "Unavailable global changed the app.");
            });
            Run("unknown files and empty directories block the entire cleanup", delegate {
                string app, global; VerifiedRelease release = Fixture(out app, out global);
                Write(app, ".runtime/user.txt", Encoding.UTF8.GetBytes("keep")); string before = Snapshot(app);
                Reject(delegate { RuntimeDeployment.CleanupBundled(app, release, global); }); Assert(before == Snapshot(app), "Unknown file caused partial deletion.");
                File.Delete(Path.Combine(app, ".runtime/user.txt")); Directory.CreateDirectory(Path.Combine(app, ".runtime/user-folder")); before = Snapshot(app);
                Reject(delegate { RuntimeDeployment.CleanupBundled(app, release, global); }); Assert(before == Snapshot(app), "Unknown directory caused partial deletion.");
            });
            Run("changed signed runtime file blocks the entire cleanup", delegate {
                string app, global; VerifiedRelease release = Fixture(out app, out global);
                Write(app, ".runtime/dotnet.exe", Encoding.UTF8.GetBytes("changed")); string before = Snapshot(app);
                Reject(delegate { RuntimeDeployment.CleanupBundled(app, release, global); }); Assert(before == Snapshot(app), "Changed file caused partial deletion.");
            });
            Run("junction cannot escape the signed runtime subtree", delegate {
                string app, global; VerifiedRelease release = Fixture(out app, out global); string outside = Case();
                Write(outside, "keep.txt", Encoding.UTF8.GetBytes("outside")); string link = Path.Combine(app, ".runtime/escape");
                ProcessStartInfo start = new ProcessStartInfo("cmd.exe", "/c mklink /J \"" + link + "\" \"" + outside + "\"") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
                using (Process process = Process.Start(start)) Assert(process.WaitForExit(10000) && process.ExitCode == 0, "Cannot create junction test fixture.");
                try { Reject(delegate { RuntimeDeployment.CleanupBundled(app, release, global); }); Assert(File.ReadAllText(Path.Combine(outside, "keep.txt")) == "outside", "Junction target changed."); }
                finally { Directory.Delete(link); }
            });
            Run("require runtime accepts private layout without global", delegate {
                string app, global; Fixture(out app, out global); RuntimeDeployment.RequireAvailable(app, Case());
                Directory.Move(Path.Combine(app, ".runtime"), Path.Combine(Path.GetDirectoryName(app), "held"));
                bool rejected = false;
                try { RuntimeDeployment.RequireAvailable(app, Case()); } catch (RuntimeMissingException) { rejected = true; }
                Assert(rejected, "Missing private and global runtimes accepted."); RuntimeDeployment.RequireAvailable(app, global);
            });
            Run("broken private runtime cannot be hidden by working global", delegate {
                string app, global; Fixture(out app, out global); Write(Path.Combine(app, ".runtime"), "dotnet.exe", Image(0x014c));
                bool rejected = false;
                try { RuntimeDeployment.RequireAvailable(app, global); } catch (RuntimeMissingException) { rejected = true; }
                Assert(rejected, "AppRelative selection was incorrectly ignored.");
            });
            Console.WriteLine(passed + " runtime deployment checks passed."); return 0;
        }
        catch (Exception error) { Console.Error.WriteLine(error); return 1; }
    }
}
