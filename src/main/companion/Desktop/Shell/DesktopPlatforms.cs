using Zoo.Platform.Ui;
using Zoo.Platform.Windows;
using Zoo.Platform.Mac;
using Zoo.Platform.Mac.Ui;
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
        if (OperatingSystem.IsMacOS()) return new MacCompanionPlatform();
        if (OperatingSystem.IsWindows()) return new WindowsCompanionPlatform();
        throw new PlatformNotSupportedException("此平台没有对应的伴侣实现。");
    }

    private static IDesktopUiPlatform CreateUi()
    {
        if (OperatingSystem.IsMacOS()) return new MacDesktopUi();
        if (OperatingSystem.IsWindows()) return new WindowsDesktopUi();
        throw new PlatformNotSupportedException("此平台没有对应的伴侣实现。");
    }
}
