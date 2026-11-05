namespace Zoo.Collector.Windows;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        if (args.Length is 2 or 4 && args[0] == "--verify-bundle")
        {
            var paths = EmbeddedIdentityRuntime.GetPaths(args.Length == 4 && args[2] == "--test-runtime-root" ? args[3] : null);
            var files = Directory.GetFiles(paths.LibraryDirectory).Select(path => new
            {
                name = Path.GetFileName(path),
                sha256 = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(path))).ToLowerInvariant()
            }).ToArray();
            File.WriteAllText(args[1], System.Text.Json.JsonSerializer.Serialize(new { files, bridge = paths.BridgeExecutable }));
            return;
        }
        ApplicationConfiguration.Initialize();
        Application.Run(new MainForm(args));
    }
}
