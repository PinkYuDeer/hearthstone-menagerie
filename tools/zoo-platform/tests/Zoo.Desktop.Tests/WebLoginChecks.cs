using System.Text.Json;
using Zoo.Desktop;

internal static class WebLoginChecks
{
    public static async Task RunAsync(Action<bool, string> check)
    {
        var now = DateTimeOffset.Parse("2026-10-21T00:00:00Z");
        const string server = "https://zoo.example";
        JsonElement Authorization(string? uri = "/companion-authorize.html?code=fixture", string? expires = null) =>
            JsonSerializer.SerializeToElement(new { status = "web_authorization_required", authorizationId = "fixture-id",
                verificationUri = uri, expiresAt = expires ?? now.AddMinutes(1).ToString("O") });
        var account = JsonSerializer.SerializeToElement(new { accountId = "account-fixture", accountName = "浏览器选择B#1", privacyAccepted = true,
            connectionState = "waiting_room", rememberMe = false });
        var pending = JsonSerializer.SerializeToElement(new { status = "pending" });
        var webRequest = JsonSerializer.SerializeToElement(WebLoginFlow.CreateRequest(false));
        check(!webRequest.TryGetProperty("name", out _) && !webRequest.TryGetProperty("password", out _) &&
            !webRequest.Flag("rememberMe") && webRequest.Flag("privacyAccepted") && webRequest.Text("privacyVersion") == ConnectionPresentation.PrivacyVersion,
            "direct web login sends consent and remember choice without pinning any previously entered password account");
        async Task Reject(Func<Task> action, string expected, string description)
        {
            try { await action(); check(false, description); }
            catch (InvalidOperationException error) { check(error.Message.Contains(expected), description); }
        }

        var periods = new List<TimeSpan>();
        var opened = new List<string>();
        var calls = 0;
        var result = await WebLoginFlow.WaitAsync(server, Authorization(server + "/companion-authorize.html?code=fixture"),
            () => Task.FromResult(++calls < 3 ? pending : account), opened.Add, CancellationToken.None, () => now,
            (period, _) => { periods.Add(period); now += period; return Task.CompletedTask; });
        check(result.Text("accountId") == "account-fixture" && result.Text("accountName") == "浏览器选择B#1" && !result.Flag("rememberMe") && calls == 3 &&
            periods.All(period => period == TimeSpan.FromSeconds(2)) && opened.SequenceEqual(["/companion-authorize.html?code=fixture"]),
            "web authorization opens only the same website, polls every two seconds and preserves the approved temporary account session");

        periods.Clear();
        calls = 0;
        var progress = new List<string>();
        var retry = JsonSerializer.SerializeToElement(new { status = "retry", retryAfterSeconds = 5, message = "Windows 登录保存暂不可用，正在重试。" });
        result = await WebLoginFlow.WaitAsync(server, Authorization(), () => Task.FromResult(++calls == 1 ? retry : calls == 2 ? pending : account),
            _ => { }, CancellationToken.None, () => now, (period, _) => { periods.Add(period); now += period; return Task.CompletedTask; }, progress.Add);
        check(result.Text("accountId") == "account-fixture" && periods.SequenceEqual(new[] { 2, 5, 2 }.Select(seconds => TimeSpan.FromSeconds(seconds))) &&
            progress.Contains(retry.Text("message")), "temporary credential-save and HTTP errors keep authorization alive and obey the retry delay before restoring two-second polling");

        calls = 0;
        progress.Clear();
        result = await WebLoginFlow.WaitAsync(server, Authorization(), () => ++calls == 1
            ? Task.FromException<JsonElement>(new IOException("private-pipe-detail")) : Task.FromResult(account), _ => { },
            CancellationToken.None, () => now, (period, _) => { now += period; return Task.CompletedTask; }, progress.Add);
        check(result.Text("accountId") == "account-fixture" && calls == 2 && progress.Count == 1 && !progress[0].Contains("private-pipe-detail"),
            "a temporary IPC outage retries without losing authorization or disclosing the internal failure");

        periods.Clear();
        calls = 0;
        await Reject(() => WebLoginFlow.WaitAsync(server, Authorization(expires: now.AddSeconds(8).ToString("O")),
            () => { calls++; return Task.FromResult(JsonSerializer.SerializeToElement(new { status = "retry", retryAfterSeconds = 600 })); },
            _ => { }, CancellationToken.None, () => now, (period, _) => { periods.Add(period); now += period; return Task.CompletedTask; }),
            "已过期", "Retry-After longer than the remaining authorization lifetime expires without an early retry");
        check(calls == 1 && periods.SequenceEqual(new[] { 2, 6 }.Select(seconds => TimeSpan.FromSeconds(seconds))),
            "rate-limited polling sleeps only until the authorization deadline and never polls before Retry-After");

        foreach (var uri in new[] { "https://other.example/confirm", "//other.example/confirm", "/\\other.example/confirm", "https://user@zoo.example/confirm", "" })
            await Reject(() => WebLoginFlow.WaitAsync(server, Authorization(uri), () => throw new Exception("Unexpected poll"),
                _ => throw new Exception("Unexpected browser"), CancellationToken.None), "地址无效", "web login rejects unsafe authorization URI: " + uri);

        await Reject(() => WebLoginFlow.WaitAsync(server, Authorization(expires: "invalid"), () => throw new Exception("Unexpected poll"),
            _ => throw new Exception("Unexpected browser"), CancellationToken.None), "不完整", "malformed authorization cannot open a browser or start polling");
        await Reject(() => WebLoginFlow.WaitAsync(server, Authorization(expires: now.AddSeconds(-1).ToString("O")),
            () => throw new Exception("Unexpected poll"), _ => throw new Exception("Unexpected browser"), CancellationToken.None, () => now),
            "已过期", "expired authorization is rejected before browser launch");

        calls = 0;
        await Reject(() => WebLoginFlow.WaitAsync(server, Authorization(expires: now.AddSeconds(5).ToString("O")),
            () => { calls++; return Task.FromResult(pending); }, _ => { }, CancellationToken.None, () => now,
            (period, _) => { now += period; return Task.CompletedTask; }), "已过期", "local deadline stops pending authorization without polling forever");
        check(calls == 2, "local expiration does not issue another poll at or after the authorization deadline");
        await Reject(() => WebLoginFlow.WaitAsync(server, Authorization(),
            () => Task.FromResult(JsonSerializer.SerializeToElement(new { status = "expired" })), _ => { }, CancellationToken.None,
            () => now, (_, _) => Task.CompletedTask), "已过期", "server expiration provides a retryable login result");

        foreach (var invalid in new[] {
            JsonSerializer.SerializeToElement(new { pairingState = "paired", privacyAccepted = true }),
            JsonSerializer.SerializeToElement(new { status = "approved" }),
            JsonSerializer.SerializeToElement(new { accountId = "account-fixture", privacyAccepted = false }),
            JsonSerializer.SerializeToElement(new { accountId = "account-fixture", privacyAccepted = true, connectionState = "authorization_required" }) })
            await Reject(() => WebLoginFlow.WaitAsync(server, Authorization(), () => Task.FromResult(invalid), _ => { },
                CancellationToken.None, () => now, (_, _) => Task.CompletedTask), "账号身份", "web authorization requires a real consented account status, never a legacy pair or approval label");

        using var cancellation = new CancellationTokenSource();
        var latePoll = new TaskCompletionSource<JsonElement>();
        var pollStarted = new TaskCompletionSource();
        var cancelled = WebLoginFlow.WaitAsync(server, Authorization(), () => { pollStarted.SetResult(); return latePoll.Task; },
            _ => { }, cancellation.Token, () => now, (_, _) => Task.CompletedTask);
        await pollStarted.Task;
        cancellation.Cancel();
        try { await cancelled; check(false, "cancelled web login must stop"); }
        catch (OperationCanceledException) { check(true, "cancelling web login stops waiting even while a poll is in flight"); }
        latePoll.SetResult(account);
        check(cancelled.IsCanceled, "a late approved poll cannot complete the cancelled Desktop login flow");

        var activePoll = new TaskCompletionSource<JsonElement>();
        var activePollStarted = new TaskCompletionSource();
        var cancellations = new List<string>();
        const string originalId = "b462bd07-ed76-48c5-b6fa-42581147b69f";
        const string replacementId = "784ab60a-f46e-4b62-a37e-591562bf573f";
        var activeId = originalId;
        var session = new AgentSession(["--data-dir", Path.Combine(Path.GetTempPath(), "zoo-web-cancel-" + Guid.NewGuid().ToString("N")), "--fixed-server", server],
            async (operation, args, ct) =>
            {
                if (operation == "pollWebLogin") { activePollStarted.SetResult(); return await activePoll.Task.WaitAsync(ct); }
                if (operation != "cancelWebLogin") throw new Exception("Unexpected operation");
                var id = JsonSerializer.SerializeToElement(args).Text("authorizationId");
                cancellations.Add(id);
                if (id == activeId) activeId = "";
                return JsonSerializer.SerializeToElement(new { status = "cancelled" });
            }, () => throw new Exception("Cancellation cannot start another Agent"));
        var pollOperation = session.SendAsync("pollWebLogin");
        await activePollStarted.Task;
        await session.CancelWebLoginAsync(originalId).WaitAsync(TimeSpan.FromSeconds(2));
        check(!pollOperation.IsCompleted && activeId == "" && cancellations.SequenceEqual([originalId]),
            "explicit cancellation reaches the Agent immediately while the ordinary poll is still in flight");
        activeId = replacementId;
        await session.CancelWebLoginAsync(originalId);
        check(activeId == replacementId && cancellations.SequenceEqual([originalId, originalId]),
            "delayed cancellation cleanup retains the original authorization ID and cannot cancel a replacement attempt");
        activePoll.SetResult(pending);
        await pollOperation;

        await Reject(() => WebLoginFlow.WaitAsync(server, Authorization(), () => throw new Exception("Unexpected poll"),
            _ => throw new InvalidOperationException("browser unavailable"), CancellationToken.None, () => now),
            "browser unavailable", "browser launch failure stops the authorization flow so the UI can offer a fresh attempt");
    }
}
