using System.Text.Json;

namespace Zoo.Collector.Core;

// Reduces recorded observations in their original sequence. This does not run
// card scripts, predict unseen events, or reproduce the game's animation timing.
public sealed class ReplayState
{
    private sealed class Entity(int id)
    {
        public int Id { get; } = id;
        public string? CardId, Name;
        public int? PlayerId;
        public bool? DefinitionComplete;
        public Dictionary<string, string> Tags { get; } = new(StringComparer.Ordinal);
        public int? Number(string tag) => Tags.TryGetValue(tag, out var value) && int.TryParse(value, out var number) ? number : null;
    }

    private readonly Dictionary<int, Entity> entities = [];
    private readonly Dictionary<int, PlayerSnapshot> players = [];
    private readonly Dictionary<int, IReadOnlyList<EntityOrigin>> origins = [];
    private readonly Dictionary<int, DarkGiftOpportunity> giftOpportunities = [];
    public IReadOnlyList<DarkGiftOpportunity> DarkGiftOpportunities => giftOpportunities.Values.OrderBy(gift => gift.ButtonEntityId).ToArray();
    public bool CoverageGap { get; private set; }
    public string? SessionId { get; private set; }
    public long LastSequence { get; private set; }
    public RecruitmentStateFrame? Recruitment { get; private set; }

    public void Reset()
    {
        entities.Clear(); players.Clear(); origins.Clear(); giftOpportunities.Clear(); CoverageGap = false; SessionId = null; LastSequence = 0; Recruitment = null;
    }

    public void Apply(CollectorEvent observation)
    {
        if (observation.Sequence <= LastSequence) return;
        LastSequence = observation.Sequence;
        if (observation.Kind == "game_started")
        {
            entities.Clear(); players.Clear(); origins.Clear(); giftOpportunities.Clear(); CoverageGap = false; SessionId = observation.SessionId; Recruitment = null;
            return;
        }
        SessionId ??= observation.SessionId;
        if (observation.Kind == "dark_gift_opportunity")
        {
            try
            {
                if (ReadData<DarkGiftOpportunity>(observation.Data) is { } gift) giftOpportunities[gift.ButtonEntityId] = gift;
                else CoverageGap = true;
            }
            catch (JsonException) { CoverageGap = true; }
            return;
        }
        if (observation.Kind == "entity_origin")
        {
            try
            {
                if (ReadData<EntityOriginObservation>(observation.Data) is { } origin) origins[origin.EntityId] = origin.Origins;
                else CoverageGap = true;
            }
            catch (JsonException) { CoverageGap = true; }
            return;
        }
        if (observation.Kind == "round_changed" && observation.Phase != "recruit") Recruitment = null;
        if (observation.Kind is "coverage_gap" or "session_interrupted")
        {
            CoverageGap = true;
            return;
        }
        if (observation.Kind is "recruitment_snapshot" or "recruitment_trace")
        {
            try
            {
                Recruitment = observation.Kind == "recruitment_snapshot"
                    ? ReadData<RecruitmentStateFrame>(observation.Data) : ReadData<RecruitmentTrace>(observation.Data)?.After;
                if (Recruitment == null || Recruitment.Quality == "coverage_gap") CoverageGap = true;
            }
            catch (JsonException) { CoverageGap = true; }
            return;
        }
        if (observation.Kind is "player_snapshot" or "player_changed")
        {
            try
            {
                if (observation.Kind == "player_snapshot")
                {
                    var frame = ReadData<PlayerStateFrame>(observation.Data);
                    if (frame == null) { CoverageGap = true; return; }
                    players.Clear();
                    foreach (var player in frame.Players) players[player.PlayerId] = player;
                    if (frame.Quality == "coverage_gap") CoverageGap = true;
                }
                else
                {
                    var change = ReadData<PlayerStateChange>(observation.Data);
                    if (change == null) { CoverageGap = true; return; }
                    players[change.PlayerId] = change.After;
                }
            }
            catch (JsonException) { CoverageGap = true; }
            return;
        }
        if (observation.Kind != "replay_delta") return;
        ReplayEntityDelta? delta;
        try
        {
            delta = observation.Data switch
            {
                ReplayEntityDelta value => value,
                JsonElement element => element.Deserialize<ReplayEntityDelta>(CollectorJson.Options),
                _ => JsonSerializer.Deserialize<ReplayEntityDelta>(CollectorJson.Serialize(observation.Data), CollectorJson.Options)
            };
        }
        catch (JsonException) { CoverageGap = true; return; }
        if (delta == null || delta.EntityId <= 0 || delta.Operation is not
            ("create" or "update" or "reveal" or "transform" or "hide" or "tag")) { CoverageGap = true; return; }
        if (!entities.TryGetValue(delta.EntityId, out var entity) || delta.Operation == "create")
            entities[delta.EntityId] = entity = new(delta.EntityId);
        if (delta.Operation == "hide")
        {
            entity.CardId = null; entity.Name = null;
        }
        else
        {
            if (delta.CardId != null) entity.CardId = delta.CardId;
            if (delta.Name != null) entity.Name = delta.Name;
        }
        if (delta.PlayerId != null) entity.PlayerId = delta.PlayerId;
        if (delta.DefinitionComplete != null) entity.DefinitionComplete = delta.DefinitionComplete;
        else if (delta.Operation is "update" or "reveal" or "transform") entity.DefinitionComplete = null;
        if (delta.Operation == "tag" && delta.Tag != null && delta.Value != null)
        {
            entity.Tags[delta.Tag] = delta.Value;
            if (delta.Tag == "PLAYER_ID" && int.TryParse(delta.Value, out var id)) entity.PlayerId = id;
        }
    }

    private static T? ReadData<T>(object data) where T : class => data switch
    {
        T typed => typed,
        JsonElement element => element.Deserialize<T>(CollectorJson.Options),
        _ => JsonSerializer.Deserialize<T>(CollectorJson.Serialize(data), CollectorJson.Options)
    };

    public IReadOnlyList<PlayerSnapshot> GetPlayers() => players.Values.OrderBy(player => player.PlayerId).ToArray();

    public IReadOnlyList<EntitySnapshot> GetEntities()
    {
        var snapshots = entities.Values.OrderBy(entity => entity.Id)
            .Select(entity => new EntitySnapshot(entity.Id,
            !string.IsNullOrWhiteSpace(entity.Name) && entity.Name is not "UNKNOWN ENTITY" and not "UNKNOWN"
                ? entity.Name : CardNameCatalog.Resolve(entity.CardId),
            entity.CardId, entity.Number("CONTROLLER"), entity.PlayerId,
            entity.Tags.GetValueOrDefault("ZONE"), entity.Number("ZONE_POSITION"), entity.Tags.GetValueOrDefault("CARDTYPE"),
            entity.Number("ATK"), entity.Number("HEALTH") is int health ? health - (entity.Number("DAMAGE") ?? 0) : null,
            entity.Number("HEALTH"), entity.Number("ARMOR"), entity.Number("PREMIUM") is int premium ? premium != 0 : null,
            new Dictionary<string, string>(entity.Tags), Origins: string.IsNullOrEmpty(entity.CardId) ? [] : origins.GetValueOrDefault(entity.Id, []),
            DefinitionComplete: entity.DefinitionComplete)).ToArray();
        var visible = snapshots.ToDictionary(entity => entity.EntityId);
        return snapshots.Select(entity => entity with { Effects = EntityEffectResolver.Resolve(entity, visible) }).ToArray();
    }
}
