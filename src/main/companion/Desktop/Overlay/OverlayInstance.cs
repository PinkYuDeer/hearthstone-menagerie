namespace Zoo.Desktop;

// Acquired before Avalonia starts and held on the entry thread until it exits.
// A process-local flag or button debounce cannot guard concurrent launches.
internal sealed class OverlayInstance : IDisposable
{
    private IDisposable? instance;

    internal bool IsPrimary => instance is not null;

    internal OverlayInstance(string dataDirectory, string serverUrl, ICompanionPlatform platform)
    {
        string name = CompanionActivation.PipeName(dataDirectory, serverUrl, platform.Channels.CurrentUserKey) + ".Overlay";
        instance = platform.Activation.TryAcquireInstance(name);
    }

    public void Dispose()
    {
        instance?.Dispose();
        instance = null;
    }
}
