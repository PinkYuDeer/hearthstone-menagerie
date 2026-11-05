using Avalonia;
using Avalonia.Controls;
using Avalonia.Input;
using Avalonia.Layout;
using Avalonia.Media;

namespace Zoo.Desktop;

internal sealed class CloseChoiceDialog : Window
{
    private readonly CloseBehaviorStore _store;
    internal CheckBox RememberChoice { get; }
    internal Button ExitButton { get; }
    internal Button MinimizeButton { get; }
    internal Button CancelButton { get; }
    internal TextBlock SaveError { get; }

    internal CloseChoiceDialog(CloseBehaviorStore store)
    {
        _store = store;
        Title = "关闭主界面";
        Icon = WebsiteBrand.CreateIcon();
        Width = 510; Height = 270;
        CanResize = false;
        ShowInTaskbar = false;
        WindowStartupLocation = WindowStartupLocation.CenterOwner;
        var content = new StackPanel { Margin = new Thickness(26, 23), Spacing = 17 };
        content.Children.Add(new TextBlock { Text = "关闭主界面后，要如何运行？", FontSize = 20, FontWeight = FontWeight.Medium });
        var description = new TextBlock
        {
            Text = "最小化到托盘后，伴侣会继续采集与同步。\n退出应用会先停止采集，确认后台退出后关闭。",
            FontSize = 12, LineHeight = 22, TextWrapping = TextWrapping.Wrap,
            Foreground = new SolidColorBrush(Color.Parse("#B6ACA0"))
        };
        content.Children.Add(description);
        RememberChoice = new CheckBox { Content = "记住此次选择，下次关闭时直接执行", Name = "RememberCloseChoice" };
        content.Children.Add(RememberChoice);
        SaveError = new TextBlock
        {
            Text = "未能记住此次选择，请取消勾选后重试。", IsVisible = false,
            FontSize = 11, TextWrapping = TextWrapping.Wrap,
            Foreground = new SolidColorBrush(Color.Parse("#E5BA91"))
        };
        content.Children.Add(SaveError);
        var buttons = new Grid { ColumnDefinitions = new ColumnDefinitions("*,Auto,Auto"), ColumnSpacing = 10 };
        var cancel = CancelButton = new Button { Content = "取消", HorizontalAlignment = HorizontalAlignment.Left, IsCancel = true };
        ExitButton = new Button { Content = "退出应用", Name = "CloseChoiceExit" };
        MinimizeButton = new Button { Content = "最小化到托盘", Name = "CloseChoiceMinimize" };
        MinimizeButton.Classes.Add("primary");
        cancel.Click += (_, _) => Close();
        ExitButton.Click += (_, _) => Choose(CloseBehavior.Exit);
        MinimizeButton.Click += (_, _) => Choose(CloseBehavior.MinimizeToTray);
        Grid.SetColumn(ExitButton, 1); Grid.SetColumn(MinimizeButton, 2);
        buttons.Children.Add(cancel); buttons.Children.Add(ExitButton); buttons.Children.Add(MinimizeButton);
        content.Children.Add(buttons);
        Content = content;
        KeyDown += (_, e) => { if (e.Key == Key.Escape) { e.Handled = true; Close(); } };
    }

    private void Choose(CloseBehavior behavior)
    {
        var remember = RememberChoice.IsChecked == true;
        if (remember)
        {
            try { _store.Save(behavior); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            { SaveError.IsVisible = true; return; }
        }
        Close(new CloseChoice(behavior, remember));
    }
}
