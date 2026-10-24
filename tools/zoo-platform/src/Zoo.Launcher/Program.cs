using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;
using Zoo.Update;

namespace Zoo.Launcher
{
    internal static class Program
    {
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int MessageBox(IntPtr window, string text, string caption, uint type);

        [STAThread]
        private static int Main(string[] arguments)
        {
            try
            {
#if UPDATE_WORKER
                // This signed, self-contained Framework worker is copied out of
                // app/ before installation, so it cannot lock the tree it swaps.
                string workerDirectory = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
                if (!String.Equals(Path.GetFileName(workerDirectory), ".update", StringComparison.OrdinalIgnoreCase))
                    return ShowError("请从伴侣内启动应用更新。");
                UpdateEngine updates = new UpdateEngine(Path.GetDirectoryName(workerDirectory));
                if (arguments.Length == 0 || arguments[0] != "--apply-update") return ShowError("更新启动参数无效。");
#else
                UpdateEngine updates = new UpdateEngine(AppDomain.CurrentDomain.BaseDirectory);
                if (arguments.Length > 0 && arguments[0].StartsWith("zoo-companion:", StringComparison.OrdinalIgnoreCase))
                {
                    if (arguments.Length != 1 || !IsAuthorizationCallback(arguments[0])) return ShowError("网页登录返回地址无效。");
                }
                else RegisterProtocol(AppDomain.CurrentDomain.BaseDirectory);
#endif
                string runtimeRoot = RuntimeRequirement.FindRoot();
                if (runtimeRoot == null) return ShowRuntimeRequired();
                // .NET's apphost stops at an existing DOTNET_ROOT_X64 even if
                // it contains only an older runtime. Pin the verified x64 root
                // for Desktop, Agent and subsequent updater child processes.
                Environment.SetEnvironmentVariable("DOTNET_ROOT_X64", runtimeRoot, EnvironmentVariableTarget.Process);
                if (arguments.Length > 0 && arguments[0] == "--apply-update")
                {
                    int desktopPid;
                    long startTicks;
                    if (arguments.Length != 3 || !Int32.TryParse(arguments[1], out desktopPid) || !Int64.TryParse(arguments[2], out startTicks))
                        return ShowError("更新启动参数无效。");
                    try
                    {
                        updates.WaitForDesktopExit(desktopPid, startTicks, 90000);
                        updates.ApplyAndLaunch();
                        return 0;
                    }
                    catch (Exception error)
                    {
                        string detail;
                        try { detail = updates.RecordFailure(error); }
                        catch (Exception) { detail = "更新未完成，请重新打开伴侣后重试。错误代码：" + error.HResult; }
                        return ShowRepair(detail, updates.RepairUrl());
                    }
                }
                try { updates.Recover(); }
                catch (Exception error) { return ShowRepair("更新未完成，请下载最新版完整包覆盖程序文件。\n配置和个人数据会保留。\n错误代码：" + error.HResult, updates.RepairUrl()); }
                ProcessStartInfo start = CreateStartInfo(AppDomain.CurrentDomain.BaseDirectory, arguments);
                if (!File.Exists(start.FileName))
                    return ShowRepair("未找到 app 文件夹中的伴侣程序，请下载最新版完整包。", updates.RepairUrl());
                try
                {
                    using (Process process = Process.Start(start))
                    {
                        if (process == null) return ShowRepair("无法启动伴侣程序，请下载最新版完整包。", updates.RepairUrl());
                    }
                }
                catch (Exception error) { return ShowRepair("无法启动伴侣程序，请下载最新版完整包。\n错误代码：" + error.HResult, updates.RepairUrl()); }
                return 0;
            }
            catch (Exception error)
            {
                return ShowError("无法启动伴侣程序，请确认 app 文件夹完整且文件可运行。\n错误代码：" + error.HResult);
            }
        }

