namespace Zoo.Collector.Windows;

// Startup can precede login and NetCache initialization. Failed reads keep retrying.
internal sealed class MetadataReadSchedule
{
    private string? _key;
    private int _attempts;
    private DateTimeOffset _next;
    public bool TryBegin(string key, DateTimeOffset now)
    {
        if (_key != key) { _key = key; _attempts = 0; _next = now.AddSeconds(2); }
        if (now < _next) return false;
        _attempts++;
        _next = now.AddSeconds(_attempts switch { 1 => 5, 2 => 10, 3 => 20, 4 => 45, _ => 90 });
        return true;
    }
    public void Complete(bool complete, DateTimeOffset now)
    {
        if (complete) _next = now.AddSeconds(300);
    }
}
