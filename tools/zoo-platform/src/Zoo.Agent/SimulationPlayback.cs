using System.Diagnostics;
using System.Globalization;
using System.Text;

namespace Zoo.Agent;

// A read window over the original file. No second raw log or unbounded replay
// journal is created. Only complete lines become visible to the real collector.
public sealed class SimulationPlayback : IDisposable
{
    private readonly SimulationLineReader reader;
    private readonly Func<double> clock;
    private double anchor, accumulated;
    private double? origin, previousTime;
    private double dayOffset, due;
    private byte[]? pending;
    private long pendingEnd;
    public string Path { get; }
    public long TotalBytes { get; }
    public long ReadLimit { get; private set; }
    public double Speed { get; private set; }
    public bool Paused { get; private set; }
    public bool InputEnded { get; private set; }
    public bool PartialTail => reader.PartialTail;
    public double? DurationSeconds { get; private set; }
    public double ElapsedSeconds => InputEnded ? DurationSeconds ?? 0 : Math.Min(Position, pending is null ? Position : Math.Max(due, 0));
    private double Position => accumulated + (Paused ? 0 : Math.Max(0, clock() - anchor) * Speed);

    public SimulationPlayback(string path, double speed = 1, Func<double>? clock = null)
    {
        Path = Validate(path); ValidateSpeed(speed); Speed = speed;
        this.clock = clock ?? (() => (double)Stopwatch.GetTimestamp() / Stopwatch.Frequency);
        reader = new(Path); TotalBytes = reader.Length; anchor = this.clock();
    }
    public static string Validate(string path)
    {
        if (string.IsNullOrWhiteSpace(path)) throw new ArgumentException("请选择本机的 Power 日志文件。");
        string full = System.IO.Path.GetFullPath(path);
        if (!System.IO.Path.GetExtension(full).Equals(".log", StringComparison.OrdinalIgnoreCase)) throw new ArgumentException("日志模拟仅接受 .log 文件。");
        using var file = new FileStream(full, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        if (file.Length == 0 || file.Length > 2L * 1024 * 1024 * 1024) throw new ArgumentException("请选择非空且不超过 2 GiB 的日志文件。");
        byte[] prefix = new byte[(int)Math.Min(file.Length, 65536)]; file.ReadExactly(prefix);
        string text = Encoding.UTF8.GetString(prefix);
        if (text.IndexOf('\0') >= 0 || !text.Contains("GameState.DebugPrintPower()", StringComparison.Ordinal))
            throw new ArgumentException("未识别为炉石 Power 日志，请选择 Power.log、Power_old.log 或保存的对局日志。");
        return full;
    }
    public static void ValidateSpeed(double speed)
    {
        if (speed is not (.25 or .5 or 1 or 2 or 4 or 8 or 16 or 32 or 64)) throw new ArgumentException("模拟倍速应为 0.25、0.5、1、2、4、8、16、32 或 64。");
    }
    public void Pause() { if (Paused) return; accumulated = Position; Paused = true; }
    public void Resume() { if (!Paused || InputEnded) return; anchor = clock(); Paused = false; }
    public void SetSpeed(double speed)
    {
        ValidateSpeed(speed); accumulated = Position; anchor = clock(); Speed = speed;
    }
    public void Advance(int maxBytes = 1024 * 1024)
    {
        if (Paused || InputEnded) return;
        if (reader.CurrentLength < TotalBytes) throw new IOException("模拟日志被截断，已停止读取；已发送的事件保留。");
        double position = Position; long beginning = ReadLimit;
        while (ReadLimit - beginning < maxBytes)
        {
            if (pending is null)
            {
                pending = reader.ReadLine();
                if (pending is null) { InputEnded = true; DurationSeconds = due; return; }
                pendingEnd = reader.Position;
                if (TryTime(pending, out double time))
                {
                    // Power/PowerTask lines can be slightly out of order. Only
                    // a >12h backwards jump is a midnight transition.
                    if (previousTime is double previous && time + dayOffset < previous - 12 * 3600) dayOffset += 24 * 3600;
                    time += dayOffset; origin ??= time;
                    previousTime = Math.Max(previousTime ?? time, time);
                    due = Math.Max(due, time - origin.Value);
                }
            }
            if (due > position) return;
            ReadLimit = pendingEnd; pending = null;
        }
    }
    private static bool TryTime(byte[] line, out double seconds)
    {
        seconds = 0;
        if (line.Length < 12 || line[1] != ' ') return false;
        int end = Array.IndexOf(line, (byte)' ', 2, Math.Min(line.Length - 2, 26));
        if (end < 0) return false;
        if (!TimeSpan.TryParse(Encoding.ASCII.GetString(line, 2, end - 2), CultureInfo.InvariantCulture, out var time)
            || time < TimeSpan.Zero || time >= TimeSpan.FromDays(1)) return false;
        seconds = time.TotalSeconds; return true;
    }
    public void Dispose() => reader.Dispose();

    private sealed class SimulationLineReader : IDisposable
    {
        private readonly FileStream file;
        private readonly byte[] buffer = new byte[65536];
        private readonly MemoryStream line = new();
        private int index, count;
        public long Length { get; }
        public long Position { get; private set; }
        public long CurrentLength => file.Length;
        public bool PartialTail { get; private set; }
        public SimulationLineReader(string path)
        {
            file = new(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 65536, FileOptions.SequentialScan);
            Length = file.Length;
        }
        public byte[]? ReadLine()
        {
            line.SetLength(0);
            while (true)
            {
                if (index == count)
                {
                    long remaining = Length - file.Position;
                    count = remaining <= 0 ? 0 : file.Read(buffer, 0, (int)Math.Min(buffer.Length, remaining)); index = 0;
                    if (count == 0) { PartialTail = line.Length > 0; return null; }
                }
                int newline = Array.IndexOf(buffer, (byte)10, index, count - index);
                int size = newline < 0 ? count - index : newline - index + 1;
                if (line.Length + size > 1024 * 1024) throw new InvalidDataException("日志单行超过 1 MiB，已停止模拟。");
                line.Write(buffer, index, size); index += size; Position += size;
                if (newline >= 0) return line.ToArray();
            }
        }
        public void Dispose() { line.Dispose(); file.Dispose(); }
    }
}
