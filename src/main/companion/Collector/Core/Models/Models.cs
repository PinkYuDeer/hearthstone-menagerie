using System.Text.Json;
using System.Text.Json.Serialization;

namespace Zoo.Collector.Core;

public static class CollectorJson
{
    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        WriteIndented = false,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };
    public static string Serialize<T>(T value) => JsonSerializer.Serialize(value, Options);
}

public sealed record LogInput(string Text, string SourceId, long Offset, DateTimeOffset ObservedAt,
    bool Historical = false, string? LogDate = null, string? SourceKind = null, string? SourceSessionId = null);
public sealed record AccountKey(string Hi, string Lo);
public sealed record LobbyParticipant(int? PlayerId, string? Name, AccountKey? Account, string? HeroCardId);
public sealed record BattlegroundsRating(int? Solo, int? Duos);
public sealed record GameBuildObservation(string Build, string Source);
public sealed record IdentityObservation(string? BattleTag, AccountKey? Account, string? GameUuid,
    IReadOnlyList<LobbyParticipant> Players, string Source, DateTimeOffset ObservedAt, string? Diagnostic = null,
    BattlegroundsRating? Rating = null, bool? IsSpectating = null, IReadOnlyList<PublicCombatRound>? CombatHistory = null,
    IReadOnlyList<MemoryCombatCacheEntry>? CombatCache = null,
    IReadOnlyList<NativeWarbandSummary>? WarbandSummaries = null);
public sealed record NativeWarbandRaceCount(int RaceId, int Count);
public sealed record NativeWarbandSummary(int PlayerId, IReadOnlyList<NativeWarbandRaceCount> Races);
public sealed record MemoryCombatCacheEntry(int OwnerId, int OpponentId, int ListOrdinal,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] int? Damage,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] int? DamageTarget,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] bool? IsDefeated);
public sealed record PublicCombatPlayer(int PlayerId, int OpponentPlayerId, int DamageTaken, bool Dead, bool DiedThisRound);
public sealed record PublicCombatRound(int Round, string Mode, IReadOnlyList<PublicCombatPlayer> Players);
public sealed record CollectorEvent(string EventId, long Sequence, string Kind, string? SessionId,
    int? GameRound, string Phase, DateTimeOffset ObservedAt, string? LogTime, string SourceId,
    long Offset, bool Historical, object Data);
public sealed record EntitySnapshot(int EntityId, string? Name, string? CardId, int? Controller,
    int? PlayerId, string? Zone, int? Position, string? CardType, int? Attack, int? Health,
    int? MaxHealth, int? Armor, bool? Golden, IReadOnlyDictionary<string, string> Tags,
    IReadOnlyList<EntityEffectSnapshot>? Effects = null, IReadOnlyList<EntityOrigin>? Origins = null,
    bool? DefinitionComplete = null, IReadOnlyList<AttachedEnchantmentSnapshot>? Enchantments = null,
    EntityMetadata? Metadata = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? KeywordFlags = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<string>? DarkGifts = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] QuestDetail? Quest = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? HeroSelectionLocked = null);
/// <summary>A quest card's target, progress and reward (the card text prints the target as 0).</summary>
public sealed record QuestDetail(int? Progress, int? Total, string? RewardCardId, int? RewardDbId, bool Completed);
/// <summary>A hero's quest reward as the leaderboard shows it to everyone.</summary>
public sealed record QuestRewardSnapshot(int DbId, string? CardId, bool Completed);
public sealed record EntityMetadata(string? Race, int? TavernTier, int? Cost, int? BuyCost, int? SellValue,
    IReadOnlyList<string> Evidence, IReadOnlyList<string>? Races = null, string? RaceSource = null,
    string? TavernTierSource = null, string? CatalogBuild = null, string? CatalogSourceSha256 = null,
    string? GameBuild = null, string? CatalogVersionStatus = null);
public sealed record EconomySnapshot(int PlayerId, int EntityId, int? Resources, int? ResourcesUsed,
    int? TempResources, int? AvailableCoins, int? CoinCap, int? ResourceCapRule,
    string Trigger, IReadOnlyList<string> Evidence, string? CoinCapEvidence = null,
    string? AvailableCoinsEvidence = null,
    string StateQuality = "observed_tag_state");
public sealed record EconomyChange(int PlayerId, int EntityId, string Tag, string? BeforeValue, string Value,
    EconomySnapshot After, string Evidence);
