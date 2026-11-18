using System.Runtime.InteropServices;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.Platform;
using Avalonia.Media;
using Zoo.Platform.Ui;

namespace Zoo.Platform.Windows.Ui;

/// <summary>
/// A small circular native backdrop behind the liquid. The main transparent
/// window keeps its generous pointer target; Windows blurs only this circle,
/// never the transparent rectangle around it. No desktop pixels are captured.
/// </summary>
internal sealed class OrbGlassBackdrop : Window, IOverlayBackdrop
{
    private readonly Window _front;
    private bool _unavailable;
    private bool _ordered;
    public bool NativeBlurActive => ActualTransparencyLevel == WindowTransparencyLevel.AcrylicBlur;

    public OrbGlassBackdrop(Window front)
    {
        _front = front;
        Width = Height = 42; MinWidth = MinHeight = 0;
        WindowDecorations = WindowDecorations.None;
        CanResize = false; ShowActivated = false; ShowInTaskbar = false; Topmost = true;
        WindowStartupLocation = WindowStartupLocation.Manual;
        Background = Brushes.Transparent;
        TransparencyBackgroundFallback = Brushes.Transparent;
        TransparencyLevelHint = [WindowTransparencyLevel.AcrylicBlur, WindowTransparencyLevel.Transparent];
        // A backdrop is visual only and must never steal a click or focus.
        Win32Properties.AddWindowStylesCallback(this, (style, exStyle) => (style, exStyle | 0x20u | 0x08000000u | 0x80u));
        Win32Properties.AddWndProcHookCallback(this, IgnorePointer);
    }

    public void Synchronize(PixelPoint anchor, Rect glass, double scale)
    {
        if (_unavailable) return;
        var position = new PixelPoint(anchor.X + (int)Math.Round(glass.X * scale), anchor.Y + (int)Math.Round(glass.Y * scale));
        if (Math.Abs(Width - glass.Width) > .01) Width = Height = glass.Width;
        if (Position != position) Position = position;
        if (!IsVisible) Show();
        // An unsupported compositor is a clean transparent fallback, not a
        // square blur panel. Do not retry GPU creation or acquire screen data.
        if (!NativeBlurActive) { _unavailable = true; Hide(); return; }
        if (!_ordered && TryGetPlatformHandle() is { } back && _front.TryGetPlatformHandle() is { } front)
            _ordered = SetWindowPos(back.Handle, front.Handle, 0, 0, 0, 0, 0x0010 | 0x0001 | 0x0002);
    }

    private static IntPtr IgnorePointer(IntPtr handle, uint message, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (message == 0x0084) { handled = true; return new IntPtr(-1); } // HTTRANSPARENT
        if (message == 0x0021) { handled = true; return new IntPtr(3); } // MA_NOACTIVATE
        return IntPtr.Zero;
    }

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPos(IntPtr window, IntPtr insertAfter, int x, int y, int width, int height, uint flags);
}
