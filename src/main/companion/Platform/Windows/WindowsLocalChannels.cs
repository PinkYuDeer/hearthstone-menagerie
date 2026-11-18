using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;

namespace Zoo.Platform.Windows;

/// <summary>
/// 管道只授权给当前账户的 SID。CurrentUserOnly 在 Windows 上比较的是令牌的属主，
/// 提权时那可能是管理员组，所以连接后改为核对管道属主与账户 SID。
/// </summary>
public sealed class WindowsLocalChannels : ILocalChannels
{
    public string CurrentUserKey
    {
        get
        {
            using var identity = WindowsIdentity.GetCurrent();
            return identity.User?.Value ?? Environment.UserName;
        }
    }

    public NamedPipeServerStream CreateServer(string name, int maxInstances)
    {
        using var identity = WindowsIdentity.GetCurrent();
        var user = identity.User ?? throw new UnauthorizedAccessException("无法确认当前 Windows 账户。");
        var security = new PipeSecurity();
        security.SetOwner(user);
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        security.AddAccessRule(new PipeAccessRule(user, PipeAccessRights.FullControl, AccessControlType.Allow));
        return NamedPipeServerStreamAcl.Create(name, PipeDirection.InOut, maxInstances, PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous, 4096, 4096, security);
    }

    public NamedPipeClientStream CreateClient(string name) =>
        new(".", name, PipeDirection.InOut, PipeOptions.Asynchronous);

    public bool IsOwnedByCurrentUser(PipeStream pipe)
    {
        using var identity = WindowsIdentity.GetCurrent();
        return identity.User is not null && identity.User.Equals(pipe.GetAccessControl().GetOwner(typeof(SecurityIdentifier)));
    }
}
