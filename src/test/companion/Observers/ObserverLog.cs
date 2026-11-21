using System.Globalization;
using System.Text;
using System.Text.Json;
using Zoo.Collector.Core;
using Zoo.Collector.Transport;

namespace Zoo.Companion.Tests.Observers;

/// <summary>把一份合成 Power 日志逐行喂给采集引擎，收下它产生的全部事件。
/// 日志在 Observers/Logs/，只含手写的几行，不依赖真实炉石与 data/raw。</summary>
public sealed class ObserverLog : IEventSink
{
    public static readonly DateTimeOffset ObservedAt = DateTimeOffset.Parse("2000-01-01T00:00:00Z", CultureInfo.InvariantCulture);
    private readonly List<CollectorEvent> events = [];
    private readonly string[] lines;
    private readonly string sourceId;
    private readonly bool historical;
    private int next;
    private long offset;

    public CollectorEngine Engine { get; }
    public IReadOnlyList<CollectorEvent> Events => events;

    public ObserverLog(string name, bool historical = true)
    {
        lines = File.ReadAllLines(Path.Combine(RepositoryRoot, "src", "test", "companion", "Observers", "Logs", name + ".power.txt"));
        sourceId = "fixture:" + name;
        this.historical = historical;
        Engine = new CollectorEngine(this);
    }

    public void Write(CollectorEvent value) => events.Add(value);

    /// <summary>喂到第一行含 marker 的日志为止（含这一行）。</summary>
    public ObserverLog FeedThrough(string marker)
    {
        while (next < lines.Length)
        {
            var line = lines[next++];
            Feed(line);
            if (line.Contains(marker, StringComparison.Ordinal)) return this;
        }
        throw new InvalidOperationException("marker not found: " + marker);
    }

    public ObserverLog FeedToEnd(bool finish = true)
    {
        while (next < lines.Length) Feed(lines[next++]);
        if (finish) Engine.FinishInput();
        return this;
    }

    private void Feed(string line)
    {
        Engine.Feed(new LogInput(line, sourceId, offset, ObservedAt, historical));
        offset += Encoding.UTF8.GetByteCount(line) + 1;
    }

    public IReadOnlyList<CollectorEvent> OfKind(string kind) => events.Where(e => e.Kind == kind).ToArray();

    /// <summary>引擎事件经投影、按协议表留下的字段，就是上传的 payload。</summary>
    public static JsonElement ProtocolPayload(CollectorEvent value)
    {
        var data = JsonSerializer.SerializeToElement(SemanticEventProjection.Compact(value).Data, CollectorJson.Options);
        var fields = ProtocolEvents.Fields[value.Kind];
        var kept = data.EnumerateObject().Where(p => fields.Contains(p.Name))
            .ToDictionary(p => p.Name, p => p.Value.Clone());
        return JsonSerializer.SerializeToElement(kept);
    }

    /// <summary>与 src/test/contracts/protocol/valid/&lt;kind&gt;.json 比对：上传的每个字段样本里都有，非空时 JSON 类型相同。</summary>
    public static void AssertMatchesSample(CollectorEvent value)
    {
        Assert.True(ProtocolEvents.Fields.ContainsKey(value.Kind), value.Kind + " is not a protocol event");
        using var sample = JsonDocument.Parse(File.ReadAllText(Path.Combine(RepositoryRoot, "src", "test", "contracts",
            "protocol", "valid", value.Kind + ".json")));
        Assert.Equal(value.Kind, sample.RootElement.GetProperty("kind").GetString());
        var expected = sample.RootElement.GetProperty("payload");
        var payload = ProtocolPayload(value);
        Assert.NotEmpty(payload.EnumerateObject());
        foreach (var field in payload.EnumerateObject())
        {
            Assert.True(expected.TryGetProperty(field.Name, out var example), $"{value.Kind}.{field.Name} is not in the sample");
            if (field.Value.ValueKind == JsonValueKind.Null || example.ValueKind == JsonValueKind.Null) continue;
            Assert.True(TypeOf(field.Value) == TypeOf(example),
                $"{value.Kind}.{field.Name}: {field.Value.ValueKind} differs from sample {example.ValueKind}");
        }
    }

    private static string TypeOf(JsonElement value) => value.ValueKind is JsonValueKind.True or JsonValueKind.False
        ? "boolean" : value.ValueKind.ToString();

    /// <summary>每个事件的完整序列化，用于逐字节比较重构前后的输出。</summary>
    public string Serialize()
    {
        var builder = new StringBuilder();
        foreach (var value in events)
        {
            // Restored names are stamped with the wall clock; everything else is fixed by the log.
            var stable = value.SourceId == "recorded_session_names"
                ? value with { EventId = "", ObservedAt = ObservedAt, Offset = 0 } : value;
            builder.Append(CollectorJson.Serialize(stable)).Append('\n');
        }
        return builder.ToString();
    }

    public static string RepositoryRoot { get; } = FindRoot();
    private static string FindRoot()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory != null; directory = directory.Parent)
            if (Directory.Exists(Path.Combine(directory.FullName, "src", "test", "contracts", "protocol"))) return directory.FullName;
        throw new DirectoryNotFoundException("repository root not found above " + AppContext.BaseDirectory);
    }
}
