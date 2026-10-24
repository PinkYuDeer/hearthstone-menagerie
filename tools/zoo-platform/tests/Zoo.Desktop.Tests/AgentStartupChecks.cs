using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;
using Zoo.Agent;
using Zoo.Desktop;

internal static class AgentStartupChecks
{
    private const string Website = "https://startup-check.example";
    private static JsonElement Status(string website = Website) => JsonSerializer.SerializeToElement(new { serverUrl = website });
    private static TaskCompletionSource<AgentStartupException> ExitSource() => new(TaskCreationOptions.RunContinuationsAsynchronously);

    public static bool RunChild(string[] args)
    {
        if (!args.Contains("--startup-diagnostic-child")) return false;
        Console.Error.WriteLine(new string('x', 200_000));
        Console.Error.WriteLine("password=never-forward-this C:\\private\\credential.dpapi");
        Console.Error.Write("ZOO_AGENT_STARTUP:CREDENTIAL_");
        Console.Error.Flush();
        Console.Error.Write("UNAVAILABLE"); // The final record deliberately has no newline.
        Environment.ExitCode = 27;
        return true;
    }

    public static async Task RunAsync(Action<bool, string> check)
    {
        var root = Path.GetFullPath(Path.Combine("outputs", "formal-beta", "startup-check-" + Guid.NewGuid().ToString("N")));
        Directory.CreateDirectory(root);
        try
        {
            ParserChecks(check);
            await SessionChecks(root, check);
            await AgentRecoveryChecks.RunAsync(root, check);
            await ProcessChecks(root, check);
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    private static void ParserChecks(Action<bool, string> check)
    {
        var diagnostic = new AgentStartupDiagnostics();
        diagnostic.Append("password=secret C:\\private\\account.dpapi\nZOO_AGENT_STARTUP:SERVER_SCOPE_");
        diagnostic.Append("MISMATCH\r\n");
        check(diagnostic.Code == "SERVER_SCOPE_MISMATCH", "fragmented stderr accepts only an exact allowlisted startup record");
        diagnostic.Append("ZOO_AGENT_STARTUP:UNKNOWN_CODE\n ZOO_AGENT_STARTUP:ACCESS_DENIED\nZOO_AGENT_STARTUP:DATA_IN_USE password=secret\n");
        check(diagnostic.Code == "SERVER_SCOPE_MISMATCH", "unknown, decorated and secret-bearing diagnostic records are ignored");
        diagnostic.Append(new string('x', 100_000) + "ZOO_AGENT_STARTUP:ACCESS_DENIED\nZOO_AGENT_STARTUP:DATA_RETIRED");
        diagnostic.Complete();
        check(diagnostic.Code == "DATA_RETIRED", "oversized stderr is discarded and an unterminated final safe record is retained");
        var unknown = new AgentStartupException("password=secret C:\\private", 42);
        check(unknown.Code == AgentStartupErrors.Unknown && unknown.Message.Contains("退出码 42") &&
            !unknown.Message.Contains("secret") && !unknown.Message.Contains("private"), "startup exception sanitizes unknown codes and retains the numeric exit status");
        check(AgentStartupErrors.Record(new IOException("password=secret C:\\private")) == "ZOO_AGENT_STARTUP:LOCAL_STORAGE_FAILED",
            "Agent stderr records never include exception messages or paths");
        check(AgentStartupErrors.CodeFor(new InvalidOperationException("同一缓存目录的采集后台已经运行。")) == AgentStartupErrors.Unknown,
            "startup classification does not depend on translated exception text");
        var inner = new CryptographicException("secret");
        var typed = new StartupFailureException("CREDENTIAL_UNAVAILABLE", "private", inner);
        check(AgentStartupErrors.CodeFor(typed) == "CREDENTIAL_UNAVAILABLE" && ReferenceEquals(typed.InnerException, inner) &&
            !AgentSession.FriendlyError(typed).Contains("private"), "typed startup fences retain internal causes while presenting only safe guidance");
        check(AgentStartupErrors.CodeFor(new UnauthorizedAccessException()) == "ACCESS_DENIED" &&
            AgentStartupErrors.CodeFor(new System.ComponentModel.Win32Exception(2)) == "INVALID_CONFIGURATION",
            "process access and missing executable failures map to safe actionable codes");
    }

    private static async Task SessionChecks(string root, Action<bool, string> check)
    {
        string[] arguments = ["--data-dir", Path.Combine(root, "session"), "--fixed-server", Website];
        var calls = new List<string>();
        var exited = ExitSource();
        var session = new AgentSession(arguments, async (operation, _, ct) =>
        {
            calls.Add(operation);
            if (calls.Count == 1) throw new TimeoutException();
            await System.Threading.Tasks.Task.Delay(Timeout.Infinite, ct);
            return Status();
        }, () => exited.Task);
        var started = Stopwatch.StartNew();
        var pending = session.SendAsync("login", new { password = "secret" }, startIfNeeded: true);
        exited.SetResult(new AgentStartupException("CREDENTIAL_UNAVAILABLE", 7));
        try { await pending; check(false, "startup exit must be reported"); }
        catch (AgentStartupException error)
        {
            check(error.Code == "CREDENTIAL_UNAVAILABLE" && error.ExitCode == 7 && started.Elapsed < TimeSpan.FromSeconds(2),
                "early child exit reports its safe code and exit status without exhausting pipe retries");
        }
        check(calls.SequenceEqual(["login", "getStatus"]), "startup retries probe status without resending the pending login operation");

        session.Dispose();
        calls.Clear();
        session = new AgentSession(arguments, async (operation, _, ct) =>
        {
            calls.Add(operation);
            if (calls.Count == 1) throw new TimeoutException();
            if (calls.Count == 3) throw new IOException();
            await System.Threading.Tasks.Task.Delay(150, ct);
            return Status();
        }, () => System.Threading.Tasks.Task.FromResult(new AgentStartupException("DATA_IN_USE", 1)));
        var status = await session.SendAsync("getStatus", startIfNeeded: true);
        check(status.Text("serverUrl") == Website, "concurrent startup accepts the other authenticated pipe after the child loses its directory lock");
        try { await session.SendAsync("getStatus"); check(false, "disconnected unrelated backend should fail"); }
        catch (IOException) { check(true, "a successful concurrent connection clears the losing child's stale failure"); }

        session.Dispose();
        calls.Clear();
        exited = ExitSource();
        session = new AgentSession(arguments, async (operation, _, ct) =>
        {
            calls.Add(operation);
            if (calls.Count == 1) throw new TimeoutException();
            if (calls.Count > 2) await System.Threading.Tasks.Task.Delay(200, ct);
            return Status();
        }, () => exited.Task);
        await session.SendAsync("getStatus", startIfNeeded: true);
        var slowValidRequest = session.SendAsync("handshake");
        exited.SetResult(new AgentStartupException("DATA_IN_USE", 1));
        check((await slowValidRequest).Text("serverUrl") == Website,
            "a delayed losing-child DATA_IN_USE exit cannot cancel an already verified concurrent backend request");

        session.Dispose();
        calls.Clear();
        exited = ExitSource();
        session = new AgentSession(arguments, async (operation, _, ct) =>
        {
            calls.Add(operation);
            if (calls.Count == 1) throw new TimeoutException();
            if (calls.Count == 2) return Status();
            await System.Threading.Tasks.Task.Delay(Timeout.Infinite, ct);
            return Status();
        }, () => exited.Task);
        await session.SendAsync("getStatus", startIfNeeded: true);
        started.Restart();
        pending = session.SendAsync("handshake");
        exited.SetResult(new AgentStartupException("LOCAL_STORAGE_FAILED", 9));
        try { await pending; check(false, "post-readiness child exit should be reported"); }
        catch (AgentStartupException error)
        {
            check(error.Code == "LOCAL_STORAGE_FAILED" && error.ExitCode == 9 && started.Elapsed < TimeSpan.FromSeconds(2),
                "child exit after IPC readiness interrupts a long request and retains safe diagnostics");
        }

        session.Dispose();
        var launches = 0;
        session = new AgentSession(arguments, (_, _, _) => throw new UnauthorizedAccessException("secret"),
            () => { launches++; return System.Threading.Tasks.Task.FromResult(new AgentStartupException("DATA_IN_USE", 1)); });
        try { await session.SendAsync("login", new { password = "secret" }, startIfNeeded: true); check(false, "pipe ownership failure should reject"); }
        catch (UnauthorizedAccessException) { check(launches == 0, "pipe ownership rejection never launches a replacement or bypasses authorization"); }

        session.Dispose();
        calls.Clear();
        session = new AgentSession(arguments, (operation, _, _) =>
        {
            calls.Add(operation);
            return calls.Count == 1 ? System.Threading.Tasks.Task.FromException<JsonElement>(new TimeoutException()) : System.Threading.Tasks.Task.FromResult(Status("https://other.example"));
        }, () => System.Threading.Tasks.Task.FromResult(new AgentStartupException("DATA_IN_USE", 1)));
        try { await session.SendAsync("login", new { password = "secret" }, startIfNeeded: true); check(false, "wrong website pipe should reject"); }
        catch (InvalidOperationException)
        { check(calls.SequenceEqual(["login", "getStatus"]), "startup pipe website validation rejects commands even when another Agent owns the directory"); }

        session.Dispose();
        calls.Clear();
        var liveExit = ExitSource();
        session = new AgentSession(arguments, (operation, _, _) =>
        {
            calls.Add(operation);
            return calls.Count == 1 ? System.Threading.Tasks.Task.FromException<JsonElement>(new TimeoutException()) : System.Threading.Tasks.Task.FromResult(Status());
        }, () => liveExit.Task);
        await session.SendAsync("login", new { password = "secret" }, startIfNeeded: true);
        check(calls.SequenceEqual(["login", "getStatus", "login"]), "requested operation runs once after a successful startup status probe");
        liveExit.SetResult(new AgentStartupException(AgentStartupErrors.Unknown, 0));
        session.Dispose();
    }

    private static ProcessStartInfo Dotnet(string assembly, params string[] arguments)
    {
        var info = new ProcessStartInfo("dotnet") { UseShellExecute = false, CreateNoWindow = true };
        info.ArgumentList.Add(assembly);
        foreach (var argument in arguments) info.ArgumentList.Add(argument);
        return info;
    }

    private static async Task ProcessChecks(string root, Action<bool, string> check)
    {
        var noisy = AgentStartupProcess.Start(Dotnet(typeof(AgentStartupChecks).Assembly.Location, "--startup-diagnostic-child"));
        var failure = await noisy.Exited.WaitAsync(TimeSpan.FromSeconds(15));
        check(failure.Code == "CREDENTIAL_UNAVAILABLE" && failure.ExitCode == 27 && !failure.Message.Contains("never-forward"),
            "real child stderr is continuously drained without deadlock and only its final safe code crosses the process boundary");
        try
        {
            AgentStartupProcess.Start(new ProcessStartInfo(Path.Combine(root, "private-missing.exe")) { UseShellExecute = false, CreateNoWindow = true });
            check(false, "missing executable should fail safely");
        }
        catch (AgentStartupException error)
        { check(error.Code == "INVALID_CONFIGURATION" && error.ExitCode is null && !error.Message.Contains(root), "process launch failure conceals executable paths and reports an unavailable exit status"); }

        await RejectAgent(check, "INVALID_CONFIGURATION", "--password=secret-never-print");
        await RejectAgent(check, "INVALID_CONFIGURATION", "--fixed-server", "https://user:secret@startup-check.example", "--data-dir", Path.Combine(root, "invalid-url"));

        var scope = Path.Combine(root, "scope");
        using (var store = new SpoolStore(new AgentOptions { DataDirectory = scope })) store.SetSetting("serverUrl", "https://old.example");
        await RejectAgent(check, "SERVER_SCOPE_MISMATCH", "--data-dir", scope, "--fixed-server", Website);

        var locked = Path.Combine(root, "locked");
        Directory.CreateDirectory(locked);
        using (new FileStream(Path.Combine(locked, "agent.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
            await RejectAgent(check, "DATA_IN_USE", "--data-dir", locked, "--fixed-server", Website);

        var retired = Path.Combine(root, "retired");
        Directory.CreateDirectory(retired);
        File.WriteAllText(Path.Combine(retired, DataDirectoryRetirement.RetirementFileName), "invalid secret migration");
        await RejectAgent(check, "DATA_RETIRED", "--data-dir", retired, "--fixed-server", Website);

        var invalidCredential = Path.Combine(root, "credential");
        Directory.CreateDirectory(invalidCredential);
        File.WriteAllText(Path.Combine(invalidCredential, "account.dpapi"), "secret-not-dpapi");
        await RejectAgent(check, "CREDENTIAL_UNAVAILABLE", "--data-dir", invalidCredential, "--fixed-server", Website);

        var storage = Path.Combine(root, "storage");
        Directory.CreateDirectory(Path.Combine(storage, "spool", "spool.db"));
        await RejectAgent(check, "LOCAL_STORAGE_FAILED", "--data-dir", storage, "--fixed-server", Website);
    }

    private static async Task RejectAgent(Action<bool, string> check, string code, params string[] arguments)
    {
        var info = Dotnet(typeof(AgentBuild).Assembly.Location, arguments);
        info.RedirectStandardError = true;
        info.RedirectStandardOutput = true;
        using var process = Process.Start(info)!;
        var stderr = process.StandardError.ReadToEndAsync();
        var stdout = process.StandardOutput.ReadToEndAsync();
        try { await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(15)); }
        catch { if (!process.HasExited) process.Kill(entireProcessTree: true); throw; }
        check(process.ExitCode == 1 && (await stderr).Trim() == AgentStartupErrors.Prefix + code && string.IsNullOrWhiteSpace(await stdout),
            "real Agent startup returns only " + code + " and exit code 1 without raw stderr or credentials");
    }
}
