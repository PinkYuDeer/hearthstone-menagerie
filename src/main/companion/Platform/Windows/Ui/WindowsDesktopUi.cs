using System.Runtime.Versioning;
using Avalonia;
using Avalonia.Controls;
using Zoo.Platform.Ui;

[assembly: SupportedOSPlatform("windows")]

namespace Zoo.Platform.Windows.Ui;

/// <summary>Win32 窗口后端；只有叠层窗口进程用 GPU 合成，其余窗口保持软件渲染。</summary>
public sealed class WindowsDesktopUi : IDesktopUiPlatform
{
    public AppBuilder UsePlatform(AppBuilder builder, IReadOnlyList<string> arguments)
    {
        builder = builder.UseWin32();
        // Only the separate overlay process needs a native backdrop. Ordinary
        // forms and the collector keep their existing software rendering.
        if (arguments.Contains("--overlay") && !arguments.Contains("--software-rendering"))
        {
            return builder.With(new Win32PlatformOptions
            {
                RenderingMode = [Win32RenderingMode.AngleEgl, Win32RenderingMode.Software],
                CompositionMode = [Win32CompositionMode.WinUIComposition, Win32CompositionMode.RedirectionSurface],
                WinUICompositionBackdropCornerRadius = 256
            });
        }
        if (!arguments.Contains("--gpu-rendering"))
            return builder.With(new Win32PlatformOptions { RenderingMode = [Win32RenderingMode.Software] });
        return builder;
    }

    public IOverlayBackdrop? CreateOverlayBackdrop(Window front) => new OrbGlassBackdrop(front);
}
