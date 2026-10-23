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

        [STAThread]
        private static int Main(string[] arguments)
        {
            string[] values = { "", "plain", "有 空格", "\t", "a\"b", "\\", "C:\\目录 with space\\", "\\\\server\\share\\", "slashes\\\\\"quoted\"\\", "https://example.test/path?a=1&b=two words" };
            ProcessStartInfo start = Program.CreateStartInfo(@"C:\应用目录", values);
            Require(start.FileName == @"C:\应用目录\app\Zoo.Desktop.exe", "The launcher must target app/Zoo.Desktop.exe.");
            Require(start.WorkingDirectory == @"C:\应用目录\app", "The app directory must be the working directory.");
            Require(!start.UseShellExecute, "The Desktop must inherit the elevated token directly.");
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
            RuntimeChecks();
            Console.WriteLine("Launcher checks passed: app path, inherited elevation, argument round trip, embedded administrator manifest and logo.");
            return 0;
        }
        private static void ImageFile(string path, ushort machine)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            using (var stream = File.Create(path))
            using (var writer = new BinaryWriter(stream))
            {
                writer.Write((ushort)0x5a4d); stream.Position = 60; writer.Write(64);
                writer.Write(0x00004550); writer.Write(machine);
            }
        }
        private static void RuntimeChecks()
        {
            string root = Path.Combine(Path.GetTempPath(), "zoo-runtime-tests-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            try
            {
                var required = new Version(10, 0, 7);
                Require(!RuntimePrerequisite.IsAvailable(root, required), "Missing runtime must not pass detection.");
                ImageFile(Path.Combine(root, "dotnet.exe"), 0x8664);
                ImageFile(Path.Combine(root, "host/fxr/10.0.10/hostfxr.dll"), 0x8664);
                foreach (string version in new[] { "9.0.10", "10.0.6", "11.0.0", "10.0.20-preview.1", "10.0.10" })
                {
                    string runtime = Path.Combine(root, "shared/Microsoft.NETCore.App", version);
                    ImageFile(Path.Combine(runtime, "coreclr.dll"), (ushort)(version == "10.0.10" ? 0x014c : 0x8664));
                    ImageFile(Path.Combine(runtime, "hostpolicy.dll"), 0x8664);
                    File.WriteAllText(Path.Combine(runtime, "System.Private.CoreLib.dll"), "fixture");
                }
                Require(!RuntimePrerequisite.IsAvailable(root, required), "Wrong major, old patch, preview and x86 runtime must all fail.");
                ImageFile(Path.Combine(root, "shared/Microsoft.NETCore.App/10.0.10/coreclr.dll"), 0x8664);
                Require(RuntimePrerequisite.IsAvailable(root, required), "Compatible x64 patch must pass.");
                ImageFile(Path.Combine(root, "dotnet.exe"), 0x014c);
                Require(!RuntimePrerequisite.IsAvailable(root, required), "x86 host must fail even with x64 runtime files.");
                string app = Path.Combine(root, "app"); Directory.CreateDirectory(app);
                File.WriteAllText(Path.Combine(app, "Zoo.Desktop.runtimeconfig.json"), "{\"runtimeOptions\":{\"framework\":{\"name\":\"Microsoft.NETCore.App\",\"version\":\"10.0.7\"},\"rollForward\":\"LatestPatch\"}}");
                File.WriteAllText(Path.Combine(app, "Zoo.Agent.runtimeconfig.json"), "{\"runtimeOptions\":{\"framework\":{\"name\":\"Microsoft.NETCore.App\",\"version\":\"10.0.9\"},\"rollForward\":\"LatestPatch\"}}");
                Require(RuntimePrerequisite.RequiredVersion(app) == new Version(10, 0, 9), "Both Desktop and Agent requirements must be considered.");
                File.Delete(Path.Combine(app, "Zoo.Agent.runtimeconfig.json"));
                File.WriteAllText(Path.Combine(app, "Zoo.Desktop.runtimeconfig.json"), "{\"runtimeOptions\":{\"includedFrameworks\":[{\"name\":\"Microsoft.NETCore.App\",\"version\":\"10.0.10\"}]}}");
                Require(RuntimePrerequisite.RequiredVersion(app) == null, "Legacy bundled runtime must not require shared installation.");

                bool available = false; int downloads = 0;
                using (var dialog = RuntimeSetupDialog.Create(delegate { return available; }, delegate { downloads++; }))
                {
                    System.Windows.Forms.Button retry = null, download = null, close = null;
                    foreach (System.Windows.Forms.Control control in dialog.Controls)
                    {
                        if (control.Text == "重新检测") retry = control as System.Windows.Forms.Button;
                        if (control.Text == "前往微软下载 ↗") download = control as System.Windows.Forms.Button;
                        if (control.Text == "退出") close = control as System.Windows.Forms.Button;
                    }
                    Require(retry != null && download != null && close != null, "Setup must offer download, retry and exit.");
                    // Invoke handlers without displaying a user window or opening a browser.
                    var click = typeof(System.Windows.Forms.Control).GetMethod("OnClick", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
                    click.Invoke(download, new object[] { EventArgs.Empty });
                    Require(downloads == 1, "Download must happen only after an explicit click.");
                    click.Invoke(retry, new object[] { EventArgs.Empty });
                    Require(dialog.DialogResult != System.Windows.Forms.DialogResult.OK, "Missing runtime cannot continue.");
                    available = true; click.Invoke(retry, new object[] { EventArgs.Empty });
                    Require(dialog.DialogResult == System.Windows.Forms.DialogResult.OK, "Installing runtime must allow retry to continue.");
                }
                Console.WriteLine("Runtime checks passed: absent/version/patch/preview/x86, both apps, bundled compatibility, download/retry gating.");
            }
            finally { Directory.Delete(root, true); }
        }
    }
}
