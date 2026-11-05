using System.Security.Cryptography;
using System.Text;

namespace Zoo.Agent;

/// <summary>Local-only context for joining files from one game log directory.</summary>
internal static class SemanticSourceContext
{
    public static string SessionId(string sourcePath)
    {
        string directory = Path.GetDirectoryName(Path.GetFullPath(sourcePath))
            ?? throw new ArgumentException("日志来源缺少目录。", nameof(sourcePath));
        directory = Path.TrimEndingDirectorySeparator(directory);
        if (OperatingSystem.IsWindows()) directory = directory.ToUpperInvariant();
        // Expose neither the game installation nor the Windows user directory
        // to the portable parser. This is a local file-group key, never a game
        // UUID and never an account identity or an upload field.
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(directory)));
    }
}
