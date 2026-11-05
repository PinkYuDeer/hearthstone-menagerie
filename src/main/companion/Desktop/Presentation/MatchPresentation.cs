using System.Text.Json;

namespace Zoo.Desktop;

public static class MatchPresentation
{
    public static bool IsObservedGame(JsonElement status, JsonElement summary)
    {
        if (status.ValueKind != JsonValueKind.Object || summary.ValueKind != JsonValueKind.Object) return false;
        string session = status.Text("gameSessionId"), room = status.Text("roomId");
        bool sameSession = summary.Text("gameSessionId") == session || summary.Items("gameSessionAliases")
            .Any(alias => alias.ValueKind == JsonValueKind.String && alias.GetString() == session);
        if (!ConnectionPresentation.HasAccount(status) || !ConnectionPresentation.CanEnterWorkspace(status)
            || session.Length == 0 || room.Length == 0 || summary.Text("roomId") != room
            || !sameSession) return false;
        // A restarted companion cannot present an old server snapshot as a
        // game observed by this process. Completed observed games remain reviewable.
        return status.Flag("gameActive") || status.Text("gamePhase") is "complete" or "ended";
    }

    public static string Phase(string phase) => phase switch
    {
        "waiting" => "等待开局", "hero_selection" => "选择英雄", "recruit" or "recruitment" => "招募阶段", "combat" => "战斗阶段",
        "complete" or "ended" => "本局结束", "postgame" => "赛后结算", _ => "状态更新中"
    };

    public static string Status(string status) => status switch
    {
        "waiting_for_game" => "等待游戏开始", "identity_pending" => "正在确认本局身份",
        "collecting" => "正在记录本局", "review_required" => "需要核对本局记录",
        "completed" => "本局记录已完成", _ => "状态更新中"
    };

    public static string Room(JsonElement summary)
    {
        var room = summary.Text("roomTitle", "当前房间");
        return summary.Number("gameRound") > 0 ? $"{room} · 第 {summary.Number("gameRound")} 回合" : room;
    }
}
