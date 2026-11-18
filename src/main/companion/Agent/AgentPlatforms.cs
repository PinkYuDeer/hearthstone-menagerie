using Zoo.Platform.Windows;

namespace Zoo.Agent;

/// <summary>The only place in the Agent that names a platform implementation.</summary>
internal static class AgentPlatforms
{
    public static ICompanionPlatform Current()
    {
        if (OperatingSystem.IsWindows()) return new WindowsCompanionPlatform();
        throw new PlatformNotSupportedException("采集后台目前只支持 Windows。");
    }
}
