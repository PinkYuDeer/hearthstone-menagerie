using System;
using System.IO;

// Isolated launcher regression target; never included in a release package.
internal static class ActivationFixture
{
    private static int Main(string[] arguments)
    {
        File.WriteAllLines(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "activation.args"), arguments);
        return 0;
    }
}
