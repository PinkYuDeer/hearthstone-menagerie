namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    private sealed record TraceAction(string Action, string Observation, int? PlayerId,
        int? ActorId, int? TargetId, string? CardId, string? Name, string Evidence,
        string? TargetCardId = null, string? TargetName = null);
    private sealed class RecruitmentBatch(RecruitmentStateFrame before)
    {
        public RecruitmentStateFrame Before = before;
        public readonly List<TraceAction> Actions = [];
        public readonly List<ReplayEntityDelta> Changes = [];
        public readonly List<ReplayBlock> Effects = [];
        public readonly List<CombatStep> Steps = [];
        public readonly HashSet<int> CreatedEntities = [];
        public readonly Dictionary<int, (int? Cost, int? Free)> RefreshBefore = [];
        public bool HasNestedActions;
    }
    private RecruitmentBatch? recruitmentBatch;
    private readonly Dictionary<int, RecruitmentBatch> recruitmentPlays = [];
    private string? lastRecruitmentSignature;
    private RecruitmentStateFrame? lastRecruitmentFrame;
    private static readonly HashSet<string> RecruitmentTags = new(StringComparer.Ordinal)
    {
        "ATK", "HEALTH", "DAMAGE", "ARMOR", "ZONE", "ZONE_POSITION", "CONTROLLER",
        "PREMIUM", "FROZEN", "PLAYER_TECH_LEVEL", "TAUNT", "DIVINE_SHIELD", "DIVINE_SHIELD_DAMAGE", "WINDFURY",
        "MEGA_WINDFURY", "REBORN", "POISONOUS", "VENOMOUS", "STEALTH", "SPELLPOWER", "UNPLAYABLE_VISUALS",
        "HAS_DARK_GIFT", "DARK_GIFT_ENTITY", "COPIED_FROM_ENTITY_ID", "CREATOR", "DISPLAYED_CREATOR", "BACON_RALLY", "DEATHRATTLE", "BATTLECRY", "TECH_LEVEL", "LIFESTEAL", "CANT_ATTACK"
    };
    private void ResetRecruitmentTrace()
    {
        recruitmentBatch = null; recruitmentPlays.Clear(); lastRecruitmentSignature = null; lastRecruitmentFrame = null;
    }
    // Name selection prefers a verified BattleTag, then any useful display name.
    private static string? ParticipantName(params string?[] observed) => observed
        .FirstOrDefault(name => NameResolution.NameResolution.HasDisplayName(name) && CoreRegex.BattleTag(name!).Success)
        ?? observed.FirstOrDefault(NameResolution.HasDisplayName);
    public bool RestoreRecordedPlayerNames(string expectedSessionId, IReadOnlyList<LobbyParticipant> participants)
    {
        lock (gate)
        {
            // A status file is metadata for exactly one recorded log session. Its
            // identity and names must not migrate to another CREATE_GAME or observer.
            if (sessionId == null || sessionId != expectedSessionId || participants.Count == 0) return false;
            var confirmed = participants.Where(p => NameResolution.HasDisplayName(p.Name)
                && (p.PlayerId is > 0 || p.Account != null || p.HeroCardId != null)).ToArray();
            if (confirmed.Length == 0) return false;
            lobbyPlayers = lobbySessionId == sessionId
                ? MergeLobbyParticipants(lobbyPlayers, confirmed) : confirmed;
            lobbySessionId = sessionId;
            var previousInput = input; var previousTime = logTime; var previousOrdinal = ordinal;
            var restoredAt = DateTimeOffset.UtcNow;
            input = new("", "recorded_session_names", restoredAt.UtcTicks, restoredAt, historicalFeed);
            logTime = null; ordinal = 0;
            try
            {
                Emit("player_names_restored", new { source = "same_session_status", expectedSessionId, players = confirmed });
                if (initialPlayerFrame) ObservePlayerChanges("recorded_session_names");
            }
            finally { input = previousInput; logTime = previousTime; ordinal = previousOrdinal; }
            return true;
        }
    }
    private static IReadOnlyList<LobbyParticipant> MergeLobbyParticipants(
        IReadOnlyList<LobbyParticipant> previous, IReadOnlyList<LobbyParticipant> observed)
    {
        var merged = previous.ToList();
        foreach (var item in observed)
        {
            var matches = merged.Select((value, index) => (value, index)).Where(x =>
                item.Account != null ? x.value.Account == item.Account :
                item.PlayerId != null ? x.value.PlayerId == item.PlayerId :
                item.HeroCardId != null && x.value.HeroCardId == item.HeroCardId).ToArray();
            if (matches.Length != 1) { merged.Add(item); continue; }
            var known = matches[0].value;
            merged[matches[0].index] = item with
            {
                PlayerId = item.PlayerId ?? known.PlayerId,
                Account = item.Account ?? known.Account,
                Name = ParticipantName(item.Name, known.Name),
                HeroCardId = item.HeroCardId ?? known.HeroCardId
            };
        }
        return merged;
    }
    private RecruitmentStateFrame RecruitmentState(string trigger)
    {
        var dummy = entities.Values.Where(e => e.Account != null && e.Tag("BACON_DUMMY_PLAYER") == "1").ToArray();
        var dummyId = dummy.Length == 1 ? dummy[0].PlayerId : null;
        EntitySnapshot[] Visible(string zone) => localPlayer == null ? [] : entities.Values
            .Where(e => e.Number("CONTROLLER") == localPlayer && !string.IsNullOrEmpty(e.CardId)
                && (zone == "PLAY" ? e.Tag("ZONE") is "PLAY" or "1" : e.Tag("ZONE") is "HAND" or "3")
                && (e.Tag("CARDTYPE") is "MINION" or "4"
                    || zone != "PLAY" && e.Tag("CARDTYPE") is "SPELL" or "5" or "BATTLEGROUND_SPELL" or "42"))
            .OrderBy(e => e.Number("ZONE_POSITION")).ThenBy(e => e.Id).Select(Snapshot).ToArray();
        var shop = ShopSnapshotExtractor.Extract(entities.Values.Select(Snapshot), dummyId, "recruit")?.Offers ?? [];
        // FROZEN absence is not evidence for thawing. A mixed or empty shop has no
        // confirmed shop-wide state, even if a lock button was clicked.
        var frozen = shop.Select(e => e.Tags.TryGetValue("FROZEN", out var value) && value is "0" or "1"
            ? (bool?)(value == "1") : null).ToArray();
        bool? isFrozen = frozen.Length > 0 && frozen.All(x => x == true) ? true
            : frozen.Length > 0 && frozen.All(x => x == false) ? false : null;
        return new(round, localPlayer, Visible("PLAY"), Visible("HAND"), shop, isFrozen,
            HistoryPlayers().FirstOrDefault(p => p.PlayerId == localPlayer)?.TavernTier,
            coverageGap ? "coverage_gap" : localPlayer == null ? "view_identity_unknown" : "observed_entities",
            trigger, Perspective());
    }
    private static string RecruitmentSignature(RecruitmentStateFrame frame)
    {
        object Items(IReadOnlyList<EntitySnapshot> list) => list.Select(e => new
        {
            e.EntityId, e.CardId, e.Controller, e.Zone, e.Position, e.Attack, e.Health, e.MaxHealth, e.Armor, e.Golden, e.Effects, e.Origins, e.Enchantments, e.DarkGifts, e.KeywordFlags,
            tags = e.Tags.Where(t => RecruitmentTags.Contains(t.Key)).OrderBy(t => t.Key).ToArray()
        }).ToArray();
        return CollectorJson.Serialize(new { frame.Round, frame.ViewPlayerId, frame.Frozen, frame.TavernTier,
            board = Items(frame.Board), hand = Items(frame.Hand), shop = Items(frame.Shop) });
    }
    private void CaptureRecruitmentState(RecruitmentStateFrame frame)
    {
        var signature = RecruitmentSignature(frame);
        if (signature == lastRecruitmentSignature) return;
        lastRecruitmentSignature = signature;
        lastRecruitmentFrame = frame;
        Emit("recruitment_snapshot", frame);
    }
    private void BeginRecruitmentBlock()
    {
        if (!active || phase != "recruit") return;
        FlushRecruitmentPending("before_action");
        var before = RecruitmentState("before_action");
        CaptureRecruitmentState(before);
        recruitmentBatch = new(before);
    }
    private void ObserveRecruitmentBlock(string type, Entity? actor, Entity? target)
    {
        BeforeUpgradeAffordabilityAction(type, actor);
        if (recruitmentBatch == null || phase != "recruit") return;
        var trinket = actor != null && type is "TRIGGER" or "POWER" && ProviderKind(actor) == "trinket";
        // A root block may stay open for an entire recruit phase. Give each
        // trinket activation its own boundary, while its nested POWER remains
        // part of the same activation rather than producing a duplicate row.
        var nestedSameTrinket = trinket && recruitmentPlays.Values.Prepend(recruitmentBatch)
            .Any(batch => batch.Actions.Any(action => action.Action == "trinket_trigger" && action.ActorId == actor!.Id));
        if (blocks.Count > 1 && (type == "PLAY" || trinket && !nestedSameTrinket))
            recruitmentPlays[blocks.Count] = new(RecruitmentState("before_action"));
        var actionBatch = recruitmentPlays.GetValueOrDefault(blocks.Count) ?? recruitmentBatch;
        if (trinket && !nestedSameTrinket)
        {
            actionBatch.Actions.Add(new("trinket_trigger", "observed_effect_block", Owner(actor!), actor!.Id,
                target?.Id, actor.CardId, Snapshot(actor).Name, "trinket_" + type.ToLowerInvariant() + "_block",
                target?.CardId, target == null ? null : Snapshot(target).Name));
            if (actionBatch != recruitmentBatch) recruitmentBatch.HasNestedActions = true;
        }
        if (actor != null && Reroll(actor.CardId) && type is "PLAY" or "POWER")
        {
            var state = (actor.Number("COST"), FreeRefreshCount(actor, Owner(actor)));
            actionBatch.RefreshBefore.TryAdd(actor.Id, state);
            recruitmentBatch.RefreshBefore.TryAdd(actor.Id, state);
        }
        if (type is "PLAY" or "POWER" or "TRIGGER")
        {
            recruitmentBatch.Effects.Add(blockContexts.Peek());
            foreach (var nested in recruitmentPlays.Values)
                nested.Effects.Add(blockContexts.Peek());
        }
        if (type != "PLAY" || actor == null) return;
        if (ShopActionParser.Parse(input.Text) is { } signal)
        {
            var selected = target ?? actor;
            if (signal.Action is "buy_minion" or "buy_spell" && target != null)
                AddOrigin(target, Origin("purchase", actor, "gamestate_buy_play"));
            actionBatch.Actions.Add(new(signal.Action, "play_record", Owner(actor), actor.Id,
                target?.Id, signal.TargetCardId ?? selected.CardId, signal.TargetName ?? Snapshot(selected).Name,
                signal.Evidence, target?.CardId, target == null ? null : Snapshot(target).Name));
            if (actionBatch != recruitmentBatch) recruitmentBatch.HasNestedActions = true;
            return;
        }
        // A PLAY block identifies the action even if subsequent tags have already
        // moved the actor out of hand. Card type plus the logged hand reference is evidence.
        var actorReference = CoreRegex.PlayActor(input.Text).Groups[1].Value;
        var wasInHand = actor.Tag("ZONE") is "HAND" or "3" || actorReference.Contains("zone=HAND", StringComparison.Ordinal);
        var action = actor.Tag("CARDTYPE") switch
        {
            "BATTLEGROUND_SPELL" or "42" when wasInHand => "cast_spell",
            "SPELL" or "5" when wasInHand => "cast_spell",
            "MINION" or "4" when wasInHand => "play_minion",
            "HERO_POWER" or "10" => "use_hero_power",
            _ when actor.CardId == "BG36_Button_DarkGift" => "open_dark_gift",
            _ => null
        };
        if (action != null && actor.Number("CONTROLLER") == localPlayer && !string.IsNullOrEmpty(actor.CardId))
        {
            if (action == "play_minion" && round <= 2 && localPlayer is int playedBy)
                Emit("player_activity", new PlayerActivity(playedBy, null, "play_minion", null, null,
                    "gamestate_play_block"));
            actionBatch.Actions.Add(new(action, "play_record", Owner(actor), actor.Id,
                target?.Id, actor.CardId, Snapshot(actor).Name, "gamestate_play_block", target?.CardId,
                target == null ? null : Snapshot(target).Name));
            if (actionBatch != recruitmentBatch) recruitmentBatch.HasNestedActions = true;
        }
    }
    private bool RecruitmentRelevant(Entity entity) => !string.IsNullOrEmpty(entity.CardId)
        && (RealHero(entity) && Owner(entity) == localPlayer ||
            entity.Tag("CARDTYPE") is "MINION" or "4" or "SPELL" or "5" or "BATTLEGROUND_SPELL" or "42"
            && (entity.Number("CONTROLLER") == localPlayer || entities.Values.Any(e => e.Account != null
                && e.PlayerId == entity.Number("CONTROLLER") && e.Tag("BACON_DUMMY_PLAYER") == "1")));
    private void BeforeRecruitmentTag(Entity entity, string tag, string value)
    {
        if (!active || phase != "recruit" || current != null || !RecruitmentTags.Contains(tag)
            || !RecruitmentRelevant(entity)) return;
        recruitmentBatch ??= new(RecruitmentState("before_observed_change"));
    }
    private void AfterRecruitmentTag(Entity entity, string tag, string value, string? previous)
    {
        if (recruitmentBatch == null || phase != "recruit" || !RecruitmentTags.Contains(tag)
            || !RecruitmentRelevant(entity)) return;
        // FULL_ENTITY is setup, not an observed change from an earlier value. Still
        // include it when part of a confirmed action (refresh creates new offers).
        if (current != null && previous == null && recruitmentBatch.Actions.Count == 0
            && recruitmentPlays.Values.All(batch => batch.Actions.Count == 0)) return;
        var delta = new ReplayEntityDelta(entity.Id, "tag", entity.CardId,
            Snapshot(entity).Name, entity.PlayerId, tag, value, TracePreviousValue(entity, tag, previous));
        recruitmentBatch.Changes.Add(delta);
        foreach (var nested in recruitmentPlays.Values) nested.Changes.Add(delta);
        // Candidate minions may receive gifts before a choice is offered. This is
        // an observed binding, not a claim that selecting or buying applied it.
        if (current == null && tag == "DARK_GIFT_ENTITY" && int.TryParse(value, out var giftId) && giftId > 0)
        {
            var batch = recruitmentPlays.OrderByDescending(item => item.Key).FirstOrDefault().Value ?? recruitmentBatch;
            var gift = entities.GetValueOrDefault(giftId);
            batch.Actions.Add(new("dark_gift_applied", "observed_effect_binding", Owner(entity),
                giftId, entity.Id, gift?.CardId, gift == null ? null : Snapshot(gift).Name,
                "dark_gift_entity_tag", entity.CardId, Snapshot(entity).Name));
            if (batch != recruitmentBatch) recruitmentBatch.HasNestedActions = true;
        }
    }
    private void FlushRecruitmentPending(string trigger)
    {
        if (blocks.Count == 0 && current == null) CompleteRecruitmentBlock(trigger);
    }
    public void FlushRecruitmentObservation()
    {
        lock (gate)
        {
            CompleteSelectionPacket(keepOpen: true);
            RefreshSelectionDefinitions();
            if (active && phase == "recruit" && current == null && blocks.Count > 0)
                FlushOpenRecruitmentObservation();
            FlushRecruitmentPending("observation_batch_end");
            CaptureUpgradeAffordability();
        }
    }
    private void FlushOpenRecruitmentObservation()
    {
        var before = lastRecruitmentFrame;
        var after = RecruitmentState("live_observation_batch");
        CaptureRecruitmentState(after);
        var publishedTargets = new HashSet<int>();
        foreach (var batch in recruitmentPlays.Values.Prepend(recruitmentBatch).OfType<RecruitmentBatch>())
        {
            var bindings = batch.Actions.Where(action => action.Action == "dark_gift_applied").ToArray();
            if (bindings.Length == 0) continue;
            var live = new RecruitmentBatch(before ?? batch.Before);
            live.Actions.AddRange(bindings);
            var targets = bindings.Where(action => action.TargetId != null).Select(action => action.TargetId!.Value).ToHashSet();
            publishedTargets.UnionWith(targets);
            live.Changes.AddRange(batch.Changes.Where(change => targets.Contains(change.EntityId)));
            live.Effects.AddRange(batch.Effects.Where(effect => bindings.Any(action => effect.ActorEntityId == action.ActorId)));
            EmitRecruitmentBatch(live, after, false);
            batch.Actions.RemoveAll(action => action.Action == "dark_gift_applied");
            if (recruitmentBatch != null) recruitmentBatch.HasNestedActions = true;
        }
        if (before == null) return;
        // A pointer can precede the gift's revealed definition. Publish that later
        // metadata now, including during a long open root PLAY, without rewriting
        // the earlier observation or claiming a second gift was applied.
        var earlier = before.Board.Concat(before.Hand).Concat(before.Shop).ToDictionary(entity => entity.EntityId);
        foreach (var host in after.Board.Concat(after.Hand).Concat(after.Shop))
        {
            if (publishedTargets.Contains(host.EntityId) || !earlier.TryGetValue(host.EntityId, out var oldHost)) continue;
            foreach (var effect in host.Effects ?? [])
            {
                if (effect.CardId == null || !(oldHost.Effects ?? []).Any(old => old.EntityId == effect.EntityId && old.CardId == null)) continue;
                Emit("recruitment_trace", new RecruitmentTrace("dark_gift_revealed", "observed_card_metadata", localPlayer,
                    effect.EntityId, host.EntityId, effect.CardId, effect.Name, before, after, [], [],
                    "linked_gift_card_revealed", host.CardId, host.Name));
            }
        }
    }
    private void CompleteRecruitmentBlock(string trigger)
    {
        if (!active || phase != "recruit") { recruitmentBatch = null; return; }
        var after = RecruitmentState(trigger);
        var batch = recruitmentBatch; recruitmentBatch = null;
        CaptureRecruitmentState(after);
        if (batch == null) return;
        EmitRecruitmentBatch(batch, after, !batch.HasNestedActions);
        recruitmentPlays.Clear();
    }
    private void CompleteRecruitmentPlay(int depth)
    {
        if (!recruitmentPlays.Remove(depth, out var batch)) return;
        if (phase != "recruit") return;
        var after = RecruitmentState("play_block_end");
        CaptureRecruitmentState(after);
        EmitRecruitmentBatch(batch, after, false);
    }
    private void EmitRecruitmentBatch(RecruitmentBatch batch, RecruitmentStateFrame after, bool allowGeneric)
    {
        var actions = batch.Actions.ToList();
        foreach (var activation in actions.Where(action => action.Action == "trinket_trigger").ToArray())
        {
            var previouslyVisible = batch.Before.Board.Concat(batch.Before.Hand).Select(card => card.EntityId).ToHashSet();
            var gained = after.Board.Concat(after.Hand).Where(card => !previouslyVisible.Contains(card.EntityId)
                && card.Origins?.Any(origin => origin.Kind == "trinket" && origin.SourceEntityId == activation.ActorId) == true).ToArray();
            if (gained.Length == 0) continue;
            actions.Remove(activation);
            foreach (var card in gained)
                actions.Add(activation with { Action = "trinket_gain_card", TargetId = card.EntityId,
                    TargetCardId = card.CardId, TargetName = card.Name,
                    Evidence = "trinket_activation_and_new_visible_card_with_provider_origin" });
        }
        var freezeChanges = batch.Changes.Where(c => c.Tag == "FROZEN"
            && after.Shop.Any(e => e.EntityId == c.EntityId)).ToArray();
        if (freezeChanges.Length > 0 && freezeChanges.Select(c => c.Value).Distinct().Count() == 1
            && freezeChanges[0].Value is "0" or "1")
        {
            var frozenAction = freezeChanges[0].Value == "1" ? "freeze_shop" : "unfreeze_shop";
            var toggle = actions.FindIndex(a => a.Action == "toggle_shop_freeze");
            if (toggle >= 0) actions[toggle] = actions[toggle] with
            { Action = frozenAction, Observation = "frozen_tag_change", Evidence = "play_and_shop_frozen_tag" };
            else if (freezeChanges.Any(c => c.PreviousValue != null && c.PreviousValue != c.Value))
                actions.Add(new(frozenAction, "frozen_tag_change", localPlayer, null, null, null, null, "shop_frozen_tag_change"));
        }
        var reroll = batch.Effects.FirstOrDefault(e => Reroll(e.ActorCardId));
        var enclosingRefresh = recruitmentPlays.Values.Prepend(recruitmentBatch).OfType<RecruitmentBatch>()
            .Where(enclosing => enclosing != batch).Any(enclosing => enclosing.Actions.Any(action => action.Action is "refresh_shop" or "refresh_shop_effect"));
        if (!enclosingRefresh && !actions.Any(action => action.Action is "refresh_shop" or "refresh_shop_effect")
            && (allowGeneric || actions.Any(action => action.Action is "trinket_trigger" or "trinket_gain_card"))
            && reroll != null && batch.Effects.Any(e => e.BlockType is "TRIGGER" or "POWER" && SpecialRefresh(e.ActorCardId) != null)
            && !batch.Before.Shop.Select(e => e.EntityId).SequenceEqual(after.Shop.Select(e => e.EntityId)))
            actions.Add(new("refresh_shop_effect", "observed_effect", localPlayer, reroll.ActorEntityId,
                null, reroll.ActorCardId, reroll.ActorName, "special_effect_and_reroll_blocks"));
        if (actions.Count == 0 && allowGeneric)
        {
            bool PositionChanged(IReadOnlyList<EntitySnapshot> before, IReadOnlyList<EntitySnapshot> now) =>
                before.Count == now.Count && before.Select(e => e.EntityId).Order().SequenceEqual(now.Select(e => e.EntityId).Order())
                && before.Any(e => now.Any(n => n.EntityId == e.EntityId && n.Position != e.Position));
            if (PositionChanged(batch.Before.Board, after.Board))
                actions.Add(new("board_position_change", "observed_position_change", localPlayer, null, null, null, null, "same_visible_board_entities_new_positions"));
            if (PositionChanged(batch.Before.Shop, after.Shop))
                actions.Add(new("shop_position_change", "observed_position_change", localPlayer, null, null, null, null, "same_visible_shop_entities_new_positions"));
            if (actions.Count == 0 && (batch.Changes.Count > 0 || RecruitmentSignature(batch.Before) != RecruitmentSignature(after)))
                actions.Add(new(batch.Effects.Count > 0 ? "recruitment_effect" : "state_change",
                    batch.Effects.Count > 0 ? "observed_effect" : "observed_state", localPlayer,
                    batch.Effects.FirstOrDefault()?.ActorEntityId, batch.Effects.FirstOrDefault()?.TargetEntityId,
                    null, null, "visible_log_state_changes"));
        }
        var refreshes = actions.Where(action => action.Action is "refresh_shop" or "refresh_shop_effect")
            .ToDictionary(action => action, action => Refresh(batch, action, after));
        foreach (var (action, refresh) in refreshes)
        {
            var newOffers = after.Shop.Where(e => !batch.Before.Shop.Any(old => old.EntityId == e.EntityId))
                .Select(e => e.EntityId).Concat(batch.CreatedEntities.Where(id => entities.GetValueOrDefault(id)?.CardId is "BG35_150t" or "BG35_150t_G")).Distinct();
            foreach (var id in newOffers)
            {
                if (!entities.TryGetValue(id, out var entity)) continue;
                foreach (var source in refresh.Sources)
                    AddOrigin(entity, source with { Kind = "shop_refresh", Evidence = "confirmed_refresh_provider_block:" + source.Evidence });
                if (refresh.Kinds.Contains("free"))
                    AddOrigin(entity, new("shop_refresh", action.ActorId, null, "免费刷新", round, lines, "refresh_button_cost_or_free_counter"));
            }
        }
        if (refreshes.Count > 0)
        {
            IReadOnlyList<EntitySnapshot> WithOrigins(IReadOnlyList<EntitySnapshot> list) => list.Select(card =>
                entities.GetValueOrDefault(card.EntityId) is { } entity && card.CardId == entity.CardId
                    ? card with { Origins = EntityOrigins(entity) } : card).ToArray();
            after = after with { Board = WithOrigins(after.Board), Hand = WithOrigins(after.Hand), Shop = WithOrigins(after.Shop) };
            CaptureRecruitmentState(after);
        }
        foreach (var action in actions)
            Emit("recruitment_trace", new RecruitmentTrace(action.Action, action.Observation, action.PlayerId,
                action.ActorId, action.TargetId,
                action.CardId ?? (action.Action == "dark_gift_applied" && action.ActorId is int giftId ? entities.GetValueOrDefault(giftId)?.CardId : null),
                action.Name ?? (action.Action == "dark_gift_applied" && action.ActorId is int effectId && entities.GetValueOrDefault(effectId) is { } effect ? Snapshot(effect).Name : null), batch.Before, after,
                batch.Changes.ToArray(), batch.Effects.ToArray(), action.Evidence, action.TargetCardId, action.TargetName, batch.Steps.ToArray(),
                refreshes.GetValueOrDefault(action)));
    }
}
