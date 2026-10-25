using System.Text.Json;

namespace Zoo.Agent;

public static class AgentPaths
{
    public static string DefaultDataDirectory => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "Agent");
    public static string DataDirectoryForServer(string serverUrl)
    {
        var origin = AgentServerUrl.Normalize(serverUrl);
        var key = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(origin)))[..24];
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "Sites", key, "Agent");
    }
    public static string ResolveDataDirectory(string? explicitDirectory, string? fixedServerUrl) => Path.GetFullPath(
        explicitDirectory ?? (fixedServerUrl is null ? DefaultDataDirectory : DataDirectoryForServer(fixedServerUrl)));
    public static string DeploymentDataDirectory(string packageDirectory)
    {
        var file = Path.Combine(packageDirectory, "app", "deployment.json");
        if (!File.Exists(file)) return DefaultDataDirectory;
        using var document = JsonDocument.Parse(File.ReadAllBytes(file));
        if (document.RootElement.ValueKind != JsonValueKind.Object ||
            !document.RootElement.TryGetProperty("serverUrl", out var server) || server.ValueKind != JsonValueKind.String)
            throw new InvalidDataException("伴侣的固定网站配置缺失，未连接或更改本地数据。");
        return DataDirectoryForServer(server.GetString()!);
    }
}

public static class AgentJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
    public static JsonElement Element(object? value) => JsonSerializer.SerializeToElement(value, Options);
}

