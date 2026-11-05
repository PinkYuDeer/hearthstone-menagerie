using Avalonia.Controls;
using Avalonia.Platform;

namespace Zoo.Desktop;

public static class WebsiteBrand
{
    public static WindowIcon CreateIcon()
    {
        using var stream = AssetLoader.Open(new Uri("avares://Zoo.Desktop/Assets/zoo-logo.ico"));
        return new WindowIcon(stream);
    }
}
