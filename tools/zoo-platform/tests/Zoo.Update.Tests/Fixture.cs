using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

internal static class Fixture
{
    private static int Main()
    {
#if FAIL
        return 19;
#else
        File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "fixture-started.txt"), Process.GetCurrentProcess().Id.ToString());
        Thread.Sleep(3500);
        return 0;
#endif
    }
}
