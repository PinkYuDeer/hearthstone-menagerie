using Avalonia;
using Avalonia.Controls;

namespace Zoo.Platform.Ui;

/// <summary>界面的窗口后端与叠层窗口。</summary>
public interface IDesktopUiPlatform
{
    /// <summary>给界面选用本平台的窗口后端与渲染方式。</summary>
    AppBuilder UsePlatform(AppBuilder builder, IReadOnlyList<string> arguments);

    /// <summary>为叠层窗口建立不抢点击的原生毛玻璃背板；平台不支持时返回 null。</summary>
    IOverlayBackdrop? CreateOverlayBackdrop(Window front);
}

/// <summary>叠层窗口后面的一块原生背板。</summary>
public interface IOverlayBackdrop
{
    bool NativeBlurActive { get; }

    bool IsVisible { get; }

    /// <summary>跟随前景窗口的位置与大小。</summary>
    void Synchronize(PixelPoint anchor, Rect glass, double scale);

    void Close();
}
