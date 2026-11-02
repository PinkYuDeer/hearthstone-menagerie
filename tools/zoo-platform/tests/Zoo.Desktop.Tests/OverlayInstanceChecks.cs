using System.Diagnostics;
using Zoo.Desktop;

internal static class OverlayInstanceChecks
{
    private const string Website = "https://overlay.example.invalid";

    internal static bool RunChild(string[] args)
    {
        if (args is not ["--overlay-instance-child", var directory, var website]) return false;
        using var instance = new OverlayInstance(directory, website);
        Console.WriteLine(instance.IsPrimary ? "primary" : "duplicate");
        Console.Out.Flush();
        if (instance.IsPrimary) Console.ReadLine();
        return true;
    }

    internal static void Run(Action<bool, string> check)
    {
        string directory = Path.Combine(Path.GetTempPath(), "zoo-overlay-" + Guid.NewGuid().ToString("N"));
        // Keep every contender alive until all have reported, so a released
        // mutex cannot turn sequential successful owners into a false pass.
        var contenders = Enumerable.Range(0, 8).Select(_ => Start(directory)).ToArray();
        try
        {
            var results = contenders.Select(ReadResult).ToArray();
            check(results.Count(result => result == "primary") == 1 && results.Count(result => result == "duplicate") == 7,
                "eight concurrent overlay processes elect exactly one floating ball");
            var primary = contenders[Array.IndexOf(results, "primary")];
            using var desktop = new CompanionActivation(directory, Website);
            check(desktop.IsPrimary, "the main companion can coexist with its overlay");
            using (var duplicate = Start(Path.Combine(directory, ".")))
                check(ReadResult(duplicate) == "duplicate", "equivalent data paths share the existing overlay");
            using (var otherProfile = Start(directory + "-preview"))
            {
                check(ReadResult(otherProfile) == "primary", "isolated preview data does not block the live overlay");
                Close(otherProfile);
            }
            using (var otherSite = Start(directory, "https://other.example.invalid"))
            {
                check(ReadResult(otherSite) == "primary", "different deployment sites retain independent overlays");
                Close(otherSite);
            }
            Close(primary);
            using var reopened = Start(directory);
            check(ReadResult(reopened) == "primary", "closing the ball allows it to be opened again");
            Close(reopened);
        }
        finally { foreach (var contender in contenders) Stop(contender); }

        using var crashed = Start(directory);
        try
        {
            check(ReadResult(crashed) == "primary", "crash recovery starts with a real owning process");
            // Retain a handle so Windows preserves the abandoned named mutex.
            using var observer = new OverlayInstance(directory, Website);
            check(!observer.IsPrimary, "another process cannot acquire a running overlay's lock");
            crashed.Kill();
            check(crashed.WaitForExit(5000), "the crashed overlay process exits");
            using var recovered = new OverlayInstance(directory, Website);
            check(recovered.IsPrimary, "an abandoned overlay lock is reclaimed after a crash");
        }
        finally { Stop(crashed); }
    }

    private static Process Start(string directory, string website = Website)
    {
        string executable = Environment.ProcessPath ?? throw new InvalidOperationException("Missing test executable.");
        var start = new ProcessStartInfo(executable)
        {
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true,
            WindowStyle = ProcessWindowStyle.Hidden
        };
        if (Path.GetFileNameWithoutExtension(executable).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
            start.ArgumentList.Add(typeof(OverlayInstanceChecks).Assembly.Location);
        foreach (string argument in new[] { "--overlay-instance-child", directory, website }) start.ArgumentList.Add(argument);
        return Process.Start(start) ?? throw new InvalidOperationException("Could not start overlay test process.");
    }

    private static string ReadResult(Process process) => process.StandardOutput.ReadLineAsync()
        .WaitAsync(TimeSpan.FromSeconds(10)).GetAwaiter().GetResult() ?? throw new Exception("Overlay child exited without a result.");

    private static void Close(Process process)
    {
        process.StandardInput.WriteLine("close");
        process.StandardInput.Flush();
        if (!process.WaitForExit(5000) || process.ExitCode != 0) throw new Exception("Overlay child did not close successfully.");
    }

    private static void Stop(Process process)
    {
        try { if (!process.HasExited) { process.Kill(); process.WaitForExit(5000); } }
        finally { process.Dispose(); }
    }
}
