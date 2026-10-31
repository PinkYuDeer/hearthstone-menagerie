using Avalonia.Controls;
using Avalonia.Controls.Primitives;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Threading;

namespace Zoo.Desktop;

public sealed partial class MainWindow
{
    private static readonly string[] LoadingAnimals =
        ["🦁", "🐻", "🐷", "🐮", "🐯", "🐭", "🐱", "🐼", "🦊", "🐴", "🐺", "🐗", "🐢", "🐡", "🐔", "🐟", "🦅", "🐍", "🕷️", "🦔", "🦚", "🦉"];
    private readonly LoadingQuipPool _loadingQuips = new();
    private DispatcherTimer? _loadingAnimationTimer;
    private int _loadingAnimationStep;
    private int _loadingQuipStep = -1;

    private void InitializeLoadingAnimation()
    {
        var animals = C<UniformGrid>("LoadingProgress");
        foreach (var animal in LoadingAnimals)
            animals.Children.Add(new TextBlock
            {
                Text = animal, FontFamily = new FontFamily("Segoe UI Emoji"), FontSize = 23,
                Width = 34, Height = 34, TextAlignment = TextAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center, Opacity = .3
            });
        _loadingAnimationTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(200) };
        _loadingAnimationTimer.Tick += (_, _) =>
        {
            _loadingAnimationStep++;
            RenderLoadingAnimation();
        };
        RenderLoadingAnimation();
        Closed += (_, _) => _loadingAnimationTimer.Stop();
    }

    private void RenderLoadingAnimation()
    {
        var animals = C<UniformGrid>("LoadingProgress");
        for (var index = 0; index < animals.Children.Count; index++)
            animals.Children[index].Opacity = index == _loadingAnimationStep % LoadingAnimals.Length ? 1 : .3;
        // Five 200ms animal steps make one second. Stage changes never reset
        // this independent caption, and retries start with a fresh queue.
        var quipStep = _loadingAnimationStep / 5;
        if (_loadingQuipStep == quipStep) return;
        _loadingQuipStep = quipStep;
        C<TextBlock>("LoadingQuipText").Text = _loadingQuips.Next();
    }

    private void SyncLoadingAnimation()
    {
        var running = !_updatesClosed && _initializing && !_backendUnavailable &&
            !_startupStatusCheckFailed && !_startupLauncherRefreshFailed && C<StackPanel>("LoadingPage").IsVisible;
        C<UniformGrid>("LoadingProgress").IsVisible = running;
        C<TextBlock>("LoadingQuipText").IsVisible = running;
        if (running) _loadingAnimationTimer?.Start();
        else _loadingAnimationTimer?.Stop();
    }

    private void SetLoadingStage(string stage) => C<TextBlock>("LoadingMessage").Text = stage;
}
