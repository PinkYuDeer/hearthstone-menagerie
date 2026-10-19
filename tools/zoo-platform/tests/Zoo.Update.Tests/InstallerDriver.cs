using System;
using Zoo.Update;

// A console test host for the exact Framework installation engine used by
// Zoo.exe. It does not show elevation dialogs, windows, or interact with users.
internal static class InstallerDriver
{
    private static int Main(string[] args)
    {
        try
        {
            UpdateEngine engine = new UpdateEngine(args[0]);
            if (args.Length > 1 && args[1] == "prepare")
            {
                var candidate = engine.Check(System.Threading.CancellationToken.None);
                if (candidate == null) throw new Exception("Expected a newer signed release.");
                engine.Prepare(candidate, null, System.Threading.CancellationToken.None);
                Console.WriteLine("prepared-download-bytes=" + candidate.DownloadBytes);
            }
            else if (args.Length > 1 && args[1] == "recover") engine.Recover();
            else engine.ApplyAndLaunch();
            Console.WriteLine("installer-success");
            return 0;
        }
        catch (Exception exception)
        {
            Console.WriteLine(exception.GetType().Name + ": " + exception.Message);
            return 1;
        }
    }
}
