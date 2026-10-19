using System.IO.Pipes;
using System.Runtime.Versioning;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;

namespace Zoo.Agent;

public sealed class AgentIpcClient(string dataDirectory, string? expectedServerUrl = null)
{
    private readonly string pipeName = GetPipeName(dataDirectory);
    public static string GetPipeName(string dataDirectory)
    {
        string user = Environment.UserName;
        if (OperatingSystem.IsWindows())
        {
            using var identity = WindowsIdentity.GetCurrent();
            user = identity.User?.Value ?? user;
        }
        static string Hash(string value, int count) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(value)))[..count];
        return "Zoo.Agent." + Hash(user, 16) + "." + Hash(Path.GetFullPath(dataDirectory).TrimEnd(Path.DirectorySeparatorChar).ToUpperInvariant(), 12);
    }
    public async Task<JsonElement> SendAsync(string operation, object? args = null, CancellationToken ct = default)
    {
        // On Windows CurrentUserOnly compares token.Owner, which can be an
        // administrators group rather than the account SID used in our name.
        // Authenticate the connected handle against the account SID instead.
        var options = PipeOptions.Asynchronous | (OperatingSystem.IsWindows() ? PipeOptions.None : PipeOptions.CurrentUserOnly);
        using var pipe = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, options);
        await pipe.ConnectAsync(1500, ct);
        if (OperatingSystem.IsWindows()) AgentPipeAccess.ValidateServer(pipe);
        using var writer = new StreamWriter(pipe, new UTF8Encoding(false), 4096, true) { AutoFlush = true };
        using var reader = new StreamReader(pipe, Encoding.UTF8, false, 4096, true);
        if (expectedServerUrl is not null)
        {
            // Verify the connected backend before transmitting passwords, commands
            // or private task arguments. Both requests use this same pipe handle.
            var status = await ExchangeAsync("getStatus", null, writer, reader, ct);
            if (!status.TryGetProperty("serverUrl", out var origin) || origin.ValueKind != JsonValueKind.String ||
                CollectorApi.NormalizeServerUrl(origin.GetString()!) != CollectorApi.NormalizeServerUrl(expectedServerUrl))
                throw new InvalidOperationException("正在运行的采集后台连接了不同的网站。请先从托盘退出旧伴侣，再打开当前程序；已保存的账号与待传事件会保留。");
            if (operation == "getStatus") return status;
        }
        return await ExchangeAsync(operation, args, writer, reader, ct);
    }
    private static async Task<JsonElement> ExchangeAsync(string operation, object? args, StreamWriter writer, StreamReader reader, CancellationToken ct)
    {
        string id = Guid.NewGuid().ToString("N");
        await writer.WriteLineAsync(JsonSerializer.Serialize(new { id, operation, args = args ?? new { } }, AgentJson.Options).AsMemory(), ct);
        string line = await IpcLines.ReadAsync(reader, 512 * 1024, ct);
        using var json = JsonDocument.Parse(line); var root = json.RootElement;
        if (root.GetProperty("id").GetString() != id) throw new InvalidDataException("IPC response does not match request.");
        if (!root.GetProperty("ok").GetBoolean()) throw new AgentIpcException(root.GetProperty("error").GetString() ?? "后台操作失败。");
        return root.GetProperty("result").Clone();
    }
}

internal static class AgentPipeAccess
{
    public static NamedPipeServerStream CreateServer(string name)
    {
        if (!OperatingSystem.IsWindows())
            return new NamedPipeServerStream(name, PipeDirection.InOut, 8, PipeTransmissionMode.Byte,
                PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly, 4096, 4096);
        return CreateWindowsServer(name);
    }

    [SupportedOSPlatform("windows")]
    private static NamedPipeServerStream CreateWindowsServer(string name)
    {
        using var identity = WindowsIdentity.GetCurrent();
        var user = identity.User ?? throw new UnauthorizedAccessException("无法确认当前 Windows 账户。");
        var security = new PipeSecurity();
        security.SetOwner(user);
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        security.AddAccessRule(new PipeAccessRule(user, PipeAccessRights.FullControl, AccessControlType.Allow));
        return NamedPipeServerStreamAcl.Create(name, PipeDirection.InOut, 8, PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous, 4096, 4096, security);
    }

