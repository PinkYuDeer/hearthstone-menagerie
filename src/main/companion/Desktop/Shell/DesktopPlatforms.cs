using Zoo.Platform.Ui;
using Zoo.Platform.Windows;
using Zoo.Platform.Windows.Ui;

namespace Zoo.Desktop;

/// <summary>The only place in the Desktop that names a platform implementation.</summary>
internal static class DesktopPlatforms
{
    private static readonly Lazy<ICompanionPlatform> services = new(CreateServices);
    private static readonly Lazy<IDesktopUiPlatform> ui = new(CreateUi);

    internal static ICompanionPlatform Current => services.Value;

    internal static IDesktopUiPlatform Ui => ui.Value;

    private static ICompanionPlatform CreateServices()
    {
        if (OperatingSystem.IsWindows()) return new WindowsCompanionPlatform();
        throw new PlatformNotSupportedException("伴侣目前只支持 Windows。");
    }

    private static IDesktopUiPlatform CreateUi()
    {
        if (OperatingSystem.IsWindows()) return new WindowsDesktopUi();
        throw new PlatformNotSupportedException("伴侣目前只支持 Windows。");
    }
}
