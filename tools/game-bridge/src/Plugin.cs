using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using BepInEx;

namespace Zoo.GameBridge
{
    [BepInPlugin("zoo.readonly.gamebridge", "Zoo Read-only Lobby Identity Bridge", "0.1.0")]
    public sealed class Plugin : BaseUnityPlugin
    {
        private readonly string runId = Guid.NewGuid().ToString("N");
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
        private static readonly FieldInfo? AccountField = typeof(SharedPlayerInfo).GetField("m_gameAccountId", BindingFlags.Instance | BindingFlags.NonPublic);

        private void Awake()
        {
            var path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "GameBridge", "identity.json");
            publisher = new SnapshotPublisher(path);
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

        private IdentitySnapshot Capture()
        {
            var game = GameState.Get();
            var manager = GameMgr.Get();
            // GameState may outlive the gameplay scene. Never refresh an old lobby in the menu.
            if (game == null || manager == null || SceneMgr.Get()?.GetMode() != SceneMgr.Mode.GAMEPLAY
                || !manager.IsBattlegrounds() || game.IsGameOver())
            {
                lastGame = null; lastEntity = null; gameInstanceId = null;
                identities.Clear();
                return Empty("no_active_battlegrounds_lobby");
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
            }
            identities.Begin(gameInstanceId!);
            var result = Empty("ok");
            result.Active = true;
            result.GameInstanceId = gameInstanceId;
            result.GameUuid = SnapshotRules.Text(entity?.Uuid, 200);
            result.IsSpectating = manager.IsSpectator();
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
                var self = result.Players.Find(player => player.Account != null && player.Account.SameAs(mine));
                if (self != null) { result.Account = mine; result.BattleTag = self.FullBattleTag; }
            }
            if (presence == null) errors.Add("presence_unavailable");
            if (result.Players.Count == 0) errors.Add("lobby_empty");
            else if (result.Players.Exists(player => player.FullBattleTag == null)) errors.Add("full_battletags_incomplete");
            if (result.Players.Exists(player => player.Account == null)) errors.Add("lobby_accounts_incomplete");
            result.Diagnostic = errors.Count == 0 ? "ok" : string.Join(";", errors);
            return result;
        }

        private IdentitySnapshot Empty(string diagnostic) => new IdentitySnapshot
        {
            BridgeRunId = runId, GameProcessId = processId, Diagnostic = diagnostic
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

        private void OnDestroy() { Publish(Empty("bridge_stopped"), true); }
        private static Exception Root(Exception ex)
        {
            while (ex is TargetInvocationException && ex.InnerException != null) ex = ex.InnerException;
            return ex;
        }
    }
}
