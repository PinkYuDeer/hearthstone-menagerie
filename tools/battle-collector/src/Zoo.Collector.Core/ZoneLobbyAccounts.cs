using System.Globalization;
using System.Text.RegularExpressions;

namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    private sealed record ZoneLobbyPacket(LogInput Input, long Time, int GameEntity,
        IReadOnlyDictionary<int, AccountKey> Accounts, string Signature);
    private sealed record ZonePowerContext(string Session, string? Date, bool Historical);
    private sealed record ZoneLobbyScope(ZonePowerContext Context, long Time, int GameEntity);
    private readonly Dictionary<int, AccountKey> zoneLobbyAccounts = [];
    private readonly List<ZoneLobbyPacket> pendingZoneLobbies = [];
    private ZoneLobbyPacket? appliedZoneLobby;
    private readonly HashSet<ZoneLobbyScope> conflictingZoneScopes = [];
    private readonly HashSet<long> observedZonePowerStarts = [];
    private readonly Queue<long> zonePowerStartOrder = new();
    private ZonePowerContext? zonePowerStartContext;
    private long? retiredZonePowerStart;
    private string? zonePowerSourceId, zonePowerSessionId, zonePowerDate, zoneLobbySignature;
    private long? zonePowerStart;
    private bool zonePowerHistorical, zoneLobbyBlocked, zoneConflictOverflow, zoneLobbyRevalidate;

    // Only callers that know the actual file kind/session can supply this
    // context. SourceId is an opaque epoch and must never be treated as a path.
    private static bool ValidZoneContext(LogInput value, string kind) => value.SourceKind == kind
        && value.SourceSessionId is { Length: > 0 and <= 128 } session && !string.IsNullOrWhiteSpace(session);
    private static long? ZoneTime(string text)
    {
        var match = Time.Match(text);
        return match.Success && match.Groups[1].Value.Length <= 16
            && TimeSpan.TryParse(match.Groups[1].Value, CultureInfo.InvariantCulture, out var time)
            && time >= TimeSpan.Zero && time < TimeSpan.FromDays(1) ? time.Ticks : null;
    }
    private static ZonePowerContext ZoneContext(LogInput value)
        => new(value.SourceSessionId!, value.LogDate, value.Historical);
    private static ZoneLobbyScope ZoneScope(LogInput value, long time, int entity)
        => new(ZoneContext(value), time, entity);

    private bool ObserveZoneLobbyInput(LogInput value)
    {
        var zoneText = value.Text.Contains("ZoneMgr.", StringComparison.Ordinal)
            || value.Text.Contains("ZoneChangeList.", StringComparison.Ordinal);
        if (value.SourceKind != "zone-log" && !zoneText) return false;
        // Every Zone line, including malformed or spoofed Power-looking text,
        // is consumed here and cannot complete a Power definition or turn.
        if (!ValidZoneContext(value, "zone-log") || zoneConflictOverflow || !TryParseZoneLobby(value, out var packet)) return true;
        if (ZoneContext(value) == zonePowerStartContext && packet.Time <= retiredZonePowerStart) return true;
        var scope = ZoneScope(value, packet.Time, packet.GameEntity);
        if (conflictingZoneScopes.Contains(scope)) return true;
        var previous = pendingZoneLobbies.FirstOrDefault(p => ZoneScope(p.Input, p.Time, p.GameEntity) == scope);
        if (previous != null && previous.Signature != packet.Signature
            || MatchesZoneGame(packet) && zoneLobbySignature != null && zoneLobbySignature != packet.Signature)
        {
            pendingZoneLobbies.RemoveAll(p => ZoneScope(p.Input, p.Time, p.GameEntity) == scope);
            if (conflictingZoneScopes.Count < 16) conflictingZoneScopes.Add(scope);
            else { zoneConflictOverflow = true; ClearZoneLobbyAccounts(clearPending: false); }
            if (MatchesZoneGame(packet)) RejectZoneLobbyConflict();
            return true;
        }
        if (previous == null)
        {
            if (pendingZoneLobbies.Count == 8) pendingZoneLobbies.RemoveAt(0);
            pendingZoneLobbies.Add(packet);
        }
        TryApplyZoneLobbyAccounts();
        return true;
    }

    private void CheckZonePowerSource(LogInput value)
    {
        if (zonePowerSourceId == null) return;
        if (value.SourceId == zonePowerSourceId && ValidZoneContext(value, "power-log")
            && value.SourceSessionId == zonePowerSessionId && value.LogDate == zonePowerDate
            && value.Historical == zonePowerHistorical) return;
        if (!value.Text.Contains("GameState.DebugPrint", StringComparison.Ordinal)) return;
        // A different Power epoch invalidates the active fence immediately.
        // Keep only candidates from its explicit context that were not the old
        // game: a new Zone file can be read before the rotated Power opening.
        if (ValidZoneContext(value, "power-log"))
        {
            var context = ZoneContext(value);
            pendingZoneLobbies.RemoveAll(p => ZoneContext(p.Input) != context || MatchesZoneGame(p));
            ClearZoneLobbyAccounts(clearPending: false);
        }
        else ClearZoneLobbyAccounts(clearPending: true);
        zonePowerSourceId = null;
    }
    private void BeginZoneLobbyGame()
    {
        ClearZoneLobbyAccounts(clearPending: false);
        zoneLobbyBlocked = false;
        zonePowerSourceId = null; zonePowerStart = null;
        if (!ValidZoneContext(input, "power-log") || ZoneTime(input.Text) is not long time) return;
        zonePowerSourceId = input.SourceId; zonePowerSessionId = input.SourceSessionId;
        zonePowerDate = input.LogDate; zonePowerHistorical = input.Historical; zonePowerStart = time;
        var context = ZoneContext(input);
        if (zonePowerStartContext != context)
        {
            if (zonePowerStartContext != null)
            {
                zoneConflictOverflow = false;
                // Preserve a conflicting new-context packet received before
                // its Power opening; changing epochs cannot make it trusted.
                conflictingZoneScopes.RemoveWhere(scope => scope.Context != context);
            }
            observedZonePowerStarts.Clear(); zonePowerStartOrder.Clear(); retiredZonePowerStart = null;
            zonePowerStartContext = context;
        }
        // Identical local start times in one file session are ambiguous. Reusing
        // the local account must not make an older packet identify a new game.
        if (time <= retiredZonePowerStart || !observedZonePowerStarts.Add(time)) zoneLobbyBlocked = true;
        else
        {
            zonePowerStartOrder.Enqueue(time);
            if (zonePowerStartOrder.Count > 256)
            {
                var retired = zonePowerStartOrder.Dequeue();
                observedZonePowerStarts.Remove(retired);
                // A bounded cache must not forget that an old opening was
                // already used. With no explicit LogDate, a backward time after
                // retirement is ambiguous (including midnight); fail closed
                // until a new explicit directory/date context is available.
                retiredZonePowerStart = Math.Max(retiredZonePowerStart ?? 0, retired);
                pendingZoneLobbies.RemoveAll(p => ZoneContext(p.Input) == context && p.Time <= retiredZonePowerStart);
            }
        }
    }
    private void ClearZoneLobbyAccounts(bool clearPending)
    {
        foreach (var pair in zoneLobbyAccounts)
            if (lastPlayerStates.TryGetValue(pair.Key, out var state) && state.Account == pair.Value)
                lastPlayerStates[pair.Key] = state with { Account = entities.Values.FirstOrDefault(e => e.Account != null
                    && e.PlayerId == pair.Key && e.Tag("BACON_DUMMY_PLAYER") != "1")?.Account };
        zoneLobbyAccounts.Clear(); appliedZoneLobby = null; zoneLobbySignature = null; zoneLobbyRevalidate = false;
        if (clearPending) { pendingZoneLobbies.Clear(); conflictingZoneScopes.Clear(); }
    }
    private AccountKey? ZoneLobbyAccount(int playerId) => zoneLobbyAccounts.GetValueOrDefault(playerId);
    private bool MatchesZoneGame(ZoneLobbyPacket packet) => zonePowerSourceId != null
        && packet.Input.SourceSessionId == zonePowerSessionId && packet.Time == zonePowerStart
        && packet.Input.LogDate == zonePowerDate && packet.Input.Historical == zonePowerHistorical
        && packet.GameEntity == gameId;

    private void TryApplyZoneLobbyAccounts()
    {
        if (!active || sessionId == null || zoneLobbyBlocked || zoneConflictOverflow || zonePowerSourceId == null
            || spectating == true || sessionWasSpectated || Get(gameId).Tag("BACON_BARTENDER_CARD_ID") == null) return;
        // Ordinary Power traffic must not rescan every entity after a roster
        // was anchored. A new Player declaration or explicit identity update
        // invalidates this fast path and rechecks the independent accounts.
        if (zoneLobbySignature != null && !zoneLobbyRevalidate) return;
        if (conflictingZoneScopes.Contains(new(new(zonePowerSessionId!, zonePowerDate, zonePowerHistorical), zonePowerStart!.Value, gameId)))
        { RejectZoneLobbyConflict(); return; }
        // Accepted evidence outlives the bounded pre-read queue. Future games
        // must not evict the packet needed to revoke this game's accounts.
        var packet = appliedZoneLobby ?? pendingZoneLobbies.SingleOrDefault(MatchesZoneGame);
        if (packet == null) return;
        // Only real Power player declarations are independent account anchors.
        // Previously enriched roster rows, names and hero cards are not anchors.
        var declared = entities.Values.Where(e => e.Account is { Hi: not "0", Lo: not "0" }
            && e.PlayerId is > 0 && e.Tag("BACON_DUMMY_PLAYER") != "1").ToArray();
        if (declared.Length == 0)
        {
            if (zoneLobbySignature != null) RejectZoneLobbyConflict();
            return;
        }
        if (declared.Any(e => !packet.Accounts.TryGetValue(e.PlayerId!.Value, out var account) || account != e.Account)
            || lobbySessionId == sessionId && lobbyPlayers.Any(p => p.PlayerId is int id && p.Account != null
                && packet.Accounts.TryGetValue(id, out var account) && account != p.Account))
        { RejectZoneLobbyConflict(); return; }
        zoneLobbyRevalidate = false;
        if (zoneLobbySignature == packet.Signature) return;
        foreach (var pair in packet.Accounts) zoneLobbyAccounts.Add(pair.Key, pair.Value);
        appliedZoneLobby = packet; zoneLobbySignature = packet.Signature;
        PublishZoneLobbySnapshot(packet.Input, "zone_lobby_accounts");
    }
    private void RejectZoneLobbyConflict()
    {
        var hadAccounts = zoneLobbyAccounts.Count > 0;
        ClearZoneLobbyAccounts(clearPending: false); zoneLobbyBlocked = true;
        Diagnose("zone_lobby_account_conflict");
        if (hadAccounts) PublishZoneLobbySnapshot(input, "zone_lobby_accounts_rejected");
    }
    private void PublishZoneLobbySnapshot(LogInput source, string reason)
    {
        // Metadata cannot consume an unfinished entity definition or alter the
        // authoritative Power clock, ordinal, build, combat or current entity.
        var previousInput = input; var previousTime = logTime; var previousOrdinal = ordinal;
        input = source; logTime = Time.Match(source.Text).Groups[1].Value; ordinal = 0;
        try { Emit("player_snapshot", new PlayerStateFrame(reason, HistoryPlayers(), Perspective(), "observed_partial")); }
        finally { input = previousInput; logTime = previousTime; ordinal = previousOrdinal; }
    }

    private static bool TryParseZoneLobby(LogInput source, out ZoneLobbyPacket packet)
    {
        packet = null!;
        var text = source.Text;
        if (text.Length > 65536 || ZoneTime(text) is not long time
            || !Regex.IsMatch(text, @"^[A-Z]\s+\d{2}:\d{2}:\d{2}\.\d+ ZoneMgr\.AddServerZoneChanges\(\) - AddChange\(\) ")
            || !Regex.IsMatch(text, @"\] complete=False\] entity=GameEntity srcZoneTag=\w+ srcPos=\S* dstZoneTag=\w+ dstPos=\S*\s*$")
            || !BalancedZoneBrackets(text)) return false;
        const string prefix = "powerTask=[power=[";
        var start = text.IndexOf(prefix, StringComparison.Ordinal);
        if (start < 0 || text.IndexOf(prefix, start + prefix.Length, StringComparison.Ordinal) >= 0) return false;
        var open = start + prefix.Length - 1;
        var end = ZoneBracketEnd(text, open);
        if (end < 0) return false;
        var power = text[(open + 1)..end];
        var game = Regex.Match(power, @"^game=id=([1-9]\d*) cardId=\S* tags=\d+ ");
        if (!game.Success || !int.TryParse(game.Groups[1].Value, out var entity) || entity <= 0) return false;
        // Validate all root fields, not merely a recognizable prefix. The
        // proven build prints only the game header, controllers and roster.
        var cursor = game.Length;
        foreach (var key in new[] { "players", "playerInfos" })
            while (cursor < power.Length && power.AsSpan(cursor).StartsWith(key + "[", StringComparison.Ordinal))
            {
                var opening = power.IndexOf("=[", cursor, StringComparison.Ordinal);
                if (opening < 0 || (cursor = ZoneBracketEnd(power, opening + 1)) < 0) return false;
                cursor++;
                while (cursor < power.Length && power[cursor] == ' ') cursor++;
            }
        if (cursor != power.Length) return false;
        if (!ReadZoneEntries(power, "playerInfos", out var infos) || infos.Count != 8
            || !ReadZoneEntries(power, "players", out var controllers) || controllers.Count != 2) return false;
        var accounts = new Dictionary<int, AccountKey>();
        var bnetAccounts = new Dictionary<int, AccountKey>();
        foreach (var entry in infos)
        {
            var match = Regex.Match(entry, @"^ID=([1-9]\d*) AccountId=\[hi=(\d+) lo=(\d+)\] GameAccountId=\[hi=(\d+) lo=(\d+)\]$");
            if (!match.Success || !int.TryParse(match.Groups[1].Value, out var id) || id is < 1 or > 100
                || !ZoneAccount(match.Groups[2].Value, match.Groups[3].Value, out var bnet)
                || !ZoneAccount(match.Groups[4].Value, match.Groups[5].Value, out var account)
                || !accounts.TryAdd(id, account) || accounts.Values.Count(a => a == account) != 1
                || bnetAccounts.ContainsValue(bnet)) return false;
            bnetAccounts.Add(id, bnet);
        }
        var anchored = 0;
        foreach (var entry in controllers)
        {
            if (Regex.IsMatch(entry, @"^ID=[1-9]\d* AccountId= GameAccountId=\[hi=0 lo=0\] Player=id=[1-9]\d* cardId=\S* tags=\d+ CardBackID=\d+$")) continue;
            var match = Regex.Match(entry, @"^ID=([1-9]\d*) AccountId=\[hi=(\d+) lo=(\d+)\] GameAccountId=\[hi=(\d+) lo=(\d+)\] Player=id=[1-9]\d* cardId=\S* tags=\d+ CardBackID=\d+$");
            if (!match.Success || !int.TryParse(match.Groups[1].Value, out var id)
                || !ZoneAccount(match.Groups[2].Value, match.Groups[3].Value, out var bnet)
                || !ZoneAccount(match.Groups[4].Value, match.Groups[5].Value, out var account)
                || accounts.GetValueOrDefault(id) != account || bnetAccounts.GetValueOrDefault(id) != bnet) return false;
            anchored++;
        }
        if (anchored != 1) return false;
        var signature = string.Join(";", accounts.OrderBy(p => p.Key).Select(p => $"{p.Key}:{p.Value.Hi}:{p.Value.Lo}"));
        packet = new(source, time, entity, accounts, signature);
        return true;
    }
    private static bool ZoneAccount(string hi, string lo, out AccountKey account)
    {
        account = null!;
        if (!ulong.TryParse(hi, NumberStyles.None, CultureInfo.InvariantCulture, out var high) || high == 0
            || !ulong.TryParse(lo, NumberStyles.None, CultureInfo.InvariantCulture, out var low) || low == 0
            || hi != high.ToString(CultureInfo.InvariantCulture) || lo != low.ToString(CultureInfo.InvariantCulture)) return false;
        account = new(hi, lo); return true;
    }
    private static bool ReadZoneEntries(string text, string key, out List<string> entries)
    {
        entries = [];
        var matches = Regex.Matches(text, @"(?:^| )" + key + @"\[(\d+)\]=\[");
        var indexes = new HashSet<int>();
        foreach (Match match in matches)
        {
            if (!int.TryParse(match.Groups[1].Value, out var index) || index is < 0 or > 31 || !indexes.Add(index)) return false;
            var open = match.Index + match.Length - 1;
            var end = ZoneBracketEnd(text, open);
            if (end < 0) return false;
            entries.Add(text[(open + 1)..end]);
        }
        // Reject malformed extra occurrences rather than silently parsing a
        // valid prefix of an incomplete or future packet format.
        return indexes.Order().SequenceEqual(Enumerable.Range(0, entries.Count))
            && Regex.Matches(text, @"\b" + key + @"\[").Count == entries.Count;
    }
    private static bool BalancedZoneBrackets(string text)
    {
        var depth = 0;
        foreach (var c in text)
        { if (c == '[') depth++; else if (c == ']' && --depth < 0) return false; }
        return depth == 0;
    }
    private static int ZoneBracketEnd(string text, int start)
    {
        var depth = 0;
        for (var i = start; i < text.Length; i++)
        { if (text[i] == '[') depth++; else if (text[i] == ']' && --depth == 0) return i; }
        return -1;
    }
}
