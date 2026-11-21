namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    private readonly HashSet<int> pendingProcessSpawns = [];
    private string? ProcessTiming()
    {
        foreach (var block in blockContexts)
        {
            var keyword = block.TriggerKeyword;
            if (keyword is "DEATHRATTLE" or "217") return "deathrattle";
            if (keyword is "BATTLECRY" or "218") return "battlecry";
            if (keyword is "START_OF_COMBAT" or "1531") return "start_of_combat";
            if (keyword is "END_OF_TURN_TRIGGER" or "3744") return "end_of_turn";
            if (keyword is "START_OF_TURN_TRIGGER") return "start_of_turn";
            if (keyword is "BACON_RALLY") return "rally";
            if (keyword is "AVENGE") return "avenge";
            if (block.BlockType == "ATTACK") return "attack";
            if (block.BlockType == "DEATHS") return "deaths";
            if (block.BlockType == "PLAY" && block.ActorEntityId is int id && entities.TryGetValue(id, out var actor)
                && actor.Tag("CARDTYPE") is "MINION" or "4" && actor.Number("BATTLECRY") > 0) return "battlecry_play";
            if (block.BlockType == "TRIGGER" && block.ActorEntityId is int triggerId && entities.TryGetValue(triggerId, out var source)
                && source.Number("START_OF_COMBAT") > 0) return "start_of_combat";
        }
        var step = entities.GetValueOrDefault(gameId)?.Tag("STEP");
        return phase == "recruit" ? step switch { "MAIN_START_TRIGGERS" => "start_of_turn", "MAIN_END" => "end_of_turn", _ => null } : null;
    }
    private void AddProcessStep(CombatStep step)
    {
        if (step.RelatedEntityId is int sourceId && entities.TryGetValue(sourceId, out var source))
            step = step with { SourceName = Snapshot(source).Name, SourcePlayerId = Owner(source) };
        if (phase == "combat" && combatOpen)
        {
            if (combatTraces.Count > 0) foreach (var batch in combatTraces.Values) batch.Steps.Add(step);
            else
            {
                var after = CombatState("observed_effect");
                Emit("combat_trace", new CombatTrace("combat_effect", step.RelatedEntityId, step.After.EntityId,
                    null, null, step.After.CardId, step.After.Name, after, after, [], step.Evidence,
                    [step], blockContexts.Reverse().ToArray(), step.Timing));
            }
        }
        else if (phase == "recruit" && recruitmentBatch != null)
        {
            recruitmentBatch.Steps.Add(step);
            foreach (var nested in recruitmentPlays.Values) nested.Steps.Add(step);
        }
    }
    private void AfterProcessTag(Entity entity, string tag, string value, string? old, EntitySnapshot before)
    {
        if (!active || current != null || entity.Tag("CARDTYPE") is not "MINION" and not "4"
            || entity.Tag("TRANSIENT_ENTITY") == "1" || !RecruitmentTags.Contains(tag)) return;
        if (phase != "combat" && phase != "recruit") return;
        // Cards in hand, shop and hidden zones are state updates, not combat damage.
        if (before.Zone is not "PLAY" and not "1" && entity.Tag("ZONE") is not "PLAY" and not "1") return;
        var after = Snapshot(entity);
        bool ShieldActive(EntitySnapshot snapshot) => int.TryParse(snapshot.KeywordFlags,
            System.Globalization.NumberStyles.AllowHexSpecifier, System.Globalization.CultureInfo.InvariantCulture,
            out var flags) && (flags & 1) != 0;
        var kind = tag switch
        {
            "DAMAGE" when before.Health > after.Health => "damage",
            "DAMAGE" when before.Health < after.Health => "healing",
            "DIVINE_SHIELD" or "DIVINE_SHIELD_DAMAGE" when ShieldActive(before) && !ShieldActive(after) => "shield_lost",
            "ZONE" when value is "GRAVEYARD" or "4" && phase == "combat" => "death",
            "ZONE" when value is "PLAY" or "1" => "summoned",
            "ZONE" => "left_board",
            "ATK" or "HEALTH" or "ARMOR" => "stat_change",
            "TAUNT" or "DIVINE_SHIELD" or "DIVINE_SHIELD_DAMAGE" or "REBORN" or "WINDFURY" or "VENOMOUS" or "POISONOUS" or "STEALTH" or "BACON_RALLY" => "keyword_change",
            _ => null
        };
        if (kind == null) return;
        var source = blockContexts.FirstOrDefault(b => b.ActorEntityId is > 0 && b.BlockType != "DEATHS")?.ActorEntityId;
        AddProcessStep(new(lines, kind, before, after, source, kind == "death" ? "combat_graveyard" : "observed_" + tag.ToLowerInvariant(),
            blockContexts.Reverse().ToArray(), ProcessTiming()));
    }
    private void CompleteProcessDefinition(Entity entity)
    {
        if (!pendingProcessSpawns.Remove(entity.Id) || entity.Tag("CARDTYPE") is not "MINION" and not "4"
            || entity.Tag("ZONE") is not "PLAY" and not "1" || entity.Tag("TRANSIENT_ENTITY") == "1") return;
        var reborn = entity.Number("HAS_BEEN_REBORN") == 1;
        if (!reborn && entity.Number("COPIED_FROM_ENTITY_ID") > 0) return;
        var creator = entity.Number("CREATOR");
        if (!reborn && creator is not > 0 && blockContexts.Count == 0) return;
        AddProcessStep(new(lines, reborn ? "reborn" : "summoned", null, Snapshot(entity), creator,
            reborn ? "has_been_reborn_tag" : "created_visible_entity", blockContexts.Reverse().ToArray(), reborn ? "reborn" : ProcessTiming()));
    }
}
