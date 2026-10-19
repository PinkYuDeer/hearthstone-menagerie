using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using Zoo.Agent;

internal static class IpcAccessChecks
{
    public static async Task WebsiteScope()
    {
        using var fixture = new Fixture();
        using var cancellation = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var operations = new List<string>();
        var server = new AgentIpcServer(fixture.Directory, (op, args, _) =>
        {
            lock (operations) operations.Add(op);
            if (op == "getStatus") return Task.FromResult(AgentJson.Element(new { serverUrl = "https://original.example" }));
            if (args.GetProperty("password").GetString() != "fixture-password") throw new Exception("Fixture argument was changed.");
            return Task.FromResult(AgentJson.Element(new { loggedIn = true }));
        });
        var running = server.RunAsync(cancellation.Token);
        try
        {
            var args = new { name = "fixture#1", password = "fixture-password" };
            try
            {
                await new AgentIpcClient(fixture.Directory, "https://different.example").SendAsync("login", args, cancellation.Token);
                throw new Exception("Cross-website client was accepted.");
            }
            catch (InvalidOperationException error) when (error.Message.Contains("不同的网站")) { }
            lock (operations) if (!operations.SequenceEqual(new[] { "getStatus" })) throw new Exception("Credentials reached the wrong website backend.");
            var result = await new AgentIpcClient(fixture.Directory, "https://original.example").SendAsync("login", args, cancellation.Token);
            if (!result.GetProperty("loggedIn").GetBoolean()) throw new Exception("Verified same-website login failed.");
            lock (operations) if (!operations.SequenceEqual(new[] { "getStatus", "getStatus", "login" })) throw new Exception("Login was not preceded by the website preflight.");
        }
        finally { cancellation.Cancel(); await running; }
    }

    public static async Task AccountSecurity()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var fixture = new Fixture();
        using var cancellation = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        int calls = 0;
        var server = new AgentIpcServer(fixture.Directory, (_, _, _) =>
        {
            Interlocked.Increment(ref calls);
            return Task.FromResult(AgentJson.Element(new { connected = true }));
        });
        var running = server.RunAsync(cancellation.Token);
        try
        {
            using (var probe = new NamedPipeClientStream(".", AgentIpcClient.GetPipeName(fixture.Directory),
                PipeDirection.InOut, PipeOptions.Asynchronous))
            {
                await probe.ConnectAsync(1500, cancellation.Token);
                using var identity = WindowsIdentity.GetCurrent();
                var security = probe.GetAccessControl();
                if (!identity.User!.Equals(security.GetOwner(typeof(SecurityIdentifier))))
                    throw new Exception("Agent pipe owner is not the individual account SID.");
                var rules = security.GetAccessRules(true, true, typeof(SecurityIdentifier)).Cast<PipeAccessRule>().ToArray();
                if (!security.AreAccessRulesProtected || rules.Length != 1 ||
                    !identity.User.Equals(rules[0].IdentityReference) || rules[0].AccessControlType != AccessControlType.Allow ||
                    rules[0].PipeAccessRights != PipeAccessRights.FullControl)
                    throw new Exception("Agent pipe grants access beyond the individual account.");
                if (calls != 0) throw new Exception("Connecting a pipe executed a command without a request.");
            }
            var response = await new AgentIpcClient(fixture.Directory).SendAsync("getStatus", ct: cancellation.Token);
            if (!response.GetProperty("connected").GetBoolean() || calls != 1)
                throw new Exception("Authenticated client did not execute exactly one request.");
        }
        finally { cancellation.Cancel(); await running; }
    }
}
