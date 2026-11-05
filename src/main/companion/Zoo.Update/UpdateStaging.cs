// Shared with the Windows Framework bootstrap; keep C# 5 compatibility.
#if NET
#pragma warning disable CS8600, CS8602, CS8603, CS8604, CS8625, CA1416
#endif
using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

namespace Zoo.Update
{
    internal sealed class UpdateStaging
    {
        private const int AccessTimeoutMilliseconds = 3000;
        private readonly string root;
        internal UpdateStaging(string root) { this.root = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar); }

        private sealed class AccessException : IOException
        {
            internal AccessException(string path, Exception cause)
                : base("更新暂存文件仍无法访问。请关闭可能占用文件的程序，检查安装目录的写入权限后重试；原应用未被替换。\nWindows 错误代码：" +
                    (cause.HResult & 0xffff) + "\n文件：" + path, cause)
            { HResult = cause.HResult; }
        }
        private static bool IsAccessFailure(Exception error)
        {
            if (!(error is IOException) && !(error is UnauthorizedAccessException)) return false;
            if (error is InvalidDataException) return false;
            int code = error.HResult & 0xffff;
            return code == 5 || code == 32 || code == 33;
        }
        internal static T Access<T>(string path, Func<T> operation, CancellationToken token)
        {
            Stopwatch elapsed = Stopwatch.StartNew();
            while (true)
            {
                token.ThrowIfCancellationRequested();
                try { return operation(); }
                catch (Exception error)
                {
                    if (!IsAccessFailure(error)) throw;
                    token.ThrowIfCancellationRequested();
                    int remaining = AccessTimeoutMilliseconds - (int)elapsed.ElapsedMilliseconds;
                    if (remaining <= 0) throw new AccessException(path, error);
                    if (token.WaitHandle.WaitOne(Math.Min(100, remaining))) token.ThrowIfCancellationRequested();
                }
            }
        }
        internal static void Access(string path, Action operation, CancellationToken token)
        {
            Access<object>(path, delegate { operation(); return null; }, token);
        }
        internal static bool Matches(string path, UpdateFile file, CancellationToken token)
        {
            return Access(path, delegate { return UpdateSecurity.Matches(path, file); }, token);
        }
        private void AssertPath(string path)
        {
            string full = Path.GetFullPath(path);
            if (!String.Equals(full, root, StringComparison.OrdinalIgnoreCase) &&
                !full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("更新暂存路径越界。");
            UpdateSecurity.AssertNoLinks(path);
        }
        private void ClearReadOnly(string path)
        {
            AssertPath(path);
            FileAttributes attributes;
            try { attributes = File.GetAttributes(path); }
            catch (FileNotFoundException) { return; }
            catch (DirectoryNotFoundException) { return; }
            if ((attributes & FileAttributes.ReadOnly) != 0) File.SetAttributes(path, attributes & ~FileAttributes.ReadOnly);
        }
        internal void ClearReadOnly(string path, CancellationToken token)
        {
            Access(path, delegate { ClearReadOnly(path); }, token);
        }
        private void DeleteFileNow(string path)
        {
            ClearReadOnly(path);
            if (File.Exists(path)) File.Delete(path);
        }
        internal void DeleteFile(string path, CancellationToken token)
        {
            Access(path, delegate { DeleteFileNow(path); }, token);
        }
        internal void DeleteDirectory(string path, CancellationToken token)
        {
            Access(path, delegate
            {
                AssertPath(path);
                UpdateSecurity.AssertTreeNoLinks(path);
                if (!Directory.Exists(path)) return;
                foreach (string file in Directory.GetFiles(path, "*", SearchOption.AllDirectories)) ClearReadOnly(file);
                foreach (string directory in Directory.GetDirectories(path, "*", SearchOption.AllDirectories)) ClearReadOnly(directory);
                ClearReadOnly(path);
                Directory.Delete(path, true);
            }, token);
        }
        internal void CreateDirectory(string path, CancellationToken token)
        {
            Access(path, delegate { AssertPath(path); Directory.CreateDirectory(path); }, token);
        }
        internal void AtomicWrite(string path, byte[] bytes, CancellationToken token)
        {
            Access(path, delegate
            {
                AssertPath(path);
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                string temporary = path + ".tmp";
                DeleteFileNow(temporary);
                using (FileStream output = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
                { output.Write(bytes, 0, bytes.Length); output.Flush(true); }
                ClearReadOnly(path);
                if (File.Exists(path)) File.Replace(temporary, path, null);
                else File.Move(temporary, path);
            }, token);
        }
        internal void Copy(string source, string target, CancellationToken token)
        {
            Access(target, delegate
            {
                DeleteFileNow(target);
                UpdateSecurity.AssertNoLinks(source);
                using (FileStream input = new FileStream(source, FileMode.Open, FileAccess.Read, FileShare.Read))
                using (FileStream output = new FileStream(target, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536, FileOptions.WriteThrough))
                { input.CopyTo(output); output.Flush(true); }
            }, token);
        }
        internal FileStream OpenDownload(string path, CancellationToken token)
        {
            return Access(path, delegate { AssertPath(path); return new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None); }, token);
        }
        internal void MoveDownload(string partial, string target, CancellationToken token)
        {
            Access(target, delegate { AssertPath(partial); AssertPath(target); File.Move(partial, target); }, token);
        }
        // Cleanup must not hide the original validation/cancellation error or
        // delay cancellation on a scanner lock. A later prepare retries it.
        internal void CleanupPartial(string path)
        {
            try { DeleteFileNow(path); }
            catch (Exception error) { if (!IsAccessFailure(error)) throw; }
        }
    }
}
