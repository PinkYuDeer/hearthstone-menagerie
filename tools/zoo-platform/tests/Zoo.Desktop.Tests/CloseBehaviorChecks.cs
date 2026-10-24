using Zoo.Desktop;

internal static class CloseBehaviorChecks
{
    internal static void Run(Action<bool, string> check)
    {
        var root = Path.GetFullPath(Path.Combine("outputs", "close-behavior-" + Guid.NewGuid().ToString("N")));
        var first = new CloseBehaviorStore(Path.Combine(root, "first"));
        var second = new CloseBehaviorStore(Path.Combine(root, "second"));
        try
        {
            check(first.Load() is null, "new close profile asks for a choice");
            first.Save(CloseBehavior.MinimizeToTray);
            check(new CloseBehaviorStore(Path.Combine(root, "first")).Load() == CloseBehavior.MinimizeToTray,
                "remembered tray choice survives reopening the profile");
            check(second.Load() is null, "close behavior does not leak into a different data directory");
            first.Save(CloseBehavior.Exit);
            check(first.Load() == CloseBehavior.Exit && Directory.GetFiles(Path.GetDirectoryName(first.FilePath)!, "*.tmp").Length == 0,
                "remembered exit replaces tray choice without leftover temporary files");
            foreach (var invalid in new[] { "broken", "[]", "null", "{}", "{\"version\":2,\"behavior\":\"exit\"}",
                "{\"version\":1,\"behavior\":\"unknown\"}", "{\"version\":\"1\",\"behavior\":\"exit\"}" })
            {
                File.WriteAllText(first.FilePath, invalid);
                check(first.Load() is null, "invalid close setting safely returns to the choice dialog: " + invalid);
            }
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }
}
