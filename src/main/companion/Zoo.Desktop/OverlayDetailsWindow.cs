using Avalonia.Controls;
using Avalonia.Media;

namespace Zoo.Desktop;

/// <summary>Details have their own surface so hover never resizes or relocates the orb.</summary>
internal sealed class OverlayDetailsWindow : Window
{
    public OverlayDetailsWindow(Control content)
    {
        Title = "动物园 · 当前任务";
        WindowDecorations = WindowDecorations.None;
        CanResize = false; ShowActivated = false; ShowInTaskbar = false; Topmost = true;
        WindowStartupLocation = WindowStartupLocation.Manual;
        MinWidth = MinHeight = 0;
        Background = Brushes.Transparent;
        TransparencyBackgroundFallback = Brushes.Transparent;
        TransparencyLevelHint = [WindowTransparencyLevel.Transparent];
        Content = content;
    }
}
