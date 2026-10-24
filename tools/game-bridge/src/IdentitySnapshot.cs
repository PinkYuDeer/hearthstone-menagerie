using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;

namespace Zoo.GameBridge
{
    public sealed class IdentitySnapshot
    {
        public string? BattleTag { get; set; }
        public Account? Account { get; set; }
        public string? GameUuid { get; set; }
        public List<Participant> Players { get; set; } = new List<Participant>();
        public string Source { get; set; } = "hsmod_presence_bridge";
        public string? ObservedAt { get; set; }
        public string? Diagnostic { get; set; }
        public bool? IsSpectating { get; set; }
        public string BridgeRunId { get; set; } = "";
        public string? BridgeBuildId { get; set; }
        public string? GameInstanceId { get; set; }
        public int GameProcessId { get; set; }
        public bool Active { get; set; }
        public List<PublicCombatRound> CombatHistory { get; set; } = new List<PublicCombatRound>();
    }

    public sealed class PublicCombatRound
    {
        public int Round { get; set; }
        public string Mode { get; set; } = "solo";
        public List<PublicCombatPlayer> Players { get; set; } = new List<PublicCombatPlayer>();
    }
    public sealed class PublicCombatPlayer
    {
        public int PlayerId { get; set; }
        public int OpponentPlayerId { get; set; }
        public int DamageTaken { get; set; }
        public bool Dead { get; set; }
        public bool DiedThisRound { get; set; }
    }

    public sealed class Account
    {
        public string Hi { get; set; } = "";
        public string Lo { get; set; } = "";
        public bool SameAs(Account? other) => other != null && Hi == other.Hi && Lo == other.Lo;
    }

    public sealed class Participant
    {
        public int PlayerId { get; set; }
        public string? Name { get; set; }
        public string? FullBattleTag { get; set; }
        public Account? Account { get; set; }
        public string? HeroCardId { get; set; }
    }

    public static class SnapshotRules
    {
        public static string? Text(string? value, int maxLength = 128)
        {
            if (string.IsNullOrWhiteSpace(value)) return null;
            value = value!.Trim();
            return value.Length <= maxLength && !value.Any(char.IsControl) ? value : null;
        }

        public static string? FullBattleTag(string? value)
        {
            value = Text(value);
            if (value == null) return null;
            var hash = value.LastIndexOf('#');
            if (hash <= 0 || value.IndexOf('#') != hash) return null;
            var suffix = value.Substring(hash + 1);
            return suffix.Length > 0 && suffix.All(c => c >= '0' && c <= '9')
                && ulong.TryParse(suffix, NumberStyles.None, CultureInfo.InvariantCulture, out var number) && number > 0
                ? value : null;
        }

        public static Account? AccountId(string? hi, string? lo)
        {
            return ulong.TryParse(hi, NumberStyles.None, CultureInfo.InvariantCulture, out var high)
                && ulong.TryParse(lo, NumberStyles.None, CultureInfo.InvariantCulture, out var low) && low > 0
                ? new Account { Hi = high.ToString(CultureInfo.InvariantCulture), Lo = low.ToString(CultureInfo.InvariantCulture) } : null;
        }

        public static Participant Player(int actualPlayerId, string? displayName, string? battleTag, Account? account, string? hero)
        {
            if (actualPlayerId <= 0) throw new ArgumentOutOfRangeException(nameof(actualPlayerId));
            var fullTag = FullBattleTag(battleTag) ?? FullBattleTag(displayName);
            return new Participant { PlayerId = actualPlayerId, Name = fullTag ?? Text(displayName),
                FullBattleTag = fullTag, Account = account, HeroCardId = Text(hero) };
        }

        public static void SetLocalIdentity(IdentitySnapshot snapshot, Account? mine)
        {
            snapshot.Account = null; snapshot.BattleTag = null;
            if (snapshot.IsSpectating != false || mine == null) return;
            var self = snapshot.Players.Find(player => player.Account != null && player.Account.SameAs(mine));
            if (self != null) { snapshot.Account = mine; snapshot.BattleTag = self.FullBattleTag; }
        }
    }