        private static int ShowError(string detail)
        {
            MessageBox(IntPtr.Zero, "动物园伴侣启动失败：\n" + detail, "动物园伴侣", 0x10);
            return 1;
        }
        private static int ShowRuntimeRequired()
        {
            int result = MessageBox(IntPtr.Zero,
                "首次使用需要安装 Microsoft .NET Runtime 10 x64（运行时）。\n\n安装一次即可。只需运行时，无需 SDK。\n安装完成后，请重新打开 Zoo.exe。\n\n现在从微软官方下载运行时安装包？",
                "动物园伴侣 · 安装运行时", 0x24);
            if (result == 6)
            {
                try { Process.Start(new ProcessStartInfo { FileName = RuntimeRequirement.DownloadUrl, UseShellExecute = true }); }
                catch (Exception) { return ShowError("请在浏览器中打开微软官方运行时安装包链接：\n" + RuntimeRequirement.DownloadUrl); }
            }
            return 1;
        }
        private static int ShowRepair(string detail, string url)
        {
            if (String.IsNullOrEmpty(url)) return ShowError(detail + "\n请访问动物园网站，下载最新版完整包。");
            int result = MessageBox(IntPtr.Zero, "动物园伴侣更新未完成：\n" + detail + "\n\n" + url + "\n\n现在打开最新版完整包下载页面？", "动物园伴侣", 0x14);
            if (result == 6)
            {
                try { Process.Start(new ProcessStartInfo { FileName = url, UseShellExecute = true }); }
                catch (Exception) { return ShowError("请在浏览器中打开：\n" + url); }
            }
            return 1;
        }

        internal static ProcessStartInfo CreateStartInfo(string root, string[] arguments)
        {
            string applicationDirectory = Path.Combine(Path.GetFullPath(root), "app");
            StringBuilder commandLine = new StringBuilder();
            foreach (string argument in arguments)
            {
                if (commandLine.Length > 0) commandLine.Append(' ');
                commandLine.Append(QuoteArgument(argument));
            }
            return new ProcessStartInfo
            {
                FileName = Path.Combine(applicationDirectory, "Zoo.Desktop.exe"),
                WorkingDirectory = applicationDirectory,
                UseShellExecute = false,
                Arguments = commandLine.ToString()
            };
        }

        internal static bool IsAuthorizationCallback(string value)
        {
            string authorizationId;
            return Zoo.Protocol.BrowserAuthorizationCallback.TryGetState(value, out authorizationId);
        }

        internal static string ProtocolCommand(string root)
        {
            return QuoteArgument(Path.Combine(Path.GetFullPath(root), "Zoo.exe")) + " \"%1\"";
        }

        private static void RegisterProtocol(string root)
        {
            // Registration belongs to this complete package and only the current
            // Windows account. No URI controls its executable, flags or origin.
            if (!File.Exists(Path.Combine(root, "app", "deployment.json"))) return;
            try
            {
                using (RegistryKey protocol = Registry.CurrentUser.CreateSubKey(@"Software\Classes\zoo-companion"))
                {
                    if (protocol == null) return;
                    protocol.SetValue("", "URL:Zoo Companion browser authorization");
                    protocol.SetValue("URL Protocol", "");
                    using (RegistryKey command = protocol.CreateSubKey(@"shell\open\command"))
                        if (command != null) command.SetValue("", ProtocolCommand(root));
                }
            }
            // Protocol wake-up is optional. The Desktop's authenticated
            // polling path remains available when HKCU is unavailable.
            catch (UnauthorizedAccessException) { }
            catch (IOException) { }
            catch (System.Security.SecurityException) { }
        }

        // Windows doubles backslashes before a quote and before the closing quote.
        internal static string QuoteArgument(string argument)
        {
            StringBuilder result = new StringBuilder("\"");
            int slashes = 0;
            foreach (char value in argument)
            {
                if (value == '\\') { slashes++; continue; }
                if (value == '"') result.Append('\\', slashes * 2 + 1);
                else result.Append('\\', slashes);
                result.Append(value);
                slashes = 0;
            }
            result.Append('\\', slashes * 2);
            return result.Append('"').ToString();
        }
    }

