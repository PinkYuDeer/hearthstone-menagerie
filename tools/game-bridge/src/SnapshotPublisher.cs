using System;
using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace Zoo.GameBridge
{
    public sealed class SnapshotPublisher
    {
        private readonly string path;
        private string? lastContent;
        private DateTimeOffset lastWrite;
        public SnapshotPublisher(string path) { this.path = Path.GetFullPath(path); }

        public bool Publish(IdentitySnapshot snapshot, DateTimeOffset now, bool force = false)
        {
            snapshot.ObservedAt = null;
            var content = SnapshotJson.Serialize(snapshot);
            if (!force && content == lastContent && now - lastWrite < TimeSpan.FromSeconds(2)) return false;
            snapshot.ObservedAt = now.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture);
            var json = SnapshotJson.Serialize(snapshot);
            AtomicWrite(path, json);
            lastContent = content;
            lastWrite = now;
            return true;
        }

        private static void AtomicWrite(string destination, string text)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
            var temporary = destination + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    var bytes = new UTF8Encoding(false).GetBytes(text);
                    stream.Write(bytes, 0, bytes.Length);
                    stream.Flush();
                }
                // File.Replace is absent from the game's trimmed Mono profile.
                // A same-directory Windows rename keeps readers on either the
                // complete previous snapshot or the complete new snapshot.
                var replaced = File.Exists(destination)
                    ? ReplaceFile(destination, temporary, null, 0, IntPtr.Zero, IntPtr.Zero)
                    : MoveFileEx(temporary, destination, 0x1 | 0x8);
                if (!replaced)
                    throw new Win32Exception(Marshal.GetLastWin32Error());
            }
            finally { if (File.Exists(temporary)) File.Delete(temporary); }
        }

        [DllImport("kernel32.dll", EntryPoint = "MoveFileExW", CharSet = CharSet.Unicode, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool MoveFileEx(string existing, string replacement, int flags);

        [DllImport("kernel32.dll", EntryPoint = "ReplaceFileW", CharSet = CharSet.Unicode, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool ReplaceFile(string destination, string replacement, string? backup, int flags, IntPtr exclude, IntPtr reserved);
    }
}
