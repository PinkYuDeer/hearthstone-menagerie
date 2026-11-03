using System.Diagnostics;
using System.Reflection;
using System.Text.Json;
using Zoo.Update;

// The production NET update engine, driven without UI, accounts or installation.
// Timeout overrides are reflection-only fixture controls, never product options.
var engine = new UpdateEngine(args[0]);
var watch = Stopwatch.StartNew();
var transport = typeof(UpdateEngine).Assembly.GetType("Zoo.Update.UpdateTransport");
void SetTimeout(string name, int value)
{
    var field = transport?.GetField(name, BindingFlags.Static | BindingFlags.NonPublic);
    if (field is not null) field.SetValue(null, value);
    else transport?.GetProperty(name, BindingFlags.Static | BindingFlags.NonPublic)?.SetValue(null, value);
}
SetTimeout("IdleTimeoutMilliseconds", int.Parse(args[2]));
SetTimeout("RequestTimeoutMilliseconds", int.Parse(args[3]));
var accessTokens = JsonSerializer.Deserialize<string[]>(Environment.GetEnvironmentVariable("ZOO_TEST_UPDATE_ACCESS_SEQUENCE") ?? "null")
    ?? new[] { Environment.GetEnvironmentVariable("ZOO_TEST_UPDATE_ACCESS") };
var accessRequests = 0;
if (Environment.GetEnvironmentVariable("ZOO_TEST_UPDATE_ANONYMOUS") != "true")
    engine.DownloadAccessProvider = () => accessTokens[Math.Min(accessRequests++, accessTokens.Length - 1)];
using var cancellation = new CancellationTokenSource();
var cancelOnBody = args[1] == "cancel";
var cancelScheduled = false;
long downloaded = 0;
var progressEvents = new List<object>();
string phase = "check";
try
{
    var release = engine.Check(cancellation.Token) ?? throw new Exception("Expected a newer release.");
    if (args[1] != "check")
    {
        phase = "prepare";
        engine.Prepare(release, progress =>
        {
            downloaded = progress.CompletedBytes;
            progressEvents.Add(new { phase = progress.Phase, fileName = progress.FileName,
                completedBytes = progress.CompletedBytes, totalBytes = progress.TotalBytes,
                preparedBytes = progress.PreparedBytes });
            if (cancelOnBody && !cancelScheduled && progress.Phase == "downloading" &&
                progress.FileName == "z-pending.dat" && downloaded > 0)
            {
                cancelScheduled = true;
                Console.WriteLine(JsonSerializer.Serialize(new { status = "cancel-scheduled", downloaded,
                    elapsedMs = watch.ElapsedMilliseconds }));
                cancellation.CancelAfter(100);
            }
        }, cancellation.Token);
    }
    Console.WriteLine(JsonSerializer.Serialize(new { status = "ready", phase, elapsedMs = watch.ElapsedMilliseconds,
        downloaded, checkDownloadBytes = release.DownloadBytes, useGlobal = RuntimeDeployment.UseGlobal(release.Manifest),
        build = release.Manifest.Build, progressEvents, accessRequests, deadlineOverridesAvailable = transport is not null }));
}
catch (Exception error)
{
    // Acquiring here also verifies cancellation/failure released the install lock.
    using (engine.Acquire()) { }
    Console.WriteLine(JsonSerializer.Serialize(new {
        status = error is OperationCanceledException ? "cancelled" : "error", phase,
        elapsedMs = watch.ElapsedMilliseconds, downloaded, errorType = error.GetType().Name,
        message = error.Message, cancelScheduled, progressEvents, accessRequests, deadlineOverridesAvailable = transport is not null }));
}
