namespace Zoo.Collector.Windows;

internal static class IdentityLibraryLocator
{
    public static string? Find(string? configuredDirectory, string baseDirectory)
    {
        var candidates = new List<string>();
        // An explicit usable choice wins; an obsolete saved path must not disable automatic reading.
        if (!string.IsNullOrWhiteSpace(configuredDirectory)) candidates.Add(configuredDirectory);
        var external = Environment.GetEnvironmentVariable("ZOO_IDENTITY_LIBRARY_DIR");
        if (!string.IsNullOrWhiteSpace(external)) candidates.Add(external);
        // Development copies live in the shared work folder beside both repositories.
        var workRoot = Environment.GetEnvironmentVariable("ZOO_WORK_ROOT");
        if (!string.IsNullOrWhiteSpace(workRoot)) candidates.Add(Path.Combine(workRoot, "dependencies", "IdentityLibraries"));
        candidates.Add(Path.Combine(baseDirectory, "IdentityLibraries"));
        var directory = new DirectoryInfo(baseDirectory);
        for (var depth = 0; depth < 9 && directory is not null; depth++, directory = directory.Parent)
        {
            candidates.Add(Path.Combine(directory.FullName, "IdentityLibraries"));
            candidates.Add(Path.Combine(directory.FullName, "zoo-work", "dependencies", "IdentityLibraries"));
            candidates.Add(Path.Combine(directory.FullName, "bg_tool 0.5.8"));
            candidates.Add(Path.Combine(directory.FullName, "tools", "battle-collector", "bg_tool 0.5.8"));
        }
        foreach (var candidate in candidates)
        {
            try
            {
                if (File.Exists(Path.Combine(candidate, "HearthMirror.dll")) &&
                    File.Exists(Path.Combine(candidate, "untapped-scry-dotnet.dll")))
                    return Path.GetFullPath(candidate);
            }
            catch (Exception ex) when (ex is ArgumentException or NotSupportedException or IOException or UnauthorizedAccessException) { }
        }
        return null;
    }
}
