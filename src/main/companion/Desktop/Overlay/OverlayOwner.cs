using System.Diagnostics;
using System.Globalization;

namespace Zoo.Desktop;

public static class OverlayOwner
{
    public static bool IsAlive(string[] arguments)
    {
        var id = AgentSession.ArgumentValue(arguments, "--owner-pid");
        var start = AgentSession.ArgumentValue(arguments, "--owner-start-ticks");
        // Standalone overlays remain supported; owned overlays follow their exact parent lifetime.
        if (id is null && start is null) return true;
        if (!int.TryParse(id, NumberStyles.None, CultureInfo.InvariantCulture, out var pid) || pid <= 0 ||
            !long.TryParse(start, NumberStyles.None, CultureInfo.InvariantCulture, out var ticks) || ticks <= 0) return false;
        try { using var process = Process.GetProcessById(pid); return !process.HasExited && process.StartTime.ToUniversalTime().Ticks == ticks; }
        catch (ArgumentException) { return false; }
        catch (InvalidOperationException) { return false; }
        catch (System.ComponentModel.Win32Exception) { return false; }
    }
}
