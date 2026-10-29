using System.Text.Json;
using Zoo.Desktop;

internal static class StartupLoginChecks
{
    private const string Website = "https://startup-login.example";
    private static JsonElement Status(string state, bool pending = false, string? account = null) =>
        JsonSerializer.SerializeToElement(new { serverUrl = Website, connectionState = state,
            loginRestorePending = pending, accountId = account, privacyAccepted = true });

    public static async Task RunAsync(Action<bool, string> check)
    {
        var root = Path.Combine(Environment.GetEnvironmentVariable("ZOO_WORK_ROOT")
            ?? Path.GetFullPath("../zoo-work"), "tmp", "startup-login-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var pending = Status("connecting", pending: true);
            var signedIn = Status("waiting_room", account: "restored-account");
            var states = new Queue<JsonElement>([pending, pending, signedIn]);
            var observedPages = new List<string>();
            int starts = 0, requests = 0;
            using var session = new AgentSession(["--data-dir", root, "--fixed-server", Website],
                (operation, _, _) =>
                {
                    check(operation == "getStatus", "startup restore only queries local login status");
                    requests++;
                    var status = states.Dequeue();
                    observedPages.Add(HomePresentation.Page(true, status));
                    return Task.FromResult(status);
                }, () => { starts++; throw new Exception("An available Agent must not be relaunched."); });
            var result = await session.GetStartupStatusAsync(CancellationToken.None);
            check(result.Text("accountId") == "restored-account" && requests == 3 && starts == 0,
                "startup waits through anonymous verification replies until the remembered account is ready");
            check(observedPages.SequenceEqual(["loading", "loading", "home"])
                && UpdatePresentation.CanDownload(result) && !UpdatePresentation.CanDownload(pending),
                "remembered login goes directly from loading to home and only then permits the startup update check");

            foreach (var state in new[] { "login_required", "consent_required", "authorization_required" })
            {
                using var loggedOut = Session(root, Status(state));
                check(HomePresentation.Page(true, await loggedOut.GetStartupStatusAsync(CancellationToken.None)) == "login",
                    "a settled " + state + " opens login without waiting for restoration");
            }

            var offline = true;
            using var retry = new AgentSession(["--data-dir", root, "--fixed-server", Website],
                (_, _, _) => Task.FromResult(offline ? Status("offline", pending: true) : signedIn),
                () => throw new Exception("Offline account verification must not relaunch the Agent."));
            try { await retry.GetStartupStatusAsync(CancellationToken.None); check(false, "offline restoration must fail visibly"); }
            catch (IOException) { check(true, "offline restoration reports an initialization failure instead of an anonymous login"); }
            offline = false;
            check((await retry.GetStartupStatusAsync(CancellationToken.None)).Text("accountId") == "restored-account",
                "retry can finish remembered login after a temporary network failure");

            using var waiting = Session(root, pending);
            try { await waiting.GetStartupStatusAsync(CancellationToken.None, TimeSpan.Zero); check(false, "pending login must be bounded"); }
            catch (TimeoutException) { check(true, "unfinished account verification times out without producing an anonymous login result"); }
            using var cancelled = new CancellationTokenSource();
            using var closing = new AgentSession(["--data-dir", root, "--fixed-server", Website],
                (_, _, _) => { cancelled.Cancel(); return Task.FromResult(pending); },
                () => throw new Exception("Cancelled restoration must not relaunch the Agent."));
            try { await closing.GetStartupStatusAsync(cancelled.Token); check(false, "closed startup must stop waiting"); }
            catch (OperationCanceledException) { check(true, "closing startup cancels restoration before another status poll"); }
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    private static AgentSession Session(string root, JsonElement status) => new(
        ["--data-dir", root, "--fixed-server", Website], (_, _, _) => Task.FromResult(status),
        () => throw new Exception("A settled status must not relaunch the Agent."));
}
