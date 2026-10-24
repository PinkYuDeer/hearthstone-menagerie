using System.Text.Json;
using Zoo.Desktop;

internal static class AgentExitChecks
{
    public static async Task RunAsync(Action<bool, string> check)
    {
        static JsonElement Json(string value) => JsonSerializer.Deserialize<JsonElement>(value);
        var operations = new List<string>();
        var running = true;
        await AgentExit.StopAndShutdownAsync(operation =>
        {
            operations.Add(operation);
            if (operation == "stop") return System.Threading.Tasks.Task.FromResult(Json("""{"captureEnabled":false}"""));
            if (operation == "getStatus") return System.Threading.Tasks.Task.FromResult(Json("""{"pendingFrames":0}"""));
            running = false;
            return System.Threading.Tasks.Task.FromResult(Json("""{"shuttingDown":true}"""));
        }, () => running);
        check(operations.SequenceEqual(["stop", "getStatus", "shutdown"]), "exit stops capture, drains the journal, then requests Agent shutdown");

        operations.Clear();
        var pendingChecks = 0;
        running = true;
        await AgentExit.StopAndShutdownAsync(operation =>
        {
            operations.Add(operation);
            if (operation == "stop") return System.Threading.Tasks.Task.FromResult(Json("""{"captureEnabled":false}"""));
            if (operation == "getStatus")
                return System.Threading.Tasks.Task.FromResult(Json(pendingChecks++ == 0 ? """{"pendingFrames":2}""" : """{"pendingFrames":0}"""));
            running = false;
            return System.Threading.Tasks.Task.FromResult(Json("""{"shuttingDown":true}"""));
        }, () => running);
        check(operations.SequenceEqual(["stop", "getStatus", "getStatus", "shutdown"]), "exit waits for pending semantic events to drain before shutdown");

        foreach (var stopped in new[] { """{"captureEnabled":true}""", "{}" })
        {
            operations.Clear();
            try
            {
                await AgentExit.StopAndShutdownAsync(operation => { operations.Add(operation); return System.Threading.Tasks.Task.FromResult(Json(stopped)); }, () => true);
                check(false, "unconfirmed stop must reject application exit");
            }
            catch (InvalidOperationException) { check(operations.SequenceEqual(["stop"]), "unconfirmed stop preserves tray and never requests shutdown"); }
        }
        try
        {
            await AgentExit.StopAndShutdownAsync(operation => System.Threading.Tasks.Task.FromResult(
                Json(operation == "stop" ? """{"captureEnabled":false}""" : "{}")), () => false);
            check(false, "missing shutdown acknowledgement must reject application exit");
        }
        catch (InvalidOperationException) { check(true, "missing shutdown acknowledgement cannot be reported as a successful exit"); }

        operations.Clear();
        running = true;
        await AgentExit.ShutdownForUpdateAsync(operation =>
        {
            operations.Add(operation);
            if (operation != "shutdownForUpdate") throw new Exception("Update must not stop the parser or drain the network queue.");
            running = false;
            return System.Threading.Tasks.Task.FromResult(Json("""{"shuttingDown":true,"pendingFrames":400}"""));
        }, () => running);
        check(operations.SequenceEqual(["shutdownForUpdate"]), "update exits with a nonempty durable queue without stop, phase lookup or network drain");
        foreach (var response in new[] { "{}", "{\"shuttingDown\":false}" })
        {
            try
            {
                await AgentExit.ShutdownForUpdateAsync(_ => System.Threading.Tasks.Task.FromResult(Json(response)), () => false);
                check(false, "update requires the local durability and exit acknowledgement");
            }
            catch (InvalidOperationException) { check(true, "an unacknowledged update shutdown preserves the application"); }
        }

        var directory = Path.GetFullPath(Path.Combine("outputs", "zoo-exit-check-" + Guid.NewGuid()));
        Directory.CreateDirectory(directory);
        var cache = Path.Combine(directory, "pending-cache.bin");
        var lockPath = Path.Combine(directory, "agent.lock");
        try
        {
            File.WriteAllText(cache, "saved pending evidence");
            check(!AgentExit.IsRunning(directory), "absent lock confirms there is no local Agent");
            await AgentExit.StopAndShutdownAsync(_ => throw new TimeoutException(), () => AgentExit.IsRunning(directory));
            using (var heldLock = new FileStream(lockPath, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None))
            {
                check(AgentExit.IsRunning(directory), "held Agent lock prevents assuming a disconnected backend stopped");
                try
                {
                    await AgentExit.StopAndShutdownAsync(_ => throw new TimeoutException(), () => AgentExit.IsRunning(directory));
                    check(false, "unresponsive live Agent must preserve application and report error");
                }
                catch (TimeoutException) { check(true, "unresponsive live Agent preserves application and reports error"); }
            }
            await AgentExit.ShutdownForUpdateAsync(_ => throw new TimeoutException(), () => AgentExit.IsRunning(directory));
            await AgentExit.StopAndShutdownAsync(_ => throw new IOException(), () => AgentExit.IsRunning(directory));
            check(File.ReadAllText(cache) == "saved pending evidence", "exit keeps previously saved local cache intact");
        }
        finally { File.Delete(cache); File.Delete(lockPath); Directory.Delete(directory); }
    }
}
