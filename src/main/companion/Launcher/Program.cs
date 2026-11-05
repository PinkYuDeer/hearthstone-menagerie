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
                bool callback = false;
                if (arguments.Length > 0 && arguments[0].StartsWith("zoo-companion:", StringComparison.OrdinalIgnoreCase))
                {
                    if (arguments.Length != 1 || !IsAuthorizationCallback(arguments[0])) return ShowError("网页登录返回地址无效。");
                    callback = true;
                }
                else RegisterProtocol(AppDomain.CurrentDomain.BaseDirectory);
                if (!callback) CompanionProcesses.StopPrevious(updates.Root, delegate { RequestAgentShutdown(updates); });
#endif
                if (arguments.Length > 0 && arguments[0] == "--apply-update")
                {
                    int desktopPid;
                    long startTicks;
                    if (arguments.Length != 3 || !Int32.TryParse(arguments[1], out desktopPid) || !Int64.TryParse(arguments[2], out startTicks))
                        return ShowError("更新启动参数无效。");
                    try
                    {
                        updates.WaitForDesktopExit(desktopPid, startTicks, 90000);
                        // Runtime installation is a separate user action. Ask for it
                        // before the swap so a missing runtime never leaves a half-update.

                        if (!RuntimeSetupDialog.EnsureAvailable(updates.ReadyApp)) return 0;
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
#if !UPDATE_WORKER
                if (!callback && File.Exists(Path.Combine(updates.App, "update-installed.json")))
                    using (updates.Acquire()) { RuntimeDeployment.CleanupBundled(updates.App, updates.Installed()); }
#endif
                ProcessStartInfo start = CreateStartInfo(AppDomain.CurrentDomain.BaseDirectory, arguments);
                if (!File.Exists(start.FileName))
                    return ShowRepair("未找到 app 文件夹中的伴侣程序，请下载最新版完整包。", updates.RepairUrl());
                if (!RuntimeSetupDialog.EnsureAvailable(start.WorkingDirectory)) return 0;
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
        private static void RequestAgentShutdown(UpdateEngine updates)
        {
            try
            {
                VerifiedRelease release = updates.Installed();
                UpdateFile agent = Array.Find(release.Manifest.Files, file => file.Path == "Zoo.Agent.exe");
                string executable = Path.Combine(updates.App, "Zoo.Agent.exe");
                if (agent == null || !UpdateSecurity.Matches(executable, agent)) return;
                LocalConfiguration config = UpdateSecurity.ReadJson<LocalConfiguration>(
                    UpdateSecurity.ReadBounded(Path.Combine(updates.Root, "Zoo.config.json"), 65536));
                if (String.IsNullOrWhiteSpace(config.DataDirectory)) return;
                updates.ValidateDataLocation(config.DataDirectory);
                string data = Path.GetFullPath(Path.IsPathRooted(config.DataDirectory) ? config.DataDirectory : Path.Combine(updates.Root, config.DataDirectory));
                using (Process process = Process.Start(new ProcessStartInfo {
                    FileName = executable, WorkingDirectory = updates.App, UseShellExecute = false, CreateNoWindow = true,
                    Arguments = "--request-shutdown-for-update --data-dir " + QuoteArgument(data)
                        + " --fixed-server " + QuoteArgument(updates.LoadDeployment().ServerUrl)
                }))
                    if (process != null && !process.WaitForExit(4000)) { process.Kill(); process.WaitForExit(1000); }
            }
            // The process cleanup still terminates a hung or incompatible old
            // Agent after this bounded attempt. Its durable spool is retained.
            catch (Exception) { }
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
}
