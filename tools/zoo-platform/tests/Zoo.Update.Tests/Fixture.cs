using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

internal static class Fixture
{
    private static int Main()
    {
        string app = AppDomain.CurrentDomain.BaseDirectory;
        string root = Path.GetDirectoryName(app.TrimEnd(Path.DirectorySeparatorChar));
        if (Directory.Exists(Path.Combine(root, ".update/previous-app")))
            File.WriteAllText(Path.Combine(app, "fixture-backup-observed.txt"), "Unexpected previous application backup during startup.");
#if FAIL
        return 19;
#else
        File.WriteAllText(Path.Combine(app, "fixture-started.txt"), Process.GetCurrentProcess().Id.ToString());
        Thread.Sleep(3500);
        return 0;
#endif
    }
}
