using Zoo.Collector.Windows;

internal static class MetadataReadScheduleChecks
{
    public static void Run(Action<bool, string> check)
    {
        var schedule = new MetadataReadSchedule();
        var now = DateTimeOffset.UtcNow;
        check(!schedule.TryBegin("process:lobby", now), "Allow startup caches two seconds to initialize.");
        check(schedule.TryBegin("process:lobby", now.AddSeconds(2)), "Metadata is eligible in lobby without a game or fresh log line.");
        for (var n = 1; n <= 10; n++)
            check(schedule.TryBegin("process:lobby", now.AddSeconds(n * 100)), "Missing startup metadata keeps retrying beyond six attempts.");
        schedule.Complete(true, now.AddSeconds(1000));
        check(!schedule.TryBegin("process:lobby", now.AddSeconds(1001)), "Complete metadata uses a lower polling frequency.");
        check(!schedule.TryBegin("process:game:playing", now.AddSeconds(1002)), "New game resets the startup schedule.");
        check(schedule.TryBegin("process:game:playing", now.AddSeconds(1004)), "New game reads metadata without waiting for the old lobby timer.");
        check(!schedule.TryBegin("process:game:ended", now.AddSeconds(1005)), "End of game schedules a fresh rating read.");
        check(schedule.TryBegin("process:game:ended", now.AddSeconds(1007)), "End of game rating read occurs after short cache delay.");
    }
}
