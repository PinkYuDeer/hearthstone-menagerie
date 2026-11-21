namespace Zoo.Collector.Core;

// combat_trace: each attack and outer combat effect with the boards before and after it.
public sealed partial class CollectorEngine
{
    private sealed class CombatBatch(string action, Entity? actor, Entity? target, BattleSnapshot before)
    {
        public string Action = action;
        public int? ActorId = actor?.Id, TargetId = target?.Id;
        public string? ActorCardId = actor?.CardId, ActorName = actor == null ? null : CardNameCatalog.Resolve(actor.CardId) ?? actor.Name;
        public string? TargetCardId = target?.CardId, TargetName = target == null ? null : CardNameCatalog.Resolve(target.CardId) ?? target.Name;
        public BattleSnapshot Before = before;
        public readonly List<ReplayEntityDelta> Changes = [];
        public readonly List<CombatStep> Steps = [];
        public readonly List<ReplayBlock> Effects = [];
    }
    private readonly Dictionary<int, CombatBatch> combatTraces = [];
    private static readonly HashSet<string> DefaultZeroKeywords = new(StringComparer.Ordinal)
    {
        "TAUNT", "DIVINE_SHIELD", "DIVINE_SHIELD_DAMAGE", "REBORN", "WINDFURY", "MEGA_WINDFURY", "STEALTH", "VENOMOUS",
        "POISONOUS", "LIFESTEAL", "DEATHRATTLE", "CANT_ATTACK", "BACON_RALLY", "HAS_DARK_GIFT", "PREMIUM", "ARMOR", "DAMAGE"
    };
    private static string? TracePreviousValue(Entity entity, string tag, string? previous) => previous
        ?? (entity.DefinitionComplete && DefaultZeroKeywords.Contains(tag) ? "0" : null);
    private int? ObservedArmor(Entity hero) => hero.Number("ARMOR")
        ?? (hero.DefinitionComplete && hero.Number("HEALTH") != null ? 0 : null);
    private PlayerStateSource? PlayerSource(Entity affected)
    {
        if (attack is { } heroAttack && entities.TryGetValue(heroAttack.Defender, out var defender)
            && (defender.Id == affected.Id || affected.PlayerId is > 0 && Owner(defender) == affected.PlayerId)
            && entities.TryGetValue(heroAttack.Attacker, out var attacker) && attacker.Hero && defender.Hero)
            return new("hero_attack", attacker.Id, defender.Id, attacker.CardId,
                Snapshot(attacker).Name, Snapshot(defender).Name, "matched_hero_attack");
        var context = blockContexts.FirstOrDefault(block => block.ActorEntityId != null
            && block.BlockType is "PLAY" or "POWER" or "TRIGGER"
            && (block.TargetEntityId == affected.Id || block.ActorEntityId == affected.Id || block.TargetEntityId == null));
        if (context?.ActorEntityId is not int actorId || !entities.TryGetValue(actorId, out var actor)) return null;
        var target = context.TargetEntityId is int targetId && entities.TryGetValue(targetId, out var value) ? value : null;
        // This records association with an observed block. It does not assert that
        // the innermost trigger is the original cause of every downstream effect.
        return new("block_context", actorId, context.TargetEntityId, actor.CardId,
            Snapshot(actor).Name, target == null ? null : Snapshot(target).Name, "active_" + context.BlockType.ToLowerInvariant() + "_context");
    }
    private BattleSnapshot CombatState(string trigger)
    {
        var opponent = Opponent();
        EntitySnapshot[] Board(int? owner) => owner == null ? [] : entities.Values
            .Where(e => e.Tag("CARDTYPE") is "MINION" or "4" && e.Tag("ZONE") is "PLAY" or "1"
                && Owner(e) == owner && !string.IsNullOrEmpty(e.CardId))
            .OrderBy(e => e.Number("ZONE_POSITION")).ThenBy(e => e.Id).Select(Snapshot).ToArray();
        return new(round, phase, localPlayer, opponent, Board(localPlayer), Board(opponent), HistoryPlayers(),
            coverageGap ? "coverage_gap" : localPlayer == null ? "view_identity_unknown" : "observed_combat",
            Perspective(), trigger);
    }
    private void BeginCombatTrace(string type, Entity? actor, Entity? target)
    {
        if (!active || !combatOpen || phase != "combat") return;
        var trinket = actor != null && type is "TRIGGER" or "POWER" && ProviderKind(actor) == "trinket";
        var sameActivation = trinket && combatTraces.Values.Any(batch => batch.Action == "trinket_trigger" && batch.ActorId == actor!.Id);
        if (type is "ATTACK" or "DEATHS" || blocks.Count == 1 && type is "POWER" or "TRIGGER" || trinket && !sameActivation)
            combatTraces[blocks.Count] = new(type == "ATTACK" ? "attack" : trinket ? "trinket_trigger" : "combat_effect",
                actor, target, CombatState("before_" + type.ToLowerInvariant()));
        foreach (var batch in combatTraces.Values) batch.Effects.Add(blockContexts.Peek());
    }
    private void UpdateCombatTraceTarget(int targetId)
    {
        if (!combatTraces.TryGetValue(blocks.Count, out var batch) || batch.TargetId != null) return;
        var target = Get(targetId); batch.TargetId = targetId;
        batch.TargetCardId = target.CardId; batch.TargetName = Snapshot(target).Name;
    }
    private void AfterCombatTag(Entity entity, string tag, string value, string? previous)
    {
        if (combatTraces.Count == 0 || !RecruitmentTags.Contains(tag) || string.IsNullOrEmpty(entity.CardId)) return;
        if (entity.Tag("ZONE") is "REMOVEDFROMGAME" or "5" || entity.Tag("TRANSIENT_ENTITY") == "1") return;
        if (!RealHero(entity) && entity.Tag("CARDTYPE") is not "MINION" and not "4") return;
        var delta = new ReplayEntityDelta(entity.Id, "tag", entity.CardId, Snapshot(entity).Name,
            entity.PlayerId, tag, value, TracePreviousValue(entity, tag, previous));
        foreach (var batch in combatTraces.Values) batch.Changes.Add(delta);
    }
    private void CompleteCombatTrace(int depth)
    {
        if (!combatTraces.Remove(depth, out var batch)) return;
        if (batch.Action == "combat_effect" && batch.Changes.Count == 0 && batch.Steps.Count == 0) return;
        EmitCombatTrace(new CombatTrace(batch.Action, batch.ActorId, batch.TargetId,
            batch.ActorCardId, batch.ActorName, batch.TargetCardId, batch.TargetName,
            batch.Before, CombatState("after_" + batch.Action), batch.Changes.ToArray(),
            batch.Action == "attack" ? "attack_block_end" : "outer_effect_block_end", batch.Steps.ToArray(), batch.Effects.ToArray(), ProcessTiming()));
    }
    private void EmitCombatTrace(CombatTrace trace) => Emit(EventKinds.CombatTrace, trace);
}
