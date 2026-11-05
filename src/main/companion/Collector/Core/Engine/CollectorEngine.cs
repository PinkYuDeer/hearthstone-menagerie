using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Zoo.Collector.Core;

// Portable state machine. Feed one complete line at a time; no OS, game-memory or network APIs here.
public sealed partial class CollectorEngine
{
    private sealed class Entity(int id)
    {
        public int Id = id;
        public string? Name, CardId;
        public int? PlayerId;
        public bool DefinitionStarted, DefinitionComplete;
        public AccountKey? Account;
        public readonly Dictionary<string, string> Tags = new(StringComparer.Ordinal);
        public int? Number(string tag) => Tags.TryGetValue(tag, out var v) && int.TryParse(v, out var n) ? n : null;
        public string? Tag(string tag) => Tags.GetValueOrDefault(tag);
        public int? Hp => Number("HEALTH") is int max ? max - (Number("DAMAGE") ?? 0) : null;
        public bool Hero => Tag("CARDTYPE") is "HERO" or "3";
    }
    private sealed record Attack(int Attacker, int Defender, int? AttackValue, int? Hp, int? Armor, int Depth);
    private readonly IEventSink sink;
    private readonly GameStateTracker gameState = new();
    private readonly object gate = new();
    private readonly Dictionary<int, Entity> entities = [];
    private readonly Dictionary<string, long> lastOffsets = [];
    // A build belongs to a particular log source. CREATE_GAME may follow its
    // DebugPrintGame header; another source must never borrow that header.
    private readonly Dictionary<string, string> sourceGameBuilds = new(StringComparer.Ordinal);
    private string? gameBuild;
    private readonly List<string> diagnostics = [];
    private readonly Stack<string> blocks = [];
    private readonly Stack<ReplayBlock> blockContexts = [];
    private readonly Dictionary<int, PlayerStateSource?> pendingPlayerSources = [];
    private readonly Dictionary<string, int> playerAliases = new(StringComparer.Ordinal);
    private readonly HashSet<(int PlayerId, int From, int To, int Round)> upgrades = [];
    private readonly Dictionary<int, string> combatPlayerNames = [];
    // DebugPrintGame may list lobby players before their heroes/account entities.
    // PlayerID is meaningful only within this CREATE_GAME and its log source.
    private readonly Dictionary<int, string> powerPlayerNames = [];
    private string? sessionSourceId;
    private IReadOnlyList<LobbyParticipant> lobbyPlayers = [];
    private string? lobbySessionId;
    private IdentityObservation? identity;
    private string? lastVerifiedBattleTag;
    private LogInput input = new("", "internal", 0, DateTimeOffset.UtcNow);
    private string? logTime, sessionId, sessionGameUuid;
    private int gameId = 1, round, rawTurn, reconnects, ordinal;
    private int? localPlayer;
    private bool? spectating;
    private bool sessionWasSpectated;
    private string perspectiveSource = "unconfirmed";
    private Entity? current;
    private bool active, coverageGap, combatOpen, combatHasResult, historicalFeed;
    private string phase = "unknown";
    private long lines, sequence;
    private BattleSnapshot? lastBattle;
    private readonly HashSet<int> preparedBoardRounds = [];
    private CombatSummary? lastCombat;
    private BattleSnapshot? clearedCombat;
    private readonly HashSet<int> combatBackupIds = [];
    private bool combatSawHeroAttack;
    private Attack? attack;
    private int? pendingHeroAttacker;
    private int pendingAttackDepth;
    private int? pendingReplayAttacker;
    private int pendingReplayDepth;
    private ShopSnapshot? lastShop;
    private string? lastShopSignature;
    // Player history follows persistent leaderboard heroes. Combat copies remain in
    // entity replay, but their initialization must never reset a player's life total.
    private readonly Dictionary<int, int> playerHistoryHeroes = [];
    private readonly Dictionary<int, PlayerSnapshot> lastPlayerStates = [];
    private bool initialPlayerFrame;
    private bool pendingPlayerHistoryObservation;
    private (int Round, string Phase)? lastPlayerBoundary;
    private static Regex Time => CoreRegex.TimePattern();
    public CollectorEngine(IEventSink sink) => this.sink = sink;

    public GameStateSnapshot GameState => gameState.Snapshot;
    public event Action<GameStateSnapshot>? GameStateChanged;

