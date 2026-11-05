using System.Buffers.Binary;
using System.IO.Pipes;
using System.Text.Json;
using Google.Protobuf;
using SakuraLibrary.Proto;

// Use the launcher's installed protocol definitions and local service pipe.
// There are no account tokens or process-kill operations in this controller.
const int TargetId = TunnelRestartProtocol.TargetId;
const string Domain = TunnelRestartProtocol.Domain;
try
{
    if (args.Length != 1 || args[0] is not ("--inspect" or "--restart"))
        throw new InvalidOperationException("invalid_arguments");
    using var handler = new SocketsHttpHandler
    {
        UseProxy = false,
        ConnectCallback = async (_, cancellation) =>
        {
            var pipe = new NamedPipeClientStream(".", "SakuraFrpService3", PipeDirection.InOut, PipeOptions.Asynchronous);
            try { await pipe.ConnectAsync(5000, cancellation); return pipe; }
            catch { pipe.Dispose(); throw; }
        }
    };
    using var http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(5) };
    var service = NatfrpService.Descriptor.FullName;
    async Task<HttpResponseMessage> Send(string method, IMessage body, bool streaming = false)
    {
        var payload = body.ToByteArray();
        var frame = new byte[payload.Length + 5];
        BinaryPrimitives.WriteInt32BigEndian(frame.AsSpan(1, 4), payload.Length);
        payload.CopyTo(frame, 5);
        using var request = new HttpRequestMessage(HttpMethod.Post, $"http://localhost/{service}/{method}")
        {
            Version = new Version(2, 0), VersionPolicy = HttpVersionPolicy.RequestVersionExact,
            Content = new ByteArrayContent(frame)
        };
        request.Content.Headers.ContentType = new("application/grpc");
        request.Headers.Add("te", "trailers");
        var response = await http.SendAsync(request, streaming
            ? HttpCompletionOption.ResponseHeadersRead : HttpCompletionOption.ResponseContentRead);
        response.EnsureSuccessStatusCode();
        if (!streaming)
        {
            await response.Content.ReadAsByteArrayAsync();
            if ((!response.TrailingHeaders.TryGetValues("grpc-status", out var codes)
                && !response.Headers.TryGetValues("grpc-status", out codes)) || codes.Single() != "0")
            {
                response.Dispose();
                throw new InvalidOperationException("local_service_rejected_request");
            }
        }
        return response;
    }
    using (var reload = await Send("ReloadTunnels", new Empty())) { }
    Tunnel? target = null;
    using (var response = await Send("StreamTunnels", new Empty(), streaming: true))
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        using var stream = await response.Content.ReadAsStreamAsync();
        while (true)
        {
            var header = new byte[5];
            await stream.ReadExactlyAsync(header, timeout.Token);
            var size = BinaryPrimitives.ReadInt32BigEndian(header.AsSpan(1));
            if (header[0] != 0 || size < 0 || size > 2 * 1024 * 1024)
                throw new InvalidOperationException("invalid_local_service_frame");
            var bytes = new byte[size];
            await stream.ReadExactlyAsync(bytes, timeout.Token);
            var update = TunnelUpdate.Parser.ParseFrom(bytes);
            if (update.Tunnel?.Id == TargetId) { target = update.Tunnel; break; }
        }
    }
    if (target is null || target.Type != "https" || target.Remote != Domain
        || target.LocalPort != 4175 || target.LocalIp != "127.0.0.1")
        throw new InvalidOperationException("target_verification_failed");
    var tlsConfigured = target.Extra.Split('\n').Any(line => line.Trim() == $"auto_https = {Domain}");
    if (args[0] == "--restart")
    {
        var root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../.."));
        var pendingPath = Path.Combine(root, "data", "formal-beta", "tls", "tunnel-restart-pending.json");
        await TunnelRestartProtocol.RunAsync(target.Enabled, tlsConfigured, pendingPath, async enabled =>
        {
            using var acknowledgement = await Send("UpdateTunnel", new TunnelUpdate
            {
                Action = TunnelUpdate.Types.Action.Update, Tunnel = new Tunnel { Id = TargetId, Enabled = enabled }
            });
        });
        target.Enabled = true;
    }
    Console.WriteLine(JsonSerializer.Serialize(new
    {
        id = target.Id, domain = target.Remote, enabled = target.Enabled,
        state = target.State.ToString(), tlsConfigured, restarted = args[0] == "--restart"
    }));
}
catch (Exception error)
{
    // Never print protocol messages, transport request headers, or tunnel Extra.
    Console.Error.WriteLine(JsonSerializer.Serialize(new
    {
        status = "failed", type = error.GetType().Name,
        code = error is InvalidOperationException ? error.Message : "local_service_unavailable"
    }));
    Environment.ExitCode = 1;
}

