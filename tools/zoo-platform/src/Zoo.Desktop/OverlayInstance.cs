namespace Zoo.Desktop;

// Acquired before Avalonia starts and held on the entry thread until it exits.
// A process-local flag or button debounce cannot guard concurrent launches.
internal sealed class OverlayInstance : IDisposable
{
    private readonly Mutex mutex;
    private bool owner;
    private bool disposed;

    internal bool IsPrimary => owner;

    internal OverlayInstance(string dataDirectory, string serverUrl)
    {
        string name = CompanionActivation.PipeName(dataDirectory, serverUrl) + ".Overlay";
        mutex = new Mutex(false, (OperatingSystem.IsWindows() ? "Local\\" : "") + name);
        try { owner = mutex.WaitOne(0); }
        catch (AbandonedMutexException) { owner = true; }
    }

    public void Dispose()
    {
        if (disposed) return;
        if (owner) { mutex.ReleaseMutex(); owner = false; }
        mutex.Dispose();
        disposed = true;
    }
}
