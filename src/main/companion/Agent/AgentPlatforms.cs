using Zoo.Platform.Windows;
using Zoo.Platform.Mac;

namespace Zoo.Agent;

/// <summary>The only place in the Agent that names a platform implementation.</summary>
internal static class AgentPlatforms
{
    public static AgentOptions WithPackagedMemoryReader(AgentOptions options)
    {
        if (!OperatingSystem.IsMacOS() || options.IdentityBridgePath is not null || options.FixtureInput is not null)
            return options;
        string reader = Path.Combine(AppContext.BaseDirectory, "Zoo.Identity");
        return File.Exists(reader) ? options with {
            IdentityBridgePath = reader,
            IdentityLibraryDirectory = "/Applications/HSTracker.app/Contents/Frameworks"
        } : options;
    }

    public static ICompanionPlatform Current()
    {
        if (OperatingSystem.IsMacOS()) return new MacCompanionPlatform();
        if (OperatingSystem.IsWindows()) return new WindowsCompanionPlatform();
        throw new PlatformNotSupportedException("采集后台支持 Windows 和 macOS。");
    }
}
