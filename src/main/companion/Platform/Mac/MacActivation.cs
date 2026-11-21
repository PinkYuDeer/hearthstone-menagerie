using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace Zoo.Platform.Mac;

public sealed class MacActivation : IAppActivation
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

    private static string LockPath(string name)
    {
        var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Zoo", "Locks");
        Directory.CreateDirectory(folder, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        return Path.Combine(folder, Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(name))));
    }

    public IDisposable? TryAcquireInstance(string name)
    {
        var file = fopen(LockPath(name), "a+e");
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
        var lease = TryAcquireInstance("signal:" + name) ?? throw new InvalidOperationException("重启确认信号已存在。");
        string path = LockPath("signal:" + name) + ".ready";
        try
        {
            // A crashed creator may leave a flag. New opens must see this generation's inode.
            File.Delete(path);
            var stream = new FileStream(path, new FileStreamOptions {
                Mode = FileMode.CreateNew, Access = FileAccess.ReadWrite, Share = FileShare.ReadWrite | FileShare.Delete,
                UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite
            });
            return new Signal(stream, lease);
        }
        catch { lease.Dispose(); throw; }
    }

    public IReadySignal OpenReadySignal(string name)
    {
        using var unused = TryAcquireInstance("signal:" + name);
        if (unused is not null) throw new WaitHandleCannotBeOpenedException();
        string path = LockPath("signal:" + name) + ".ready";
        try { return new Signal(new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite | FileShare.Delete)); }
        catch (FileNotFoundException) { throw new WaitHandleCannotBeOpenedException(); }
    }

    private sealed class Signal(FileStream stream, IDisposable? owner = null) : IReadySignal
    {
        private int disposed;
        public void Set() => RandomAccess.Write(stream.SafeFileHandle, [1], 0);

        public bool Wait(TimeSpan timeout)
        {
            var clock = Stopwatch.StartNew();
            Span<byte> flag = stackalloc byte[1];
            while (true)
            {
                if (RandomAccess.Read(stream.SafeFileHandle, flag, 0) == 1 && flag[0] == 1) return true;
                if (timeout != Timeout.InfiniteTimeSpan && clock.Elapsed >= timeout) return false;
                Thread.Sleep(10);
            }
        }

        public void Dispose()
        {
            if (Interlocked.Exchange(ref disposed, 1) != 0) return;
            try { if (owner is not null) File.Delete(stream.Name); }
            finally { stream.Dispose(); owner?.Dispose(); }
        }
    }
}
