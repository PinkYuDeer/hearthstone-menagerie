namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    private sealed class RecruitmentCounterState(int playerId, AccountKey account)
    {
        public readonly int PlayerId = playerId;
        public readonly AccountKey Account = account;
        public AccountKey? ObserverAccount;
        public ObservationPerspective? Perspective;
        public int Round;
        public long RoundRefreshes, GameRefreshes, RoundCoins, GameCoins;
        public bool RoundStartObserved, DefinitionPending, NeedsFreshResource, AwaitingRoundResourceReset, AwaitingRoundTempReset;
        public int? ResourceEntityId, ResourcesUsed, TempResources, Resources, ReportedSpent;
        public RecruitmentPayment? Payment;
        public readonly HashSet<string> RoundIssues = new(StringComparer.Ordinal);
        public readonly HashSet<string> GameIssues = new(StringComparer.Ordinal);
        public string? LastSignature;
    }

    // A PLAY's resource settlement precedes its nested POWER/TRIGGER effects.
    // Keep this short segment atomic: TEMP may move into R or negative U, and
    // either tag can arrive first. Publishing each decrease would count a
    // redistribution as spending and could not be retracted from a lower bound.
    private sealed class RecruitmentPayment(int? used, int? temporary, int? resources)
    {
        public readonly int? UsedBefore = used, TempBefore = temporary, ResourcesBefore = resources;
        public long PositiveUsed;
        public long? ReportedSpend;
        public bool TemporaryChanged, ResourcesChanged, ReportedObserved, ReportedBaselineUnknown, Invalid;
    }

    private Dictionary<int, RecruitmentCounterState> recruitmentCounters = [];
    private readonly Dictionary<string, Dictionary<int, RecruitmentCounterState>> recruitmentCounterScopes = new(StringComparer.Ordinal);
    private readonly HashSet<string> recruitmentCounterGameIssues = new(StringComparer.Ordinal);
    private bool recruitmentCountersFromCreateGame, recruitmentCounterHadView, recruitmentCounterHadObserver;
    private int recruitmentCounterRound, recruitmentCounterTurn;
    private string recruitmentCounterPhase = "unknown";
    private int? recruitmentCounterView;
    private AccountKey? recruitmentCounterObserverAccount;
    private string? recruitmentCounterObserverTag;

    private void ResetRecruitmentCounters()
    {
        recruitmentCounters.Clear(); recruitmentCounterGameIssues.Clear();
        recruitmentCounterScopes.Clear();
        recruitmentCountersFromCreateGame = true;
        recruitmentCounterRound = recruitmentCounterTurn = 0; recruitmentCounterPhase = "unknown";
        recruitmentCounterView = null;
        recruitmentCounterHadView = false;
        recruitmentCounterObserverAccount = identity?.Account; recruitmentCounterObserverTag = identity?.BattleTag;
        recruitmentCounterHadObserver = recruitmentCounterObserverAccount != null;
        recruitmentCounterScopes[CounterObserverScope(recruitmentCounterObserverAccount)] = recruitmentCounters;
    }

    private RecruitmentCounterState CounterPlayer(Entity player)
    {
        var playerId = player.PlayerId!.Value;
        if (recruitmentCounters.TryGetValue(playerId, out var state) && state.Account == player.Account) return state;
        var changedAccount = state != null;
        state = new(playerId, player.Account!) { Round = recruitmentCounterRound,
            ObserverAccount = recruitmentCounterObserverAccount, Perspective = Perspective(),
            NeedsFreshResource = recruitmentCounterRound > 0 || recruitmentCounterGameIssues.Contains("coverage_gap") };
        state.GameIssues.UnionWith(recruitmentCounterGameIssues);
        if (!recruitmentCountersFromCreateGame) state.GameIssues.Add("missing_create_game");
        if (coverageGap && recruitmentCounterGameIssues.Count == 0) state.GameIssues.Add("coverage_gap");
        if (recruitmentCounterRound > 0)
        {
            state.RoundIssues.Add("missing_round_start");
            state.GameIssues.Add("missing_round_start");
        }
        if (changedAccount)
        {
            state.RoundIssues.Add("player_account_changed"); state.GameIssues.Add("player_account_changed");
        }
        recruitmentCounters[playerId] = state;
        return state;
    }

    private static void CounterIssue(RecruitmentCounterState state, string issue)
    {
        state.RoundIssues.Add(issue); state.GameIssues.Add(issue);
    }

    private static void CounterInvalidateResources(RecruitmentCounterState state)
    {
        state.ResourcesUsed = state.TempResources = state.Resources = state.ReportedSpent = null;
        state.Payment = null;
        state.NeedsFreshResource = true;
    }

    private int? CounterResource(Entity player, string tag)
    {
        if (player.DefinitionStarted) return null;
        // A retained pre-gap tag is not a new baseline. Each resource has to be
        // re-observed, or supplied by a subsequently closed Player definition.
        if (economyAfterGap.TryGetValue(player.Id, out var fresh) && !fresh.Contains(tag)) return null;
        if (player.Number(tag) is int value) return tag == "RESOURCES_USED" || value >= 0 ? value : null;
        return !player.Tags.ContainsKey(tag) && economyZeroDefaultPlayers.Contains(player.Id) ? 0 : null;
    }

    private void CounterBaseline(RecruitmentCounterState state, Entity player, bool definition = false)
    {
        if (definition) { state.DefinitionPending = false; state.NeedsFreshResource = false; }
        if (state.DefinitionPending || state.NeedsFreshResource) return;
        state.ResourceEntityId = player.Id;
        state.TempResources ??= CounterResource(player, "TEMP_RESOURCES");
        state.Resources ??= CounterResource(player, "RESOURCES");
        if (definition)
        {
            state.ReportedSpent = player.Number("NUM_RESOURCES_SPENT_THIS_GAME") is >= 0 and var reported ? reported : null;
            if (player.Tags.ContainsKey("NUM_RESOURCES_SPENT_THIS_GAME") && state.ReportedSpent == null)
                CounterIssue(state, "invalid_reported_resources_spent");
        }
        if (state.ResourcesUsed == null && CounterResource(player, "RESOURCES_USED") is int used)
        {
            state.ResourcesUsed = used;
            if (used > 0 && state.Round > 0 && phase == "recruit") CounterIssue(state, "resource_baseline_unknown");
        }
    }

    private static string CounterObserverScope(AccountKey? account) => account == null ? "unbound" : account.Hi + ":" + account.Lo;

    private bool CounterViewChanged(string kind)
    {
        var nextObserver = identity?.Account;
        var observerChanged =
            (recruitmentCounterObserverAccount != null && recruitmentCounterObserverAccount != nextObserver
                || recruitmentCounterHadObserver && recruitmentCounterObserverAccount != nextObserver
                || recruitmentCounterObserverAccount == null && identity?.Account == null
                && recruitmentCounterObserverTag != null && identity?.BattleTag != null && recruitmentCounterObserverTag != identity.BattleTag);
        var previousObserver = recruitmentCounterObserverAccount;
        recruitmentCounterObserverAccount = nextObserver; recruitmentCounterObserverTag = identity?.BattleTag;
        var changedKnownView = recruitmentCounterView != localPlayer && recruitmentCounterHadView;
        if (round > 0 && (changedKnownView || observerChanged || kind == "perspective_changed"))
        {
            foreach (var state in recruitmentCounters.Values.Where(s => s.PlayerId == recruitmentCounterView || s.PlayerId == localPlayer))
            {
                CounterIssue(state, observerChanged ? "observer_identity_changed" : "view_changed");
                // Preserve each player's totals, but never bridge an unseen span
                // using the previous view's resource value.
                CompleteCounterPayment(state, complete: false);
                CounterInvalidateResources(state);
            }
        }
        if (observerChanged && previousObserver != recruitmentCounterObserverAccount)
        {
            // Switching the signed-in observer must not send one account's
            // accumulated totals under another account's delivery scope.
            foreach (var state in recruitmentCounters.Values) PublishRecruitmentCounters(state);
            recruitmentCounterGameIssues.Add("observer_identity_changed");
            var scope = CounterObserverScope(recruitmentCounterObserverAccount);
            if (!recruitmentCounterScopes.TryGetValue(scope, out var scoped)) recruitmentCounterScopes[scope] = scoped = [];
            recruitmentCounters = scoped;
            foreach (var state in recruitmentCounters.Values)
            {
                CounterIssue(state, "observer_identity_changed"); CounterInvalidateResources(state);
                if (state.Round != recruitmentCounterRound)
                {
                    state.Round = recruitmentCounterRound; state.RoundCoins = state.RoundRefreshes = 0;
                    state.RoundStartObserved = false; state.RoundIssues.Clear();
                    CounterIssue(state, "missing_round_start");
                }
            }
        }
        else if (previousObserver == null && recruitmentCounterObserverAccount != null)
        {
            // The first account binding enriches this log's existing scope.
            recruitmentCounterScopes.Remove(CounterObserverScope(previousObserver));
            recruitmentCounterScopes[CounterObserverScope(recruitmentCounterObserverAccount)] = recruitmentCounters;
            foreach (var state in recruitmentCounters.Values) state.ObserverAccount = recruitmentCounterObserverAccount;
        }
        recruitmentCounterView = localPlayer;
        if (localPlayer != null) recruitmentCounterHadView = true;
        if (recruitmentCounterObserverAccount != null) recruitmentCounterHadObserver = true;
        return changedKnownView || observerChanged || kind == "perspective_changed"
            || previousObserver == null && recruitmentCounterObserverAccount != null;
    }

    private void CounterRoundChanged()
    {
        foreach (var state in recruitmentCounters.Values) CompleteCounterPayment(state, complete: false);
        var nextRecruit = phase == "recruit";
        var startObserved = nextRecruit &&
            (recruitmentCounterTurn == 0 && rawTurn == 1 && recruitmentCountersFromCreateGame
                || recruitmentCounterTurn > 0 && rawTurn == recruitmentCounterTurn + 1
                && recruitmentCounterPhase == "combat" && round == recruitmentCounterRound + 1);
        var skipped = recruitmentCounterTurn == 0 ? rawTurn > 1 : rawTurn != recruitmentCounterTurn + 1;
        if (skipped)
        {
            recruitmentCounterGameIssues.Add("missing_round_boundary");
            foreach (var state in recruitmentCounters.Values)
            {
                CounterIssue(state, "missing_round_boundary");
                CounterInvalidateResources(state);
                // The event envelope already belongs to the new TURN. Publish
                // once after advancing the payload round below, including the
                // missing-boundary evidence in the new partial conclusion.
            }
        }
        foreach (var state in recruitmentCounters.Values)
        {
            if (state.Round != round)
            {
                state.AwaitingRoundResourceReset = state.Round > 0 && nextRecruit;
                state.AwaitingRoundTempReset = state.Round > 0 && nextRecruit;
                state.Round = round; state.RoundRefreshes = state.RoundCoins = 0;
                state.RoundIssues.Clear(); state.RoundStartObserved = startObserved;
                if (!startObserved) state.RoundIssues.Add("missing_round_start");
                if (state.PlayerId != localPlayer) CounterIssue(state, "player_perspective_unobserved");
                if (rawTurn == 1 && state.ResourcesUsed is > 0) CounterIssue(state, "nonzero_initial_resources_used");
            }
            if (!startObserved && nextRecruit && state.RoundStartObserved == false)
                state.GameIssues.Add("missing_round_start");
        }
        recruitmentCounterRound = round; recruitmentCounterTurn = rawTurn; recruitmentCounterPhase = phase;
    }

    private void CounterResourceChange(EconomyChange change)
    {
        if (!entities.TryGetValue(change.EntityId, out var player) || !RealPlayerEntity(player)) return;
        var state = CounterPlayer(player);
        if (change.Tag is not ("RESOURCES_USED" or "TEMP_RESOURCES" or "RESOURCES")) return;
        var previous = state.ResourceEntityId == player.Id && !state.DefinitionPending ? change.Tag switch
        {
            "RESOURCES_USED" => state.ResourcesUsed, "TEMP_RESOURCES" => state.TempResources, _ => state.Resources
        } : null;
        if (previous == null && !state.DefinitionPending && !state.NeedsFreshResource && change.BeforeValue == null
            && economyZeroDefaultPlayers.Contains(player.Id)) previous = 0;
        var valid = int.TryParse(change.Value, out var value) && (change.Tag == "RESOURCES_USED" || value >= 0);
        var recruitment = phase == "recruit" && state.Round > 0;
        var directPlay = recruitment && blockContexts.TryPeek(out var context) && context.BlockType == "PLAY";
        if (directPlay)
            state.Payment ??= new(state.ResourcesUsed, state.TempResources, state.Resources);
        var payment = state.Payment;
        if (!valid)
        {
            if (payment != null) payment.Invalid = true;
            CounterIssue(state, "invalid_" + change.Tag.ToLowerInvariant());
        }
        else if (change.Tag == "RESOURCES_USED")
        {
            var roundReset = state.AwaitingRoundResourceReset && value == 0;
            state.AwaitingRoundResourceReset = false;
            if (roundReset && payment != null && previous is not (null or 0)) payment.Invalid = true;
            if (recruitment && !roundReset)
            {
                if (previous is int before && value > before)
                {
                    var spent = (long)value - before;
                    if (payment != null) payment.PositiveUsed += spent;
                    else { AddCounterCoins(state, spent); state.ReportedSpent = null; }
                }
                else if (previous == null && (value > 0 || !state.RoundStartObserved))
                    CounterIssue(state, "resource_baseline_unknown");
            }
        }
        else if (change.Tag == "TEMP_RESOURCES")
        {
            if (payment != null)
            {
                payment.TemporaryChanged = true;
                if (state.AwaitingRoundTempReset && previous is > 0) payment.Invalid = true;
            }
            else if (recruitment && previous is int before && value < before && !state.AwaitingRoundTempReset)
            {
                CounterIssue(state, "unconfirmed_temporary_resource_decrease");
                state.ReportedSpent = null;
            }
            state.AwaitingRoundTempReset = false;
        }
        else if (payment != null) payment.ResourcesChanged = true;
        state.ResourceEntityId = player.Id;
        if (change.Tag == "RESOURCES_USED") state.ResourcesUsed = valid ? value : null;
        else if (change.Tag == "TEMP_RESOURCES") state.TempResources = valid ? value : null;
        else state.Resources = valid ? value : null;
        state.DefinitionPending = false;
        // After a gap/view switch every component needs a fresh observation.
        // A new U record must not resurrect retained pre-gap T/R as baselines.
        if (state.ResourcesUsed != null && state.TempResources != null && state.Resources != null) state.NeedsFreshResource = false;
    }

    private static void AddCounterCoins(RecruitmentCounterState state, long spent)
    {
        state.RoundCoins += spent; state.GameCoins += spent;
    }

    private void CounterReportedSpend(ReplayEntityDelta delta, Entity player)
    {
        if (player.DefinitionStarted) return;
        var state = CounterPlayer(player);
        if (!int.TryParse(delta.Value, out var spent) || spent < 0)
        {
            state.ReportedSpent = null; CounterIssue(state, "invalid_reported_resources_spent"); return;
        }
        if (phase == "recruit" && state.Round > 0 && blockContexts.TryPeek(out var context) && context.BlockType == "PLAY")
        {
            state.Payment ??= new(state.ResourcesUsed, state.TempResources, state.Resources);
            if (!state.Payment.ReportedObserved && state.ReportedSpent == null) state.Payment.ReportedBaselineUnknown = true;
            state.Payment.ReportedObserved = true;
            if (!state.Payment.ReportedBaselineUnknown && state.ReportedSpent is int before)
            {
                if (spent >= before) state.Payment.ReportedSpend = (state.Payment.ReportedSpend ?? 0) + (long)spent - before;
                else CounterIssue(state, "reported_resources_spent_reset");
            }
        }
        // This tag is cumulative across rounds. A first observation is a
        // baseline, never spending since CREATE_GAME inferred from missing data.
        state.ReportedSpent = spent;
    }

    private static void CompleteCounterPayment(RecruitmentCounterState state, bool complete)
    {
        if (state.Payment is not { } payment) return;
        state.Payment = null;
        if (payment.ReportedSpend is long reported)
        {
            AddCounterCoins(state, reported); return;
        }
        if (!complete || payment.Invalid)
        {
            if (!payment.ReportedObserved) state.ReportedSpent = null;
            CounterIssue(state, "incomplete_resource_payment"); return;
        }
        var spent = payment.PositiveUsed;
        if (payment.TemporaryChanged || payment.ResourcesChanged)
        {
            if (payment.UsedBefore is not int usedBefore || state.ResourcesUsed is not int usedAfter
                || payment.TempBefore is not int tempBefore || state.TempResources is not int tempAfter
                || payment.ResourcesChanged && (payment.ResourcesBefore == null || state.Resources == null))
            {
                CounterIssue(state, "resource_payment_baseline_unknown"); return;
            }
            var resourceGain = payment.ResourcesChanged ? Math.Max(0L, (long)state.Resources!.Value - payment.ResourcesBefore!.Value) : 0;
            spent = Math.Max(0L, (long)usedAfter - usedBefore + tempBefore - tempAfter - resourceGain);
        }
        // A later cumulative tag must not recount this fallback payment when
        // that tag was absent here. A freshly observed tag already includes it.
        if (spent > 0 && !payment.ReportedObserved) state.ReportedSpent = null;
        AddCounterCoins(state, spent);
    }

    private void FinishRecruitmentCounterInput()
    {
        foreach (var state in recruitmentCounters.Values)
        {
            CompleteCounterPayment(state, complete: false);
            PublishRecruitmentCounters(state);
        }
    }

    private void ObserveRecruitmentCounters(string kind, object data)
    {
        if (sessionId == null) return;
        if (data is ReplayBlock block)
        {
            if (phase != "recruit") return;
            foreach (var state in recruitmentCounters.Values)
            {
                if (state.Payment != null)
                {
                    CompleteCounterPayment(state, complete: true);
                    PublishRecruitmentCounters(state);
                }
                if (block is { Operation: "start", BlockType: "PLAY" } && state.TempResources is 0) state.AwaitingRoundTempReset = false;
            }
            return;
        }
        if (kind == "coverage_gap")
        {
            recruitmentCounterGameIssues.Add("coverage_gap");
            foreach (var state in recruitmentCounters.Values)
            {
                CompleteCounterPayment(state, complete: false);
                CounterIssue(state, "coverage_gap"); CounterInvalidateResources(state);
                PublishRecruitmentCounters(state);
            }
            return;
        }

        var definition = data is ReplayEntityDelta { Operation: "create" or "update" } definitionDelta
            && entities.TryGetValue(definitionDelta.EntityId, out var definitionEntity) && RealPlayerEntity(definitionEntity);
        var viewTag = data is ReplayEntityDelta { Operation: "tag", Tag: "HERO_ENTITY" or "PLAYER_ID" or "BACON_DUMMY_PLAYER" or "BACON_BARTENDER_CARD_ID" or "NUM_RESOURCES_SPENT_THIS_GAME" };
        var refresh = data is RecruitmentTrace { Action: "refresh_shop" or "refresh_shop_effect", Observation: "play_record" or "observed_effect" };
        if (kind is not ("player_registered" or "round_changed" or "identity_observed" or "perspective_changed" or "economy_snapshot" or "economy_changed")
            && !definition && !viewTag && !refresh) return;

        // This reducer lives before every sink's detail filtering. Counters
        // therefore remain available when entity replay and traces are disabled.
        // Unrelated replay/tag events exit above without scanning entities or
        // serializing counters, which matters on the high-volume combat stream.
        foreach (var player in entities.Values.Where(RealPlayerEntity).ToArray()) CounterPlayer(player);
        CounterViewChanged(kind);
        if (kind == "player_registered" && current is { } declared && RealPlayerEntity(declared))
            CounterDefinitionStarted(CounterPlayer(declared), declared);
        if (data is ReplayEntityDelta delta && entities.TryGetValue(delta.EntityId, out var defined) && RealPlayerEntity(defined))
        {
            var state = CounterPlayer(defined);
            if (defined.DefinitionStarted && delta.Operation is "create" or "update") CounterDefinitionStarted(state, defined);
            else if (delta.Operation == "update" && defined.DefinitionComplete) CounterBaseline(state, defined, definition: true);
            else if (delta is { Operation: "tag", Tag: "NUM_RESOURCES_SPENT_THIS_GAME" }) CounterReportedSpend(delta, defined);
        }
        if (kind == "round_changed") CounterRoundChanged();
        if (data is EconomyChange change) CounterResourceChange(change);
        if (data is EconomySnapshot snapshot && entities.TryGetValue(snapshot.EntityId, out var economicPlayer) && RealPlayerEntity(economicPlayer))
            CounterBaseline(CounterPlayer(economicPlayer), economicPlayer, definition: snapshot.Trigger == "entity_definition");
        if (data is RecruitmentTrace trace && trace.PlayerId is > 0 and var actorPlayer
            && trace.Action is "refresh_shop" or "refresh_shop_effect"
            && trace.Observation is "play_record" or "observed_effect"
            && recruitmentCounters.TryGetValue(actorPlayer, out var actor) && actor.Round == trace.After.Round && actor.Round > 0)
        {
            actor.RoundRefreshes++; actor.GameRefreshes++;
        }
        var perspective = Perspective();
        foreach (var player in entities.Values.Where(RealPlayerEntity).ToArray())
        {
            var state = CounterPlayer(player);
            // This also picks up a confirmed omitted U=0 after the definition's
            // update event: ConfirmEconomyDefinition runs after that event.
            if (kind != "economy_changed") CounterBaseline(state, player);
            state.Perspective = perspective;
            PublishRecruitmentCounters(state);
        }
    }

    private void CounterDefinitionStarted(RecruitmentCounterState state, Entity player)
    {
        // Player definitions replace the cumulative-spend observation too.
        // BeginEconomyDefinition clears the economy tags, but NUM is optional
        // counter evidence rather than part of an EconomySnapshot. Remove its
        // retained value before this definition's tags arrive: omission must
        // leave the baseline unknown, and an explicit unchanged NUM must still
        // be observed as fresh instead of being suppressed by SetTag equality.
        player.Tags.Remove("NUM_RESOURCES_SPENT_THIS_GAME");
        // A gap can abandon a pending definition before its closing event. The
        // replacement still has to clear NUM even while that flag remains set.
        if (state.DefinitionPending) return;
        CompleteCounterPayment(state, complete: false);
        if (state.ResourceEntityId != null && state.Round > 0) CounterIssue(state, "player_definition_replaced");
        state.ResourceEntityId = player.Id; CounterInvalidateResources(state); state.DefinitionPending = true;
    }

    private void PublishRecruitmentCounters(RecruitmentCounterState state)
    {
        if (state.Round <= 0) return;
        var roundComplete = state.RoundStartObserved && state.RoundIssues.Count == 0
            && state.ResourcesUsed != null && state.TempResources != null && !state.DefinitionPending && state.Payment == null;
        var gameComplete = recruitmentCountersFromCreateGame && state.GameIssues.Count == 0 && roundComplete;
        var evidence = new HashSet<string>(state.GameIssues.Select(reason => "game:" + reason), StringComparer.Ordinal);
        evidence.UnionWith(state.RoundIssues.Select(reason => "round:" + reason));
        if (state.ResourcesUsed == null || state.TempResources == null || state.DefinitionPending) evidence.Add("resource_baseline_unknown");
        if (state.Payment != null) evidence.Add("resource_payment_pending");
        evidence.Add("refreshes:confirmed_recruitment_trace_only");
        evidence.Add("coins:confirmed_resource_payments_including_temporary_coins");
        evidence.Add(gameComplete ? "totals:complete_observations" : "totals:observed_lower_bound");
        var counters = new RecruitmentCounters(state.PlayerId, state.Round,
            state.RoundRefreshes, state.GameRefreshes, state.RoundCoins, state.GameCoins,
            roundComplete, gameComplete, gameComplete ? "observed_complete" : "partial", evidence.Order(StringComparer.Ordinal).ToArray(),
            state.Perspective, state.ObserverAccount, state.Account);
        var signature = CollectorJson.Serialize(counters);
        if (state.LastSignature == signature) return;
        state.LastSignature = signature;
        Emit("recruitment_counters", counters);
    }
}
