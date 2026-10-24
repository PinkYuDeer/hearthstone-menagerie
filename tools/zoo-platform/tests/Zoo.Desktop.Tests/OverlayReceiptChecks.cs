using System.Text.Json;
using Zoo.Desktop;

internal static class OverlayReceiptChecks
{
    public static void Run(Action<bool, string> check)
    {
        var session = new AgentSession(["--data-dir", Path.Combine(Path.GetTempPath(), "zoo-orb-receipt-fixture"), "--fixed-server", "http://127.0.0.1:4175"]);
        var surface = new TaskSurface(session, () => session.ServerUrl, _ => { });
        var task = JsonSerializer.SerializeToElement(new { taskId = "notice", actionRevision = 2, status = "open", roomId = "room" });
        check(surface.WithLocalReceipts([task])[0].Text("status") == "open", "unsubmitted orb task retains server open state");
        surface.RestorePending(JsonSerializer.SerializeToElement(new[] { new { taskId = "notice", actionRevision = 1, commandId = "pending-command" } }));
        check(surface.WithLocalReceipts([task])[0].Text("status") == "pending", "older revision pending receipt prevents a new actionable orb prompt");
        var other = JsonSerializer.SerializeToElement(new { taskId = "different", actionRevision = 2, status = "open" });
        check(surface.WithLocalReceipts([other])[0].Text("status") == "open", "pending receipt does not suppress a different task");
        surface.ClearPrivateState();
        check(surface.WithLocalReceipts([task])[0].Text("status") == "open", "room change clears local receipt projection");
        surface.RestorePending(JsonSerializer.SerializeToElement(new[] { new { taskId = "notice", actionRevision = 2, commandId = "pending-command" } }));
        check(surface.WithLocalReceipts([task])[0].Text("status") == "pending" && task.Text("status") == "open", "same revision receipt suppresses action without mutating server task");
    }
}