    public void Feed(LogInput value)
    {
        lock (gate)
        {
            if (lastOffsets.TryGetValue(value.SourceId, out var previous) && value.Offset <= previous) return;
            lastOffsets[value.SourceId] = value.Offset;
            // Zone carries roster metadata, never authoritative Power history.
            // Handle it before flushing/completing a live Power definition.
            if (ObserveZoneLobbyInput(value)) return;
            CheckZonePowerSource(value);
            if (value.Historical && !historicalFeed && perspectiveSource != "power_spectator_marker")
            {
                // A current process mode cannot describe an older log replay, including
                // when memory was read before the first line arrived.
                spectating = null; perspectiveSource = "unconfirmed"; sessionWasSpectated = false; localPlayer = null;
            }
            var nextTime = Time.Match(value.Text) is { Success: true } tm ? tm.Groups[1].Value : null;
            if (blocks.Count == 0 && nextTime != logTime) FlushRecruitmentPending("observed_boundary");
            input = value; historicalFeed = value.Historical; ordinal = 0; lines++; logTime = nextTime;
            gameBuild = sourceGameBuilds.GetValueOrDefault(value.SourceId);
            if (gameState.Observe(value, round) is { } state)
            {
                Emit("game_state_changed", state, round > 0 ? round : null, state.State);
                GameStateChanged?.Invoke(state);
            }
            // DebugDump repeats the same Power history; it must not drive a second combat state machine.
            if (value.Text.Contains("PowerTaskList.", StringComparison.Ordinal))
            {
                ObservePowerTaskQueueLine(value.Text);
                // This stream adds display names to the same entities, but repeats old tags and blocks.
                // Enrich names only; never replay its state changes over the authoritative GameState stream.
                var reference = CoreRegex.NamedEntityId(value.Text);
                if (reference.Success && entities.TryGetValue(int.Parse(reference.Groups[2].Value), out var known)
                    && known.Name == null) known.Name = reference.Groups[1].Value;
                return;
            }
            ObserveRawSessionContext(value.Text);
            // CREATE_GAME abandons an interrupted definition. A reconnect/new game
            // is not evidence that the previous partial definition was complete.
            if (current?.DefinitionStarted == true && !value.Text.Contains("CREATE_GAME", StringComparison.Ordinal)
                && !CoreRegex.DefinitionTag(value.Text).Success)
            { CompleteEntityDefinition(current); current = null; }
            if (!Parse(value.Text)) ObserveUnparsedLine(value.Text);
            TryApplyZoneLobbyAccounts();
            if (current == null && initialPlayerFrame && pendingPlayerHistoryObservation)
            {
                pendingPlayerHistoryObservation = false;
                ObservePlayerChanges("log_state_change");
            }
            CompleteEliminationRankBatch(value.Text);
            PublishSessionContext();
        }
    }
    private bool Parse(string line)
    {
        var buildHeader = CoreRegex.BuildHeader(line);
        if (buildHeader.Success)
        {
            var observedBuild = buildHeader.Groups[1].Value;
            if (gameBuild != observedBuild)
            {
                sourceGameBuilds[input.SourceId] = gameBuild = observedBuild;
                Emit(EventKinds.GameBuildObserved, new GameBuildObservation(observedBuild, "power_debug_print_game"));
            }
            return true;
        }
        if (ObservePowerObservation(line))
        {
            EmitUnused("structured_packet", "POWER_PACKET", reason: "structured_packet_observation");
            return true;
        }
        if (ObservePowerTaskQueueLine(line))
        {
            EmitUnused("structured_packet", "TASK_QUEUE", reason: "structured_packet_observation");
            return true;
        }
        if (SelectionLogParser.Parse(line) is { } selectionSignal)
        { ObserveSelectionSignal(selectionSignal); return true; }
        CompleteSelectionPacket();
        // These Power.log markers are also used by HDT's Power watcher. They can
        // precede CREATE_GAME; the observer's signed-in account is not a game participant.
        if (line.Contains("Begin Spectating", StringComparison.Ordinal)
            || line.Contains("Start Spectator", StringComparison.Ordinal)
            || line.Contains("BeginSpectating", StringComparison.Ordinal))
        {
            SetSpectating(true, "power_spectator_marker");
            return true;
        }
        if (line.Contains("End Spectator", StringComparison.Ordinal)
            || line.Contains("End Spectating", StringComparison.Ordinal)
            || line.Contains("EndSpectating", StringComparison.Ordinal))
        {
            if (spectating == true)
            {
                EndCombat();
                Emit("spectator_ended", Perspective());
                active = false; phase = "complete";
            }
            SetSpectating(false, "power_spectator_marker");
            return true;
        }
        if (line.Contains("CREATE_GAME", StringComparison.Ordinal))
        {
            FlushPowerObservations(); ResetPowerObservations();
            if (active) { EndCombat(); Emit("session_interrupted", new { reason = "create_game_while_active", previousGameUuid = sessionGameUuid }); }
            entities.Clear(); ResetEnchantmentTracking(); blocks.Clear(); blockContexts.Clear(); pendingPlayerSources.Clear(); playerAliases.Clear(); combatPlayerNames.Clear(); powerPlayerNames.Clear(); upgrades.Clear(); lobbyPlayers = []; lobbySessionId = null;
            playerHistoryHeroes.Clear(); lastPlayerStates.Clear(); publicHistorySignatures.Clear(); ResetPublicCombatMemory(); nativeWarbandSignatures.Clear(); initialPlayerFrame = false; pendingPlayerHistoryObservation = false; lastPlayerBoundary = null;
            current = null; attack = null; pendingHeroAttacker = null; pendingReplayAttacker = null; localPlayer = null;
            sessionWasSpectated = spectating == true;
            gameId = 1; round = rawTurn = 0; phase = "unknown"; coverageGap = false;
            combatOpen = combatHasResult = false; lastBattle = null; lastCombat = null; lastShop = null; lastShopSignature = null;
            preparedBoardRounds.Clear();
            clearedCombat = null; combatBackupIds.Clear(); combatSawHeroAttack = false;
            combatTraces.Clear();
            pendingProcessSpawns.Clear();
            observedPlayerActivities.Clear();
            ResetSelectionHistory();
            ResetRecruitmentTrace();
            ResetOrigins();
            lastOutcomeSignatures.Clear();
            finalOutcomes.Clear();
            confirmedEliminationEvidence.Clear();
            recruitDeadObservations.Clear();
            lethalOutcomeLines.Clear();
            eliminationRankBatchStart = null;
            outcomeTagsAfterGap = null;
            ResetEconomy();
            ResetPlayerLoadouts();
            pendingHeroSettlements.Clear();
            if (identity?.Source == "battlegrounds_log_local") identity = null;
            ResetRecruitmentCounters();
            ResetUpgradeAffordability();
            sessionId = StableId(input.SourceId + ":" + input.Offset); sessionSourceId = input.SourceId; sessionGameUuid = null; active = true;
            BeginZoneLobbyGame();
            Emit("game_started", new { identityPending = true, gameBuild,
                capabilities = new[] { "recruit-minion-play-v1", "combat-board-boundary-v1" } }); return true;
        }
        var m = CoreRegex.GameEntity(line);
        if (m.Success)
        {
            EnsureSession(); gameId = int.Parse(m.Groups[1].Value); current = Get(gameId);
            current.DefinitionStarted = true; current.DefinitionComplete = false;
            EmitDelta(current, "create"); return true;
        }
        m = CoreRegex.PlayerRegistration(line);
        if (m.Success)
        {
            EnsureSession(); current = Get(int.Parse(m.Groups[1].Value)); current.PlayerId = int.Parse(m.Groups[2].Value);
            BeginEconomyDefinition(current);
            current.DefinitionStarted = true; current.DefinitionComplete = false;
            current.Account = new(m.Groups[3].Value, m.Groups[4].Value);
            publicMemoryLogAccounts[current.Id] = (current.PlayerId.Value, current.Account);
            if (input.SourceId == sessionSourceId)
                current.Name = ParticipantName(powerPlayerNames.GetValueOrDefault(current.PlayerId.Value), current.Name);
            zoneLobbyRevalidate = true; ResolveLocal();
            Emit("player_registered", new { entityId = current.Id, playerId = current.PlayerId, account = current.Account }); EmitDelta(current, "create"); return true;
        }
        m = CoreRegex.PowerPlayerName(line);
        if (m.Success)
        {
            if (input.SourceId != sessionSourceId || !int.TryParse(m.Groups[1].Value, out var id) || id <= 0) return true;
            var name = ParticipantName(m.Groups[2].Value.Trim(), powerPlayerNames.GetValueOrDefault(id));
            if (name == null) return true;
            var changed = powerPlayerNames.GetValueOrDefault(id) != name;
            powerPlayerNames[id] = name;
            var previousPerspective = spectating == true ? Perspective() : null;
            // A restored CREATE_GAME lists heroes before DebugPrintGame emits PlayerName.
            // PLAYER_ID is shared by those heroes; only the declared player entity owns a BattleTag.
            foreach (var e in entities.Values.Where(e => e.Account != null && e.PlayerId == id)) e.Name = ParticipantName(name, e.Name);
            if (changed) Emit("player_name_observed", new { playerId = id, name, source = "power_debug_print_game" });
            pendingPlayerHistoryObservation = true;
            ResolveLocal();
            if (previousPerspective != null && previousPerspective != Perspective()) Emit("perspective_changed", Perspective());
            if (changed && !initialPlayerFrame)
            {
                // Names can arrive before any hero. Publish them over the existing
                // snapshot channel without claiming the first stable life-total frame.
                var players = HistoryPlayers();
                if (players.Any(p => p.PlayerId == id))
                    Emit("player_snapshot", new PlayerStateFrame("identity_observed", players, Perspective(), PlayerHistoryQuality(players)));
            }
            return true;
        }
        m = CoreRegex.FullEntity(line);
        if (m.Success)
        {
            EnsureSession(); current = m.Groups[1].Success ? Get(int.Parse(m.Groups[1].Value)) : Resolve(m.Groups[2].Value);
            if (current != null && m.Groups[3].Value.Length > 0)
            {
                if (current.CardId != m.Groups[3].Value)
                {
                    if (!string.IsNullOrEmpty(current.CardId)) InvalidateEntityDarkGifts(current);
                    foreach (var metadataTag in EntityMetadataResolver.Tags) current.Tags.Remove(metadataTag);
                }
                current.CardId = m.Groups[3].Value;
            }
            if (current != null) { BeginPlayerLoadoutDefinition(current); ObserveLoadoutCard(current); EntityKeywordResolver.Clear(current.Tags); current.DefinitionStarted = true; current.DefinitionComplete = false; }
            if (current != null && m.Groups[1].Success)
            {
                ObserveCreation(current);
                recruitmentBatch?.CreatedEntities.Add(current.Id);
                foreach (var nested in recruitmentPlays.Values) nested.CreatedEntities.Add(current.Id);
            }
            if (current != null && active && round > 0 && (combatOpen || phase == "recruit" && blocks.Count > 0)) pendingProcessSpawns.Add(current.Id);
            if (current != null) EmitDelta(current, m.Groups[1].Success ? "create" : "update");
            return true;
        }
        m = CoreRegex.ShownEntity(line);
        if (m.Success)
        {
            current = Resolve(m.Groups[1].Value);
            if (current != null)
            {
                if (!string.IsNullOrEmpty(current.CardId) && current.CardId != m.Groups[2].Value
                    || line.Contains("CHANGE_ENTITY", StringComparison.Ordinal))
                    InvalidateEntityDarkGifts(current);
                if (current.CardId != m.Groups[2].Value)
                {
                    current.Name = CardNameCatalog.Resolve(m.Groups[2].Value);
                }
                if (current.CardId != m.Groups[2].Value || line.Contains("CHANGE_ENTITY", StringComparison.Ordinal))
                    foreach (var metadataTag in EntityMetadataResolver.Tags) current.Tags.Remove(metadataTag);
                current.CardId = m.Groups[2].Value;
                ObserveLoadoutCard(current);
                EntityKeywordResolver.Clear(current.Tags);
                current.DefinitionStarted = true; current.DefinitionComplete = false;
                if (RealHero(current)) pendingPlayerHistoryObservation = true;
                EmitDelta(current, line.Contains("CHANGE_ENTITY", StringComparison.Ordinal) ? "transform" : "reveal");
                PublishOriginDefinition(current);
            }
            return true;
        }
        m = CoreRegex.HiddenEntity(line);
        if (m.Success)
        {
            current = null;
            if (Resolve(m.Groups[1].Value) is { } hidden)
            {
                var hiddenTag = CoreRegex.HiddenTag(line);
                if (hiddenTag.Success) SetTag(hidden, hiddenTag.Groups[1].Value, hiddenTag.Groups[2].Value);
                InvalidateEntityDarkGifts(hidden);
                hidden.CardId = null; hidden.Name = null;
                ObserveLoadoutCard(hidden);
                foreach (var metadataTag in EntityMetadataResolver.Tags) hidden.Tags.Remove(metadataTag);
                EmitDelta(hidden, "hide");
            }
            return true;
        }
        m = CoreRegex.TagChange(line);
        if (m.Success)
        {
            current = null;
            var text = m.Groups[1].Value.Trim(); var tag = m.Groups[2].Value; var value = m.Groups[3].Value;
            var e = Resolve(text);
            // This named tag supplies a real lobby player id even though the BG log only
            // declares two controller accounts. Zero clears the combat side, not a name.
            if (tag == "BACON_CURRENT_COMBAT_PLAYER_ID" && int.TryParse(value, out var namedPlayer)
                && namedPlayer > 0 && !text.StartsWith("[", StringComparison.Ordinal)
                && !int.TryParse(text, out _) && NameResolution.HasDisplayName(text) && text != "GameEntity"
                && !entities.Values.Any(x => x.Hero && CardNameCatalog.Resolve(x.CardId) == text))
            {
                var name = ParticipantName(text, combatPlayerNames.GetValueOrDefault(namedPlayer));
                if (combatPlayerNames.GetValueOrDefault(namedPlayer) != name)
                {
                    combatPlayerNames[namedPlayer] = name!;
                    pendingPlayerHistoryObservation = true;
                    Emit("player_name_observed", new { playerId = namedPlayer, name, source = "combat_player_tag" });
                }
            }
            // Battlegrounds reuses the dummy controller (usually 16) for successive opponents.
            // Its log name changes to the opponent BattleTag without a new Player declaration.
            if (tag == "BACON_CURRENT_COMBAT_PLAYER_ID" && (e == null || e.Account == null))
            {
                // Names may also occur on hero/cosmetic entities, especially after reconnect.
                // Combat perspective tags belong to the two declared player entities.
                var declared = entities.Values.Where(x => x.Account != null && x.Name == text).ToArray();
                var dummy = entities.Values.Where(x => x.Tag("BACON_DUMMY_PLAYER") == "1").ToArray();
                var local = entities.Values.Where(x => x.Account != null && x.PlayerId == localPlayer
                    && x.Tag("BACON_DUMMY_PLAYER") != "1").ToArray();
                if (declared.Length == 1) e = declared[0];
                else if (int.TryParse(value, out var combatPlayer) && combatPlayer > 0 && combatPlayer == localPlayer && local.Length == 1)
                    e = local[0];
                else if (dummy.Length == 1) e = dummy[0];
                if (e?.Account != null) playerAliases[text] = e.Id;
            }
            if (e != null) SetTag(e, tag, value);
            else EmitUnused("unresolved_tag", "TAG_CHANGE", tag: tag, value: value, reason: "entity_reference_not_resolved");
            return true;
        }
        m = CoreRegex.BlockStart(line);
        if (m.Success)
        {
            current = null;
            if (blocks.Count == 0) BeginRecruitmentBlock();
            blocks.Push(m.Groups[1].Value);
            var blockActor = Resolve(m.Groups[2].Value); var blockTarget = Resolve(m.Groups[3].Value);
            var triggerKeyword = CoreRegex.TriggerKeyword(line) is { Success: true } triggerMatch ? triggerMatch.Groups[1].Value : null;
            blockContexts.Push(new("start", m.Groups[1].Value, blocks.Count, blockActor?.Id, blockTarget?.Id, triggerKeyword,
                blockActor == null ? null : Snapshot(blockActor).Name, blockActor?.CardId));
            ObserveIceBlockBlockStart(m.Groups[1].Value, blockActor);
            BeginCombatTrace(m.Groups[1].Value, blockActor, blockTarget);
            ObserveRecruitmentBlock(m.Groups[1].Value, blockActor, blockTarget);
            Emit("replay_block", blockContexts.Peek());
            if (m.Groups[1].Value == "ATTACK" && combatOpen && blockActor != null)
            {
                pendingReplayAttacker = blockActor.Id; pendingReplayDepth = blocks.Count;
                if (blockTarget != null) { Emit("replay_attack", new ReplayAttack(blockActor.Id, blockTarget.Id, blocks.Count)); pendingReplayAttacker = null; }
            }
            if (ShopActionParser.Parse(input.Text) is { } shop)
            {
                var actor = Resolve(shop.ActorReference);
                var target = Resolve(shop.TargetReference);
                var actorPlayer = actor is null ? shop.ControllerId : Owner(actor);
                Emit("shop_action", new RecruitmentAction(shop.Action, "play_record",
                    actorPlayer, shop.TargetEntityId,
                    shop.TargetCardId ?? target?.CardId, shop.TargetName ?? (target is null ? null : Snapshot(target).Name),
                    null, shop.TavernTier, shop.Evidence, Players().FirstOrDefault(p => p.PlayerId == actorPlayer)?.Name));
            }
            if (m.Groups[1].Value == "ATTACK" && combatOpen)
            {
                clearedCombat = null;
                var a = Resolve(m.Groups[2].Value); var d = Resolve(m.Groups[3].Value);
                if (a?.Hero == true)
                {
                    combatSawHeroAttack = true;
                    pendingHeroAttacker = a.Id; pendingAttackDepth = blocks.Count;
                    if (d?.Hero == true) StartAttack(a, d);
                }
            }
            return true;
        }
        if (line.Contains("BLOCK_END", StringComparison.Ordinal))
        {
            current = null;
            if (attack != null && attack.Depth == blocks.Count) CompleteAttack();
            if (pendingHeroAttacker != null && pendingAttackDepth == blocks.Count) pendingHeroAttacker = null;
            if (pendingReplayAttacker != null && pendingReplayDepth == blocks.Count) pendingReplayAttacker = null;
            if (blocks.Count > 0)
            {
                CompleteIceBlockGrant(blocks.Count);
                CompleteRecruitmentPlay(blocks.Count);
                CompleteCombatTrace(blocks.Count);
                if (blocks.Count == 1 && blocks.Peek() == "DEATHS") ObserveClearedCombat();
                Emit("replay_block", new ReplayBlock("end", blocks.Peek(), blocks.Count)); blocks.Pop();
                if (blockContexts.Count > 0) blockContexts.Pop();
                if (blocks.Count == 0)
                {
                    CompleteRecruitmentBlock("outer_block_end");
                    CaptureShop("outer_block_end");
                    CapturePlayerBoundary();
                }
            }
            return true;
        }
        if (line.Contains("META_DATA -", StringComparison.Ordinal) || CoreRegex.MetadataInfoMarker(line).Success)
        { Emit("replay_metadata", new { text = line }); EmitUnused("metadata", "META_DATA", reason: "metadata_retained_without_feature_interpretation"); return true; }
        m = CoreRegex.EntityTag(line);
        if (m.Success && current != null) { SetTag(current, m.Groups[1].Value, m.Groups[2].Value); return true; }
        current = null;
        if (m.Success)
        { EmitUnused("unresolved_tag", "ENTITY_TAG", tag: m.Groups[1].Value, value: m.Groups[2].Value, reason: "entity_definition_context_missing"); return true; }
        return false;
    }
    private Entity Get(int id)
    {
        if (!entities.TryGetValue(id, out var e)) entities[id] = e = new(id);
        return e;
    }
    private Entity? Resolve(string text)
    {
        text = text.Trim();
        if (text == "GameEntity") return Get(gameId);
        if (int.TryParse(text, out var id)) return id > 0 ? Get(id) : null;
        if (playerAliases.TryGetValue(text, out var alias)) return Get(alias);
        var m = CoreRegex.EntityId(text);
        if (m.Success)
        {
            var e = Get(int.Parse(m.Groups[1].Value));
            var card = CoreRegex.CardId(text);
            if (card.Success)
            {
                if (e.CardId != card.Groups[1].Value)
                    foreach (var metadataTag in EntityMetadataResolver.Tags) e.Tags.Remove(metadataTag);
                e.CardId = card.Groups[1].Value;
            }
            var name = CoreRegex.EntityName(text);
            if (name.Success && (e.PlayerId == null || e.Name == null)) e.Name = name.Groups[1].Value;
            var controller = CoreRegex.PlayerId(text); if (controller.Success && !e.Tags.ContainsKey("CONTROLLER")) e.Tags["CONTROLLER"] = controller.Groups[1].Value;
            return e;
        }
        var matches = entities.Values.Where(e => e.Name == text).ToArray();
        return matches.Length == 1 ? matches[0] : null;
    }
    private void SetTag(Entity e, string tag, string value)
    {
        tag = EntityKeywordResolver.CanonicalTag(tag);
        var old = e.Tag(tag); ObserveUnusedTag(e, tag, value, old);
        // A rank batch can be followed directly by the next TURN. Commit its
        // completed previous-round evidence before advancing the round clock.
        if (current == null && e.Id == gameId && tag == "TURN" && old != value)
            CompleteEliminationRankBatch(input.Text);
        ObserveOutcomeTag(e, tag);
        ObservePlayerLoadoutTag(e, tag, value, old);
        var refreshedEconomy = RefreshEconomyTag(e, tag);
        if (old == value) {
            if (current == null) ObserveIceBlock(e, tag, old);
            if (refreshedEconomy || tag == "PLAYER_LEADERBOARD_PLACE") AfterSemanticTag(e, tag, value, old);
            // Repeated explicit pairing tags still prove when the client learned
            // its next opponent, including a rematch with the same player.
            if (tag == "NEXT_OPPONENT_PLAYER_ID") EmitDelta(e, "tag", tag, value, old);
            return;
        }
        var tierBefore = tag is "PLAYER_TECH_LEVEL" or "TAVERN_TIER" ? ObservedTavernTier(e) : null;
        var processBefore = current == null && e.Tag("CARDTYPE") is "MINION" or "4" && RecruitmentTags.Contains(tag) ? Snapshot(e) : null;
        BeforeRecruitmentTag(e, tag, value);
        e.Tags[tag] = value;
        if (tag is "QUEST_PROGRESS" or "QUEST_PROGRESS_TOTAL" && e.Tag("QUEST") == "1") RefreshQuestSelection(e);
        ObserveHeroSelectionPhase(e, tag, value);
        if (current == null) ObserveIceBlock(e, tag, old);
        // The server can create the persistent next-turn copy after the setup
        // snapshot. Its explicit last-combat death marker links it to a dead
        // combat participant; it is not a deathrattle/reborn summon.
        if (combatOpen && lastBattle?.Round == round && lastBattle.Trigger == "combat_setup_complete"
            && tag == "BACON_DIED_LAST_COMBAT" && value == "1" && e.Tag("ZONE") is "SETASIDE" or "6"
            && e.Number("COPIED_FROM_ENTITY_ID") is int originalId
            && lastBattle.FriendlyBoard.Concat(lastBattle.OpponentBoard).Any(card => card.EntityId == originalId)
            && entities.GetValueOrDefault(originalId)?.Tag("ZONE") is "GRAVEYARD" or "4") combatBackupIds.Add(e.Id);
        // Saved SETASIDE copies are restored after combat. A genuine summon or
        // reborn after an empty-board candidate means resolution is still open.
        if (clearedCombat != null && tag is "ZONE" or "CARDTYPE" && e.Tag("CARDTYPE") is "MINION" or "4"
            && e.Tag("ZONE") is "PLAY" or "1" && !combatBackupIds.Contains(e.Id)) clearedCombat = null;
        TrackEnchantmentAttachment(e, tag);
        AfterOriginTag(e, tag, value);
        AfterUsefulTag(e, tag, value, old);
        AfterSemanticTag(e, tag, value, old);
        AfterRecruitmentTag(e, tag, value, old);
        AfterCombatTag(e, tag, value, old);
        if (processBefore != null) AfterProcessTag(e, tag, value, old, processBefore);
        AfterPlayerActivityTag(e, tag, value, old, tierBefore);
        if (current == null && RealHero(e) && tag is "HEALTH" or "DAMAGE" or "ARMOR")
            pendingPlayerSources[e.PlayerId ?? Owner(e) ?? 0] = PlayerSource(e);
        if (current == null && (RealHero(e) || e.Account != null) && tag is
            "HEALTH" or "DAMAGE" or "ARMOR" or "PLAYER_LEADERBOARD_PLACE" or "PLAYER_TECH_LEVEL" or "TAVERN_TIER" or "HERO_ENTITY" or "PLAYER_ID")
            pendingPlayerHistoryObservation = true;
        if (e.Id == gameId && tag == "PROPOSED_DEFENDER" && int.TryParse(value, out var replayDefender)
            && replayDefender > 0 && pendingReplayAttacker is int replayAttacker && blocks.Count == pendingReplayDepth)
        {
            Emit("replay_attack", new ReplayAttack(replayAttacker, replayDefender, blocks.Count)); pendingReplayAttacker = null;
            UpdateCombatTraceTarget(replayDefender);
        }
        // A tag update on an already known persistent hero confirms a tier increase.
        // Initial tags and new combat copies merely describe the existing tier.
        if (tag is "PLAYER_TECH_LEVEL" or "TAVERN_TIER" && current == null && RealHero(e)
            && phase == "recruit" && tierBefore is > 0 and var fromTier
            && ObservedTavernTier(e) is int toTier && toTier > fromTier && e.PlayerId is > 0 and var tierPlayer
            && upgrades.Add((tierPlayer, fromTier, toTier, round)))
            Emit("tavern_upgraded", new RecruitmentAction("upgrade_tavern", "tier_changed", tierPlayer,
                null, null, null, fromTier, toTier, "hero_" + tag.ToLowerInvariant() + "_change",
                Players().FirstOrDefault(p => p.PlayerId == tierPlayer)?.Name));
        if (e.Id == gameId && tag == "PROPOSED_DEFENDER" && int.TryParse(value, out var defender)
            && defender > 0 && pendingHeroAttacker is int attackerId && attack == null
            && blocks.Count == pendingAttackDepth)
        {
            var a = Get(attackerId); var d = Get(defender);
            if (a.Hero && d.Hero) StartAttack(a, d);
        }
        if (tag == "PLAYER_ID" && int.TryParse(value, out var p)) e.PlayerId = p;
        if (e.Account != null && old != value && tag is "PLAYER_ID" or "BACON_DUMMY_PLAYER") zoneLobbyRevalidate = true;
        if (tag == "TURN" && e.Id == gameId && int.TryParse(value, out var turn))
        {
            if (turn > 0)
            {
                var nextRound = (turn + 1) / 2;
                var nextPhase = turn % 2 == 0 ? "combat" : "recruit";
                if (phase == "recruit" && (nextRound != round || nextPhase != phase))
                    CompleteRecruitmentBlock("recruit_end");
                if (combatOpen && (nextRound != round || nextPhase == "recruit")) EndCombat(completed: nextPhase == "recruit");
                rawTurn = turn; round = nextRound; phase = nextPhase;
                if (nextPhase == "combat" && !combatOpen) { combatOpen = true; combatHasResult = false; clearedCombat = null; combatBackupIds.Clear(); combatSawHeroAttack = false; }
                Emit("round_changed", new { turn, round, phase });
                if (nextPhase == "combat") CaptureScheduledCombatPairing();
                CapturePlayerBoundary();
                CaptureEconomy("round_start");
                if (nextPhase == "combat") CaptureCombatStartProtection("combat_phase_start");
            }
        }
        if (tag == "2022" && old == "1" && value == "0")
        {
            if (rawTurn > 0 && rawTurn % 2 != 0) Diagnose("combat_marker_during_recruit");
            else
            {
                phase = "combat"; combatOpen = true; combatHasResult = false;
                clearedCombat = null; combatBackupIds.Clear(); combatSawHeroAttack = false;
                Emit("combat_started", new { round });
                CaptureCombatStartProtection("combat_started_marker");
            }
        }
        if (tag == "3533" && old == "1" && value == "0" && combatOpen)
            CaptureBoard("combat_setup_complete");
        if (tag is "HERO_ENTITY" or "PLAYER_ID" or "BACON_DUMMY_PLAYER" or "BACON_BARTENDER_CARD_ID") ResolveLocal();
        if (tag is "HERO_ENTITY" or "PLAYER_LEADERBOARD_PLACE" or "PLAYER_TECH_LEVEL" or "TAVERN_TIER" || (e.Hero && tag is "HEALTH" or "DAMAGE" or "ARMOR"))
            Emit("player_state", new { entityId = e.Id, tag, value, players = Players() });
        if (tag == "STATE" && e.Id == gameId && value is "COMPLETE" or "3")
        {
            EndCombat(completed: true); ObservePlayerChanges("game_end");
            var finalPlayers = HistoryPlayers();
            CaptureEconomy("game_end");
            CaptureFinalCoinCap("game_end");
            foreach (var player in entities.Values.Where(e => RealPlayerEntity(e)).ToArray()) CapturePlayerOutcome(player);
            CapturePlayerOutcomeBoundary("game_end");
            if (finalPlayers.Count > 0)
                Emit("player_snapshot", new PlayerStateFrame("game_end", finalPlayers, Perspective(), PlayerHistoryQuality(finalPlayers)));
            active = false; phase = "complete"; Emit("game_ended", new { players = Players() });
        }
        EmitDelta(e, "tag", tag, value, old);
    }
    private void EmitDelta(Entity entity, string operation, string? tag = null, string? value = null, string? previous = null) =>
        Emit("replay_delta", new ReplayEntityDelta(entity.Id, operation, entity.CardId,
            NameResolution.HasDisplayName(entity.Name) ? entity.Name : CardNameCatalog.Resolve(entity.CardId), entity.PlayerId, tag, value, previous,
            entity.DefinitionComplete));
    private void CompleteEntityDefinition(Entity entity, bool boundaryConfirmed = true)
    {
        entity.DefinitionComplete = true; entity.DefinitionStarted = false;
        EmitDelta(entity, "update");
        // CREATE_GAME can restore an already running game. Its complete GameEntity
        // block confirms that earlier rounds were not collected in this session;
        // a later dynamic TURN update alone must not make a fresh game partial.
        if (entity.Id == gameId && entity.Tag("STATE") is "RUNNING" or "2"
            && entity.Number("TURN") is > 1 && !coverageGap)
        {
            coverageGap = true; Diagnose("restored_game_snapshot");
            Emit("coverage_gap", new { reason = "restored_game_snapshot", turn = entity.Number("TURN") });
        }
        ObserveUsefulDefinition(entity);
        ConfirmPlayerLoadoutDefinition(entity, boundaryConfirmed);
        ConfirmEconomyDefinition(entity, boundaryConfirmed);
        ObserveSemanticDefinition(entity);
        PublishOriginDefinition(entity); CompleteProcessDefinition(entity);
    }
    private void CaptureShop(string trigger)
    {
        if (!active || phase != "recruit") return;
        var dummy = entities.Values.Where(e => e.Account != null && e.Tag("BACON_DUMMY_PLAYER") == "1").ToArray();
        if (dummy.Length != 1) return;
        var extraction = ShopSnapshotExtractor.Extract(entities.Values.Select(Snapshot), dummy[0].PlayerId, phase);
        if (extraction == null) return;
        var snapshot = new ShopSnapshot(round, localPlayer, dummy[0].PlayerId, extraction.Offers, extraction.Quality, trigger, Perspective());
        var signature = CollectorJson.Serialize(snapshot with { Trigger = "" });
        if (signature == lastShopSignature) return;
        lastShopSignature = signature; lastShop = snapshot;
        Emit("shop_snapshot", snapshot);
    }
    private void EnsureSession()
    {
        if (sessionId != null) return;
        sessionId = StableId(input.SourceId + ":" + input.Offset); sessionSourceId = input.SourceId; active = true; coverageGap = true;
        Diagnose("started_mid_log"); Emit("coverage_gap", new { reason = "missing_create_game" });
    }
    private void ResolveLocal()
    {
        if (spectating == true)
        {
            // In BG the sole non-dummy account identifies the watched board's
            // participant. It must never overwrite the observer's own BattleTag or rating.
            var viewed = BattlegroundsPerspectivePlayer();
            localPlayer = viewed?.PlayerId;
            return;
        }
        // The BG client has one real account and a synthetic tavern Player. This is an explicit
        // log perspective binding, not evidence of the OS user's currently signed-in Battle.net account.
        if (active && !sessionWasSpectated && (identity == null || (identity.Account == null && identity.BattleTag == null)
            || identity.Source == "battlegrounds_log_local")
            && Get(gameId).Tag("BACON_BARTENDER_CARD_ID") != null)
        {
            var real = BattlegroundsPerspectivePlayer();
            var battleTag = NameResolution.IsFullBattleTag(real?.Name) ? real!.Name : null;
            if (real != null && (identity?.Account != real.Account || identity?.BattleTag != battleTag))
            {
                identity = new(battleTag, real.Account, null, identity?.Players ?? [], "battlegrounds_log_local", input.ObservedAt,
                    "local_identity_from_battlegrounds_log", identity?.Account != null && identity.Account != real.Account
                        ? null : identity?.Rating);
                if (battleTag != null) lastVerifiedBattleTag = battleTag;
                Diagnose("local_identity_from_battlegrounds_log");
                Emit("identity_observed", identity);
            }
        }
        if (identity == null) { localPlayer = null; return; }
        var matches = identity.Account != null
            ? entities.Values.Where(e => NameResolution.IsRealAccount(e.Account) && e.Tag("BACON_DUMMY_PLAYER") != "1"
                && e.Account == identity.Account && e.PlayerId is > 0).ToArray()
            : NameResolution.IsFullBattleTag(identity.BattleTag)
                ? entities.Values.Where(e => NameResolution.IsRealAccount(e.Account) && e.Tag("BACON_DUMMY_PLAYER") != "1"
                    && e.Name == identity.BattleTag && e.PlayerId is > 0).ToArray()
                : [];
        localPlayer = matches.Length == 1 ? matches[0].PlayerId : null;
    }
    private Entity? BattlegroundsPerspectivePlayer()
    {
        if (Get(gameId).Tag("BACON_BARTENDER_CARD_ID") == null) return null;
        var players = entities.Values.Where(e => e.Account != null && e.PlayerId != null).ToArray();
        var real = players.Where(e => NameResolution.IsRealAccount(e.Account) && e.Tag("BACON_DUMMY_PLAYER") != "1").ToArray();
        var dummy = players.Where(e => !NameResolution.IsRealAccount(e.Account) && e.Tag("BACON_DUMMY_PLAYER") == "1").ToArray();
        return players.Length == 2 && real.Length == 1 && dummy.Length == 1 ? real[0] : null;
    }
    private void SetSpectating(bool value, string source)
    {
        var changed = spectating != value;
        if (changed) nativeWarbandSignatures.Clear();
        if (changed && (value || spectating == true)) ClearZoneLobbyAccounts(clearPending: true);
        spectating = value; perspectiveSource = source;
        if (value) sessionWasSpectated = true;
        if (value && identity?.Source == "battlegrounds_log_local")
        {
            // Discard an earlier inferred log perspective; it was not a verified account read.
            identity = null;
        }
        ResolveLocal();
        if (changed)
        {
            Emit("perspective_changed", Perspective());
            watchedSignature = sessionId + ":" + input.SourceId + ":" + spectating + ":" + Perspective().WatchedPlayerId;
        }
    }
    private ObservationPerspective Perspective()
    {
        var viewed = spectating == true ? BattlegroundsPerspectivePlayer() : null;
        return new(spectating, viewed?.PlayerId, viewed?.Name, viewed?.Account, perspectiveSource);
    }
    private void StartAttack(Entity a, Entity d) => attack = new(a.Id, d.Id, a.Number("ATK"), d.Hp,
        ObservedArmor(d), blocks.Count);
    private int? Opponent()
    {
        var inCombat = entities.Values.FirstOrDefault(e => e.Tag("BACON_DUMMY_PLAYER") == "1")?.Number("BACON_CURRENT_COMBAT_PLAYER_ID");
        if (inCombat > 0 && inCombat != localPlayer) return inCombat;
        var next = entities.Values.FirstOrDefault(e => e.Account != null && e.PlayerId == localPlayer)?.Number("NEXT_OPPONENT_PLAYER_ID");
        return next > 0 && next != localPlayer ? next : null;
    }
    private int? Owner(Entity e)
    {
        // HERO.PLAYER_ID identifies the real lobby participant; CONTROLLER identifies a reused board side.
        if (e.Hero && e.PlayerId is > 0) return e.PlayerId;
        var controller = e.Number("CONTROLLER") ?? e.PlayerId;
        var side = entities.Values.FirstOrDefault(x => x.Account != null && x.PlayerId == controller);
        if (combatOpen && side?.Tag("BACON_DUMMY_PLAYER") == "1") return Opponent();
        return combatOpen && side?.Number("BACON_CURRENT_COMBAT_PLAYER_ID") is > 0 and var actual ? actual : controller;
    }
    private static bool RealHero(Entity e) => e.Hero && e.Tag("BACON_BOB_SKIN") != "1"
        && e.Tag("BACON_IS_KEL_THUZAD") != "1" && e.CardId?.StartsWith("TB_BaconShopBob", StringComparison.Ordinal) != true
        && e.CardId is not "TB_BaconShop_HERO_PH" and not "TB_BaconShop_HERO_KelThuzad";
    private static int? ObservedTavernTier(Entity entity) => entity.Number("PLAYER_TECH_LEVEL") is > 0 and var tech ? tech
        : entity.Number("TAVERN_TIER") is > 0 and var alias ? alias : null;
    private static bool PersistentHistoryHero(Entity e) => RealHero(e)
        && e.Tag("BACON_COMBAT_PHASE_HERO") != "1" && e.Tag("TRANSIENT_ENTITY") != "1"
        && e.Tag("ZONE") is not "REMOVEDFROMGAME" and not "5"
        // Restored leaderboard entities are themselves copies of original heroes.
        // Their explicit leaderboard origin is persistent metadata; combat copies
        // and combat-phase source heroes must not replace them.
        && (!(e.Number("COPIED_FROM_ENTITY_ID") > 0) || e.Tag("USE_LEADERBOARD_AS_SPAWN_ORIGIN") == "1");
    private IReadOnlyList<PlayerSnapshot> Players()
    {
        var result = new List<PlayerSnapshot>();
        var registered = entities.Values.Where(e => NameResolution.IsRealAccount(e.Account) && e.PlayerId is > 0
            && e.Tag("BACON_DUMMY_PLAYER") != "1").ToArray();
        var virtualPlayerIds = entities.Values.Where(e => e.Account != null && (!NameResolution.IsRealAccount(e.Account)
            || e.Tag("BACON_DUMMY_PLAYER") == "1")).Select(e => e.PlayerId).ToHashSet();
        var playerIds = registered.Select(e => e.PlayerId!.Value).Concat(zoneLobbyAccounts.Keys).Concat(entities.Values
            .Where(e => RealHero(e) && e.PlayerId is > 0).Select(e => e.PlayerId!.Value))
            .Concat(powerPlayerNames.Keys).Where(id => !virtualPlayerIds.Contains(id)).Distinct().Order();
        foreach (var id in playerIds)
        {
            var p = registered.FirstOrDefault(e => e.PlayerId == id);
            Entity? hero = null;
            if (p?.Number("HERO_ENTITY") is int hid && entities.TryGetValue(hid, out var pointed) && RealHero(pointed)) hero = pointed;
            hero ??= entities.Values.Where(e => RealHero(e) && e.PlayerId == id && e.Tag("ZONE") is "PLAY" or "1")
                .OrderByDescending(e => e.Id).FirstOrDefault();
            // Keep the persistent leaderboard hero after temporary combat copies have been removed.
            hero ??= entities.Values.Where(e => RealHero(e) && e.PlayerId == id && e.Tag("ZONE") is "SETASIDE" or "6")
                .OrderBy(e => e.Id).FirstOrDefault();
            hero ??= entities.Values.FirstOrDefault(e => RealHero(e) && Owner(e) == id);
            var lobby = LobbyPlayer(id, p, hero);
            result.Add(WithPlayerLoadout(new(id, ParticipantName(p?.Name, powerPlayerNames.GetValueOrDefault(id), lobby?.Name, combatPlayerNames.GetValueOrDefault(id)), p?.Account ?? ZoneLobbyAccount(id) ?? lobby?.Account, hero?.Id,
                hero?.CardId ?? lobby?.HeroCardId, hero?.Hp, hero == null ? null : ObservedArmor(hero),
                hero?.Number("PLAYER_LEADERBOARD_PLACE"), hero == null ? p == null ? null : ObservedTavernTier(p)
                    : ObservedTavernTier(hero) ?? (p == null ? null : ObservedTavernTier(p)),
                hero?.Number("HEALTH"), hero?.Number("DAMAGE")), hero));
        }
        return result;
    }
    private LobbyParticipant? LobbyPlayer(int id, Entity? player, Entity? hero)
    {
        if (lobbySessionId != sessionId) return null;
        var direct = lobbyPlayers.Where(x => x.PlayerId == id || (player?.Account != null && x.Account == player.Account)).ToArray();
        if (direct.Length == 1) return direct[0];
        // HearthMirror's lobby model has no PlayerId. Link an unambiguous selected hero
        // on both sides; never use display names or positional ordering as identity keys.
        if (hero?.CardId is not { } cardId) return null;
        var heroOwners = entities.Values.Where(e => RealHero(e) && e.CardId == cardId && e.PlayerId is > 0)
            .Select(e => e.PlayerId!.Value).Distinct().ToArray();
        var candidates = lobbyPlayers.Where(x => x.HeroCardId == cardId).ToArray();
        return heroOwners.Length == 1 && heroOwners[0] == id && candidates.Length == 1 ? candidates[0] : null;
    }
    private IReadOnlyList<PlayerSnapshot> HistoryPlayers()
    {
        var visible = Players();
        var result = new List<PlayerSnapshot>();
        foreach (var player in visible)
        {
            var declared = entities.Values.FirstOrDefault(e => e.Account != null && e.PlayerId == player.PlayerId
                && e.Tag("BACON_DUMMY_PLAYER") != "1");
            Entity? hero = null;
            // An explicit persistent player's HERO_ENTITY is authoritative, including
            // hero replacement. A dummy controller's HERO_ENTITY is a combat copy.
            if (playerHistoryHeroes.TryGetValue(player.PlayerId, out var known))
                entities.TryGetValue(known, out hero);
            if (hero != null && !PersistentHistoryHero(hero)) hero = null;
            if (declared?.Number("HERO_ENTITY") is int hid && entities.TryGetValue(hid, out var pointed)
                && PersistentHistoryHero(pointed)
                // Combat may temporarily redirect even the declared player's hero
                // pointer. Keep an established persistent hero through that phase.
                && (hero == null || !combatOpen || hero.Id == pointed.Id))
                hero = pointed;
            hero ??= entities.Values.Where(e => PersistentHistoryHero(e) && e.PlayerId == player.PlayerId
                && e.Number("HEALTH") != null).OrderBy(e => e.Id).FirstOrDefault();
            if (hero == null)
            {
                if (lastPlayerStates.TryGetValue(player.PlayerId, out var previousState)
                    && previousState.HeroEntityId is int previousHero
                    && entities.TryGetValue(previousHero, out var retired)
                    && retired.Tag("ZONE") is "REMOVEDFROMGAME" or "5")
                {
                    // Removal precedes engine tag clearing/reinitialization. Keep
                    // the last actual life total; raw replay still records every reset.
                    result.Add(player with
                    {
                        HeroEntityId = previousState.HeroEntityId, HeroCardId = previousState.HeroCardId,
                        Health = previousState.Health, Armor = previousState.Armor,
                        MaxHealth = previousState.MaxHealth, Damage = previousState.Damage,
                        TavernTier = previousState.TavernTier, Placement = previousState.Placement,
                        HeroPowerDbId = coverageGap ? null : previousState.HeroPowerDbId,
                        HeroPowerCardId = coverageGap ? null : previousState.HeroPowerCardId,
                        HeroPowers = coverageGap ? null : previousState.HeroPowers,
                        LesserTrinketDbId = coverageGap ? null : previousState.LesserTrinketDbId,
                        GreaterTrinketDbId = coverageGap ? null : previousState.GreaterTrinketDbId,
                        QuestReward = previousState.QuestReward, HeroPowerQuestReward = previousState.HeroPowerQuestReward
                    });
                    continue;
                }
                // Partial names/hero identity are useful without inventing health.
                result.Add(WithPlayerLoadout(player with { HeroEntityId = null, Health = null, Armor = null, MaxHealth = null, Damage = null }, null));
                continue;
            }
            playerHistoryHeroes[player.PlayerId] = hero.Id;
            // FULL_ENTITY's properties arrive over separate log lines. UI polling
            // midway through Updating must not display a half-restored life total.
            if (current?.Id == hero.Id && lastPlayerStates.TryGetValue(player.PlayerId, out var committed))
            {
                result.Add(committed);
                continue;
            }
            var lobby = LobbyPlayer(player.PlayerId, declared, hero);
            result.Add(WithPlayerLoadout(player with
            {
                Name = ParticipantName(declared?.Name, powerPlayerNames.GetValueOrDefault(player.PlayerId), lobby?.Name, combatPlayerNames.GetValueOrDefault(player.PlayerId)),
                Account = declared?.Account ?? ZoneLobbyAccount(player.PlayerId) ?? lobby?.Account,
                HeroEntityId = hero.Id, HeroCardId = hero.CardId ?? lobby?.HeroCardId,
                Health = hero.Hp, Armor = ObservedArmor(hero), MaxHealth = hero.Number("HEALTH"), Damage = hero.Number("DAMAGE"),
                Placement = hero.Number("PLAYER_LEADERBOARD_PLACE"),
                TavernTier = ObservedTavernTier(hero) ?? (declared == null ? null : ObservedTavernTier(declared))
            }, hero));
        }
        return result;
    }
    private string PlayerHistoryQuality(IReadOnlyList<PlayerSnapshot> players) => coverageGap ? "coverage_gap"
        : players.Count < 8 || players.Any(p => p.HeroCardId == null || p.Health == null || !NameResolution.IsFullBattleTag(p.Name))
            ? "observed_partial" : "observed";
    private void CapturePlayerBoundary()
    {
        if (sessionId == null) return;
        var players = HistoryPlayers();
        if (players.Count == 0 || players.All(p => p.HeroEntityId == null)) return;
        if (!initialPlayerFrame)
        {
            // Immutable first stable observation, not a claim that original starting
            // health was captured when attaching to a game already in progress.
            initialPlayerFrame = true;
            foreach (var player in players) lastPlayerStates[player.PlayerId] = player;
            Emit("player_snapshot", new PlayerStateFrame("initial", players, Perspective(), PlayerHistoryQuality(players)));
        }
        else ObservePlayerChanges("stable_boundary");
        if (round > 0 && phase is "recruit" or "combat" && lastPlayerBoundary != (round, phase))
        {
            lastPlayerBoundary = (round, phase);
            Emit("player_snapshot", new PlayerStateFrame("round_start", HistoryPlayers(), Perspective(), PlayerHistoryQuality(players)));
            if (phase == "recruit") CapturePlayerOutcomeBoundary("round_start");
        }
    }
    private void ObservePlayerChanges(string reason)
    {
        if (!initialPlayerFrame) return;
        var players = HistoryPlayers();
        var changed = false;
        foreach (var player in players)
        {
            lastPlayerStates.TryGetValue(player.PlayerId, out var before);
            if (before == player) { pendingPlayerSources.Remove(player.PlayerId); continue; }
            changed = true; lastPlayerStates[player.PlayerId] = player;
            var lifeChanged = before != null && (before.Health != player.Health || before.Armor != player.Armor
                || before.MaxHealth != player.MaxHealth || before.Damage != player.Damage);
            pendingPlayerSources.Remove(player.PlayerId, out var source);
            source = ResolveHeroCombatSettlement(before, player, source);
            Emit("player_changed", new PlayerStateChange(player.PlayerId, before, player, reason, lifeChanged ? source : null));
            if (before?.Health > 0 && player.Health <= 0 && source?.Kind == "hero_attack")
                Emit("player_snapshot", new PlayerStateFrame("lethal_combat", players, Perspective(), PlayerHistoryQuality(players), player.PlayerId));
        }
        if (changed) Emit("player_snapshot", new PlayerStateFrame("intra_round_change", players, Perspective(), PlayerHistoryQuality(players)));
    }
    private EntitySnapshot Snapshot(Entity e)
    {
        var gifts = EntityDarkGifts(e);
        return new(e.Id, NameResolution.HasDisplayName(e.Name) ? e.Name : CardNameCatalog.Resolve(e.CardId), e.CardId, Owner(e), e.PlayerId,
        e.Tag("ZONE"), e.Number("ZONE_POSITION"), e.Tag("CARDTYPE"), e.Number("ATK"), e.Hp,
        e.Number("HEALTH"), e.Hero ? ObservedArmor(e) : e.Number("ARMOR"), e.Number("PREMIUM") is int premium ? premium != 0 : null,
        new Dictionary<string, string>(e.Tags), EntityEffects(e), EntityOrigins(e), e.DefinitionComplete, EntityEnchantments(e),
        EntityMetadataResolver.Resolve(e.CardId, e.Tags, gameBuild),
        string.IsNullOrEmpty(e.CardId) ? null : EntityKeywordResolver.Resolve(e.Tags, darkGift: gifts.Present), gifts.CardIds, QuestOf(e));
    }
    private QuestDetail? QuestOf(Entity e)
    {
        if (e.Tag("QUEST") != "1") return null;
        int? rewardDbId = e.Number("QUEST_REWARD_DATABASE_ID") is > 0 and var dbId ? dbId : null;
        string? rewardCardId = e.Number("TAG_SCRIPT_DATA_ENT_1") is > 0 and var rewardId && entities.TryGetValue(rewardId, out var reward)
            && reward.Tag("CARDTYPE") is "BATTLEGROUND_QUEST_REWARD" && !string.IsNullOrEmpty(reward.CardId) ? reward.CardId
            : rewardDbId is int known ? CardNameCatalog.ResolveDbId(known)?.CardId : null;
        int progress = e.Number("QUEST_PROGRESS") is >= 0 and var value ? value : 0;
        int? total = e.Number("QUEST_PROGRESS_TOTAL") is > 0 and var target ? target : null;
        return new(progress, total, rewardCardId, rewardDbId, total is int goal && progress >= goal);
    }
    private IReadOnlyList<EntityEffectSnapshot> EntityEffects(Entity e)
    {
        if (string.IsNullOrEmpty(e.CardId)) return [];
        var link = EntityEffectResolver.FindLink(e.Id, e.Tags, id => entities.TryGetValue(id, out var source)
            && !string.IsNullOrEmpty(source.CardId) ? source.Tags : null);
        if (link == null) return [];
        var gift = entities.GetValueOrDefault(link.Value.GiftId);
        return EntityEffectResolver.Create(link.Value.GiftId, gift?.CardId, gift?.Name, link.Value.Evidence);
    }
    private void CaptureBoard(string reason)
    {
        if (reason == "combat_setup_complete" && !preparedBoardRounds.Add(round)) return;
        if (reason != "combat_setup_complete" && lastBattle?.Round == round) return;
        var opponent = Opponent();
        var quality = localPlayer == null ? "local_identity_unknown" : coverageGap ? "coverage_gap"
            : spectating == true ? "spectator_log_perspective"
            : identity?.Source == "battlegrounds_log_local" ? "log_local_binding"
            : identity?.Account == null ? "manual_identity_binding" : reason;
        EntitySnapshot[] Board(int? player) => player == null ? [] : entities.Values
            .Where(e => e.Tag("CARDTYPE") is "MINION" or "4" && e.Tag("ZONE") is "PLAY" or "1" && Owner(e) == player)
            .OrderBy(e => e.Number("ZONE_POSITION")).Select(Snapshot).ToArray();
        var friendly = Board(localPlayer); var remote = Board(opponent);
        bool Complete(int? player, EntitySnapshot[] board) => reason == "combat_setup_complete" && !coverageGap
            && spectating != true && player is > 0 && board.Length <= 7
            && board.All(e => e.DefinitionComplete == true && e.Position is > 0 and <= 7)
            && board.Select(e => e.Position).Distinct().Count() == board.Length
            && !entities.Values.Any(e => Owner(e) == player && e.Tag("ZONE") is "PLAY" or "1"
                && (!e.DefinitionComplete || e.Tag("CARDTYPE") == null));
        lastBattle = new(round, phase, localPlayer, opponent, friendly, remote, Players(), quality, Perspective(), reason,
            Complete(localPlayer, friendly), Complete(opponent, remote));
        if (reason == "combat_setup_complete")
        {
            var initialIds = lastBattle.FriendlyBoard.Concat(lastBattle.OpponentBoard).Select(e => e.EntityId).ToHashSet();
            foreach (var saved in entities.Values.Where(e => e.Tag("CARDTYPE") is "MINION" or "4"
                && e.Tag("ZONE") is "SETASIDE" or "6" && e.Number("COPIED_FROM_ENTITY_ID") is int original && initialIds.Contains(original)))
                combatBackupIds.Add(saved.Id);
        }
        Emit("board_snapshot", lastBattle);
        if (reason == "combat_setup_complete") CaptureCombatStartProtection(reason);
    }
    private void CompleteAttack()
    {
        var a = attack!; attack = null;
        var d = Get(a.Defender); var attacker = Get(a.Attacker);
        int? healthLost = a.Hp is int before && d.Hp is int after ? Math.Max(0, before - after) : null;
        int? armorLost = a.Armor is int ba && ObservedArmor(d) is int afterArmor ? Math.Max(0, ba - afterArmor) : null;
        int? applied = healthLost != null && armorLost != null ? healthLost + armorLost : null;
        // Ice Block prevents life loss after the winner's hero attack has begun.
        // The observed attack direction still proves victory/defeat.
        bool prevented = applied == 0 && a.AttackValue > 0 && d.Tag("IMMUNE") is "1";
        var issues = new List<string>();
        if (applied == null) issues.Add("missing_health_or_armor");
        if (localPlayer == null) issues.Add("local_identity_unknown");
        else if (spectating == true) issues.Add("spectator_log_perspective");
        else if (identity?.Source == "battlegrounds_log_local") issues.Add("log_local_binding");
        else if (identity?.Account == null) issues.Add("manual_identity_binding");
        if (coverageGap) issues.Add("coverage_gap");
        if (applied == 0 && !prevented) issues.Add("no_damage_observed");
        var localWon = Owner(attacker) == localPlayer;
        var localLost = Owner(d) == localPlayer;
        var outcome = (applied > 0 || prevented) && localPlayer != null ? localWon ? "win" : localLost ? "loss" : "unknown" : "unknown";
        var capEntity = entities.Values.FirstOrDefault(e => e.Number("BACON_COMBAT_DAMAGE_CAP") != null);
        int? cap = capEntity?.Tag("BACON_COMBAT_DAMAGE_CAP_ENABLED") is "1" ? capEntity.Number("BACON_COMBAT_DAMAGE_CAP") : null;
        lastCombat = new(round, localPlayer, Opponent(), outcome, a.Attacker, a.Defender,
            a.AttackValue, applied, healthLost, armorLost, cap, d.Hp is int hp ? hp <= 0 : null,
            issues.Count == 0 ? "observed" : "partial", issues, Perspective(),
            new PlayerStateSource("hero_attack", attacker.Id, d.Id, attacker.CardId,
                Snapshot(attacker).Name, Snapshot(d).Name, prevented ? "observed_hero_attack_prevented" : "observed_hero_attack_result"));
        RememberHeroCombatSettlement(a.Hp, a.Armor, d, lastCombat);
        combatHasResult = true; Emit("combat_result", lastCombat);
        if (lastCombat.Lethal == true)
        {
            var players = HistoryPlayers();
            Emit("player_snapshot", new PlayerStateFrame("lethal_combat", players, Perspective(), PlayerHistoryQuality(players), Owner(d)));
        }
    }
    private void ObserveClearedCombat()
    {
        if (!combatOpen || combatHasResult || combatSawHeroAttack || lastBattle?.Round != round
            || lastBattle.Trigger != "combat_setup_complete" || lastBattle.FriendlyBoard.Count == 0 || lastBattle.OpponentBoard.Count == 0) return;
        var board = CombatState("settled_deaths");
        if (CombatBoardsEmpty()) clearedCombat = board;
        else clearedCombat = null;
    }
    // Rendering omits unrevealed card IDs; proving emptiness must still count
    // every known live minion. Persistent saved copies are not combat summons.
    private bool CombatBoardsEmpty() => !entities.Values.Any(e => e.Tag("CARDTYPE") is "MINION" or "4"
        && e.Tag("ZONE") is "PLAY" or "1" && !combatBackupIds.Contains(e.Id)
        && (Owner(e) == localPlayer || Owner(e) == Opponent()));
    private void EndCombat(bool completed = false)
    {
        if (!combatOpen) return;
        if (attack != null) { Diagnose("incomplete_attack_block"); attack = null; clearedCombat = null; }
        if (lastBattle?.Round != round) CaptureBoard("late_snapshot");
        if (!combatHasResult)
        {
            var tie = completed && clearedCombat != null && !combatSawHeroAttack && !coverageGap
                && localPlayer != null && clearedCombat.LocalPlayerId == localPlayer && clearedCombat.OpponentPlayerId == Opponent()
                && CombatBoardsEmpty() && (blocks.Count == 0 || blocks.Count == 1 && blockContexts.Peek() is { BlockType: "TRIGGER", ActorEntityId: var actorId } && actorId == gameId);
            lastCombat = tie
                ? new(round, localPlayer, Opponent(), "tie", null, null, null, 0, 0, 0, null, false,
                    "observed", [], Perspective(), new PlayerStateSource("combat_board_clear", null, null, null, null, null, "observed_both_boards_eliminated"))
                : new(round, localPlayer, Opponent(), "unknown", null, null, null, null, null, null, null, null,
                    "partial", ["hero_attack_not_observed"], Perspective());
            Emit("combat_result", lastCombat);
        }
        combatOpen = false;
        clearedCombat = null;
    }
    public void ObserveIdentity(IdentityObservation observation, bool currentLogCaughtUp = false)
    {
        lock (gate)
        {
            // The live monitor explicitly confirms it has reached the current file's
            // tail. An ordinary historical replay never makes this transition.
            if (currentLogCaughtUp) historicalFeed = false;
            var previous = identity;
            if (observation.Account != null && previous?.Account != null && observation.Account != previous.Account)
                nativeWarbandSignatures.Clear();
            if (observation.Account != null && observation.BattleTag != null) lastVerifiedBattleTag = observation.BattleTag;
            var manualSelection = observation.Source == "manual_battletag" && observation.BattleTag is { } chosen
                && CoreRegex.BattleTag(chosen).Success;
            var selectedAnotherAccount = manualSelection && observation.BattleTag != previous?.BattleTag;
            if (selectedAnotherAccount) nativeWarbandSignatures.Clear();
            // Account selection and per-game metadata are separate observations. A lobby
            // refresh does not need to re-read BattleTag and must not erase that identity.
            if (observation.Source == "manual_battletag" && observation.BattleTag is { } selectedTag
                && CoreRegex.BattleTag(selectedTag).Success) identity = observation;
            else if (observation.Account != null || identity == null) identity = observation;
            else if (observation.BattleTag != null && identity.Account == null) identity = observation;
            if (identity != null) identity = identity with
            {
                Rating = selectedAnotherAccount || (identity.Source == "manual_battletag" && identity.BattleTag != lastVerifiedBattleTag)
                    ? null : IdentityMetadata.MergeRatings(observation.Account != null && previous?.Account != null
                        && observation.Account != previous.Account ? null : previous?.Rating, observation.Rating),
                Players = observation.Players.Count > 0 ? observation.Players : previous?.Players ?? []
            };
            input = new("", observation.Source, observation.ObservedAt.UtcTicks, observation.ObservedAt); ordinal = 0; logTime = null;
            var knownMemoryGame = sessionGameUuid != null && observation.GameUuid == sessionGameUuid;
            // Live memory metadata cannot identify an old game currently being replayed from disk.
            var compatibleGame = true;
            if (observation.GameUuid != null && !historicalFeed && active)
            {
                if (sessionGameUuid != null && sessionGameUuid != observation.GameUuid)
                {
                    coverageGap = true; Diagnose("live_game_uuid_changed");
                    Emit("coverage_gap", new { reason = "live_game_uuid_changed" });
                    compatibleGame = false;
                }
                else sessionGameUuid = observation.GameUuid;
            }
            if (!historicalFeed && compatibleGame && observation.IsSpectating is bool isSpectating)
                SetSpectating(isSpectating, observation.Source);
            if (observation.Players.Count > 0 && !historicalFeed && active && compatibleGame)
            {
                lobbyPlayers = lobbySessionId == sessionId
                    ? MergeLobbyParticipants(lobbyPlayers, observation.Players) : observation.Players;
                lobbySessionId = sessionId;
            }
            zoneLobbyRevalidate = true;
            TryApplyZoneLobbyAccounts();
            ResolveLocal();
            if (observation.Diagnostic != null) Diagnose(observation.Diagnostic);
            // Public history is emitted once per changed round, never repeated
            // as part of every identity heartbeat.
            if (!historicalFeed && compatibleGame) ObservePublicCombatHistory(observation);
            if (!historicalFeed && compatibleGame && knownMemoryGame) ObservePublicCombatMemory(observation);
            if (!historicalFeed && compatibleGame && knownMemoryGame) ObserveNativeWarbandSummaries(observation);
            Emit("identity_observed", observation with { CombatHistory = null, CombatCache = null, WarbandSummaries = null });
            if (compatibleGame) CaptureCoinCap("identity_observed");
            if (initialPlayerFrame) ObservePlayerChanges("identity_metadata");
        }
    }
    public void NotifySourceGap(string reason, string sourceId, DateTimeOffset observedAt)
    {
        lock (gate)
        {
            input = new("", sourceId, observedAt.UtcTicks, observedAt); ordinal = 0; logTime = null;
            ClearZoneLobbyAccounts(clearPending: true); zonePowerSourceId = null;
            coverageGap = true; reconnects++; attack = null; blocks.Clear(); blockContexts.Clear(); pendingPlayerSources.Clear(); current = null;
            InvalidateEconomy();
            RememberPublicMemoryDeathCutoffs();
            InvalidatePlayerOutcomes();
            InvalidatePlayerLoadouts();
            pendingHeroSettlements.Clear();
            combatTraces.Clear();
            ResetRecruitmentTrace();
            // Rotation/truncation is an observation, never proof of an intentional disconnect.
            Diagnose(reason); Emit("coverage_gap", new { reason, disconnectIntent = "unknown" });
        }
    }
    public void FinishInput() { lock (gate) { FinishRecruitmentCounterInput(); if (current?.DefinitionStarted == true) CompleteEntityDefinition(current, boundaryConfirmed: false); current = null; FlushPowerObservations(); CompleteSelectionPacket(); CompleteRecruitmentBlock("input_end_partial"); CapturePlayerBoundary(); ObservePlayerChanges("input_end_partial"); CaptureShop("input_end_partial"); EndCombat(); } }
    public CollectorStatus GetStatus() => GetStatus(includePlayers: true);
    /// <summary>Per-line callers may skip the player history: it scans every entity
    /// for each player, about twenty times the cost of parsing the line itself.</summary>
    public CollectorStatus GetStatus(bool includePlayers)
    {
        lock (gate) return new(sessionId, sessionGameUuid, identity?.BattleTag, localPlayer, round, phase,
            active, entities.Count, reconnects, lines, sequence, includePlayers ? HistoryPlayers() : [], lastBattle, lastCombat, diagnostics.ToArray(), identity?.Rating,
            Perspective(), lastShop, DarkGiftOpportunities(), gameState.Snapshot);
    }
    private void Diagnose(string reason)
    {
        if (diagnostics.Contains(reason)) return;
        diagnostics.Add(reason); if (diagnostics.Count > 50) diagnostics.RemoveAt(0);
    }
    private static string StableId(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant()[..24];
    private void Emit(string kind, object data, int? eventRound = null, string? eventPhase = null)
    {
        sink.Write(new(StableId($"{input.SourceId}:{input.Offset}:{ordinal++}:{kind}"), ++sequence, kind, sessionId,
            eventRound ?? (round > 0 || phase == "hero_selection" ? round : null), eventPhase ?? phase, input.ObservedAt, logTime, input.SourceId, input.Offset, input.Historical, data));
        if (kind != "recruitment_counters") ObserveRecruitmentCounters(kind, data);
        if (kind != "tavern_upgrade_affordability") ObserveUpgradeAffordability(kind, data);
    }
}
