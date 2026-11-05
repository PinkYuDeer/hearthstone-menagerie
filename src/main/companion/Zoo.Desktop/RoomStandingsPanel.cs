using System.Text.Json;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;

namespace Zoo.Desktop;

/// <summary>Shared by the production home, overlay and isolated preview scenes.</summary>
public sealed class RoomStandingsPanel : Border
{
    private string? _fingerprint;
    public RoomStandingsPanel()
    {
        IsVisible = false;
        Background = Brush("#25221D"); BorderBrush = Brush("#484036"); BorderThickness = new Thickness(1);
        CornerRadius = new CornerRadius(8); Padding = new Thickness(20);
    }

    public void Clear()
    {
        _fingerprint = null; Child = null; IsVisible = false;
    }

    public void Render(JsonElement status, JsonElement context)
    {
        var view = RoomLifecyclePresentation.Read(status, context);
        if (view is null) { Clear(); return; }
        var fingerprint = context.GetRawText();
        if (_fingerprint == fingerprint) return;
        _fingerprint = fingerprint;
        var body = new StackPanel { Spacing = 14 };
        var heading = new Grid { ColumnDefinitions = new ColumnDefinitions("*,Auto") };
        heading.Children.Add(Label(view.State == "finished" && !view.Provisional ? "最终总榜" : "房间总榜", 15, "#F0EDE7", FontWeight.Medium));
        var badge = Label(view.Provisional ? "暂定 · 同步中" : "已同步", 10, "#C6BAA4");
        badge.VerticalAlignment = VerticalAlignment.Center; Grid.SetColumn(badge, 1); heading.Children.Add(badge);
        body.Children.Add(heading);
        var showRound = view.Standings.Any(row => row.RoundScore.HasValue);
        body.Children.Add(Row("排名", "玩家", showRound ? "本局" : null, "总分", false, true));
        foreach (var row in view.Standings)
            body.Children.Add(Row(row.Rank?.ToString() ?? "—", row.Name + (row.IsOwn ? " · 我" : ""),
                showRound ? RoomLifecyclePresentation.Score(row.RoundScore) : null,
                RoomLifecyclePresentation.Score(row.Total), row.IsOwn));
        if (view.Standings.Length == 0) body.Children.Add(Label("榜单同步后会显示在这里。", 12, "#A99F92"));
        if (view.Provisional) body.Children.Add(Label("还有记录待核对，积分与排名可能更新。", 11, "#A99F92"));
        Child = body; IsVisible = true;
    }

    private static Control Row(string rank, string name, string? round, string total, bool own, bool header = false)
    {
        var grid = new Grid { ColumnDefinitions = new ColumnDefinitions(round is null ? "34,*,54" : "34,*,48,54"), ColumnSpacing = 8 };
        var color = header ? "#A99F92" : own ? "#E1C5A6" : "#E0D8CB";
        grid.Children.Add(Label(rank, header ? 10 : 12, color));
        var player = Label(name, header ? 10 : 12, color, own ? FontWeight.SemiBold : FontWeight.Normal);
        Grid.SetColumn(player, 1); grid.Children.Add(player);
        if (round is not null)
        {
            var score = Label(round, header ? 10 : 12, color); score.HorizontalAlignment = HorizontalAlignment.Right;
            Grid.SetColumn(score, 2); grid.Children.Add(score);
        }
        var sum = Label(total, header ? 10 : 12, color, own ? FontWeight.SemiBold : FontWeight.Normal);
        sum.HorizontalAlignment = HorizontalAlignment.Right; Grid.SetColumn(sum, round is null ? 2 : 3); grid.Children.Add(sum);
        return new Border { Child = grid, Background = own ? Brush("#332C23") : Brushes.Transparent,
            Padding = new Thickness(8, header ? 0 : 8), CornerRadius = new CornerRadius(5) };
    }

    private static TextBlock Label(string text, double size, string color, FontWeight? weight = null) => new()
    {
        Text = text, FontSize = size, Foreground = Brush(color), FontWeight = weight ?? FontWeight.Normal,
        TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Center
    };
    private static SolidColorBrush Brush(string color) => new(Color.Parse(color));
}
