namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    private sealed class SelectionState(int id)
    {
        public int Id = id;
        public string? Participant, ChoiceType, LastOfferedSignature, LastChosenSignature;
        public int? PlayerId, CountMin, CountMax, ChosenCount;
        public int Round;
        public string Phase = "unknown";
        public EntitySnapshot? Source;
        public EntityOrigin? Origin;
        public DarkGiftOpportunity? Opportunity;
        public readonly HashSet<int> RecordedPicks = [];
        public readonly List<EntitySnapshot> Candidates = [], Selected = [];
        public bool ChosenPacket, HeroSelection, HeroCandidatesRefreshed;
    }
    private readonly Dictionary<int, SelectionState> selections = [];
    private SelectionState? selectionPacket;
    private void ResetSelectionHistory() { selections.Clear(); selectionPacket = null; }
    private EntitySnapshot? SelectionEntity(SelectionEntityReference? reference)
    {
        if (reference == null || reference.EntityId == null && reference.Raw != "GameEntity") return null;
        var entity = Resolve(reference.Raw);
        if (entity == null) return null;
        var snapshot = Snapshot(entity);
        var zone = CoreRegex.Zone(reference.Raw);
        var position = CoreRegex.ZonePosition(reference.Raw);
        return snapshot with
        {
            CardId = reference.CardId ?? entity.CardId,
            Name = CardNameCatalog.Resolve(reference.CardId) ?? (NameResolution.HasDisplayName(reference.Name) ? reference.Name : snapshot.Name),
            Controller = reference.ControllerId ?? snapshot.Controller,
            Zone = zone.Success ? zone.Groups[1].Value : snapshot.Zone,
            Position = position.Success ? int.Parse(position.Groups[1].Value) : snapshot.Position
        };
    }
    private void ObserveSelectionSignal(SelectionLogSignal signal)
    {
        if (sessionId == null) EnsureSession();
        if (signal.Operation is "offered_header" or "chosen_header" && signal.ChoiceId is int id)
        {
            CompleteSelectionPacket();
            if (!selections.TryGetValue(id, out var state)) selections[id] = state = new(id) { Round = round, Phase = phase };
            state.Participant = signal.ParticipantReference ?? state.Participant;
            var participant = signal.ParticipantReference == null ? null : Resolve(signal.ParticipantReference);
            state.PlayerId = participant?.PlayerId ?? state.PlayerId;
            // A reroll can replace a disclosed hero without printing another choice packet.
            // Capture that observed replacement before closing the offered selection.
            if (signal.Operation == "chosen_header" && RefreshHeroSelectionCandidates(state)) PublishSelectionPacket(state);
            state.ChosenPacket = signal.Operation == "chosen_header";
            if (state.ChosenPacket) { state.Selected.Clear(); state.ChosenCount = signal.EntitiesCount; }
            else
            {
                state.Candidates.Clear(); state.ChoiceType = signal.ChoiceType;
                state.HeroCandidatesRefreshed = false;
                state.CountMin = signal.CountMin; state.CountMax = signal.CountMax;
            }
            selectionPacket = state;
            if (state.ChosenPacket && state.ChosenCount == 0) CompleteSelectionPacket();
            return;
        }
        if (selectionPacket == null) return;
        var item = SelectionEntity(signal.Entity);
        if (item == null) return;
        if (signal.Operation == "source" && !selectionPacket.ChosenPacket) selectionPacket.Source = item;
        else if (signal.Operation == "candidate" && !selectionPacket.ChosenPacket) selectionPacket.Candidates.Add(item);
        else if (signal.Operation == "selected" && selectionPacket.ChosenPacket)
        {
            selectionPacket.Selected.Add(item);
            if (selectionPacket.Selected.Count == selectionPacket.ChosenCount) CompleteSelectionPacket();
        }
    }
    /// <summary>A chosen quest's progress is part of the choice: republish its
    /// confirmed packet with the quest's current state. A completed quest is
    /// removed from the game and its tags reset (progress 0, a new total, no
    /// reward): its completed state is kept.</summary>
    private void RefreshQuestSelection(Entity quest)
    {
        if (quest.Tag("ZONE") is "REMOVEDFROMGAME" or "5") return;
        foreach (var state in selections.Values)
        {
            if (!state.ChosenPacket) continue;
            int index = state.Selected.FindIndex(item => item.EntityId == quest.Id);
            if (index < 0 || state.Selected[index].Quest is not { Completed: false }) continue;
            state.Selected[index] = state.Selected[index] with { Quest = QuestOf(quest) };
            PublishSelectionPacket(state);
        }
    }
    private void CompleteSelectionPacket(bool keepOpen = false)
    {
        var state = selectionPacket;
        if (!keepOpen) selectionPacket = null;
        if (state == null) return;
        PublishSelectionPacket(state);
    }
    private void PublishSelectionPacket(SelectionState state)
    {
        ClassifyHeroSelection(state);
        RefreshHeroSelectionLocks(state);
        if (state.PlayerId == null)
        {
            var owners = state.Candidates.Concat(state.Selected).Select(e => e.Controller ?? e.PlayerId)
                .Where(p => p is > 0).Distinct().ToArray();
            if (owners.Length == 1) state.PlayerId = owners[0];
        }
        var source = state.Source;
        if (!state.HeroSelection) state.Origin ??= SelectionOrigin(state);
        if (state.Origin is { Kind: "active_dark_gift", SourceEntityId: int buttonId }
            && entities.GetValueOrDefault(buttonId) is { } button)
            state.Opportunity ??= Opportunity(button);
        var category = state.HeroSelection ? "hero_selection"
            : state.Candidates.Count > 0 && state.Candidates.All(e => e.Quest != null) ? "quest"
            : source?.CardId is "BG30_Trinket_1st" or "BG30_Trinket_2nd"
            || state.Candidates.Any(e => e.CardType is "BATTLEGROUND_TRINKET" or "44"
                || e.CardId?.Contains("MagicItem", StringComparison.Ordinal) == true)
            || source?.Tags.GetValueOrDefault("BACON_IS_MAGIC_ITEM_DISCOVER") == "1"
                ? "trinket"
                : source?.CardId is "BG36_MidGameEffect_010" or "BG36_Button_DarkGift"
                    || DarkGiftProvider(source?.CardId)
                    || state.Candidates.Any(e => e.Effects?.Count > 0) ? "dark_gift_discover" : "discover";
        if (state.ChosenPacket && !state.HeroSelection)
            for (var index = 0; index < state.Selected.Count; index++)
            {
                var chosen = state.Selected[index];
                if (!state.RecordedPicks.Add(chosen.EntityId) || entities.GetValueOrDefault(chosen.EntityId) is not { } entity) continue;
                AddOrigin(entity, Origin("discover", source == null ? null : entities.GetValueOrDefault(source.EntityId), "server_confirmed_choice"));
                state.Selected[index] = chosen with { Origins = EntityOrigins(entity) };
            }
        var quality = state.ChosenPacket
            ? state.Selected.Count == state.ChosenCount ? "server_confirmed" : "chosen_packet_partial"
            : state.Candidates.Count > 0 ? "disclosed_candidates" : "offered_packet_partial";
        var frame = new SelectionFrame(state.Id, category, state.ChoiceType, state.PlayerId,
            ParticipantName(Players().FirstOrDefault(p => p.PlayerId == state.PlayerId)?.Name, state.Participant),
            source, state.Candidates.ToArray(), state.ChosenPacket ? state.Selected.ToArray() : [],
            state.CountMin, state.CountMax, quality,
            state.ChosenPacket ? "gamestate_entities_chosen" : state.HeroCandidatesRefreshed
                ? "gamestate_entity_choices_with_observed_hero_updates" : "gamestate_entity_choices", state.Origin, state.Opportunity);
        var signature = CollectorJson.Serialize(frame);
        if (!state.ChosenPacket)
        {
            if (state.LastOfferedSignature == signature) return;
            state.LastOfferedSignature = signature;
        }
        else
        {
            if (state.LastChosenSignature == signature) return;
            state.LastChosenSignature = signature;
        }
        Emit(state.ChosenPacket ? "selection_picked" : "selection_snapshot", frame,
            state.HeroSelection ? 0 : null, state.HeroSelection ? "hero_selection" : null);
    }
    private void RefreshSelectionDefinitions()
    {
        foreach (var state in selections.Values)
        {
            if (state.Round != round || state.Phase != phase) continue;
            var changed = RefreshHeroSelectionCandidates(state);
            foreach (var list in new[] { state.Candidates, state.Selected })
                for (var index = 0; index < list.Count; index++)
                {
                    var old = list[index];
                    if (!entities.TryGetValue(old.EntityId, out var entity) || entity.CardId != old.CardId) continue;
                    var effects = EntityEffects(entity);
                    var origins = EntityOrigins(entity);
                    if (CollectorJson.Serialize(old.Effects) == CollectorJson.Serialize(effects)
                        && CollectorJson.Serialize(old.Origins) == CollectorJson.Serialize(origins)) continue;
                    // Only effect metadata is refreshed: do not backfill later gameplay stats into a choice.
                    list[index] = old with { Effects = effects, Origins = origins }; changed = true;
                }
            if (!changed) continue;
            PublishSelectionPacket(state);
        }
    }
}
