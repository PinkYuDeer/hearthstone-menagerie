using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace Zoo.Platform.Mac;

public sealed class MacLocalChannels : ILocalChannels
{
    [DllImport("libSystem.B.dylib")]
    private static extern uint geteuid();

    [DllImport("libSystem.B.dylib")]
    private static extern int getpeereid(SafePipeHandle socket, out uint uid, out uint gid);

    public string CurrentUserKey => geteuid().ToString(System.Globalization.CultureInfo.InvariantCulture);

    // Darwin sockaddr_un paths have a 104-byte ceiling. TMPDIR + a Desktop pipe name can exceed it.
    private string SocketPath(string name)
    {
        var hash = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(name)));
        return $"/tmp/zoo-{CurrentUserKey}-{hash}";
    }

    public NamedPipeServerStream CreateServer(string name, int maxInstances) =>
        new(SocketPath(name), PipeDirection.InOut, maxInstances, PipeTransmissionMode.Byte,
            PipeOptions.CurrentUserOnly | PipeOptions.Asynchronous);

    public NamedPipeClientStream CreateClient(string name) =>
        new(".", SocketPath(name), PipeDirection.InOut, PipeOptions.CurrentUserOnly | PipeOptions.Asynchronous);

    public bool IsOwnedByCurrentUser(PipeStream pipe) =>
        pipe.IsConnected && getpeereid(pipe.SafePipeHandle, out var uid, out _) == 0 && uid == geteuid();
}
