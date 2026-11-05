using Avalonia;

namespace Zoo.Desktop;

internal static class Program
{
    internal static string[] Arguments { get; private set; } = [];
    internal static CompanionActivation? Activation { get; private set; }
    [STAThread]
    public static void Main(string[] args)
    {
        string? callback = args.FirstOrDefault(value => value.StartsWith("zoo-companion:", StringComparison.OrdinalIgnoreCase));
        string? state = callback is null ? null : CompanionActivation.ParseState(callback);
        if (callback is not null && (state is null || args.Length != 1)) return;
        Arguments = WorkspaceLaunch.ResolveArguments(callback is null ? args : [], AppContext.BaseDirectory);
        using var session = new AgentSession(Arguments);
        using var overlay = Arguments.Contains("--overlay") ? new OverlayInstance(session.DataDirectory, session.ServerUrl) : null;
        if (overlay is { IsPrimary: false }) return;
        bool isolated = Arguments.Contains("--overlay") || Arguments.Contains("--smoke-ui")
            || AgentSession.ArgumentValue(Arguments, "--preview-scene") is not null || AgentSession.ArgumentValue(Arguments, "--screenshot") is not null;
        if (!isolated)
        {
            if (callback is null) CompanionActivation.RegisterPackagedProtocol(AppContext.BaseDirectory);
            Activation = new CompanionActivation(session.DataDirectory, session.ServerUrl);
            if (!Activation.IsPrimary) { Activation.Forward(state); Activation.Dispose(); Activation = null; return; }
        }
        try { BuildAvaloniaApp().StartWithClassicDesktopLifetime(Arguments); }
        finally { Activation?.Dispose(); Activation = null; }
    }

    public static AppBuilder BuildAvaloniaApp()
    {
        var builder = AppBuilder.Configure<App>().UseWin32().UseSkia().UseHarfBuzz().WithInterFont().LogToTrace();
        if (OperatingSystem.IsWindows())
        {
            // Only the separate overlay process needs a native backdrop. Ordinary
            // forms and the collector keep their existing software rendering.
            if (Arguments.Contains("--overlay") && !Arguments.Contains("--software-rendering"))
                builder.With(new Win32PlatformOptions
                {
                    RenderingMode = [Win32RenderingMode.AngleEgl, Win32RenderingMode.Software],
                    CompositionMode = [Win32CompositionMode.WinUIComposition, Win32CompositionMode.RedirectionSurface],
                    WinUICompositionBackdropCornerRadius = 256
                });
            else if (!Arguments.Contains("--gpu-rendering"))
                builder.With(new Win32PlatformOptions { RenderingMode = [Win32RenderingMode.Software] });
        }
        return builder;
    }
}
