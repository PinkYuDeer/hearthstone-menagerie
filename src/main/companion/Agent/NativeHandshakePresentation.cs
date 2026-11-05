namespace Zoo.Agent;

// Only known authority codes select UI copy. Never expose arbitrary response
// messages, room identities or game/session identifiers through local status.
internal static class NativeHandshakePresentation
{
    internal static (string ConnectionState, string Message) For(string state, string? reason) => reason switch
    {
        "another_game_in_round" or "different_game_in_round" => ("paused",
            "当前房间仍绑定上一场对局，等待裁判重开本局或进入下一局；本场尚未同步。"),
        "saved_game_closed" => ("paused",
            "上一场对局已关闭，正在完成同步并等待下一场。"),
        "game_started_before_membership" => ("paused",
            "本场对局开始于入座之前，无法同步到当前房间；请入座后开始新对局。"),
        null or "game_without_unique_membership" when state == "ambiguous_room" => ("ambiguous_room",
            "当前账户同时位于多个房间，请先在网站确认唯一入座房间；本场尚未同步。"),
        null or "game_without_unique_membership" when state == "waiting_room" => ("waiting_room",
            "尚未找到当前账户的入座房间，请先在网站入座；本场尚未同步。"),
        _ => ("waiting_room", "房间连接暂未确认，正在自动重试；本场尚未同步。")
    };
}
