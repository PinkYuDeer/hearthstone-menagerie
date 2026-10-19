using Avalonia;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Markup.Xaml;

namespace Zoo.Desktop;

public sealed partial class App : Application
{
    private DesktopTray? _tray;
    public override void Initialize() => AvaloniaXamlLoader.Load(this);
    public override void OnFrameworkInitializationCompleted()
    {
        if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
        {
            var session = new AgentSession(Program.Arguments);
            if (Program.Arguments.Contains("--overlay"))
                desktop.MainWindow = new OverlayWindow(session);
            else
            {
                var window = new MainWindow(session);
                desktop.MainWindow = window;
                _tray = new DesktopTray(this, desktop, window, session);
            }
        }
        base.OnFrameworkInitializationCompleted();
    }
}
