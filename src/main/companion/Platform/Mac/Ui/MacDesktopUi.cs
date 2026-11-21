using Avalonia;
using Avalonia.Controls;
using Zoo.Platform.Ui;

namespace Zoo.Platform.Mac.Ui;

public sealed class MacDesktopUi : IDesktopUiPlatform
{
    public AppBuilder UsePlatform(AppBuilder builder, IReadOnlyList<string> arguments) => builder.UseAvaloniaNative();
    public IOverlayBackdrop? CreateOverlayBackdrop(Window front) => null;
}
