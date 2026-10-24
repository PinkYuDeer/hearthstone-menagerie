using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Linq;
using BepInEx;
using HarmonyLib;
using PegasusGame;

namespace Zoo.GameBridge
{
    [BepInPlugin("zoo.readonly.gamebridge", "Zoo Read-only Lobby Identity Bridge", "0.1.2")]
    public sealed class Plugin : BaseUnityPlugin
    {
        private readonly string runId = Guid.NewGuid().ToString("N");
        // A fixed release marker also works on the game's trimmed Mono profile,
        // which does not expose Assembly.ManifestModule/ModuleVersionId.
        private const string BuildId = "20261022000000000000000000000002";
        private readonly int processId = Process.GetCurrentProcess().Id;
        private readonly Stopwatch clock = Stopwatch.StartNew();
        private readonly LobbyIdentityCache identities = new LobbyIdentityCache();
        private SnapshotPublisher? publisher;
        private long nextPoll;
        private long nextErrorLog;
        private GameState? lastGame;
        private GameEntity? lastEntity;
        private string? gameInstanceId;
        private int gameNumber;
        private static Plugin? instance;
        private Harmony? historyHook;
        private string? historyGameUuid;
        private List<PublicCombatRound> combatHistory = new List<PublicCombatRound>();
        private IdentitySnapshot? finalHistory;
        private long finalHistoryUntil;
        // One Agent pass can await several 20-second network operations before
        // polling the bridge. Retain one bounded terminal snapshot through that
        // delay; Active=false and the exact UUID fence prevent old-game bootstrap.
        private const int FinalHistoryGraceMilliseconds = 120000;
        private static readonly FieldInfo? AccountField = typeof(SharedPlayerInfo).GetField("m_gameAccountId", BindingFlags.Instance | BindingFlags.NonPublic);

        private void Awake()
        {
            instance = this;
            var path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "GameBridge", "identity.json");
            publisher = new SnapshotPublisher(path);
            // Read the exact public packet after the game's own receiver. Never
            // consume Network.GetGameRoundHistory(), which drains its queue.
            // An upstream API change must not disable the existing identity export.
            try
            {
                var receiver = typeof(PlayerLeaderboardManager).GetMethod("UpdateRoundHistory", new[] { typeof(GameRoundHistory) });
                if (receiver == null || receiver.ReturnType != typeof(void)) throw new MissingMethodException();
                historyHook = new Harmony("zoo.readonly.public-combat-history");
                historyHook.Patch(receiver,
                    postfix: new HarmonyMethod(typeof(Plugin).GetMethod(nameof(AfterRoundHistory), BindingFlags.Static | BindingFlags.NonPublic)));
            }
            catch (Exception ex) { LogFailure("public_history_hook", ex); }
            Publish(Empty("bridge_started"), true);
            Logger.LogInfo("Read-only current-lobby identity export enabled. No network sender is included.");
        }

        private void Update()
        {
            if (clock.ElapsedMilliseconds < nextPoll) return;
            nextPoll = clock.ElapsedMilliseconds + 250;
            IdentitySnapshot snapshot;
            try { snapshot = Capture(); }
            catch (Exception ex)
            {
                snapshot = Empty("capture_error:" + Root(ex).GetType().Name);
                LogFailure("capture", ex);
            }
            Publish(snapshot);
        }

        private static void AfterRoundHistory(GameRoundHistory __0)
        {
            try { instance?.ReadRoundHistory(__0); }
            catch (Exception ex) { instance?.LogFailure("public_history", ex); }
        }

        private void ReadRoundHistory(GameRoundHistory packet)
        {
            var manager = GameMgr.Get();
            var uuid = SnapshotRules.Text(GameState.Get()?.GetGameEntity()?.Uuid, 200);
            if (manager == null || !manager.IsBattlegrounds() || manager.IsBattlegroundDuoGame()
                || manager.IsSpectator() || SceneMgr.Get()?.GetMode() != SceneMgr.Mode.GAMEPLAY
                || uuid == null || packet?.Rounds == null || packet.Rounds.Count > 100) return;
            // The packet is the complete ordered history; each entry represents
            // one round, including rounds whose players are already dead.
            var rounds = new List<PublicCombatRound>();
            for (var i = Math.Max(0, packet.Rounds.Count - 32); i < packet.Rounds.Count; i++)
            {
                var raw = packet.Rounds[i]?.Combats;
                if (raw == null || raw.Count > 16 || raw.Any(p => p.PlayerTeammateId != 0 || p.PlayerOpponentTeammateId != 0)) continue;
                var players = raw.Where(p => p.PlayerId > 0 && p.PlayerId <= 100).Select(p => new PublicCombatPlayer {
                    PlayerId = p.PlayerId, OpponentPlayerId = p.PlayerOpponentId, DamageTaken = p.PlayerDamageTaken,
                    Dead = p.PlayerIsDead, DiedThisRound = p.PlayerDiedThisRound }).OrderBy(p => p.PlayerId).ToList();
                if (players.Count < 2 || players.Count > 8 || players.Select(p => p.PlayerId).Distinct().Count() != players.Count) continue;
                rounds.Add(new PublicCombatRound { Round = i + 1, Players = players });
            }
            historyGameUuid = uuid; combatHistory = rounds;
            var snapshot = Capture();
            if (snapshot.CombatHistory.Count > 0)
            {
                finalHistory = snapshot; finalHistoryUntil = clock.ElapsedMilliseconds + FinalHistoryGraceMilliseconds;
                Publish(snapshot, true);
            }
        }

