namespace Zoo.Desktop;

// Download reports arrive per read buffer. Keep one snapshot for the UI timer
// instead of queuing thousands of dispatcher callbacks behind user input.
internal sealed class UpdateProgressBuffer : IProgress<CompanionUpdateProgress>
{
    private readonly object sync = new();
    private CompanionUpdateProgress? latest;

    public void Report(CompanionUpdateProgress value)
    {
        lock (sync) latest = value;
    }

    public CompanionUpdateProgress? Take()
    {
        lock (sync)
        {
            var value = latest;
            latest = null;
            return value;
        }
    }
}
