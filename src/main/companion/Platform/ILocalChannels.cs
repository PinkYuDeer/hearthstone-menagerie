using System.IO.Pipes;

namespace Zoo.Platform;

/// <summary>本机进程之间的通道：只允许当前系统账户连接。</summary>
public interface ILocalChannels
{
    /// <summary>当前系统账户的稳定标识，用于给通道命名。</summary>
    string CurrentUserKey { get; }

    /// <summary>建立只有当前账户能连接的服务端。</summary>
    NamedPipeServerStream CreateServer(string name, int maxInstances);

    /// <summary>建立客户端；连接后须用 <see cref="IsOwnedByCurrentUser"/> 核对对方。</summary>
    NamedPipeClientStream CreateClient(string name);

    /// <summary>已连接的通道是否属于当前账户。</summary>
    bool IsOwnedByCurrentUser(PipeStream pipe);
}
