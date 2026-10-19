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
                UpdateEngine updates = new UpdateEngine(AppDomain.CurrentDomain.BaseDirectory);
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
                        try { updates.WriteResult(false, "更新未完成。原应用或已下载更新已保留，请重新打开伴侣后重试。错误代码：" + error.HResult); }
                        catch (Exception) { }
                        return ShowError("更新未完成，请重新打开伴侣后重试。错误代码：" + error.HResult);
                    }
                }
                updates.Recover();
                ProcessStartInfo start = CreateStartInfo(AppDomain.CurrentDomain.BaseDirectory, arguments);
                if (!File.Exists(start.FileName))
                    return ShowError("未找到 app 文件夹中的伴侣程序，请保留完整的应用文件夹。");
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
