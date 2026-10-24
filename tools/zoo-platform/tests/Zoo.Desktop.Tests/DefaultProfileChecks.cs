using System.Text.Json;
using Zoo.Agent;
using Zoo.Desktop;

internal static class DefaultProfileChecks
{
    public static void Run(Action<bool, string> check)
    {
        const string origin = "https://test.pinkyudeer.asia";
        var profile = AgentPaths.DataDirectoryForServer(origin);
        check(profile == AgentPaths.DataDirectoryForServer(origin + "/tournament.html") &&
            profile == AgentPaths.DataDirectoryForServer("https://TEST.PINKYUDEER.ASIA:443/"),
            "default profile stays stable across canonical links, hostname case and default ports");
        check(profile != AgentPaths.DefaultDataDirectory &&
            profile != AgentPaths.DataDirectoryForServer("http://127.0.0.1:4175/live-test.html") &&
            profile != AgentPaths.DataDirectoryForServer("https://other.example"),
            "formal HTTPS, legacy HTTP and other websites have separate default data and pipes");
        check(new AgentSession(["--fixed-server", origin]).DataDirectory == profile &&
            new AgentOptions { FixedServerUrl = origin }.DataDirectory == profile,
            "desktop and headless options select the same fixed website profile");
        var explicitDirectory = Path.GetFullPath(Path.Combine("outputs", "explicit-profile"));
        check(new AgentSession(["--fixed-server", origin, "--data-dir", explicitDirectory]).DataDirectory == explicitDirectory &&
            new AgentOptions { FixedServerUrl = origin, DataDirectory = explicitDirectory }.DataDirectory == explicitDirectory,
            "explicit user data directories retain their existing server ownership fence");
        check(new AgentOptions().DataDirectory == AgentPaths.DefaultDataDirectory,
            "unconfigured developer Agent retains the legacy development directory");
        MigrationAndRecovery(check);
    }

    private static void MigrationAndRecovery(Action<bool, string> check)
    {
        var root = Path.GetFullPath(Path.Combine("outputs", "profile-migration-" + Guid.NewGuid().ToString("N")));
        var package = Path.Combine(root, "package");
        var app = Path.Combine(package, "app");
        var origin = "https://profile-" + Guid.NewGuid().ToString("N") + ".example";
        var source = AgentPaths.DataDirectoryForServer(origin);
        var target = Path.Combine(root, "selected-data");
        Directory.CreateDirectory(app); Directory.CreateDirectory(source); Directory.CreateDirectory(target);
        try
        {
            File.WriteAllText(Path.Combine(package, "Zoo.exe"), "fixture");
            File.WriteAllText(Path.Combine(app, "Zoo.Desktop.exe"), "fixture");
            File.WriteAllText(Path.Combine(app, "deployment.json"), JsonSerializer.Serialize(new { serverUrl = origin }));
            File.WriteAllText(Path.Combine(package, "Zoo.config.json"), "{}");
            File.WriteAllText(Path.Combine(source, "preserved.txt"), "site-owned-evidence");
            var arguments = WorkspaceLaunch.ResolveArguments([], app);
            check(new AgentSession(arguments).DataDirectory == source && AgentPaths.DeploymentDataDirectory(package) == source,
                "empty portable config chooses the deployed website rather than old global data");
            var plan = DataDirectoryMigration.Prepare(app, source, target);
            DataDirectoryMigration.Execute(plan, () => { });
            check(File.ReadAllText(Path.Combine(target, "preserved.txt")) == "site-owned-evidence",
                "settings can migrate a default site profile with complete data preservation");
            var refused = false;
            try { DataDirectoryRetirement.ThrowIfRetired(source); } catch (InvalidOperationException) { refused = true; }
            check(refused, "old site profile is fenced after an explicit settings migration");
            File.WriteAllText(Path.Combine(package, "Zoo.config.json"), "{}");
            DataDirectoryRetirement.ThrowIfRetired(source);
            check(true, "restoring empty configuration correctly restores the original site-scoped profile");
        }
        finally
        {
            Directory.Delete(root, recursive: true);
            Directory.Delete(Path.GetDirectoryName(source)!, recursive: true);
        }
    }
}
