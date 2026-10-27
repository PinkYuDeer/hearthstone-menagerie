using System.Collections.Concurrent;
using Zoo.Desktop;

internal static class ProtocolActivationChecks
{
    internal static void Run(Action<bool, string> check)
    {
        const string state = "541f4949-de75-4071-a72c-02c0170ff10e";
        const string callback = "zoo-companion://authorization?state=" + state;
        foreach (string accepted in new[] { callback, callback.Replace("authorization?", "authorization/?"), new Uri(callback).AbsoluteUri,
            callback.Replace("zoo-companion://authorization", "ZOO-COMPANION://AUTHORIZATION") })
            check(CompanionActivation.ParseState(accepted) == state, "protocol accepts the same opaque ID before and after Windows URI canonicalization");
        foreach (string invalid in new[] { callback + "&sessionToken=private", callback + "&state=" + state, callback + "#token", callback + "#",
            callback + "\r\n", callback + " ", " " + callback, callback + "\" --server x", callback.Replace("authorization?", "authorization:443?"),
            callback.Replace("authorization?", "user@authorization?"), callback.Replace("state=", "state=%"), callback.Replace("541f4949", "541F4949"),
            callback.Replace("authorization?", "authorization//?"), callback.Replace("authorization?", "authorization/elsewhere/../?"),
            callback.Replace("authorization?", "authorization/%2e%2e/?"), callback.Replace("authorization?", "authorization\\?"),
            callback.Replace("authorization?", "%61uthorization?"), callback.Replace("state=", "STATE="),
            callback.Replace("authorization?", "elsewhere?"), "zoo-companion://authorization?state=--server", "https://example.invalid/authorization?state=" + state })
            check(CompanionActivation.ParseState(invalid) is null, "protocol rejects extra capabilities, alternate endpoints and noncanonical states");
        string directory = Path.Combine(Path.GetTempPath(), "zoo-protocol-" + Guid.NewGuid().ToString("N"));
        const string website = "https://test.example.invalid";
        check(CompanionActivation.ProtocolCommand(Path.Combine(directory, "Zoo.exe")) == "\"" + Path.Combine(directory, "Zoo.exe") + "\" \"%1\"",
            "incremental protocol registration quotes only a fixed existing package launcher and one URI");
        check(!CompanionActivation.RegisterPackagedProtocol(directory), "unpackaged tests and standalone builds cannot register a browser protocol");
        check(CompanionActivation.PipeName(directory, website) != CompanionActivation.PipeName(directory, "https://other.example.invalid"), "activation IPC is isolated by the fixed website origin");
        check(CompanionActivation.PipeName(directory, website) != CompanionActivation.PipeName(directory + "-other", website), "activation IPC is isolated by user data ownership");
        int restores = 0, pendingAttempts = 0;
        CompanionActivation.HandleActivation("open", () => restores++, _ => throw new Exception("A normal launch cannot claim a pending authorization."));
        check(restores == 1, "a normal second launch restores the existing companion without an authorization callback");
        CompanionActivation.HandleActivation(state, () => restores++, _ => { pendingAttempts++; return false; });
        check(restores == 2 && pendingAttempts == 1,
            "a browser callback still restores the companion when authenticated polling already completed");
        CompanionActivation.HandleActivation("invalid", () => restores++, _ => { pendingAttempts++; return true; });
        check(restores == 2 && pendingAttempts == 1, "invalid unparsed activation input cannot restore or claim a login");
        var received = new ConcurrentQueue<string>();
        using var primary = new CompanionActivation(directory, website, action => action());
        check(primary.IsPrimary, "first desktop owns the activation instance");
        int ipcRestores = 0;
        primary.Listen(value => CompanionActivation.HandleActivation(value,
            () => Interlocked.Increment(ref ipcRestores), hint => { received.Enqueue(hint); return false; }));
        // Mutex ownership is thread-affine, as it is across separate real UI
        // processes. Keep the primary on this thread and exercise another owner.
        bool forwarded = false, duplicate = false;
        var secondaryThread = new Thread(() => {
            using var secondary = new CompanionActivation(directory, website);
            duplicate = secondary.IsPrimary;
            forwarded = !duplicate && secondary.Forward(CompanionActivation.ParseState(new Uri(callback).AbsoluteUri));
        });
        secondaryThread.Start(); secondaryThread.Join();
        check(!duplicate && forwarded && SpinWait.SpinUntil(() => !received.IsEmpty, 3000) && received.TryDequeue(out var actual) && actual == state && ipcRestores == 1,
            "a second desktop forwards a browser callback over real same-user IPC and restores the existing UI after its login flow ends");
    }
}
