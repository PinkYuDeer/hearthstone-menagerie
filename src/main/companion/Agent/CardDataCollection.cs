using Zoo.Collector.Core;
using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;

namespace Zoo.Agent;

public sealed partial class LocalSemanticCollector
{
    private sealed class CardDataObservationState
    {
        public readonly Dictionary<string, string> SourceBuilds = new(StringComparer.Ordinal);
        public string? Build;
    }
    // Bootstrap temporarily swaps engines. Keep each engine's actual observed
    // headers with it, including when an aborted bootstrap restores the old one.
    private readonly ConditionalWeakTable<CollectorEngine, CardDataObservationState> cardDataObservations = new();
    private CardDataObservationState CardDataObservations => cardDataObservations.GetValue(engine, _ => new());
    private Dictionary<string, string> cardDataSourceBuilds => CardDataObservations.SourceBuilds;
    public string? ObservedGameBuild { get => CardDataObservations.Build; private set => CardDataObservations.Build = value; }
    public bool CardDataBoundariesEnabled { get; set; }
    private static bool IsCardDataBuildHeader(string text) => Regex.IsMatch(text,
        @"(?:^|\s)GameState\.DebugPrintGame\(\)\s*-\s*BuildNumber=[1-9]\d*\s*$");
    // Return once after a changed build header, at its exact consumed newline.
    // The host can fetch without its control gate; failed downloads never pin input.
    private bool FeedWithCardData(LogInput input)
    {
        string? sourceBuild = cardDataSourceBuilds.GetValueOrDefault(input.SourceId);
        using var scope = CardDataCatalogs.UseBuild(sourceBuild);
        engine.Feed(input);
        if (sink.Events.Any(e => e.Kind == "game_started")) ObservedGameBuild = sourceBuild;
        var observed = sink.Events.Select(e => e.Data).OfType<GameBuildObservation>().LastOrDefault();
        if (observed is null) return false;
        bool changed = sourceBuild != observed.Build;
        cardDataSourceBuilds[input.SourceId] = ObservedGameBuild = observed.Build;
        if (cardDataSourceBuilds.Count > 32) cardDataSourceBuilds.Remove(cardDataSourceBuilds.Keys.First(k => k != input.SourceId));
        return CardDataBoundariesEnabled && changed;
    }
    private CollectorStatus CardDataCollectorStatus()
    { using var scope = CardDataCatalogs.UseBuild(ObservedGameBuild); return engine.GetStatus(); }
}

public sealed partial class AgentHost
{
    private readonly ICardDataClient cardDataClient;
    private CardDataStatus cardDataStatus = new();
    private readonly Dictionary<string, DateTimeOffset> nextCardDataCheck = new(StringComparer.Ordinal);
    private async Task RefreshCardDataAsync(CancellationToken ct)
    {
        LocalSemanticCollector? reader; string? build; string origin; CancellationToken readToken;
        await gate.WaitAsync(ct);
        try
        {
            reader = collector as LocalSemanticCollector; build = reader?.ObservedGameBuild; origin = serverUrl; readToken = captureReads.Token;
            if (reader is null) return;
            reader.CardDataBoundariesEnabled = cardDataClient.EnabledFor(origin);
            if (build is null || !reader.CardDataBoundariesEnabled) return;
            string key = origin + ":" + build;
            if (nextCardDataCheck.GetValueOrDefault(key) > DateTimeOffset.UtcNow) return;
            nextCardDataCheck[key] = DateTimeOffset.UtcNow.AddMinutes(5);
            if (nextCardDataCheck.Count > 128) nextCardDataCheck.Remove(nextCardDataCheck.Keys.First(k => k != key));
            cardDataStatus = new("checking", build, null, "正在验证对应游戏版本的卡牌数据。");
        }
        finally { gate.Release(); }
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, readToken);
        CardDataResult result;
        try { result = await cardDataClient.EnsureAsync(origin, build!, linked.Token); }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return; }
        await gate.WaitAsync(ct);
        try
        {
            if (!ReferenceEquals(collector, reader) || serverUrl != origin || reader.ObservedGameBuild != build || readToken.IsCancellationRequested) return;
            try { if (result.Bundle is not null) CardDataCatalogs.Install(result.Bundle); cardDataStatus = result.Status; }
            catch (InvalidDataException) { cardDataStatus = new("unmatched", build, null, "卡牌数据版本校验未通过，继续保留已验证目录与日志采集。"); }
        }
        finally { gate.Release(); }
    }
    private CardDataStatus CardDataSnapshot(LocalSemanticCollector? reader)
    {
        string? build = reader?.ObservedGameBuild;
        if (build is null) return new();
        if (cardDataStatus.Build == build) return cardDataStatus;
        return new("embedded", build, null, "使用内嵌目录；未验证服务器下发的同版本卡牌数据。");
    }
}