public sealed record CombatStartPlayerProtection(int PlayerId, int? HeroEntityId, int? Health, int? Armor,
    int? DamageCap, bool? DamageCapEnabled, bool? Immune, bool? IceBlock,
    IReadOnlyList<int> IceBlockEntityIds, IReadOnlyList<string> Evidence, int? TavernTier = null);
public sealed record CombatStartProtection(int Round, string Trigger, string Quality,
    IReadOnlyList<CombatStartPlayerProtection> Players);
public sealed record PlayerOutcome(int PlayerId, int EntityId, string? PlayState, bool? Eliminated,
    int? Placement, string PlacementStatus, IReadOnlyList<string> Evidence, int? FinalPlacement = null,
    EliminationSettlement? Settlement = null, int? EliminationRound = null,
    PlayerEliminationEvidence? EliminationEvidence = null);
public sealed record PlayerEliminationEvidence(int HeroEntityId, int TransitionRound, long TransitionLine,
    int HealthBefore, int HealthAfter, string TransitionTag, int ConfirmationRound, long ConfirmationLine,
    string ConfirmationBoundary);
public sealed record EliminationSettlementPlayer(int PlayerId, int Rank, int PreviousRank, int EliminationRound);
public sealed record EliminationSettlement(string Id, int ObservationRound, IReadOnlyList<EliminationSettlementPlayer> Players);
public sealed record EntityOrigin(string Kind, int? SourceEntityId, string? SourceCardId, string? SourceName,
    int Round, long Order, string Evidence);
public sealed record EntityOriginObservation(int EntityId, IReadOnlyList<EntityOrigin> Origins);
public sealed record DarkGiftOpportunity(int? PlayerId, int ButtonEntityId, int? Remaining, int? Used, string Evidence);
public sealed record RefreshDetails(IReadOnlyList<string> Kinds, int? ButtonCost, int? FreeBefore, int? FreeAfter,
    IReadOnlyList<EntityOrigin> Sources, string Evidence);
public sealed record EntityEffectSnapshot(string Kind, int? EntityId, string? CardId, string? Name,
    string? Text, IReadOnlyList<string> DefinedKeywords, string Evidence);
public sealed record HeroPowerSnapshot(int? DbId, string? CardId);
public sealed record PlayerSnapshot(int PlayerId, string? Name, AccountKey? Account,
    int? HeroEntityId, string? HeroCardId, int? Health, int? Armor, int? Placement, int? TavernTier,
    int? MaxHealth = null, int? Damage = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] int? HeroPowerDbId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] int? LesserTrinketDbId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] int? GreaterTrinketDbId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] string? HeroPowerCardId = null,
    IReadOnlyList<HeroPowerSnapshot>? HeroPowers = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] QuestRewardSnapshot? QuestReward = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] QuestRewardSnapshot? HeroPowerQuestReward = null);
public sealed record PlayerStateFrame(string Boundary, IReadOnlyList<PlayerSnapshot> Players,
    ObservationPerspective? Perspective, string Quality, int? VictimPlayerId = null);
public sealed record PlayerStateSource(string Kind, int? ActorEntityId, int? TargetEntityId,
    string? ActorCardId, string? ActorName, string? TargetName, string Evidence);
public sealed record PlayerStateChange(int PlayerId, PlayerSnapshot? Before, PlayerSnapshot After, string Reason,
    PlayerStateSource? Source = null);
public sealed record BattleSnapshot(int Round, string Phase, int? LocalPlayerId, int? OpponentPlayerId,
    IReadOnlyList<EntitySnapshot> FriendlyBoard, IReadOnlyList<EntitySnapshot> OpponentBoard,
    IReadOnlyList<PlayerSnapshot> Players, string Quality, ObservationPerspective? Perspective = null,
    string? Trigger = null, bool? FriendlyBoardComplete = null, bool? OpponentBoardComplete = null);
public sealed record CombatSummary(int Round, int? LocalPlayerId, int? OpponentPlayerId, string Outcome,
    int? AttackerEntityId, int? DefenderEntityId, int? AttackValue, int? DamageApplied,
    int? HealthLost, int? ArmorLost, int? DamageCap, bool? Lethal, string Quality,
    IReadOnlyList<string> Issues, ObservationPerspective? Perspective = null, PlayerStateSource? Source = null,
    string PairingScope = "actual_participant_result", int? LocalArmor = null);
public sealed record CombatPairing(int PlayerId, int OpponentPlayerId, string Boundary,
    string PairingScope, IReadOnlyList<string> Evidence);
public sealed record ObservationPerspective(bool? IsSpectating, int? WatchedPlayerId,
    string? WatchedPlayerName, AccountKey? WatchedAccount, string Source);
