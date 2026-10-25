namespace Zoo.Agent;

/// <summary>The shared website-origin boundary for IPC, local paths and API requests.</summary>
public static class AgentServerUrl
{
    public static string Normalize(string serverUrl)
    {
        if (!Uri.TryCreate(serverUrl.Trim(), UriKind.Absolute, out var uri) || !string.IsNullOrEmpty(uri.UserInfo) || (uri.Scheme != "https" && !(uri.Scheme == "http" && uri.IsLoopback)))
            throw new ArgumentException("服务器地址必须使用 HTTPS；本机开发服务可使用 HTTP。请勿在地址中填写账号密码。");
        // Settings accept a pasted room link, but APIs and pairing pages share
        // the website origin rather than a path below that HTML document.
        return uri.GetLeftPart(UriPartial.Authority);
    }
}
