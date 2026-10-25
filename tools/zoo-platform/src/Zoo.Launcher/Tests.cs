using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Zoo.Update;

namespace Zoo.Launcher
{
    internal static class Tests
    {
        [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CommandLineToArgvW(string commandLine, out int count);
        [DllImport("kernel32.dll")]
        private static extern IntPtr LocalFree(IntPtr memory);
        [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
        private static extern int UrlCanonicalize(string input, StringBuilder output, ref int length, int flags);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr LoadLibraryExW(string name, IntPtr reserved, uint flags);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr FindResourceW(IntPtr module, IntPtr name, IntPtr type);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr LoadResource(IntPtr module, IntPtr resource);
        [DllImport("kernel32.dll")]
        private static extern IntPtr LockResource(IntPtr resource);
        [DllImport("kernel32.dll")]
        private static extern uint SizeofResource(IntPtr module, IntPtr resource);
        [DllImport("kernel32.dll")]
        private static extern bool FreeLibrary(IntPtr module);

        private static void Require(bool value, string message)
        {
            if (!value) throw new Exception(message);
        }

        private static int Main(string[] arguments)
        {
            string fixture = Path.Combine(Path.GetTempPath(), "zoo-runtime-check-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(fixture);
            try
            {
                Require(!RuntimePrerequisite.IsAvailable(fixture, new Version(10, 0, 10)), "An empty runtime root must require installation.");
                WriteImage(Path.Combine(fixture, "dotnet.exe"), 0x8664);
                string host = Path.Combine(fixture, "host", "fxr", "10.0.10"); Directory.CreateDirectory(host);
                WriteImage(Path.Combine(host, "hostfxr.dll"), 0x8664);
                string shared = Path.Combine(fixture, "shared", "Microsoft.NETCore.App");
                foreach (string wrong in new[] { "8.0.29", "9.0.5", "11.0.0", "10.0.0-preview.1" })
                {
                    string directory = Path.Combine(shared, wrong); Directory.CreateDirectory(directory);
                    WriteImage(Path.Combine(directory, "coreclr.dll"), 0x8664);
                    File.WriteAllText(Path.Combine(directory, "System.Private.CoreLib.dll"), "fixture");
                }
                Require(!RuntimePrerequisite.IsAvailable(fixture, new Version(10, 0, 10)), "Other major or preview runtimes must not satisfy .NET 10.");
                string current = Path.Combine(shared, "10.0.10"); Directory.CreateDirectory(current);
                WriteImage(Path.Combine(current, "coreclr.dll"), 0x8664);
                Require(!RuntimePrerequisite.IsAvailable(fixture, new Version(10, 0, 10)), "An incomplete runtime must require repair.");
                File.WriteAllText(Path.Combine(current, "System.Private.CoreLib.dll"), "fixture");
                WriteImage(Path.Combine(current, "hostpolicy.dll"), 0x8664);
                File.WriteAllText(Path.Combine(current, "Microsoft.NETCore.App.deps.json"), "{}");
                Require(RuntimePrerequisite.IsAvailable(fixture, new Version(10, 0, 10)), "A stable .NET 10 runtime should satisfy the package.");
                WriteImage(Path.Combine(current, "coreclr.dll"), 0x014c);
                Require(!RuntimePrerequisite.IsAvailable(fixture, new Version(10, 0, 10)), "The x86 runtime must not satisfy the x64 application.");
                WriteImage(Path.Combine(current, "coreclr.dll"), 0x8664);
                File.Delete(Path.Combine(host, "hostfxr.dll"));
                Require(!RuntimePrerequisite.IsAvailable(fixture, new Version(10, 0, 10)), "A missing native framework host must require repair.");
                WriteImage(Path.Combine(host, "hostfxr.dll"), 0x8664);
                string brokenNewer = Path.Combine(shared, "10.0.11"); Directory.CreateDirectory(brokenNewer);
                Require(!RuntimePrerequisite.IsAvailable(fixture, new Version(10, 0, 10)), "A broken highest runtime cannot be hidden by a complete older patch.");
                Directory.Delete(brokenNewer);
                File.Delete(Path.Combine(fixture, "dotnet.exe"));
                Require(!RuntimePrerequisite.IsAvailable(fixture, new Version(10, 0, 10)), "A missing runtime host must require installation.");
                Require(RuntimePrerequisite.DownloadUrl == "https://dotnet.microsoft.com/zh-cn/download/dotnet/10.0", "Runtime download must use the fixed Microsoft .NET 10 download page.");
                string globalRoot = RuntimePrerequisite.GlobalRoot();
                string oldRoot = Environment.GetEnvironmentVariable("DOTNET_ROOT");
                string oldX64Root = Environment.GetEnvironmentVariable("DOTNET_ROOT_X64");
                try
                {
                    Environment.SetEnvironmentVariable("DOTNET_ROOT", Path.Combine(fixture, "missing-custom-root"));
                    Environment.SetEnvironmentVariable("DOTNET_ROOT_X64", Path.Combine(fixture, "missing-custom-x64-root"));
                    Require(RuntimePrerequisite.GlobalRoot() == globalRoot && RuntimePrerequisite.IsAvailable(globalRoot, new Version(10, 0, 0)),
                        "Stale custom runtime roots cannot hide the global x64 installation selected by the apphost.");
                }
                finally
                {
                    Environment.SetEnvironmentVariable("DOTNET_ROOT", oldRoot);
                    Environment.SetEnvironmentVariable("DOTNET_ROOT_X64", oldX64Root);
                }
                Require(RuntimePrerequisite.IsAvailable(globalRoot, new Version(10, 0, 0)), "The build machine's real installed .NET 10 x64 runtime should pass the bootstrap.");
            }
            finally { Directory.Delete(fixture, true); }
            string[] values = { "", "plain", "有 空格", "\t", "a\"b", "\\", "C:\\目录 with space\\", "\\\\server\\share\\", "slashes\\\\\"quoted\"\\", "https://example.test/path?a=1&b=two words" };
            ProcessStartInfo start = Program.CreateStartInfo(@"C:\应用目录", values);
            Require(start.FileName == @"C:\应用目录\app\Zoo.Desktop.exe", "The launcher must target app/Zoo.Desktop.exe.");
            Require(start.WorkingDirectory == @"C:\应用目录\app", "The app directory must be the working directory.");
            Require(!start.UseShellExecute, "The Desktop must inherit the elevated token directly.");
            const string callback = "zoo-companion://authorization?state=541f4949-de75-4071-a72c-02c0170ff10e";
            var canonical = new StringBuilder(1024);
            int canonicalLength = canonical.Capacity;
            Require(UrlCanonicalize(callback, canonical, ref canonicalLength, 0) == 0, "Windows URL canonicalization failed.");
            Require(canonical.ToString() == callback.Replace("authorization?", "authorization/?"), "Windows should add the authority root slash.");
            foreach (string accepted in new[] { callback, canonical.ToString(), new Uri(callback).AbsoluteUri,
                callback.Replace("zoo-companion://authorization", "ZOO-COMPANION://AUTHORIZATION") })
            {
                Require(Program.IsAuthorizationCallback(accepted), "Browser-normalized authorization callback was rejected.");
                ProcessStartInfo activation = Program.CreateStartInfo(@"C:\应用目录", new[] { accepted });
                Require(activation.Arguments == Program.QuoteArgument(accepted), "The normalized callback must remain one unchanged Desktop argument.");
            }
            foreach (string invalid in new[] { callback + "&token=secret", callback + "&state=541f4949-de75-4071-a72c-02c0170ff10e",
                callback + "#fragment", callback + "#", callback + "\n", callback + " ", " " + callback, callback + "\" --server x",
                callback.Replace("authorization?", "other?"), callback.Replace("authorization?", "user@authorization?"),
                callback.Replace("authorization?", "authorization:443?"), callback.Replace("authorization?", "authorization//?"),
                callback.Replace("authorization?", "authorization/elsewhere/../?"), callback.Replace("authorization?", "authorization/%2e%2e/?"),
                callback.Replace("authorization?", "authorization\\?"), callback.Replace("authorization?", "%61uthorization?"),
                callback.Replace("541f4949", "541F4949"), callback.Replace("state=", "state=%"), callback.Replace("state=", "STATE="),
                "https://example.test/?state=x", "zoo-companion://authorization?state=--server", "", null })
                Require(!Program.IsAuthorizationCallback(invalid), "Unexpected callback syntax was accepted.");
            // Exercise the launcher's real Main path with a tiny argument sink.
            // No registry writes, Desktop UI, network or player data are involved.
            var main = typeof(Program).GetMethod("Main", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static);
            Require((int)main.Invoke(null, new object[] { new[] { canonical.ToString() } }) == 0,
                "The launcher must actually dispatch a Windows-normalized authorization callback.");
            string capturedPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app", "activation.args");
            var activationWait = Stopwatch.StartNew();
            while (!File.Exists(capturedPath) && activationWait.ElapsedMilliseconds < 5000) System.Threading.Thread.Sleep(25);
            Require(File.Exists(capturedPath), "The isolated Desktop target was not started.");
            string[] captured = File.ReadAllLines(capturedPath);
            Require(captured.Length == 1 && captured[0] == canonical.ToString(), "The actual launcher changed or split the authorization argument.");
            Require(Program.ProtocolCommand(@"C:\应用 目录") == "\"C:\\应用 目录\\Zoo.exe\" \"%1\"", "Protocol command must quote only the fixed launcher and one URI.");
            int count;
            IntPtr parsed = CommandLineToArgvW("Zoo.Desktop.exe " + start.Arguments, out count);
            Require(parsed != IntPtr.Zero, "Windows argument parsing failed.");
            try
            {
                Require(count == values.Length + 1, "Argument count changed.");
                for (int index = 0; index < values.Length; index++)
                {
                    string actual = Marshal.PtrToStringUni(Marshal.ReadIntPtr(parsed, (index + 1) * IntPtr.Size));
                    Require(actual == values[index], "Forwarded argument changed at index " + index);
                }
            }
            finally { LocalFree(parsed); }

            // Load resources as data, never execute the elevated GUI launcher.
            IntPtr module = LoadLibraryExW(Path.GetFullPath(arguments[0]), IntPtr.Zero, 2);
            Require(module != IntPtr.Zero, "Cannot inspect the compiled launcher resources.");
            try
            {
                IntPtr manifest = FindResourceW(module, new IntPtr(1), new IntPtr(24));
                Require(manifest != IntPtr.Zero, "The launcher has no embedded manifest.");
                IntPtr resource = LockResource(LoadResource(module, manifest));
                byte[] bytes = new byte[SizeofResource(module, manifest)];
                Marshal.Copy(resource, bytes, 0, bytes.Length);
                string xml = Encoding.UTF8.GetString(bytes);
                Require(xml.Contains("level=\"requireAdministrator\""), "The launcher must request administrator privileges.");
                Require(FindResourceW(module, new IntPtr(32512), new IntPtr(14)) != IntPtr.Zero ||
                    FindResourceW(module, new IntPtr(1), new IntPtr(14)) != IntPtr.Zero, "The launcher must embed the Zoo icon.");
            }
            finally { FreeLibrary(module); }
            Console.WriteLine("Launcher checks passed: runtime prerequisite/missing/corrupt/version detection, Microsoft download, app path, inherited elevation, argument round trip, embedded administrator manifest and logo.");
            return 0;
        }

        private static void WriteImage(string path, ushort machine)
        {
            byte[] bytes = new byte[80];
            using (var buffer = new MemoryStream(bytes))
            using (var writer = new BinaryWriter(buffer))
            {
                writer.Write((ushort)0x5a4d); buffer.Position = 60; writer.Write(64);
                buffer.Position = 64; writer.Write(0x00004550); writer.Write(machine);
            }
            File.WriteAllBytes(path, bytes);
        }
    }
}
