using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace Zoo.Platform.Mac;

public sealed class MacFileIdentity : IFileIdentity
{
    // Darwin 64-bit struct stat (sys/stat.h). Read the open handle across rotation.
    [StructLayout(LayoutKind.Explicit, Size = 144)]
    private struct Stat
    {
        [FieldOffset(0)] public int Device;
        [FieldOffset(6)] public ushort Links;
        [FieldOffset(8)] public ulong Inode;
    }

    [DllImport("libSystem.B.dylib", EntryPoint = "fstat$INODE64", SetLastError = true)]
    private static extern int IntelStat(SafeFileHandle file, out Stat stat);

    [DllImport("libSystem.B.dylib", EntryPoint = "fstat", SetLastError = true)]
    private static extern int ArmStat(SafeFileHandle file, out Stat stat);

    private static Stat Information(FileStream stream)
    {
        int status = RuntimeInformation.ProcessArchitecture == Architecture.Arm64
            ? ArmStat(stream.SafeFileHandle, out var stat) : IntelStat(stream.SafeFileHandle, out stat);
        if (status != 0) throw new IOException("无法取得炉石日志的文件身份。", new Win32Exception(Marshal.GetLastPInvokeError()));
        return stat;
    }

    public string Read(FileStream stream)
    {
        var stat = Information(stream);
        return $"mac:{stat.Device:x8}:{stat.Inode:x16}";
    }

    public int? LinkCount(FileStream stream) => Information(stream).Links;
}
