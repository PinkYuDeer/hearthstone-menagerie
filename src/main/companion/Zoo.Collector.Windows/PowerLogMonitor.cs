using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Win32.SafeHandles;
using Zoo.Collector.Core;

namespace Zoo.Collector.Windows;

// Platform-specific file discovery stays here. The parser only receives portable LogInput records.
internal sealed class PowerLogMonitor : IDisposable
{
    private sealed class Cursor(string path, string fileIdentity, string sourceId, long historicalEnd, long historicalStart = 0)
    {
        public string Path { get; } = path;
        public string FileIdentity { get; } = fileIdentity;
        public string SourceId { get; } = sourceId;
        public long HistoricalEnd { get; } = historicalEnd;
        public long HistoricalStart { get; } = historicalStart;
        public long Offset { get; set; } = historicalStart;
        public long PendingStart { get; set; } = historicalStart;
        public MemoryStream Pending { get; } = new();
    }

    private readonly Dictionary<string, Cursor> _cursors = new(StringComparer.OrdinalIgnoreCase);
    private readonly HashSet<string> _missingSources = new(StringComparer.OrdinalIgnoreCase);
    private readonly string _directory;
    private readonly string _checkpointPath;
    private readonly Action<LogInput> _onLine;
    private readonly Action<string, string, string> _onSourceChange;
    private readonly Action<string> _diagnostic;
    private readonly bool _latestOnly;
    private string? _lastSource;
    private int _generation;
    private string? _lastScanDiagnostic;
    public string? CurrentPath { get; private set; }
    public int SourceCount => _cursors.Count;
    public long RemainingHistoricalBytes { get; private set; }

    public PowerLogMonitor(string directory, string outputDirectory, Action<LogInput> onLine,
        Action<string, string, string> onSourceChange, Action<string> diagnostic, bool latestOnly = false)
    {
        _directory = directory; _onLine = onLine; _onSourceChange = onSourceChange; _diagnostic = diagnostic;
        _latestOnly = latestOnly;
        _checkpointPath = Path.Combine(outputDirectory, "file-checkpoints.json");
    }

