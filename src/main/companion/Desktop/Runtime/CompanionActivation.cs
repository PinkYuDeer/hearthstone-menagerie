using System.IO.Pipes;
using System.Security.Cryptography;
using System.Text;
using Avalonia.Threading;
using Zoo.Agent;

namespace Zoo.Desktop;

// A browser callback is only a wake-up hint. Account and polling credentials
// remain in the Agent and are never accepted from a URI or another UI process.
internal sealed class CompanionActivation : IDisposable
{
    internal const string CallbackScheme = "zoo-companion";
    private readonly IDisposable? instance;
    private readonly string pipeName;
    private readonly ILocalChannels channels;
    private readonly CancellationTokenSource shutdown = new();
    private Action<string>? onActivation;
    private readonly Action<Action> dispatch;
    internal bool IsPrimary => instance is not null;

    internal static string? ParseState(string value)
    {
        return Zoo.Protocol.BrowserAuthorizationCallback.TryGetState(value, out var state) ? state : null;
    }

    internal static void HandleActivation(string state, Action restore, Func<string, bool> activatePending)
    {
        if (state != "open" && (!Guid.TryParseExact(state, "D", out var value) || value.ToString("D") != state)) return;
        // Polling can finish before the browser's URI reaches this process.
        // Always restore the window; only the matching live flow may use the
        // callback hint. A URI never grants or restores account authorization.
        restore();
        if (state != "open") activatePending(state);
    }

    internal static string PipeName(string dataDirectory, string serverUrl, string userKey)
    {
        string agent = AgentIpcClient.GetPipeName(dataDirectory, userKey).Replace("Zoo.Agent.", "Zoo.Desktop.");
        byte[] server = SHA256.HashData(Encoding.UTF8.GetBytes(AgentServerUrl.Normalize(serverUrl)));
        return agent + "." + Convert.ToHexStringLower(server)[..12];
    }

    internal static bool RegisterPackagedProtocol(string directory, ICompanionPlatform platform)
    {
        var application = new DirectoryInfo(directory);
        if (!application.Name.Equals("app", StringComparison.OrdinalIgnoreCase) || application.Parent is null ||
            !File.Exists(Path.Combine(application.FullName, "deployment.json"))) return false;
        string launcher = Path.Combine(application.Parent.FullName, platform.Programs.ExecutableName("Zoo"));
        if (!File.Exists(launcher)) return false;
        // Incremental updates replace app/, while the original launcher can
        // already quote and forward this one URI. Register here as well so
        // those installations gain browser wake-up without losing data.
        return platform.Activation.RegisterBrowserCallback(CallbackScheme, "Zoo Companion browser authorization", launcher);
    }

    internal CompanionActivation(string dataDirectory, string serverUrl, ICompanionPlatform platform,
        Action<Action>? dispatch = null)
    {
        this.dispatch = dispatch ?? (callback => Dispatcher.UIThread.Post(callback));
        channels = platform.Channels;
        pipeName = PipeName(dataDirectory, serverUrl, channels.CurrentUserKey);
        instance = platform.Activation.TryAcquireInstance(pipeName);
    }

    internal void Listen(Action<string> handler)
    {
        if (!IsPrimary) throw new InvalidOperationException("Only the primary companion may listen for browser callbacks.");
        onActivation = handler;
        _ = ListenAsync();
    }

    internal bool Forward(string? state)
    {
        // No secret is sent. A normal second launch can restore the existing UI;
        // authorization callbacks are validated again in that UI's pending flow.
        try
        {
            using var pipe = channels.CreateClient(pipeName);
            pipe.Connect(1500);
            if (!channels.IsOwnedByCurrentUser(pipe)) return false;
            using var writer = new StreamWriter(pipe, new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
            writer.WriteLine(state ?? "open");
            return true;
        }
        catch (Exception error) when (error is IOException or TimeoutException or UnauthorizedAccessException) { return false; }
    }

    private async Task ListenAsync()
    {
        while (!shutdown.IsCancellationRequested)
        {
            try
            {
                await using NamedPipeServerStream pipe = channels.CreateServer(pipeName, 1);
                await pipe.WaitForConnectionAsync(shutdown.Token);
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(shutdown.Token);
                timeout.CancelAfter(2000);
                using var reader = new StreamReader(pipe, Encoding.UTF8);
                // Strictly bounded input; a callback can never become an IPC command.
                var buffer = new char[40]; int length = 0;
                while (length < buffer.Length)
                {
                    int read = await reader.ReadAsync(buffer.AsMemory(length, 1), timeout.Token);
                    if (read == 0 || buffer[length] == '\n') break;
                    length++;
                }
                string state = new string(buffer, 0, length).TrimEnd('\r');
                if (state == "open" || Guid.TryParseExact(state, "D", out var value) && value.ToString("D") == state)
                    dispatch(() => onActivation?.Invoke(state));
            }
            catch (Exception error) when (error is OperationCanceledException or IOException or UnauthorizedAccessException) { }
        }
    }

    public void Dispose()
    {
        shutdown.Cancel();
        instance?.Dispose();
        shutdown.Dispose();
    }
}
