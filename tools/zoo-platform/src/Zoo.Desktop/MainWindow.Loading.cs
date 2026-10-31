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
    private static readonly string[] LoadingQuips =
    [
        "正在给狮子梳一个不服输的发型…",
        "正在劝熊猫先放下手里的竹子…",
        "正在确认河豚不是被气鼓的…",
        "正在把猫的键盘踩踏记录撤回…",
        "正在提醒乌龟：今天不用跑第一…",
        "正在和狐狸核对第八百个小心思…",
        "正在给刺猬安排一个不扎人的座位…",
        "正在请孔雀收起挡住屏幕的尾巴…",
        "正在通知猫头鹰：这班还没下…",
        "正在清点动物，怎么又多了一只猫…"
    ];
    private DispatcherTimer? _loadingAnimationTimer;
    private int _loadingAnimationStep;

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
        C<TextBlock>("LoadingQuipText").Text = LoadingQuips[_loadingAnimationStep / 5 % LoadingQuips.Length];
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