    public void Poll(CancellationToken cancellationToken)
    {
        // Live UI follows the newest session; replay tools/tests may intentionally consume all sessions.
        var discoveredPaths = WindowsLogPlatform.FindPowerLogs(_directory, message =>
        {
            if (message == _lastScanDiagnostic) return;
            _lastScanDiagnostic = message;
            _diagnostic(message);
        });
        IReadOnlyList<string> paths = _latestOnly && discoveredPaths.Count > 1 ? [discoveredPaths[^1]] : discoveredPaths;
        var budget = 4 * 1024 * 1024;
        foreach (var path in paths)
        {
            _missingSources.Remove(path);
            cancellationToken.ThrowIfCancellationRequested();
            if (budget <= 0) break;
            try
            {
                using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 65536, FileOptions.SequentialScan);
                var identity = GetFileIdentity(stream, path);
                if (!_cursors.TryGetValue(path, out var cursor) || cursor.FileIdentity != identity || stream.Length < cursor.Offset)
                {
                    var reason = cursor is null ? "log_file_discovered" : cursor.FileIdentity != identity ? "log_file_replaced" : "log_file_truncated";
                    var previous = cursor?.SourceId ?? _lastSource;
                    var historicalEnd = stream.Length;
                    var historicalStart = _latestOnly ? FindLatestGameStart(stream, historicalEnd, cancellationToken) : 0;
                    cursor?.Pending.Dispose();
                    var source = SourceKey(path, identity, ++_generation);
                    cursor = new Cursor(path, identity, source, historicalEnd, historicalStart);
                    _cursors[path] = cursor;
                    if (previous is not null) _onSourceChange(previous, source, reason);
                    _lastSource = source;
                    CurrentPath = path;
                    _diagnostic($"发现日志：{path}（{reason}）");
                    if (historicalStart > 0) _diagnostic($"从进行中对局或新日志开始读取，已跳过 {historicalStart:N0} 字节的旧对局日志。");
                }
                stream.Seek(cursor.Offset, SeekOrigin.Begin);
                var buffer = new byte[65536];
                int read;
                while (budget > 0 && (read = stream.Read(buffer, 0, Math.Min(buffer.Length, budget))) > 0)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    var segmentStart = 0;
                    for (var i = 0; i < read; i++)
                    {
                        if (buffer[i] != (byte)'\n') continue;
                        cursor.Pending.Write(buffer, segmentStart, i - segmentStart);
                        var bytes = cursor.Pending.GetBuffer();
                        var length = checked((int)cursor.Pending.Length);
                        if (length > 0 && bytes[length - 1] == (byte)'\r') length--;
                        var line = Encoding.UTF8.GetString(bytes, 0, length).TrimStart('\uFEFF');
                        _onLine(new LogInput(line, cursor.SourceId, cursor.PendingStart, DateTimeOffset.UtcNow,
                            cursor.PendingStart < cursor.HistoricalEnd, File.GetCreationTime(path).ToString("yyyy-MM-dd")));
                        cursor.Pending.SetLength(0);
                        cursor.PendingStart = cursor.Offset + i + 1;
                        segmentStart = i + 1;
                    }
                    if (segmentStart < read) cursor.Pending.Write(buffer, segmentStart, read - segmentStart);
                    cursor.Offset += read;
                    budget -= read;
                    CurrentPath = path;
                }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                _diagnostic($"日志暂不可读：{path}（{ex.GetType().Name}）：{ex.Message}");
            }
        }
        foreach (var missing in _cursors.Keys.Where(p => !discoveredPaths.Contains(p, StringComparer.OrdinalIgnoreCase)).ToArray())
        {
            if (!_missingSources.Add(missing)) continue;
            _diagnostic($"来源已删除/移走：{missing}");
            var missingSource = _cursors[missing].SourceId;
            _onSourceChange(missingSource, missingSource, "log_file_missing");
            // Keep its cursor: an unchanged file returning at the same path continues without replay.
        }
        // Startup history may contain several games. Do not present intermediate
        // replay positions as the current match while the file is catching up.
        RemainingHistoricalBytes = paths.Sum(path => _cursors.TryGetValue(path, out var cursor)
            ? Math.Max(0, cursor.HistoricalEnd - cursor.Offset) : 1L);
        SaveCheckpoints();
    }

    // Locate the active CREATE_GAME by scanning backwards. Startup does not parse old
    // games, and the scan retains at most one 64 KiB block plus one bounded line.
    // A trailing partial marker is ignored until normal incremental reading completes it.
    internal static long FindLatestGameStart(FileStream stream, long historicalEnd, CancellationToken cancellationToken)
    {
        const int blockSize = 65536;
        var block = new byte[blockSize];
        var reversedLine = new byte[blockSize];
        var lineLength = 0;
        var oversized = false;
        var complete = false;
        var position = historicalEnd;
        var pendingStart = historicalEnd;
        var finished = false;
        var completedEntityIds = new HashSet<int>();
        while (position > 0)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var start = Math.Max(0, position - block.Length);
            var wanted = checked((int)(position - start));
            stream.Seek(start, SeekOrigin.Begin);
            var count = 0;
            while (count < wanted)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var read = stream.Read(block, count, wanted - count);
                if (read == 0) break;
                count += read;
            }
            // A concurrent truncation invalidates this snapshot; let normal polling
            // read the replacement from its beginning rather than fabricate an offset.
            if (count < wanted) return 0;
            for (var index = count - 1; index >= 0; index--)
            {
                if (block[index] == (byte)'\n')
                {
                    if (!complete) pendingStart = start + index + 1;
                    if (complete && !oversized && InspectLine(reversedLine, lineLength))
                        return finished ? pendingStart : start + index + 1;
                    complete = true;
                    lineLength = 0;
                    oversized = false;
                }
                else if (lineLength < reversedLine.Length) reversedLine[lineLength++] = block[index];
                else oversized = true;
            }
            position = start;
        }
        cancellationToken.ThrowIfCancellationRequested();
        // The first complete game marker may itself be the file's first line.
        if (complete && !oversized && InspectLine(reversedLine, lineLength) && finished) return pendingStart;
        return 0;

        bool InspectLine(byte[] reversed, int length)
        {
            if (length == 0) return false;
            // Most lines are entity definitions or attributes. Inspect only lines
            // containing one of the three relevant commands before decoding UTF8.
            var bytes = reversed.AsSpan(0, length);
            if (bytes.IndexOf("EMAG_ETAERC"u8) < 0 && bytes.IndexOf("EGNAHC_GAT"u8) < 0 && bytes.IndexOf("ytitnEemaG"u8) < 0) return false;
            Array.Reverse(reversed, 0, length);
            var text = Encoding.UTF8.GetString(reversed, 0, length).TrimStart('\uFEFF').TrimEnd();
            var separator = text.IndexOf(" - ", StringComparison.Ordinal);
            if (separator < 0) return false;
            var header = text.AsSpan(0, separator);
            if (!header.Contains("GameState.", StringComparison.Ordinal) || header.Contains("PowerTaskList.", StringComparison.Ordinal)) return false;
            var command = text.AsSpan(separator + 3).Trim();
            if (command.SequenceEqual("CREATE_GAME")) return true;
            const string entityPrefix = "GameEntity EntityID=";
            if (command.StartsWith(entityPrefix, StringComparison.Ordinal))
            {
                var id = command[entityPrefix.Length..];
                var end = id.IndexOf(' ');
                if (end >= 0) id = id[..end];
                if (int.TryParse(id, out var gameId) && completedEntityIds.Contains(gameId)) finished = true;
                return false;
            }
            const string tagPrefix = "TAG_CHANGE Entity=";
            const string stateSuffix = " tag=STATE value=";
            if (!command.StartsWith(tagPrefix, StringComparison.Ordinal)) return false;
            var tagStart = command.IndexOf(stateSuffix, StringComparison.Ordinal);
            if (tagStart < tagPrefix.Length) return false;
            var value = command[(tagStart + stateSuffix.Length)..];
            if (!value.SequenceEqual("COMPLETE") && !value.SequenceEqual("3")) return false;
            var entity = command[tagPrefix.Length..tagStart];
            if (entity.SequenceEqual("GameEntity") || entity.StartsWith("[entityName=GameEntity ", StringComparison.Ordinal)
                || entity.SequenceEqual("[entityName=GameEntity]")) finished = true;
            // Numeric references need the current game's explicit GameEntity definition.
            // Cap candidate IDs so corrupt input cannot grow startup memory unboundedly.
            else if (completedEntityIds.Count < 1024 && int.TryParse(entity, out var id)) completedEntityIds.Add(id);
            return false;
        }
    }

    private void SaveCheckpoints()
    {
        var values = _cursors.Values.Select(c => new { path = c.Path, sourceId = c.SourceId, fileIdentity = c.FileIdentity,
            historicalStartOffset = c.HistoricalStart, readOffset = c.Offset, committedOffset = c.Offset - c.Pending.Length, incompleteBytes = c.Pending.Length });
        var temporary = _checkpointPath + ".tmp";
        File.WriteAllText(temporary, JsonSerializer.Serialize(values, CollectorJson.Options), new UTF8Encoding(false));
        File.Move(temporary, _checkpointPath, true);
    }

    private static string SourceKey(string path, string identity, int generation) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Path.GetFullPath(path).ToUpperInvariant() + "|" + identity + "|" + generation))).ToLowerInvariant()[..24];

    private static string GetFileIdentity(FileStream stream, string path)
    {
        if (GetFileInformationByHandle(stream.SafeFileHandle, out var info))
            return $"{info.VolumeSerialNumber:x8}:{info.FileIndexHigh:x8}{info.FileIndexLow:x8}:{info.CreationTimeHigh:x8}{info.CreationTimeLow:x8}";
        return File.GetCreationTimeUtc(path).Ticks.ToString();
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct FileInformation
    {
        public uint FileAttributes, CreationTimeLow, CreationTimeHigh, LastAccessTimeLow, LastAccessTimeHigh,
            LastWriteTimeLow, LastWriteTimeHigh, VolumeSerialNumber, FileSizeHigh, FileSizeLow, NumberOfLinks, FileIndexHigh, FileIndexLow;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle handle, out FileInformation information);

    public void Dispose()
    {
        SaveCheckpoints();
        foreach (var cursor in _cursors.Values) cursor.Pending.Dispose();
    }
}