    // This bootstrap uses the .NET Framework already supplied with supported
    // Windows versions, so it can explain a missing modern runtime in Chinese.
    internal static class RuntimeRequirement
    {
        internal const string DownloadUrl = "https://aka.ms/dotnet/10.0/dotnet-runtime-win-x64.exe";

        internal static string FindRoot()
        {
            return SelectRoot(SearchRoots());
        }

        internal static string SelectRoot(System.Collections.Generic.IEnumerable<string> roots)
        {
            foreach (string root in roots) if (HasRuntime(root)) return Path.GetFullPath(root);
            return null;
        }

        internal static bool HasRuntime(string root)
        {
            try
            {
                if (String.IsNullOrEmpty(root) || !Path.IsPathRooted(root) || !IsX64Image(Path.Combine(root, "dotnet.exe"))) return false;
                string host = Path.Combine(root, "host", "fxr");
                if (!Directory.Exists(host)) return false;
                string latestHost = null;
                Version latestHostVersion = null;
                foreach (string directory in Directory.GetDirectories(host))
                {
                    Version version;
                    if (Version.TryParse(Path.GetFileName(directory), out version) && (latestHostVersion == null || version > latestHostVersion))
                    { latestHost = directory; latestHostVersion = version; }
                }
                if (latestHost == null || latestHostVersion.Major < 10 || !IsX64Image(Path.Combine(latestHost, "hostfxr.dll"))) return false;
                string shared = Path.Combine(root, "shared", "Microsoft.NETCore.App");
                if (!Directory.Exists(shared)) return false;
                string latestRuntime = null;
                Version latestRuntimeVersion = null;
                foreach (string directory in Directory.GetDirectories(shared))
                {
                    Version version;
                    if (!Version.TryParse(Path.GetFileName(directory), out version) || version.Major != 10 || version.Minor != 0) continue;
                    if (latestRuntimeVersion == null || version > latestRuntimeVersion) { latestRuntime = directory; latestRuntimeVersion = version; }
                }
                return latestRuntime != null && IsX64Image(Path.Combine(latestRuntime, "coreclr.dll"))
                    && IsX64Image(Path.Combine(latestRuntime, "hostpolicy.dll"))
                    && File.Exists(Path.Combine(latestRuntime, "System.Private.CoreLib.dll"))
                    && File.Exists(Path.Combine(latestRuntime, "Microsoft.NETCore.App.deps.json"));
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            catch (System.Security.SecurityException) { }
            catch (ArgumentException) { }
            return false;
        }

        private static bool IsX64Image(string path)
        {
            if (!File.Exists(path)) return false;
            using (var file = File.OpenRead(path))
            using (var reader = new BinaryReader(file))
            {
                if (file.Length < 64 || reader.ReadUInt16() != 0x5a4d) return false;
                file.Position = 60;
                int offset = reader.ReadInt32();
                if (offset < 64 || offset > file.Length - 6) return false;
                file.Position = offset;
                return reader.ReadUInt32() == 0x00004550 && reader.ReadUInt16() == 0x8664;
            }
        }

        private static System.Collections.Generic.IEnumerable<string> SearchRoots()
        {
            // The x64 apphost uses its architecture-specific root before the
            // generic root. Registered installations may live on another drive.
            foreach (string variable in new[] { "DOTNET_ROOT_X64", "DOTNET_ROOT" })
            {
                string value = Environment.GetEnvironmentVariable(variable);
                if (!String.IsNullOrEmpty(value)) yield return value;
            }
            foreach (RegistryView view in new[] { RegistryView.Registry32, RegistryView.Registry64 })
            {
                string location = null;
                try
                {
                    using (RegistryKey machine = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view))
                    using (RegistryKey key = machine.OpenSubKey(@"SOFTWARE\dotnet\Setup\InstalledVersions\x64"))
                        if (key != null) location = key.GetValue("InstallLocation") as string;
                }
                catch (UnauthorizedAccessException) { }
                catch (System.Security.SecurityException) { }
                catch (IOException) { }
                if (!String.IsNullOrEmpty(location)) yield return location;
            }
            yield return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "dotnet");
        }
    }
}
