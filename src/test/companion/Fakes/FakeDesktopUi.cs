using Avalonia;
using Avalonia.Controls;
using Zoo.Platform.Ui;

namespace Zoo.Companion.Tests.Fakes;

/// <summary>不选窗口后端，只记录界面传来的启动参数。</summary>
public sealed class FakeDesktopUi : IDesktopUiPlatform
{
    public List<IReadOnlyList<string>> Configured { get; } = [];
    public List<Window> Backdrops { get; } = [];

    public AppBuilder UsePlatform(AppBuilder builder, IReadOnlyList<string> arguments)
    {
        Configured.Add(arguments);
        return builder;
    }

    public IOverlayBackdrop? CreateOverlayBackdrop(Window front)
    {
        Backdrops.Add(front);
        return null;
    }
}
