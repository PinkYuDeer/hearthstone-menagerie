using Avalonia;
using Zoo.Platform.Ui;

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
        var platform = DesktopPlatforms.Current;
        using var session = new AgentSession(Arguments, platform);
        using var overlay = Arguments.Contains("--overlay")
            ? new OverlayInstance(session.DataDirectory, session.ServerUrl, platform) : null;
        if (overlay is { IsPrimary: false }) return;
        bool isolated = Arguments.Contains("--overlay") || Arguments.Contains("--smoke-ui")
            || AgentSession.ArgumentValue(Arguments, "--preview-scene") is not null || AgentSession.ArgumentValue(Arguments, "--screenshot") is not null;
        if (!isolated)
        {
            if (callback is null) CompanionActivation.RegisterPackagedProtocol(AppContext.BaseDirectory, platform);
            Activation = new CompanionActivation(session.DataDirectory, session.ServerUrl, platform);
            if (!Activation.IsPrimary) { Activation.Forward(state); Activation.Dispose(); Activation = null; return; }
        }
        try { BuildAvaloniaApp().StartWithClassicDesktopLifetime(Arguments); }
        finally { Activation?.Dispose(); Activation = null; }
    }

    public static AppBuilder BuildAvaloniaApp() => BuildAvaloniaApp(DesktopPlatforms.Ui, Arguments);

    internal static AppBuilder BuildAvaloniaApp(IDesktopUiPlatform ui, IReadOnlyList<string> arguments)
    {
        var builder = ui.UsePlatform(AppBuilder.Configure<App>(), arguments);
        return builder.UseSkia().UseHarfBuzz().WithInterFont().LogToTrace();
    }
}
