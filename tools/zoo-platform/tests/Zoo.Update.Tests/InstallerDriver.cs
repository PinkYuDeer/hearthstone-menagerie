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
            string access = Environment.GetEnvironmentVariable("ZOO_TEST_UPDATE_ACCESS");
            if (!String.IsNullOrEmpty(access)) engine.DownloadAccessProvider = delegate { return access; };
            if (args.Length > 1 && args[1] == "repair")
            {
                engine.Recover();
                var candidate = engine.Check(System.Threading.CancellationToken.None);
                if (candidate != null)
                {
                    Console.WriteLine("Downloading verified release " + candidate.Manifest.Version);
                    engine.Prepare(candidate, null, System.Threading.CancellationToken.None);
                }
                var prepared = engine.Prepared();
                if (prepared == null || Array.Find(prepared.Manifest.Files, file => file.Path == "Zoo.Update.exe") == null)
                    throw new Exception("No newer verified release with the repaired updater is prepared.");
                engine.ApplyAndLaunch();
            }
            else if (args.Length > 1 && args[1] == "prepare")
            {
                var candidate = engine.Check(System.Threading.CancellationToken.None);
                if (candidate == null) throw new Exception("Expected a newer signed release.");
                DownloadProgress final = null;
                engine.Prepare(candidate, delegate(DownloadProgress value) { final = value; }, System.Threading.CancellationToken.None);
                Console.WriteLine("prepared-download-bytes=" + candidate.DownloadBytes);
                Console.WriteLine("transferred-wire-bytes=" + final.CompletedBytes);
            }
            else if (args.Length > 1 && args[1] == "wait")
                engine.WaitForDesktopExit(Int32.Parse(args[2]), Int64.Parse(args[3]), 15000);
            else if (args.Length > 1 && args[1] == "recover") engine.Recover();
            else engine.ApplyAndLaunch();
            Console.WriteLine("installer-success");
            return 0;
        }
        catch (Exception exception)
        {
            Console.WriteLine(exception.ToString());
            var native = exception as System.ComponentModel.Win32Exception;
            if (native != null) Console.WriteLine("native-error=" + native.NativeErrorCode);
            return 1;
        }
    }
}
