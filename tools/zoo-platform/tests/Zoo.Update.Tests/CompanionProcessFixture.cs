using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;

internal static class CompanionProcessFixture
{
    [STAThread]
    private static int Main(string[] args)
    {
        if (args[0] == "parent")
        {
            ProcessStartInfo start = new ProcessStartInfo(args[1]) { UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true,
                Arguments = "\"" + args[2] + "\" \"" + args[3] + "\" " + Process.GetCurrentProcess().Id };
            using (Process child = Process.Start(start))
            {
                var output = child.StandardOutput.ReadToEndAsync();
                var error = child.StandardError.ReadToEndAsync();
                child.WaitForExit(); Console.Write(output.Result); Console.Error.Write(error.Result);
                return child.ExitCode;
            }
        }
        if (args[0] == "window")
        {
            using (Form form = new Form())
            {
                form.ShowInTaskbar = false;
                form.WindowState = FormWindowState.Minimized;
                form.Shown += delegate { form.BeginInvoke(new Action(delegate { File.WriteAllText(args[1], "ready"); })); };
                form.FormClosed += delegate { File.WriteAllText(args[1], "closed"); };
                Application.Run(form);
            }
            return 0;
        }
        File.WriteAllText(args[1], "ready");
        Thread.Sleep(30000);
        return 0;
    }
}
