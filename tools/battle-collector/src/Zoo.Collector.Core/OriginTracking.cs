namespace Zoo.Collector.Core;

// Attribution records observed links and actions, never executes card scripts.
public sealed partial class CollectorEngine
{
    private readonly Dictionary<int, List<EntityOrigin>> originFacts = [];
    private readonly Dictionary<int, ReplayBlock> creationContexts = [];
    private readonly Dictionary<int, (int Round, long Order)> creationTimes = [];
    private readonly Dictionary<int, string> originSignatures = [];
    private readonly Dictionary<int, HashSet<int>> originDependents = [];
    private readonly Dictionary<(int Entity, string Tag, int Source), EntityOrigin> observedOriginLinks = [];
    private static bool Reroll(string? card) => card is "TB_BaconShop_8p_Reroll_Button" or "TB_BaconShop_1p_Reroll_Button";
    private static string ProviderKind(Entity entity) => entity.CardId == "BG36_Button_DarkGift" ? "active_dark_gift"
        : Reroll(entity.CardId) ? "shop_refresh"
        : entity.Tag("CARDTYPE") is "HERO_POWER" or "10" ? "hero_power"
        : entity.Tag("CARDTYPE") is "BATTLEGROUND_TRINKET" or "44" || entity.CardId?.Contains("MagicItem", StringComparison.Ordinal) == true ? "trinket"
        : "creator";
    private EntityOrigin Origin(string kind, Entity? source, string evidence, int? entityId = null) => new(kind,
        source?.Id ?? entityId, source?.CardId, CardNameCatalog.Resolve(source?.CardId) ?? (NameResolution.HasDisplayName(source?.Name) ? source!.Name : null),
        round, lines, evidence);
    private void ResetOrigins()
    { originFacts.Clear(); creationContexts.Clear(); creationTimes.Clear(); originSignatures.Clear(); originDependents.Clear(); observedOriginLinks.Clear(); }
    private void ObserveCreation(Entity entity)
    {
        creationTimes.TryAdd(entity.Id, (round, lines));
        if (blockContexts.TryPeek(out var context) && context.ActorEntityId is > 0 && context.ActorEntityId != entity.Id
            && (context.BlockType is "POWER" or "TRIGGER"
                || context.BlockType == "PLAY" && (Reroll(context.ActorCardId) || context.ActorCardId == "BG36_Button_DarkGift")))
            creationContexts.TryAdd(entity.Id, context);
    }
    private IReadOnlyList<EntityOrigin> EntityOrigins(Entity entity)
    {
        if (string.IsNullOrEmpty(entity.CardId)) return [];
        var result = new List<EntityOrigin>();
        var time = creationTimes.GetValueOrDefault(entity.Id);
        var visited = new HashSet<int> { entity.Id };
        void Visit(Entity item, int depth)
        {
            if (depth >= 16) return;
            foreach (var tag in new[] { "COPIED_FROM_ENTITY_ID", "DISPLAYED_CREATOR", "CREATOR" })
            {
                if (item.Number(tag) is not int sourceId || sourceId <= 0 || !visited.Add(sourceId)) continue;
                var source = entities.GetValueOrDefault(sourceId);
                var kind = tag == "COPIED_FROM_ENTITY_ID" ? "copy" : source == null ? "creator" : ProviderKind(source);
                if (depth == 0 && item.Number("HAS_BEEN_REBORN") == 1 && tag != "COPIED_FROM_ENTITY_ID") kind = "reborn";
                var key = (item.Id, tag, sourceId);
                var link = observedOriginLinks.GetValueOrDefault(key);
                if (link?.SourceCardId == null)
                {
                    link = Origin(kind, source, "entity_tag:" + tag, sourceId) with { Round = time.Round, Order = time.Order };
                    if (source?.DefinitionComplete == true) observedOriginLinks[key] = link;
                }
                result.Add(link);
                if (source != null) Visit(source, depth + 1);
            }
            if (item.Number("CREATOR") is not > 0 && item.Number("DISPLAYED_CREATOR") is not > 0
                && item.Number("CREATOR_DBID") is > 0 and int dbId && CardNameCatalog.ResolveDbId(dbId) is { } definition)
            {
                var kind = definition.CardId == "BG36_Button_DarkGift" ? "active_dark_gift"
                    : definition.CardType == "HERO_POWER" ? "hero_power" : definition.CardType == "BATTLEGROUND_TRINKET" ? "trinket" : "creator";
                result.Add(new(kind, null, definition.CardId, CardNameCatalog.Resolve(definition.CardId), time.Round, time.Order, "entity_tag:CREATOR_DBID=" + dbId));
            }
        }
        Visit(entity, 0);
        if (result.Count == 0 && creationContexts.TryGetValue(entity.Id, out var context)
            && context.ActorEntityId is int actorId && entities.GetValueOrDefault(actorId) is { } actor)
        {
            // Only the closest observed creation block is used. An outer root PLAY
            // can remain open across unrelated actions and is not a provider link.
            var kind = ProviderKind(actor);
            var key = (entity.Id, "creation_block", actor.Id);
            var link = observedOriginLinks.GetValueOrDefault(key);
            if (link == null)
            {
                link = Origin(kind == "creator" ? entity.Tag("ZONE") is "PLAY" or "1" ? "summon" : "generated" : kind,
                    actor, "creation_inside_" + context.BlockType.ToLowerInvariant()) with { Round = time.Round, Order = time.Order };
                if (actor.DefinitionComplete) observedOriginLinks[key] = link;
            }
            result.Add(link);
        }
        if (originFacts.TryGetValue(entity.Id, out var facts)) result.AddRange(facts);
        if (result.Count == 0 && entities.Values.Any(p => p.Account != null && p.PlayerId == entity.Number("CONTROLLER")
            && p.Tag("BACON_DUMMY_PLAYER") == "1") && entity.Tag("ZONE") is "PLAY" or "1")
            result.Add(new("shop", null, null, "酒馆", time.Round, time.Order, "observed_shop_controller"));
        return result.DistinctBy(o => (o.Kind, o.SourceEntityId, o.Evidence, o.Order)).ToArray();
    }
    private void PublishOrigins(Entity entity)
    {
        if (entity.Tag("CARDTYPE") is not "MINION" and not "4" and not "SPELL" and not "5" and not "BATTLEGROUND_SPELL" and not "42") return;
        var origins = EntityOrigins(entity);
        var signature = CollectorJson.Serialize(origins);
        if (originSignatures.GetValueOrDefault(entity.Id) == signature) return;
        originSignatures[entity.Id] = signature;
        Emit("entity_origin", new EntityOriginObservation(entity.Id, origins));
    }
    private void PublishOriginDefinition(Entity entity)
    {
        var visited = new HashSet<int>();
        void Publish(Entity item, int depth)
        {
            if (depth >= 16 || !visited.Add(item.Id)) return;
            PublishOrigins(item);
            if (originDependents.TryGetValue(item.Id, out var dependents))
                foreach (var id in dependents)
                    if (entities.TryGetValue(id, out var dependent)) Publish(dependent, depth + 1);
        }
        Publish(entity, 0);
    }
    private void AddOrigin(Entity entity, EntityOrigin origin)
    {
        if (!originFacts.TryGetValue(entity.Id, out var facts)) originFacts[entity.Id] = facts = [];
        if (facts.Any(o => o.Kind == origin.Kind && o.SourceEntityId == origin.SourceEntityId && o.Order == origin.Order)) return;
        // Preserve observed shop/creation origin when ownership changes on purchase.
        foreach (var old in EntityOrigins(entity))
            if (!facts.Contains(old)) facts.Add(old);
        facts.Add(origin); PublishOrigins(entity);
    }
    private DarkGiftOpportunity Opportunity(Entity button)
    {
        var remaining = button.Number("TAG_SCRIPT_DATA_NUM_2");
        if (remaining is < 0 or > 3) remaining = null;
        return new(Owner(button), button.Id, remaining, remaining == null ? null : 3 - remaining,
            remaining == null ? "remaining_not_observed" : "button_tag:TAG_SCRIPT_DATA_NUM_2");
    }
    private IReadOnlyList<DarkGiftOpportunity> DarkGiftOpportunities() => entities.Values
        .Where(e => e.CardId == "BG36_Button_DarkGift" && e.Tag("ZONE") is not "REMOVED" and not "GRAVEYARD" and not "4" and not "6")
        .Select(Opportunity).OrderBy(e => e.PlayerId).ThenBy(e => e.ButtonEntityId).ToArray();
    private EntityOrigin? SelectionOrigin(SelectionState state)
    {
        bool Provider(EntityOrigin o) => o.Kind is "active_dark_gift" or "hero_power" or "trinket";
        IEnumerable<EntityOrigin> Origins(EntitySnapshot item) => entities.TryGetValue(item.EntityId, out var e) ? EntityOrigins(e) : item.Origins ?? [];
        if (state.Source is { } source && entities.GetValueOrDefault(source.EntityId) is { } entity
            && ProviderKind(entity) is "active_dark_gift" or "hero_power" or "trinket")
            return Origin(ProviderKind(entity), entity, "choice_source_entity");
        if (state.Source != null && Origins(state.Source).FirstOrDefault(Provider) is { } provider) return provider;
        var candidates = state.Candidates.Concat(state.Selected).SelectMany(Origins).Where(Provider)
            .DistinctBy(o => (o.Kind, o.SourceEntityId, o.SourceCardId)).ToArray();
        return candidates.Length == 1 ? candidates[0] : null;
    }
    private static bool DarkGiftProvider(string? card) => card is "BG36_HERO_101p" or "BG36_HERO_105p"
        or "BG36_MagicItem_206" or "BG36_MagicItem_309" or "BG36_MagicItem_370" or "BG36_MagicItem_610";
    private int? FreeRefreshCount(Entity? button, int? player)
    {
        if (button?.Number("BACON_FREE_REFRESH_COUNT") is >= 0 and var count) return count;
        var observed = entities.Values.Where(e => e.CardId == "Bacon_Free_Refresh_Player_Ench" && Owner(e) == player
            && e.Tag("ZONE") is not "REMOVED" and not "GRAVEYARD" and not "4" and not "6")
            .Select(e => e.Number("BACON_FREE_REFRESH_COUNT")).Where(n => n >= 0).Distinct().ToArray();
        return observed.Length == 1 ? observed[0] : null;
    }
    private static string? SpecialRefresh(string? card) => card switch
    {
        "BG24_Reward_313" or "BG27_Anomaly_562" or "BG30_802" => "wisdom_ball",
        "BG35_MagicItem_930" => "warband_whistle", _ => null
    };
    private RefreshDetails Refresh(RecruitmentBatch batch, TraceAction action, RecruitmentStateFrame after)
    {
        var kinds = new List<string>(); var sources = new List<EntityOrigin>();
        var actor = action.ActorId is int id ? entities.GetValueOrDefault(id) : null;
        var before = batch.RefreshBefore.GetValueOrDefault(action.ActorId ?? 0);
        var freeAfter = FreeRefreshCount(actor, action.PlayerId);
        if (before.Cost == 0 || before.Free > 0 && freeAfter < before.Free) kinds.Add("free");
        foreach (var effect in batch.Effects.Where(e => e.BlockType is "TRIGGER" or "POWER"))
        {
            if (SpecialRefresh(effect.ActorCardId) is not { } special) continue;
            kinds.Add(special);
            sources.Add(new(entities.GetValueOrDefault(effect.ActorEntityId ?? 0) is { } provider ? ProviderKind(provider) : "creator",
                effect.ActorEntityId, effect.ActorCardId, CardNameCatalog.Resolve(effect.ActorCardId) ?? effect.ActorName, round, lines, "refresh_effect_block:" + effect.BlockType));
        }
        var changed = batch.Changes.Select(c => c.EntityId).Concat(batch.CreatedEntities).Distinct();
        var shopControllers = entities.Values.Where(e => e.Account != null && e.Tag("BACON_DUMMY_PLAYER") == "1")
            .Select(e => e.PlayerId).OfType<int>().ToHashSet();
        if (changed.Any(id => entities.GetValueOrDefault(id) is { } entity && entity.CardId is "BG35_150t" or "BG35_150t_G"
                && (shopControllers.Contains(entity.Number("CONTROLLER") ?? 0) || batch.Changes.Any(change => change.EntityId == id
                    && change.Tag == "CONTROLLER" && int.TryParse(change.PreviousValue, out var previous) && shopControllers.Contains(previous))))
            || after.Shop.Any(e => e.CardId is "BG35_150t" or "BG35_150t_G")) kinds.Add("demon_feed");
        if (!kinds.Any(k => k is "wisdom_ball" or "warband_whistle" or "demon_feed")) kinds.Add("ordinary");
        return new(kinds.Distinct().ToArray(), before.Cost, before.Free, freeAfter, sources.Distinct().ToArray(),
            "observed_refresh_blocks_button_cost_and_free_counter;unlogged_special_effects_unknown");
    }
    private void AfterOriginTag(Entity entity, string tag, string value)
    {
        if (entity.CardId == "BG36_Button_DarkGift" && tag == "TAG_SCRIPT_DATA_NUM_2")
            Emit("dark_gift_opportunity", Opportunity(entity));
        if (tag is "CREATOR" or "DISPLAYED_CREATOR" or "COPIED_FROM_ENTITY_ID")
        {
            if (int.TryParse(value, out var id) && id > 0 && id != entity.Id)
            {
                if (!originDependents.TryGetValue(id, out var dependents)) originDependents[id] = dependents = [];
                dependents.Add(entity.Id);
            }
        }
        if (current == null && tag is "CREATOR" or "DISPLAYED_CREATOR" or "COPIED_FROM_ENTITY_ID" or "HAS_BEEN_REBORN")
            PublishOriginDefinition(entity);
    }
}