public static class TunnelRestartProtocol
{
    public const int TargetId = 29603130;
    public const string Domain = "test.pinkyudeer.asia";

    private static bool HasValidPending(string filename)
    {
        if (!File.Exists(filename)) return false;
        try
        {
            using var document = JsonDocument.Parse(File.ReadAllText(filename));
            var value = document.RootElement;
            if (value.ValueKind != JsonValueKind.Object || value.EnumerateObject().Count() != 3
                || !value.TryGetProperty("id", out var id) || !id.TryGetInt32(out var targetId) || targetId != TargetId
                || !value.TryGetProperty("domain", out var domain) || domain.GetString() != Domain
                || !value.TryGetProperty("wasEnabled", out var enabled) || enabled.ValueKind != JsonValueKind.True)
                throw new InvalidOperationException("invalid_restart_pending");
            return true;
        }
        catch { throw new InvalidOperationException("invalid_restart_pending"); }
    }

    private static void PersistPending(string filename)
    {
        if (HasValidPending(filename)) return;
        var temporary = filename + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            var bytes = JsonSerializer.SerializeToUtf8Bytes(new { id = TargetId, domain = Domain, wasEnabled = true });
            using (var file = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None,
                4096, FileOptions.WriteThrough))
            {
                file.Write(bytes);
                file.Flush(flushToDisk: true);
            }
            File.Move(temporary, filename);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    public static async Task RunAsync(bool enabled, bool tlsConfigured, string pendingPath,
        Func<bool, Task> setEnabled, Func<TimeSpan, Task>? delay = null)
    {
        if (!tlsConfigured) throw new InvalidOperationException("target_not_ready_for_restart");
        delay ??= duration => Task.Delay(duration);
        Directory.CreateDirectory(Path.GetDirectoryName(pendingPath)!);
        // FileShare.None is an OS-owned lock: concurrent controllers cannot race,
        // and an abruptly terminated controller cannot leave ownership behind.
        using var ownership = new FileStream(pendingPath + ".lock", FileMode.OpenOrCreate,
            FileAccess.ReadWrite, FileShare.None);
        var pending = HasValidPending(pendingPath);
        if (!enabled && !pending) throw new InvalidOperationException("target_not_ready_for_restart");

        async Task RestoreEnabled()
        {
            for (var attempt = 0; attempt < 3; attempt++)
            {
                try
                {
                    await setEnabled(true);
                    // Keep recovery authorization until the local service ACKs on.
                    File.Delete(pendingPath);
                    return;
                }
                catch when (attempt < 2) { await delay(TimeSpan.FromMilliseconds(250)); }
            }
            throw new InvalidOperationException("restart_restore_failed");
        }

        if (!enabled)
        {
            // A valid marker authorizes recovery only for this exact target.
            await RestoreEnabled();
            return;
        }
        PersistPending(pendingPath);
        try
        {
            await setEnabled(false);
            await delay(TimeSpan.FromSeconds(1));
        }
        finally { await RestoreEnabled(); }
    }
}
