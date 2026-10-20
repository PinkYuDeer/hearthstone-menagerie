namespace Zoo.Agent;

public static class AgentBuild
{
    public static string Version => typeof(AgentBuild).Assembly.GetName().Version?.ToString(3) ?? "0.1.2";
}
