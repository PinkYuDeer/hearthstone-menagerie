using System.Text.Json;
using Zoo.Agent;

namespace Zoo.Desktop;

// The service origin belongs to deployment, while user data remains outside app/.
public static class WorkspaceLaunch
{
    public static string[] ResolveArguments(string[] arguments, string directory)
    {
        var deploymentFile = Path.Combine(directory, "deployment.json");
        if (!File.Exists(deploymentFile)) return arguments;
        using var document = JsonDocument.Parse(File.ReadAllText(deploymentFile));
        var result = arguments.ToList();
        var server = CollectorApi.NormalizeServerUrl(document.RootElement.GetProperty("serverUrl").GetString()!);
        foreach (var key in new[] { "--server", "--fixed-server" })
        {
            if (AgentSession.ArgumentValue(arguments, key) is { } requested && CollectorApi.NormalizeServerUrl(requested) != server)
                throw new InvalidOperationException("此伴侣的网站地址由发布配置固定，不能更换服务器。");
        }
        if (AgentSession.ArgumentValue(arguments, "--fixed-server") is null)
        {
            result.Add("--fixed-server");
            result.Add(server);
        }
        var packageDirectory = new DirectoryInfo(directory).Parent!.FullName;
        var userConfig = Path.Combine(packageDirectory, "Zoo.config.json");
        if (File.Exists(userConfig))
        {
            using var config = JsonDocument.Parse(File.ReadAllText(userConfig));
            if (AgentSession.ArgumentValue(arguments, "--data-dir") is null &&
                config.RootElement.TryGetProperty("dataDirectory", out var data) &&
                !string.IsNullOrWhiteSpace(data.GetString()))
            {
                result.Add("--data-dir");
                result.Add(Path.GetFullPath(data.GetString()!, packageDirectory));
            }
        }
        if (!result.Contains("--connect")) result.Add("--connect");
        if (!result.Contains("--from-now")) result.Add("--from-now");
        return result.ToArray();
    }
}
