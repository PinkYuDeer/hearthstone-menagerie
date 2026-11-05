using System.Globalization;
using System.Text.Json;

namespace Zoo.Desktop;

public sealed record RoomStanding(string PlayerId, string Name, int? Rank, decimal? Total, decimal? RoundScore, bool IsOwn);

public sealed record RoomLifecycleView(string State, string Stage, string Hint, int? OwnPlacement,
    int? PendingInformationCount, bool NeedsInformation, bool Provisional, RoomStanding[] Standings);

/// <summary>Room lifecycle is authoritative even while the local game log still reports combat.</summary>
public static class RoomLifecyclePresentation
{
    public static bool ClearsAnimal(JsonElement context) => context.Text("phase") is "postgame" or "settlement" or "finished"
        || context.Text("lifecycleState") is "postgame" or "settlement" or "finished";

    public static RoomLifecycleView? Read(JsonElement status, JsonElement context)
    {
        if (!HomePresentation.MatchesContext(status, context)) return null;
        var state = context.Text("lifecycleState", context.Text("phase"));
        if ((state is "" or "playing") && (context.Text("phase") is "postgame" or "settlement" or "finished")) state = context.Text("phase");
        if (state is not ("eliminated_needs_info" or "waiting_players" or "postgame" or "settlement" or "finished")) return null;
        var placement = PositiveInteger(context, "ownPlacement");
        var pending = NonNegativeInteger(context, "pendingOwnInformationCount");
        var needsInformation = state == "eliminated_needs_info" || pending > 0;
        var provisional = context.Flag("standingsProvisional");
        var place = placement is { } rank ? $"本局第 {rank} 名。" : "";
        var information = pending > 0 ? $"还有 {pending} 项资料待补充，请前往网页完成。" : "请前往网页核对并补充本局资料。";
        var stage = state switch
        {
            "eliminated_needs_info" => "本局已淘汰 · 待补资料",
            "waiting_players" => "等待其他玩家",
            "postgame" => "本局结束 · 赛后核对",
            "settlement" => "正在结算",
            _ => "比赛已结束"
        };
        var hint = place + (needsInformation ? information : state switch
        {
            "waiting_players" => "等待其他玩家结束本局，榜单会自动更新。",
            "postgame" => "正在核对本局记录，积分与排名会自动同步。",
            "settlement" => "房间积分与排名正在同步，请留意最新榜单。",
            _ => provisional ? "仍有记录待核对，请留意榜单的最新变化。" : "最终积分与排名已同步，可在网页查看完整记录。"
        });
        var player = context.Text("playerId");
        var standings = context.Items("standings")
            .Where(row => row.Text("playerId").Length > 0 && row.Text("name").Trim().Length > 0)
            .Select(row => new RoomStanding(row.Text("playerId"), row.Text("name").Trim(), PositiveInteger(row, "rank"),
                Decimal(row, "total"), Decimal(row, "roundScore"), row.Text("playerId") == player)).ToArray();
        return new RoomLifecycleView(state, stage, hint, placement, pending, needsInformation,
            provisional, standings);
    }

    public static string Score(decimal? value) => value?.ToString("0.############################", CultureInfo.InvariantCulture) ?? "—";

    private static int? PositiveInteger(JsonElement value, string key) => NonNegativeInteger(value, key) is > 0 and var number ? number : null;
    private static int? NonNegativeInteger(JsonElement value, string key) => value.ValueKind == JsonValueKind.Object &&
        value.TryGetProperty(key, out var field) && field.ValueKind == JsonValueKind.Number && field.TryGetInt32(out var number) && number >= 0 ? number : null;
    private static decimal? Decimal(JsonElement value, string key) => value.ValueKind == JsonValueKind.Object &&
        value.TryGetProperty(key, out var field) && field.ValueKind == JsonValueKind.Number && field.TryGetDecimal(out var number) ? number : null;
}
