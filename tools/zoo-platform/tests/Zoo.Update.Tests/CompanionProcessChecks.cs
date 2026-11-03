using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading;
using Zoo.Update;

internal static class CompanionProcessChecks
{
    private static int checks;
    private static void Require(bool condition, string message) { if (!condition) throw new Exception(message); checks++; }
    private static string Quote(string text) { return "\"" + text + "\""; }
    private static readonly List<Process> children = new List<Process>();
    private static Process Start(string executable, string mode, string marker)
    {
        Process process = Process.Start(new ProcessStartInfo(executable) { UseShellExecute = false,
            CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden, Arguments = mode + " " + Quote(marker) });
        children.Add(process);
        Stopwatch clock = Stopwatch.StartNew();
        while (!File.Exists(marker) && !process.HasExited && clock.ElapsedMilliseconds < 5000) Thread.Sleep(20);
        Require(File.Exists(marker) && !process.HasExited, "Process fixture did not become ready: " + executable);
        return process;
    }
    private static int Main(string[] args)
    {
        string root = args[0], outside = args[1]; int ancestor = Int32.Parse(args[2]);
        try
        {
            Require(!CompanionProcesses.IsOwnedPath(root, Path.Combine(outside, "Zoo.Agent.exe")), "Other installation passed ownership check.");
            Require(!CompanionProcesses.IsOwnedPath(root, Path.Combine(root + "-neighbor", "app", "Zoo.Desktop.exe")), "Prefix neighbor passed ownership check.");
            Require(!CompanionProcesses.IsOwnedPath(root, Path.Combine(root, "app", "Zoo.Update.exe")), "Update worker passed ownership check.");
            Require(!CompanionProcesses.IsOwnedPath(root, Path.Combine(root, "app", "unrelated.exe")), "Unrelated executable passed ownership check.");
            Process desktop = Start(Path.Combine(root, "app", "Zoo.Desktop.exe"), "window", Path.Combine(root, "desktop.marker"));
            Process agent = Start(Path.Combine(root, "app", "Zoo.Agent.exe"), "loop", Path.Combine(root, "agent.marker"));
            Process bridge = Start(Path.Combine(root, ".update", "ready", "app", "IdentityBridge", "Zoo.Collector.IdentityBridge.exe"), "loop", Path.Combine(root, "bridge.marker"));
            Process external = Start(Path.Combine(outside, "Zoo.Agent.exe"), "loop", Path.Combine(outside, "agent.marker"));
            Process worker = Start(Path.Combine(root, ".update", "Zoo.Update.exe"), "loop", Path.Combine(root, "worker.marker"));
            Process unknown = Start(Path.Combine(root, "app", "unrelated.exe"), "loop", Path.Combine(root, "unknown.marker"));
            bool callback = false;
            Stopwatch elapsed = Stopwatch.StartNew();
            CompanionProcesses.StopPrevious(root, delegate { callback = true; });
            Require(callback, "The graceful Agent callback was not invoked.");
            Require(elapsed.ElapsedMilliseconds < 6500, "Process replacement exceeded its bounded shutdown wait.");
            Require(desktop.WaitForExit(1000) && File.ReadAllText(Path.Combine(root, "desktop.marker")) == "closed",
                "Desktop did not receive graceful window close: marker=" + File.ReadAllText(Path.Combine(root, "desktop.marker"))
                + "; exited=" + desktop.HasExited + "; duration=" + elapsed.ElapsedMilliseconds);
            Require(agent.HasExited && bridge.HasExited, "Owned Agent or staged bridge survived replacement.");
            Require(!external.HasExited && !worker.HasExited && !unknown.HasExited, "Unrelated installation, worker, or unknown program was terminated.");
            using (Process parent = Process.GetProcessById(ancestor)) Require(!parent.HasExited, "An ancestor Agent fixture was terminated.");
            CompanionProcesses.StopPrevious(root);
            Require(!external.HasExited && !worker.HasExited && !unknown.HasExited, "An empty repeat changed excluded processes.");
            Console.WriteLine("Companion process cleanup: " + checks + " checks passed; graceful Desktop, bounded Agent/bridge termination, ancestor/worker/current/other-installation exclusions.");
            return 0;
        }
        catch (Exception error) { Console.Error.WriteLine(error); return 1; }
        finally
        {
            foreach (Process child in children)
            {
                try { if (!child.HasExited) { child.Kill(); child.WaitForExit(3000); } }
                finally { child.Dispose(); }
            }
        }
    }
}
