using Avalonia;

namespace Zoo.Desktop;

internal static class Program
{
    internal static string[] Arguments { get; private set; } = [];
    [STAThread]
    public static void Main(string[] args)
    {
        Arguments = WorkspaceLaunch.ResolveArguments(args, AppContext.BaseDirectory);
        BuildAvaloniaApp().StartWithClassicDesktopLifetime(args);
    }

    public static AppBuilder BuildAvaloniaApp()
    {
        var builder = AppBuilder.Configure<App>().UseHarfBuzz().UseWin32().UseSkia().WithInterFont().LogToTrace();
        // These windows contain static text and forms. A software framebuffer avoids
        // keeping a separate D3D/ANGLE device and texture cache alive in each UI process.
        if (OperatingSystem.IsWindows() && !Arguments.Contains("--gpu-rendering"))
            builder.With(new Win32PlatformOptions { RenderingMode = [Win32RenderingMode.Software] });
        return builder;
    }
}
