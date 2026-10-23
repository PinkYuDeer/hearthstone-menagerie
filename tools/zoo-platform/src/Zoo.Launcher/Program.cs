using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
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
                        // A legacy full package can migrate to the lightweight
                        // package only after its shared runtime is available.
                        var prepared = updates.Prepared();
                        if (prepared == null) return ShowError("没有已准备好的应用更新。");
                        updates.VerifyTree(updates.ReadyApp, prepared, true);
                        if (!RuntimeSetupDialog.EnsureAvailable(updates.ReadyApp)) return 0;
                        updates.ApplyAndLaunch();
                        return 0;
                    }
                    catch (Exception error)
                    {
                        string detail;
                        try { detail = updates.RecordFailure(error); }
                        catch (Exception) { detail = "更新未完成，请重新打开伴侣后重试。错误代码：" + error.HResult; }
                        return ShowError(detail);
                    }
                }
                updates.Recover();
                ProcessStartInfo start = CreateStartInfo(AppDomain.CurrentDomain.BaseDirectory, arguments);
                if (!File.Exists(start.FileName))
                    return ShowError("未找到 app 文件夹中的伴侣程序，请保留完整的应用文件夹。");
                if (!RuntimeSetupDialog.EnsureAvailable(start.WorkingDirectory)) return 0;
                using (Process process = Process.Start(start))
                {
                    if (process == null) return ShowError("无法启动伴侣程序，请确认应用文件完整。");
                }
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
