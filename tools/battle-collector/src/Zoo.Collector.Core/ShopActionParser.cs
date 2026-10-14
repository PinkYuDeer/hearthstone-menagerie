using System.Text.RegularExpressions;

namespace Zoo.Collector.Core;

/// <summary>A server Power history action, rather than a guess from a card leaving PLAY.</summary>
public sealed record ShopActionSignal(string Action, string ActorReference, string TargetReference,
    int? ActorEntityId, int? ControllerId, string ActionCardId, int? TargetEntityId,
    string? TargetCardId, string? TargetName, int? TavernTier, string Evidence);

/// <summary>
/// Recognizes the action buttons in authoritative GameState PLAY blocks. POWER/TRIGGER blocks
/// also invoke these buttons for effects and initial shop setup, so they are deliberately excluded.
/// ControllerId identifies the visible controller; the engine must map it to the actual BG player.
/// </summary>
public static class ShopActionParser
{
    private static readonly Regex Play = new(@"BLOCK_START BlockType=PLAY Entity=(.+?) EffectCardId=.*? Target=(.+?)(?: SubOption=|$)", RegexOptions.Compiled | RegexOptions.CultureInvariant);
    private static readonly Regex Upgrade = new(@"^TB_BaconShopTechUp0([2-7])_Button$", RegexOptions.Compiled | RegexOptions.CultureInvariant);

    public static ShopActionSignal? Parse(string line)
    {
        if (!line.Contains("GameState.DebugPrintPower()", StringComparison.Ordinal)) return null;
        var match = Play.Match(line);
        if (!match.Success) return null;
        var actor = match.Groups[1].Value.Trim();
        var target = match.Groups[2].Value.Trim();
        var cardId = Field(actor, @"\bcardId=(\S+)");
        if (cardId == null) return null;
        var tier = Upgrade.Match(cardId);
        var action = cardId switch
        {
            "TB_BaconShop_DragSell" => "sell_minion",
            "TB_BaconShop_DragBuy" => "buy_minion",
            "TB_BaconShop_DragBuy_Spell" => "buy_spell",
            "TB_BaconShopLockAll_Button" => "toggle_shop_freeze",
            "TB_BaconShop_8p_Reroll_Button" or "TB_BaconShop_1p_Reroll_Button" => "refresh_shop",
            _ when tier.Success => "upgrade_tavern",
            _ => null
        };
        if (action == null) return null;
        var targetId = Id(target);
        // No target means there is no identifiable sold minion; preserve raw evidence elsewhere.
        if (action is "sell_minion" or "buy_minion" or "buy_spell" && targetId == null) return null;
        var targetCardId = Field(target, @"\bcardId=(\S+)");
        return new ShopActionSignal(action, actor, target, Id(actor), Number(actor, @"\bplayer=(\d+)"),
            cardId, targetId, targetCardId,
            CardNameCatalog.Resolve(targetCardId) ?? Field(target, @"entityName=(.*?)\s+id="),
            tier.Success ? int.Parse(tier.Groups[1].Value) : null, "gamestate_play_block");
    }

    private static int? Id(string text) => int.TryParse(text, out var id) ? id > 0 ? id : null : Number(text, @"\bid=(\d+)");
    private static int? Number(string text, string pattern) => int.TryParse(Field(text, pattern), out var number) ? number : null;
    private static string? Field(string text, string pattern)
    {
        var match = Regex.Match(text, pattern, RegexOptions.CultureInvariant);
        return match.Success && match.Groups[1].Value.Length > 0 ? match.Groups[1].Value : null;
    }
}