    public static class SnapshotJson
    {
        public static string Serialize(IdentitySnapshot snapshot)
        {
            if (snapshot == null) throw new ArgumentNullException(nameof(snapshot));
            // Unity's trimmed Mono profile does not necessarily include the desktop
            // DataContract JSON serializer. This fixed wire schema needs only mscorlib.
            var json = new StringBuilder(1024);
            json.Append("{\"battleTag\":"); String(json, snapshot.BattleTag);
            json.Append(",\"account\":"); WriteAccount(json, snapshot.Account);
            json.Append(",\"gameUuid\":"); String(json, snapshot.GameUuid);
            json.Append(",\"players\":[");
            for (var index = 0; index < snapshot.Players.Count; index++)
            {
                if (index > 0) json.Append(',');
                var player = snapshot.Players[index];
                json.Append("{\"playerId\":").Append(player.PlayerId.ToString(CultureInfo.InvariantCulture));
                json.Append(",\"name\":"); String(json, player.Name);
                json.Append(",\"fullBattleTag\":"); String(json, player.FullBattleTag);
                json.Append(",\"account\":"); WriteAccount(json, player.Account);
                json.Append(",\"heroCardId\":"); String(json, player.HeroCardId);
                json.Append('}');
            }
            json.Append("],\"source\":"); String(json, snapshot.Source);
            json.Append(",\"observedAt\":"); String(json, snapshot.ObservedAt);
            json.Append(",\"diagnostic\":"); String(json, snapshot.Diagnostic);
            json.Append(",\"isSpectating\":").Append(snapshot.IsSpectating.HasValue ? snapshot.IsSpectating.Value ? "true" : "false" : "null");
            json.Append(",\"bridgeRunId\":"); String(json, snapshot.BridgeRunId);
            json.Append(",\"bridgeBuildId\":"); String(json, snapshot.BridgeBuildId);
            json.Append(",\"gameInstanceId\":"); String(json, snapshot.GameInstanceId);
            json.Append(",\"gameProcessId\":").Append(snapshot.GameProcessId.ToString(CultureInfo.InvariantCulture));
            json.Append(",\"active\":").Append(snapshot.Active ? "true" : "false");
            json.Append(",\"combatHistory\":[");
            for (var i = 0; i < snapshot.CombatHistory.Count; i++)
            {
                if (i > 0) json.Append(',');
                var round = snapshot.CombatHistory[i];
                json.Append("{\"round\":").Append(round.Round.ToString(CultureInfo.InvariantCulture));
                json.Append(",\"mode\":"); String(json, round.Mode); json.Append(",\"players\":[");
                for (var j = 0; j < round.Players.Count; j++)
                {
                    if (j > 0) json.Append(',');
                    var p = round.Players[j];
                    json.Append("{\"playerId\":").Append(p.PlayerId.ToString(CultureInfo.InvariantCulture));
                    json.Append(",\"opponentPlayerId\":").Append(p.OpponentPlayerId.ToString(CultureInfo.InvariantCulture));
                    json.Append(",\"damageTaken\":").Append(p.DamageTaken.ToString(CultureInfo.InvariantCulture));
                    json.Append(",\"dead\":").Append(p.Dead ? "true" : "false");
                    json.Append(",\"diedThisRound\":").Append(p.DiedThisRound ? "true" : "false").Append('}');
                }
                json.Append("]}");
            }
            json.Append("]}");
            var result = json.ToString();
            if (Encoding.UTF8.GetByteCount(result) > 64 * 1024) throw new InvalidDataException("identity_snapshot_too_large");
            return result;
        }

        private static void WriteAccount(StringBuilder json, Account? account)
        {
            if (account == null) { json.Append("null"); return; }
            json.Append("{\"hi\":"); String(json, account.Hi);
            json.Append(",\"lo\":"); String(json, account.Lo);
            json.Append('}');
        }

        private static void String(StringBuilder json, string? value)
        {
            if (value == null) { json.Append("null"); return; }
            json.Append('"');
            for (var index = 0; index < value.Length; index++)
            {
                var character = value[index];
                switch (character)
                {
                    case '"': json.Append("\\\""); break;
                    case '\\': json.Append("\\\\"); break;
                    default:
                        if (char.IsHighSurrogate(character) && index + 1 < value.Length && char.IsLowSurrogate(value[index + 1]))
                        {
                            json.Append("\\u").Append(((int)character).ToString("x4", CultureInfo.InvariantCulture));
                            json.Append("\\u").Append(((int)value[++index]).ToString("x4", CultureInfo.InvariantCulture));
                        }
                        // A lone UTF-16 surrogate has no Unicode scalar value;
                        // replace it so strict readers can decode every field.
                        else if (char.IsSurrogate(character)) json.Append("\\ufffd");
                        else if (character < ' ')
                            json.Append("\\u").Append(((int)character).ToString("x4", CultureInfo.InvariantCulture));
                        else json.Append(character);
                        break;
                }
            }
            json.Append('"');
        }
    }
}
