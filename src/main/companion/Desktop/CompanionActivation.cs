using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32;
using Avalonia.Threading;
using Zoo.Agent;

namespace Zoo.Desktop;

// A browser callback is only a wake-up hint. Account and polling credentials
// remain in the Agent and are never accepted from a URI or another UI process.
internal sealed class CompanionActivation : IDisposable
{
    private readonly Mutex mutex;
    private readonly string pipeName;
    private readonly CancellationTokenSource shutdown = new();
    private Action<string>? onActivation;
    private readonly Action<Action> dispatch;
    private bool owner;
    internal bool IsPrimary => owner;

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

    internal static string PipeName(string dataDirectory, string serverUrl) =>
        AgentIpcClient.GetPipeName(dataDirectory).Replace("Zoo.Agent.", "Zoo.Desktop.") + "." +
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(AgentServerUrl.Normalize(serverUrl))))[..12];

    internal static string ProtocolCommand(string launcherPath) => "\"" + Path.GetFullPath(launcherPath) + "\" \"%1\"";

    internal static bool RegisterPackagedProtocol(string directory)
    {
        if (!OperatingSystem.IsWindows()) return false;
        var application = new DirectoryInfo(directory);
        if (!application.Name.Equals("app", StringComparison.OrdinalIgnoreCase) || application.Parent is null ||
            !File.Exists(Path.Combine(application.FullName, "deployment.json"))) return false;
        string launcher = Path.Combine(application.Parent.FullName, "Zoo.exe");
        if (!File.Exists(launcher)) return false;
        try
        {
            // Incremental updates replace app/, while the original launcher can
            // already quote and forward this one URI. Register here as well so
            // those installations gain browser wake-up without losing data.
            using var protocol = Registry.CurrentUser.CreateSubKey(@"Software\Classes\zoo-companion");
            protocol.SetValue("", "URL:Zoo Companion browser authorization"); protocol.SetValue("URL Protocol", "");
            using var command = protocol.CreateSubKey(@"shell\open\command");
            command.SetValue("", ProtocolCommand(launcher));
            return true;
        }
        catch (Exception error) when (error is UnauthorizedAccessException or IOException or System.Security.SecurityException) { return false; }
    }

    internal CompanionActivation(string dataDirectory, string serverUrl, Action<Action>? dispatch = null)
    {
        this.dispatch = dispatch ?? (callback => Dispatcher.UIThread.Post(callback));
        pipeName = PipeName(dataDirectory, serverUrl);
        mutex = new Mutex(false, (OperatingSystem.IsWindows() ? "Local\\" : "") + pipeName);
        try { owner = mutex.WaitOne(0); }
        catch (AbandonedMutexException) { owner = true; }
    }

    internal void Listen(Action<string> handler)
    {
        if (!owner) throw new InvalidOperationException("Only the primary companion may listen for browser callbacks.");
        onActivation = handler;
        _ = ListenAsync();
    }

    internal bool Forward(string? state)
    {
        // No secret is sent. A normal second launch can restore the existing UI;
        // authorization callbacks are validated again in that UI's pending flow.
        try
        {
            using var pipe = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
            pipe.Connect(1500);
            if (OperatingSystem.IsWindows())
            {
                using var identity = WindowsIdentity.GetCurrent();
                if (identity.User is null || !identity.User.Equals(pipe.GetAccessControl().GetOwner(typeof(SecurityIdentifier)))) return false;
            }
            using var writer = new StreamWriter(pipe, new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
            writer.WriteLine(state ?? "open"); return true;
        }
        catch (Exception error) when (error is IOException or TimeoutException or UnauthorizedAccessException) { return false; }
    }

    private NamedPipeServerStream CreatePipe()
    {
        if (!OperatingSystem.IsWindows()) return new NamedPipeServerStream(pipeName, PipeDirection.InOut, 1,
            PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
        using var identity = WindowsIdentity.GetCurrent();
        var user = identity.User ?? throw new UnauthorizedAccessException("无法确认当前 Windows 账户。");
        var security = new PipeSecurity(); security.SetOwner(user); security.SetAccessRuleProtection(true, false);
        security.AddAccessRule(new PipeAccessRule(user, PipeAccessRights.FullControl, AccessControlType.Allow));
        return NamedPipeServerStreamAcl.Create(pipeName, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 4096, 4096, security);
    }

    private async Task ListenAsync()
    {
        while (!shutdown.IsCancellationRequested)
        {
            try
            {
                await using var pipe = CreatePipe();
                await pipe.WaitForConnectionAsync(shutdown.Token);
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(shutdown.Token); timeout.CancelAfter(2000);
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
        if (owner) { mutex.ReleaseMutex(); owner = false; }
        mutex.Dispose(); shutdown.Dispose();
    }
}
