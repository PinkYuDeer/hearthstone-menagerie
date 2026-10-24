using System.Security.Cryptography;

namespace Zoo.Agent;

/// <summary>The only startup diagnostics that may cross the child stderr boundary.</summary>
public static class AgentStartupErrors
{
    public const string Prefix = "ZOO_AGENT_STARTUP:";
    public const string Unknown = "START_FAILED";

    public static bool IsKnown(string code) => code is "SERVER_SCOPE_MISMATCH" or "DATA_IN_USE" or
        "DATA_RETIRED" or "ACCESS_DENIED" or "CREDENTIAL_UNAVAILABLE" or "INVALID_CONFIGURATION" or
        "LOCAL_STORAGE_FAILED" or Unknown;

    public static string CodeFor(Exception error)
    {
        if (error is StartupFailureException failure) return failure.Code;
        if (error is UnauthorizedAccessException) return "ACCESS_DENIED";
        if (error is System.ComponentModel.Win32Exception native)
            return native.NativeErrorCode switch { 5 => "ACCESS_DENIED", 2 or 3 or 193 => "INVALID_CONFIGURATION", _ => Unknown };
        if (error is CryptographicException) return "CREDENTIAL_UNAVAILABLE";
        if (error is ArgumentException or System.Text.Json.JsonException) return "INVALID_CONFIGURATION";
        if (error is IOException || error.GetType().Name == "SqliteException") return "LOCAL_STORAGE_FAILED";
        return Unknown;
    }

    public static string Record(Exception error) => Prefix + CodeFor(error);
}

/// <summary>A startup fence with a fixed, safe transport code.</summary>
public sealed class StartupFailureException : InvalidOperationException
{
    public string Code { get; }

    public StartupFailureException(string code, string message, Exception? innerException = null)
        : base(message, innerException)
    {
        Code = AgentStartupErrors.IsKnown(code) ? code : AgentStartupErrors.Unknown;
    }
}
