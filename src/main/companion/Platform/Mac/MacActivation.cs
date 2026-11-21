using System.Diagnostics;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;


namespace Zoo.Platform.Mac;

public sealed class MacActivation(ILocalChannels channels) : IAppActivation
{
    public bool RegisterBrowserCallback(string scheme, string description, string launcherPath)
    {
        Trace.TraceWarning("Mac 暂不支持浏览器唤醒；授权后请返回伴侣。");
        return false;
    }

    [DllImport("libSystem.B.dylib", SetLastError = true)]
    private static extern int flock(int file, int operation);
    [DllImport("libSystem.B.dylib", SetLastError = true)]
    private static extern IntPtr fopen(string path, string mode);
    [DllImport("libSystem.B.dylib")]
    private static extern int fileno(IntPtr stream);
    [DllImport("libSystem.B.dylib")]
    private static extern int fclose(IntPtr stream);

    private sealed class Lease() : SafeHandle(IntPtr.Zero, true)
    {
        public override bool IsInvalid => handle == IntPtr.Zero;
        protected override bool ReleaseHandle() => fclose(handle) == 0;
        public static Lease Own(IntPtr file)
        {
            var lease = new Lease();
            lease.SetHandle(file);
            return lease;
        }
    }

    public IDisposable? TryAcquireInstance(string name)
    {
        var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "Locks");
        Directory.CreateDirectory(folder);
        var key = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(name)));
        var file = fopen(Path.Combine(folder, key), "a+e");
        if (file == IntPtr.Zero) throw new IOException($"无法打开伴侣单实例锁（{Marshal.GetLastPInvokeError()}）。");
        var lease = Lease.Own(file);
        if (flock(fileno(file), 2 | 4) == 0) return lease;
        int error = Marshal.GetLastPInvokeError();
        lease.Dispose();
        if (error == 35) return null; // EWOULDBLOCK on Darwin
        throw new IOException($"无法取得伴侣单实例锁（{error}）。");
    }

    public IReadySignal CreateReadySignal(string name)
    {
        try { return new Listener(channels.CreateServer(name, 1)); }
        catch (IOException e) { throw new InvalidOperationException("无法创建重启确认通道。", e); }
    }

    public IReadySignal OpenReadySignal(string name)
    {
        var pipe = channels.CreateClient(name);
        try
        {
            pipe.Connect(1500);
            if (!channels.IsOwnedByCurrentUser(pipe)) throw new UnauthorizedAccessException();
            return new Sender(pipe);
        }
        catch (TimeoutException) { pipe.Dispose(); throw new WaitHandleCannotBeOpenedException(); }
        catch { pipe.Dispose(); throw; }
    }

    private sealed class Sender(NamedPipeClientStream pipe) : IReadySignal
    {
        public void Set() { pipe.WriteByte(1); pipe.Flush(); }
        public bool Wait(TimeSpan timeout) => throw new InvalidOperationException("发送端不能等待重启信号。");
        public void Dispose() => pipe.Dispose();
    }

    private sealed class Listener(NamedPipeServerStream pipe) : IReadySignal
    {
        public void Set() => throw new InvalidOperationException("接收端不能发送重启信号。");
        public bool Wait(TimeSpan timeout)
        {
            using var timer = new CancellationTokenSource(timeout);
            try
            {
                if (!pipe.IsConnected) pipe.WaitForConnectionAsync(timer.Token).GetAwaiter().GetResult();
                byte[] signal = new byte[1];
                return pipe.ReadAsync(signal, timer.Token).AsTask().GetAwaiter().GetResult() == 1 && signal[0] == 1;
            }
            catch (OperationCanceledException) { return false; }
        }
        public void Dispose() => pipe.Dispose();
    }
}