public sealed record RecruitmentAction(string Action, string Observation, int? PlayerId,
    int? TargetEntityId, string? TargetCardId, string? TargetName,
    int? FromTier, int? ToTier, string Evidence, string? PlayerName = null);
public sealed record ReplayEntityDelta(int EntityId, string Operation, string? CardId,
    string? Name, int? PlayerId, string? Tag = null, string? Value = null, string? PreviousValue = null,
    bool? DefinitionComplete = null);
public sealed record ReplayBlock(string Operation, string BlockType, int Depth,
    int? ActorEntityId = null, int? TargetEntityId = null, string? TriggerKeyword = null,
    string? ActorName = null, string? ActorCardId = null);
public sealed record ReplayAttack(int AttackerEntityId, int DefenderEntityId, int Depth);
public sealed record ShopSnapshot(int Round, int? ViewPlayerId, int? ShopControllerId,
    IReadOnlyList<EntitySnapshot> Offers, string Quality, string Trigger,
    ObservationPerspective? Perspective = null);
public sealed record RecruitmentStateFrame(int Round, int? ViewPlayerId,
    IReadOnlyList<EntitySnapshot> Board, IReadOnlyList<EntitySnapshot> Hand,
    IReadOnlyList<EntitySnapshot> Shop, bool? Frozen, int? TavernTier,
    string Quality, string Trigger, ObservationPerspective? Perspective = null);
public sealed record RecruitmentTrace(string Action, string Observation, int? PlayerId,
    int? ActorEntityId, int? TargetEntityId, string? CardId, string? Name,
    RecruitmentStateFrame? Before, RecruitmentStateFrame After,
    IReadOnlyList<ReplayEntityDelta> Changes, IReadOnlyList<ReplayBlock> Effects, string Evidence,
    string? TargetCardId = null, string? TargetName = null, IReadOnlyList<CombatStep>? Steps = null, RefreshDetails? Refresh = null);
// Totals are confirmed observations. Incomplete scopes expose their observed lower
// bound; Complete describes coverage through this observation, not a phase ending.
public sealed record RecruitmentCounters(int PlayerId, int Round,
    long RefreshesThisRound, long RefreshesThisGame, long CoinsSpentThisRound, long CoinsSpentThisGame,
    bool RoundComplete, bool GameComplete, string Quality, IReadOnlyList<string> Evidence,
    ObservationPerspective? Perspective = null, AccountKey? ObserverAccountId = null, AccountKey? PlayerAccountId = null);
public sealed record CombatStep(long Order, string Kind, EntitySnapshot? Before, EntitySnapshot After,
    int? RelatedEntityId, string Evidence, IReadOnlyList<ReplayBlock>? Context = null, string? Timing = null,
    string? SourceName = null, int? SourcePlayerId = null);
public sealed record PlayerActivity(int PlayerId, string? Name, string Action, int? FromValue, int? ToValue,
    string Evidence, PlayerStateSource? Source = null, string? CardId = null);
public sealed record CombatTrace(string Action, int? ActorEntityId, int? TargetEntityId,
    string? ActorCardId, string? ActorName, string? TargetCardId, string? TargetName,
    BattleSnapshot Before, BattleSnapshot After, IReadOnlyList<ReplayEntityDelta> Changes, string Evidence,
    IReadOnlyList<CombatStep>? Steps = null, IReadOnlyList<ReplayBlock>? Effects = null, string? Timing = null);
public sealed record SelectionFrame(int ChoiceId, string Category, string? ChoiceType, int? PlayerId,
    string? PlayerName, EntitySnapshot? Source, IReadOnlyList<EntitySnapshot> Candidates,
    IReadOnlyList<EntitySnapshot> Selected, int? CountMin, int? CountMax, string Quality, string Evidence,
    EntityOrigin? Origin = null, DarkGiftOpportunity? Opportunity = null);
public sealed record CollectorStatus(string? SessionId, string? GameUuid, string? BattleTag,
    int? LocalPlayerId, int Round, string Phase, bool Active, int EntityCount, int ReconnectCount,
    long Lines, long Events, IReadOnlyList<PlayerSnapshot> Players,
    BattleSnapshot? LastBattle, CombatSummary? LastCombat, IReadOnlyList<string> Diagnostics,
    BattlegroundsRating? Rating = null, ObservationPerspective? Perspective = null,
    ShopSnapshot? LastShop = null, IReadOnlyList<DarkGiftOpportunity>? DarkGiftOpportunities = null,
    GameStateSnapshot? GameState = null);

public interface IEventSink { void Write(CollectorEvent value); }
