using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Zoo.Collector.Core;

// Keep file I/O, UTF-8 decoding and JSON serialization outside the measured parser loop.
// The separately written complete event stream is deterministic and byte-comparable.
internal static class ParserBenchmark
{
    internal static int Run(string path, string output, int iterations, string? compare, string? logDate)
    {
        if (iterations is < 1 or > 100) throw new ArgumentException("--iterations must be between 1 and 100");
        var bytes = File.ReadAllBytes(path);
        var sourceSha256 = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        var sourceId = "benchmark:sha256:" + sourceSha256;
        var observedAt = DateTimeOffset.Parse("2000-01-01T00:00:00Z", CultureInfo.InvariantCulture);
        var lines = ReadLines(bytes, sourceId, observedAt, logDate);
        Directory.CreateDirectory(output);
        var eventsPath = Path.Combine(output, "events.jsonl");
        long eventCount;
        using (var sink = new BenchmarkJsonSink(eventsPath))
        {
            Parse(lines, sink);
            eventCount = sink.Count;
        }
        var goldenSha256 = HashFile(eventsPath);
        long? firstDifferentByte = compare == null ? null : FirstDifference(eventsPath, Path.GetFullPath(compare));
        // Warm once after catalogs/serialization/JIT have initialized, then measure fresh engines.
        Parse(lines, new CountingSink());
        var samples = new List<object>();
        for (var iteration = 0; iteration < iterations; iteration++)
        {
            GC.Collect(); GC.WaitForPendingFinalizers(); GC.Collect();
            var sink = new CountingSink();
            var allocated = GC.GetTotalAllocatedBytes(true);
            using var process = Process.GetCurrentProcess();
            var cpu = process.TotalProcessorTime;
            var timer = Stopwatch.StartNew();
            Parse(lines, sink);
            timer.Stop();
            var cpuMilliseconds = (process.TotalProcessorTime - cpu).TotalMilliseconds;
            var allocatedBytes = GC.GetTotalAllocatedBytes(true) - allocated;
            if (sink.Count != eventCount) throw new InvalidOperationException("Measured event count changed");
            samples.Add(new { iteration = iteration + 1, elapsedMilliseconds = timer.Elapsed.TotalMilliseconds,
                cpuMilliseconds, allocatedBytes, linesPerSecond = lines.Length / timer.Elapsed.TotalSeconds, events = sink.Count });
        }
        var result = new { schemaVersion = 1, sourceSha256, sourceBytes = bytes.LongLength, lines = lines.Length,
            eventCount, eventBytes = new FileInfo(eventsPath).Length, eventSha256 = goldenSha256,
            deterministicObservedAt = observedAt, sourceId, logDate, framework = System.Runtime.InteropServices.RuntimeInformation.FrameworkDescription,
            measurement = "one warmup; fresh engine; predecoded exact-byte-offset input; counting sink; process CPU; total managed allocation; GC before each sample",
            comparedWith = compare, byteIdentical = compare == null ? (bool?)null : firstDifferentByte == null,
            firstDifferentByte, samples };
        File.WriteAllText(Path.Combine(output, "benchmark.json"), CollectorJson.Serialize(result), new UTF8Encoding(false));
        Console.WriteLine(CollectorJson.Serialize(result));
        return firstDifferentByte == null ? 0 : 2;
    }

    private static LogInput[] ReadLines(byte[] bytes, string sourceId, DateTimeOffset observedAt, string? logDate)
    {
        var lines = new List<LogInput>();
        var start = 0;
        void Add(int end)
        {
            var length = end - start;
            if (length > 0 && bytes[end - 1] == 13) length--;
            var text = Encoding.UTF8.GetString(bytes, start, length);
            if (start == 0) text = text.TrimStart('\uFEFF');
            lines.Add(new(text, sourceId, start, observedAt, true, logDate));
        }
        for (var index = 0; index < bytes.Length; index++)
            if (bytes[index] == 10) { Add(index); start = index + 1; }
        if (start < bytes.Length) Add(bytes.Length);
        return lines.ToArray();
    }
    private static void Parse(LogInput[] lines, IEventSink sink)
    {
        var engine = new CollectorEngine(sink);
        foreach (var line in lines) engine.Feed(line);
        engine.FinishInput();
    }
    private static string HashFile(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
    }
    private static long? FirstDifference(string actual, string expected)
    {
        using var left = File.OpenRead(actual); using var right = File.OpenRead(expected);
        var a = new byte[65536]; var b = new byte[65536]; long offset = 0;
        while (true)
        {
            var x = left.Read(a); var y = right.Read(b);
            for (var i = 0; i < Math.Min(x, y); i++) if (a[i] != b[i]) return offset + i;
            if (x != y) return offset + Math.Min(x, y);
            if (x == 0) return null;
            offset += x;
        }
    }
    private sealed class CountingSink : IEventSink
    {
        public long Count;
        public void Write(CollectorEvent value) => Count++;
    }
    private sealed class BenchmarkJsonSink(string path) : IEventSink, IDisposable
    {
        private readonly StreamWriter writer = new(path, false, new UTF8Encoding(false), 65536) { NewLine = "\n" };
        public long Count;
        public void Write(CollectorEvent value) { writer.WriteLine(CollectorJson.Serialize(value)); Count++; }
        public void Dispose() => writer.Dispose();
    }
}
