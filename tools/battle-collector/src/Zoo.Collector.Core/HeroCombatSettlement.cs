namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    private sealed class HeroCombatSettlement(string session, int gameRound, int heroId, string? heroCardId,
        int health, int armor, int finalHealth, int finalArmor, PlayerStateSource source, ReplayBlock[] contexts)
    {
        public string Session = session;
        public int Round = gameRound, HeroId = heroId, Health = health, Armor = armor;
        public int FinalHealth = finalHealth, FinalArmor = finalArmor;
        public string? HeroCardId = heroCardId;
        public PlayerStateSource Source = source;
        public ReplayBlock[] Contexts = contexts;
    }
    private readonly Dictionary<int, HeroCombatSettlement> pendingHeroSettlements = [];

    // Opponent combat heroes are temporary copies. Their persistent leaderboard
    // hero receives the same damage after ATTACK has closed, sometimes through
    // separate DAMAGE and ARMOR updates. Keep the observed attack's exact state,
    // not just the current pairing, to recognize that delayed settlement.
    private void RememberHeroCombatSettlement(int? healthBefore, int? armorBefore, Entity defender, CombatSummary result)
    {
        if (Owner(defender) is not int playerId) return;
        pendingHeroSettlements.Remove(playerId);
        if (coverageGap || phase != "combat" || result.DamageApplied is not > 0
            || result.Outcome is not ("win" or "loss") || result.Source is not { Kind: "hero_attack" } source
            || healthBefore is not int health || armorBefore is not int armor
            || defender.Hp is not int finalHealth || ObservedArmor(defender) is not int finalArmor
            || !lastPlayerStates.TryGetValue(playerId, out var persistent)
            || persistent.HeroEntityId is not int heroId || heroId == defender.Id
            || persistent.HeroCardId != defender.CardId || persistent.Health != health || persistent.Armor != armor
            || !entities.TryGetValue(heroId, out var hero) || !PersistentHistoryHero(hero)) return;
        pendingHeroSettlements[playerId] = new(sessionId!, round, heroId, persistent.HeroCardId,
            health, armor, finalHealth, finalArmor,
            source with { Evidence = "matched_persistent_hero_attack_settlement" }, blockContexts.ToArray());
    }

    private PlayerStateSource? ResolveHeroCombatSettlement(PlayerSnapshot? before, PlayerSnapshot after, PlayerStateSource? source)
    {
        if (!pendingHeroSettlements.TryGetValue(after.PlayerId, out var pending)) return source;
        if (coverageGap || phase != "combat" || pending.Round != round || pending.Session != sessionId
            || before?.HeroEntityId != pending.HeroId || after.HeroEntityId != pending.HeroId
            || after.HeroCardId != pending.HeroCardId)
        {
            pendingHeroSettlements.Remove(after.PlayerId); return source;
        }
        if (before.Health == after.Health && before.Armor == after.Armor) return source;
        // An enclosing context already open at the observed hero attack may also
        // enclose its settlement. A newly entered effect (e.g. demon self damage
        // or a coin purchase) must keep its own source even for equal damage.
        var sourceContext = source is { Kind: "block_context" } ? blockContexts.FirstOrDefault(context =>
            context.ActorEntityId == source.ActorEntityId && context.TargetEntityId == source.TargetEntityId
            && source.Evidence == "active_" + context.BlockType.ToLowerInvariant() + "_context") : null;
        var sameContext = sourceContext != null && pending.Contexts.Any(previous => ReferenceEquals(previous, sourceContext));
        var valid = (source == null || sameContext)
            && before.Health == pending.Health && before.Armor == pending.Armor
            && after.Health is int health && after.Armor is int armor
            && (health == pending.Health || health == pending.FinalHealth)
            && (armor == pending.Armor || armor == pending.FinalArmor)
            && health <= pending.Health && armor <= pending.Armor;
        if (!valid) { pendingHeroSettlements.Remove(after.PlayerId); return source; }
        pending.Health = after.Health!.Value; pending.Armor = after.Armor!.Value;
        if (pending.Health == pending.FinalHealth && pending.Armor == pending.FinalArmor)
            pendingHeroSettlements.Remove(after.PlayerId);
        return pending.Source;
    }
}