        private IdentitySnapshot Capture()
        {
            var game = GameState.Get();
            var manager = GameMgr.Get();
            // GameState may outlive the gameplay scene. Never refresh an old lobby in the menu.
            if (game == null || manager == null || SceneMgr.Get()?.GetMode() != SceneMgr.Mode.GAMEPLAY
                || !manager.IsBattlegrounds())
            {
                lastGame = null; lastEntity = null; gameInstanceId = null;
                identities.Clear();
                if (finalHistory != null && clock.ElapsedMilliseconds < finalHistoryUntil)
                { finalHistory.Active = false; return finalHistory; }
                historyGameUuid = null; combatHistory.Clear(); finalHistory = null;
                var empty = Empty("no_active_battlegrounds_lobby");
                empty.IsSpectating = manager?.IsSpectator();
                return empty;
            }
            var entity = game.GetGameEntity();
            if (entity == null)
            {
                lastGame = null; lastEntity = null; gameInstanceId = null;
                identities.Clear();
                return Empty("game_entity_unavailable");
            }
            if (!ReferenceEquals(lastGame, game) || !ReferenceEquals(lastEntity, entity))
            {
                lastGame = game; lastEntity = entity;
                gameInstanceId = runId + ":" + (++gameNumber).ToString(CultureInfo.InvariantCulture);
                finalHistory = null;
                if (SnapshotRules.Text(entity.Uuid, 200) != historyGameUuid)
                { historyGameUuid = null; combatHistory.Clear(); }
            }
            identities.Begin(gameInstanceId!);
            var result = Empty("ok");
            result.Active = !game.IsGameOver();
            result.GameInstanceId = gameInstanceId;
            result.GameUuid = SnapshotRules.Text(entity?.Uuid, 200);
            result.IsSpectating = manager.IsSpectator();
            if (result.GameUuid != null && result.GameUuid == historyGameUuid && result.IsSpectating == false)
                result.CombatHistory = combatHistory;
            var map = game.GetPlayerInfoMap();
            if (map == null) { result.Diagnostic = "lobby_unavailable"; return result; }
            if (AccountField == null) { result.Diagnostic = "shared_player_account_field_unavailable"; return result; }
            var presence = BnetPresenceMgr.Get();
            var errors = new HashSet<string>();
            foreach (var pair in map)
            {
                // Use the actual map key. Names, tiles and array order never identify a player.
                if (pair.Key <= 0 || pair.Value == null) continue;
                if (result.Players.Count >= 32) { errors.Add("lobby_size_exceeded"); break; }
                var info = pair.Value;
                var rawAccount = AccountField.GetValue(info) as Blizzard.GameService.SDK.Client.Integration.BnetGameAccountId;
                var account = ReadAccount(rawAccount);
                string? fullTag = null;
                try { fullTag = rawAccount == null ? null : presence?.GetPlayer(rawAccount)?.GetBattleTag()?.GetString(); }
                catch (Exception ex) { errors.Add("presence:" + Root(ex).GetType().Name); }
                result.Players.Add(identities.Observe(SnapshotRules.Player(pair.Key, info.GetName(), fullTag, account, info.GetPlayerHero()?.GetCardId())));
            }
            identities.Complete(result.Players);
            result.Players.Sort((left, right) => left.PlayerId.CompareTo(right.PlayerId));
            // Only emit the explicit local game account when it is one of this lobby's participants.
            if (presence != null && result.IsSpectating == false)
            {
                var mine = ReadAccount(presence.GetMyGameAccountId());
                SnapshotRules.SetLocalIdentity(result, mine);
                if (mine == null) errors.Add("local_account_unavailable");
                else if (result.Account == null) errors.Add("local_account_not_in_lobby");
            }
            if (result.IsSpectating == true) errors.Add("spectating");
            if (result.GameUuid == null) errors.Add("game_uuid_unavailable");
            if (presence == null) errors.Add("presence_unavailable");
            if (result.Players.Count == 0) errors.Add("lobby_empty");
            else if (result.Players.Exists(player => player.FullBattleTag == null)) errors.Add("full_battletags_incomplete");
            if (result.Players.Exists(player => player.Account == null)) errors.Add("lobby_accounts_incomplete");
            result.Diagnostic = errors.Count == 0 ? "ok" : string.Join(";", errors.OrderBy(value => value, StringComparer.Ordinal));
            return result;
        }

        private IdentitySnapshot Empty(string diagnostic) => new IdentitySnapshot
        {
            BridgeRunId = runId, BridgeBuildId = BuildId, GameProcessId = processId, Diagnostic = diagnostic
        };

        private static Account? ReadAccount(object? account)
        {
            if (account == null) return null;
            // BnetGameAccountId exposes High/Low. Reflection avoids conversion through a floating point number.
            var type = account.GetType();
            var hi = Convert.ToString(type.GetProperty("High")?.GetValue(account, null), CultureInfo.InvariantCulture);
            var lo = Convert.ToString(type.GetProperty("Low")?.GetValue(account, null), CultureInfo.InvariantCulture);
            return SnapshotRules.AccountId(hi, lo);
        }

        private void Publish(IdentitySnapshot snapshot, bool force = false)
        {
            try { publisher?.Publish(snapshot, DateTimeOffset.UtcNow, force); }
            catch (Exception ex)
            {
                LogFailure("write", ex);
            }
        }

        private void LogFailure(string operation, Exception exception)
        {
            if (clock.ElapsedMilliseconds < nextErrorLog) return;
            nextErrorLog = clock.ElapsedMilliseconds + 10000;
            Logger.LogWarning("Identity snapshot " + operation + " failed: " + BridgeDiagnostics.Describe(exception));
        }

        private void OnDestroy() { historyHook?.UnpatchSelf(); instance = null; Publish(Empty("bridge_stopped"), true); }
        private static Exception Root(Exception ex)
        {
            while (ex is TargetInvocationException && ex.InnerException != null) ex = ex.InnerException;
            return ex;
        }
    }
}