    [SupportedOSPlatform("windows")]
    public static void ValidateServer(PipeStream pipe)
    {
        using var identity = WindowsIdentity.GetCurrent();
        // No request, account data or command is sent before this check passes.
        if (identity.User is null || !identity.User.Equals(pipe.GetAccessControl().GetOwner(typeof(SecurityIdentifier))))
            throw new UnauthorizedAccessException("采集后台的管道不属于当前 Windows 账户。请退出旧伴侣，再从当前账户重新打开应用。");
    }
}

internal static class IpcLines
{
    public static async Task<string> ReadAsync(StreamReader reader, int limit, CancellationToken ct)
    {
        var text = new StringBuilder(); var one = new char[1];
        while (true)
        {
            int read = await reader.ReadAsync(one.AsMemory(), ct);
            if (read == 0) throw new EndOfStreamException("IPC连接已关闭。");
            if (one[0] == '\n') return text.ToString();
            if (text.Length >= limit) throw new InvalidDataException("IPC request exceeds size limit.");
            text.Append(one[0]);
        }
    }
}

public sealed class AgentIpcServer(string dataDirectory, Func<string, JsonElement, CancellationToken, Task<JsonElement>> handler)
{
    private readonly string pipeName = AgentIpcClient.GetPipeName(dataDirectory);
    public async Task RunAsync(CancellationToken ct)
    {
        var clients = new List<Task>();
        using var slots = new SemaphoreSlim(8, 8);
        try
        {
            while (!ct.IsCancellationRequested)
            {
                await slots.WaitAsync(ct);
                NamedPipeServerStream? pipe = null;
                try
                {
                    pipe = AgentPipeAccess.CreateServer(pipeName);
                    await pipe.WaitForConnectionAsync(ct);
                }
                catch { pipe?.Dispose(); slots.Release(); throw; }
                clients.RemoveAll(t => t.IsCompleted);
                clients.Add(HandleSlotAsync(pipe, ct, slots));
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        finally { await Task.WhenAll(clients); }
    }
    private async Task HandleSlotAsync(NamedPipeServerStream pipe, CancellationToken ct, SemaphoreSlim slots)
    {
        try { await HandleAsync(pipe, ct); }
        // A rejected owner or a client closing before its request must not
        // fault the server when buffered readers/writers dispose the pipe.
        catch (IOException) { }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        finally { slots.Release(); }
    }
    private async Task HandleAsync(NamedPipeServerStream pipe, CancellationToken shutdown)
    {
        await using var owned = pipe;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(shutdown); timeout.CancelAfter(TimeSpan.FromSeconds(30));
        using var reader = new StreamReader(pipe, Encoding.UTF8, false, 4096, true);
        using var writer = new StreamWriter(pipe, new UTF8Encoding(false), 4096, true) { AutoFlush = true };
        // A guarded desktop connection sends a status preflight followed by one
        // command. Keep them on one handle so a replaced backend cannot race it.
        for (int requestNumber = 0; requestNumber < 2; requestNumber++)
        {
            string? id = null;
            try
            {
                string line = await IpcLines.ReadAsync(reader, 64 * 1024, timeout.Token);
                using var request = JsonDocument.Parse(line); var root = request.RootElement;
                id = root.GetProperty("id").GetString();
                string op = root.GetProperty("operation").GetString()!;
                var result = await handler(op, root.TryGetProperty("args", out var args) && args.ValueKind == JsonValueKind.Object ? args : AgentJson.Element(new { }), timeout.Token);
                await writer.WriteLineAsync(JsonSerializer.Serialize(new { id, ok = true, result }, AgentJson.Options).AsMemory(), timeout.Token);
                if (op != "getStatus") return;
            }
            catch (EndOfStreamException) { return; }
            catch (Exception ex) when (ex is not OutOfMemoryException)
            {
                try { await writer.WriteLineAsync(JsonSerializer.Serialize(new { id, ok = false, error = ex.Message }, AgentJson.Options).AsMemory(), shutdown); }
                catch (Exception writeError) when (writeError is IOException or OperationCanceledException or ObjectDisposedException) { }
                return;
            }
        }
    }
}
