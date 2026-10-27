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
            running = false;
            return System.Threading.Tasks.Task.FromResult(Json("""{"shuttingDown":true,"captureEnabled":false}"""));
        }, () => running);
        check(operations.SequenceEqual(["stop", "shutdown"]), "exit confirms stopped capture then requests durable Agent shutdown");

        operations.Clear();
        running = true;
        await AgentExit.StopAndShutdownAsync(operation =>
        {
            operations.Add(operation);
            if (operation == "stop") return System.Threading.Tasks.Task.FromResult(Json("""{"captureEnabled":false,"pendingFrames":400,"connectionState":"offline"}"""));
            if (operation == "getStatus") throw new Exception("Offline exit must not wait for delivery or query the remote receiver.");
            running = false;
            return System.Threading.Tasks.Task.FromResult(Json("""{"shuttingDown":true,"captureEnabled":false,"pendingFrames":400}"""));
        }, () => running);
        check(operations.SequenceEqual(["stop", "shutdown"]), "offline exit preserves a nonempty durable queue without waiting for upload");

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
        foreach (var response in new[] { "{}", """{"shuttingDown":true,"captureEnabled":true}""", """{"shuttingDown":true,"captureEnabled":null}""" })
        {
            try
            {
                await AgentExit.StopAndShutdownAsync(operation => System.Threading.Tasks.Task.FromResult(
                    Json(operation == "stop" ? """{"captureEnabled":false}""" : response)), () => false);
                check(false, "missing shutdown or stopped capture acknowledgement must reject application exit");
            }
            catch (InvalidOperationException) { check(true, "unconfirmed shutdown or stopped capture cannot be reported as a successful exit"); }
        }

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

        var workRoot = Environment.GetEnvironmentVariable("ZOO_WORK_ROOT")
            ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Documents", "ChatGPT", "zoo-work");
        var directory = Path.GetFullPath(Path.Combine(workRoot, "logs", "tests", "zoo-exit-check-" + Guid.NewGuid()));
        Directory.CreateDirectory(directory);
        var cache = Path.Combine(directory, "pending-cache.bin");
        var lockPath = Path.Combine(directory, "agent.lock");
        try
        {
            File.WriteAllText(cache, "saved pending evidence");
            check(!AgentExit.IsRunning(directory), "absent lock confirms there is no local Agent");
            await AgentExit.StopAndShutdownAsync(_ => throw new TimeoutException(), () => AgentExit.IsRunning(directory));
            var legacyLock = new FileStream(lockPath, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None);
            try
            {
                var legacyExit = AgentExit.StopAndShutdownAsync(operation => System.Threading.Tasks.Task.FromResult(
                    Json(operation == "stop" ? """{"captureEnabled":false}""" : """{"shuttingDown":true}""")),
                    () => AgentExit.IsRunning(directory));
                await System.Threading.Tasks.Task.Delay(150);
                check(!legacyExit.IsCompleted && AgentExit.IsRunning(directory),
                    "legacy shutdown without captureEnabled waits for the Agent's delayed lock release");
                legacyLock.Dispose();
                await legacyExit.WaitAsync(TimeSpan.FromSeconds(2));
                check(!AgentExit.IsRunning(directory), "legacy shutdown completes successfully after its held process lock is released");
            }
            finally { legacyLock.Dispose(); File.Delete(lockPath); }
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
            try
            {
                await AgentExit.StopAndShutdownAsync(operation => operation == "stop"
                    ? System.Threading.Tasks.Task.FromResult(Json("""{"captureEnabled":false}"""))
                    : throw new InvalidOperationException("Parsed evidence has not committed."), () => true);
                check(false, "volatile evidence rejection must preserve the application");
            }
            catch (InvalidOperationException) { check(true, "Agent durability rejection keeps the application available for retry"); }
            check(File.ReadAllText(cache) == "saved pending evidence", "exit keeps previously saved local cache intact");
            await AgentExitSessionChecks.RunAsync(directory, check);
        }
        finally { File.Delete(cache); File.Delete(lockPath); Directory.Delete(directory); }
    }
}
