using System.Globalization;
using System.Text.Json;
using Zoo.Collector.Core;

namespace Zoo.Agent;

public sealed partial class SpoolStore
{
    private static readonly HashSet<string> CoalescingBarriers = ["game_started", "game_ended", "coverage_gap",
        "perspective_changed", "identity_observed", "session_interrupted", "spectator_ended", "round_changed", "combat_started"];

    private void InitializeSemanticCoalescing()
    {
        bool HasColumn(string name)
        {
            using var c = Command("SELECT COUNT(*) FROM pragma_table_info('observations') WHERE name=$n", ("$n", name));
            return Convert.ToInt32(c.ExecuteScalar(), CultureInfo.InvariantCulture) != 0;
        }
        // An old row may already have reached the server before a lost ACK.
        // Only newly committed rows explicitly opt in as never dispatched.
        if (!HasColumn("dispatched")) Execute("ALTER TABLE observations ADD COLUMN dispatched INTEGER NOT NULL DEFAULT 1;");
        if (!HasColumn("coalesce_key")) Execute("ALTER TABLE observations ADD COLUMN coalesce_key TEXT;");
        Execute("CREATE INDEX IF NOT EXISTS observations_coalesce ON observations(coalesce_key) WHERE dispatched=0;");
        Execute("CREATE TABLE IF NOT EXISTS semantic_snapshot_signatures(scope TEXT PRIMARY KEY,signature TEXT NOT NULL,epoch INTEGER NOT NULL);");
        SetDefault("semanticCoalesceEpoch", "0");
        SetDefault("semanticLiveStateEpoch", "0");
    }

    private string? SemanticCoalesceKey(CollectorEvent value, long epoch, long liveEpoch)
    {
        if (options.DiagnosticRaw || value.Kind is not ("recruitment_snapshot" or "recruitment_counters"
            or "shop_snapshot" or "board_snapshot" or "economy_snapshot" or "combat_trace" or "recruitment_trace" or "dark_gift_opportunity")
            || value.GameRound is not > 0
            || string.IsNullOrEmpty(value.SessionId) || string.IsNullOrEmpty(value.SourceId)) return null;
        var data = AgentJson.Element(value.Data);
        if (data.ValueKind != JsonValueKind.Object) return null;
        bool liveSnapshot = value.Kind is "recruitment_snapshot" or "shop_snapshot" or "dark_gift_opportunity";
        if (value.Kind is "recruitment_snapshot" or "shop_snapshot" && value.Phase != "recruit") return null;
        // Only generic visual changes are replaceable. Purchases, refreshes,
        // mint/coin and gift actions can still supply independent counters.
        if (value.Kind == "recruitment_trace" && (!data.TryGetProperty("action", out var action)
            || action.ValueKind != JsonValueKind.String || action.GetString() is not ("state_change" or "recruitment_effect" or "board_position_change" or "shop_position_change"))) return null;
        string playerField = value.Kind switch
        {
            "recruitment_snapshot" or "shop_snapshot" => "viewPlayerId",
            "board_snapshot" or "combat_trace" => "localPlayerId",
            _ => "playerId"
        };
        if (data.ValueKind != JsonValueKind.Object || !data.TryGetProperty(playerField, out var player)
            || player.ValueKind != JsonValueKind.Number || !player.TryGetInt32(out int id) || id < 1) return null;
        string? perspective = data.TryGetProperty("perspective", out var view) ? view.GetRawText() : null;
        string? observerAccount = data.TryGetProperty("observerAccountId", out var observer) ? observer.GetRawText() : null;
        string? playerAccount = data.TryGetProperty("playerAccountId", out var account) ? account.GetRawText() : null;
        string? opponent = data.TryGetProperty("opponentPlayerId", out var rival) ? rival.GetRawText() : null;
        string? entity = data.TryGetProperty("buttonEntityId", out var button) ? button.GetRawText()
            : data.TryGetProperty("entityId", out var resource) ? resource.GetRawText()
            : data.TryGetProperty("shopControllerId", out var shopController) ? shopController.GetRawText() : null;
        // Board snapshots remain per-round evidence for identity/pairing rules.
        // Cumulative round counters also keep their data round across a phase transition.
        int? round = liveSnapshot ? null : value.Kind == "recruitment_counters"
            && data.TryGetProperty("round", out var counterRound) && counterRound.TryGetInt32(out int number) && number > 0 ? number : value.GameRound;
        bool stableScope = liveSnapshot || value.Kind == "recruitment_counters";
        return JsonSerializer.Serialize(new object?[] { CaptureId, stableScope ? liveEpoch : epoch, value.SessionId, round,
            stableScope ? null : value.Phase, value.SourceId, value.Kind, id, perspective, observerAccount, playerAccount,
            value.Historical, opponent, entity });
    }

    private void MigrateSemanticCoalescing()
    {
        if (options.DiagnosticRaw || GetSetting("semanticCoalescingVersion") == "2") return;
        long epoch = long.Parse(GetSetting("semanticCoalesceEpoch")!, CultureInfo.InvariantCulture);
        long liveEpoch = long.Parse(GetSetting("semanticLiveStateEpoch")!, CultureInfo.InvariantCulture);
        var rows = new List<(long Id, string? Key)>();
        long migrationBytes = 32768;
        var latest = new Dictionary<string, long>(StringComparer.Ordinal);
        var jsonOptions = new JsonSerializerOptions(AgentJson.Options)
            { NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString };
        using (var query = Command("SELECT id,metadata,dispatched FROM observations WHERE json_extract(metadata,'$.kind')='game_event' ORDER BY seq"))
        using (var reader = query.ExecuteReader())
        {
            while (reader.Read())
            {
                string metadata = reader.GetString(1);
                using var json = JsonDocument.Parse(metadata);
                var value = json.RootElement.GetProperty("payload").GetProperty("event").Deserialize<CollectorEvent>(jsonOptions)!;
                if (CoalescingBarriers.Contains(value.Kind)) epoch++;
                if (CoalescingBarriers.Contains(value.Kind) && value.Kind is not ("round_changed" or "combat_started")) liveEpoch++;
                // A possibly sent legacy row stays immutable, including its key.
                if (reader.GetInt32(2) != 0) continue;
                var key = SemanticCoalesceKey(value, epoch, liveEpoch);
                long id = reader.GetInt64(0); rows.Add((id, key));
                migrationBytes += EncodingSize(metadata) + EncodingSize(key ?? "") + 4096;
                if (key is not null) latest[key] = id;
            }
        }
        // An already-full spool must still open and drain its immutable queue.
        // Retry this optional migration on the next restart with free space.
        try { Reserve(migrationBytes, true); }
        catch (SpoolCapacityException) { return; }
        using var tx = db.BeginTransaction();
        foreach (var (id, key) in rows)
        {
            using var command = key is not null && latest[key] != id
                ? Command("DELETE FROM observations WHERE id=$i AND dispatched=0", ("$i", id))
                : Command("UPDATE observations SET coalesce_key=$k WHERE id=$i AND dispatched=0", ("$k", (object?)key ?? DBNull.Value), ("$i", id));
            command.Transaction = tx; command.ExecuteNonQuery();
        }
        Set("semanticCoalesceEpoch", Number(epoch), tx); Set("semanticLiveStateEpoch", Number(liveEpoch), tx);
        Set("semanticCoalescingVersion", "2", tx);
        using (var clear = Command("DELETE FROM semantic_snapshot_signatures")) { clear.Transaction = tx; clear.ExecuteNonQuery(); }
        tx.Commit();
    }
}
