// Shared with the Windows Framework bootstrap; keep C# 5 compatibility.
#if NET
#pragma warning disable CS8600, CS8602, CS8603, CS8604, CS8625, CA1416
#endif
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace Zoo.Update
{
    /// <summary>Replaces only this installation's other interactive-session processes.</summary>
    public static class CompanionProcesses
    {
        private const uint Query = 0x1000, Synchronize = 0x100000, Terminate = 1, Timeout = 258;
        private static readonly string[] Names = { "Zoo.Desktop", "Zoo.Agent", "Zoo.Collector.IdentityBridge" };

        // The optional callback must itself be bounded. The launcher can use the
        // installed Agent's shutdownForUpdate IPC command to flush pending work.
        // Authorization callbacks and update-worker invocations must not call this.
        public static void StopPrevious(string installationRoot, Action requestAgentShutdown)
        {
            string root = Path.GetFullPath(installationRoot).TrimEnd(Path.DirectorySeparatorChar);
            if (!Directory.Exists(root) || String.IsNullOrEmpty(Path.GetDirectoryName(root)))
                throw new InvalidDataException("伴侣安装目录无效，未结束其他进程。");
            AssertNoLinks(root);
            HashSet<int> excluded = Ancestors();
            uint session;
            if (!ProcessIdToSessionId((uint)Process.GetCurrentProcess().Id, out session))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            // A closing Desktop can briefly restart its Agent. A second scan
            // catches that child without extending the operation indefinitely.
            for (int pass = 0; pass < 2; pass++)
            {
                List<OwnedProcess> processes = Find(root, session, excluded);
                try
                {
                    if (processes.Count == 0) return;
                    foreach (OwnedProcess process in processes) process.CloseWindows();
                    if (requestAgentShutdown != null && processes.Exists(delegate(OwnedProcess process)
                        { return Path.GetFileName(process.Path).Equals("Zoo.Agent.exe", StringComparison.OrdinalIgnoreCase); }))
                        requestAgentShutdown();
                    WaitForExit(processes, 1500);
                    // Stop the UI before its background service, so an old UI
                    // cannot reconnect and start another Agent during replacement.
                    processes.Sort(delegate(OwnedProcess left, OwnedProcess right)
                        { return Order(left.Path).CompareTo(Order(right.Path)); });
                    foreach (OwnedProcess process in processes) process.Stop();
                    WaitForExit(processes, 2000);
                    foreach (OwnedProcess process in processes)
                        if (!process.Exited) throw new IOException("旧伴侣进程尚未退出，请稍后重试。Windows 错误代码：" + Marshal.GetLastWin32Error());
                }
                finally { foreach (OwnedProcess process in processes) process.Dispose(); }
            }
            List<OwnedProcess> remaining = Find(root, session, excluded);
            try
            {
                if (remaining.Count != 0) throw new IOException("旧伴侣进程仍在重启，未启动重复实例，请重试。");
            }
            finally { foreach (OwnedProcess process in remaining) process.Dispose(); }
        }

        public static void StopPrevious(string installationRoot) { StopPrevious(installationRoot, null); }

        private static int Order(string path)
        {
            string name = Path.GetFileName(path);
            return name.Equals("Zoo.Desktop.exe", StringComparison.OrdinalIgnoreCase) ? 0
                : name.Equals("Zoo.Agent.exe", StringComparison.OrdinalIgnoreCase) ? 2 : 1;
        }

        private static void WaitForExit(List<OwnedProcess> processes, int milliseconds)
        {
            Stopwatch watch = Stopwatch.StartNew();
            while (processes.Exists(delegate(OwnedProcess process) { return !process.Exited; }) && watch.ElapsedMilliseconds < milliseconds)
                Thread.Sleep(25);
        }

        internal static bool IsOwnedPath(string root, string path)
        {
            string full = Path.GetFullPath(path), prefix = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return false;
            string relative = full.Substring(prefix.Length);
            if (relative.IndexOf(Path.DirectorySeparatorChar) >= 0
                && !relative.StartsWith("app" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                && !relative.StartsWith(".update" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) return false;
            string name = Path.GetFileNameWithoutExtension(full);
            if (!Path.GetExtension(full).Equals(".exe", StringComparison.OrdinalIgnoreCase)) return false;
            foreach (string expected in Names) if (expected.Equals(name, StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        private static List<OwnedProcess> Find(string root, uint session, HashSet<int> excluded)
        {
            List<OwnedProcess> found = new List<OwnedProcess>();
            try
            {
                foreach (string name in Names)
                foreach (Process candidate in Process.GetProcessesByName(name))
                {
                    using (candidate)
                    {
                        if (excluded.Contains(candidate.Id)) continue;
                        uint candidateSession;
                        if (!ProcessIdToSessionId((uint)candidate.Id, out candidateSession) || candidateSession != session) continue;
                        OwnedProcess process = OwnedProcess.Open(candidate.Id);
                        if (process == null) continue;
                        if (!IsOwnedPath(root, process.Path)) { process.Dispose(); continue; }
                        try { AssertNoLinks(process.Path); }
                        catch (Exception) { process.Dispose(); throw; }
                        found.Add(process);
                    }
                }
                return found;
            }
            catch { foreach (OwnedProcess process in found) process.Dispose(); throw; }
        }

        private static void AssertNoLinks(string path)
        {
            for (string current = Path.GetFullPath(path); !String.IsNullOrEmpty(current); current = Path.GetDirectoryName(current))
                if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidDataException("伴侣进程路径包含链接，未结束其他进程。");
        }

        private static HashSet<int> Ancestors()
        {
            Dictionary<int, int> parents = new Dictionary<int, int>();
            IntPtr snapshot = CreateToolhelp32Snapshot(2, 0);
            if (snapshot == new IntPtr(-1)) throw new Win32Exception(Marshal.GetLastWin32Error());
            try
            {
                ProcessEntry entry = new ProcessEntry(); entry.Size = (uint)Marshal.SizeOf(typeof(ProcessEntry));
                if (!Process32First(snapshot, ref entry)) throw new Win32Exception(Marshal.GetLastWin32Error());
                do { parents[(int)entry.ProcessId] = (int)entry.ParentProcessId; } while (Process32Next(snapshot, ref entry));
                int error = Marshal.GetLastWin32Error();
                if (error != 18) throw new Win32Exception(error);
            }
            finally { CloseHandle(snapshot); }
            HashSet<int> excluded = new HashSet<int>();
            int id = Process.GetCurrentProcess().Id;
            while (id != 0 && excluded.Add(id)) { int parent; if (!parents.TryGetValue(id, out parent)) break; id = parent; }
            return excluded;
        }

        private sealed class OwnedProcess : IDisposable
        {
            private IntPtr handle;
            private readonly int id;
            internal readonly string Path;
            private OwnedProcess(IntPtr handle, int id, string path) { this.handle = handle; this.id = id; Path = path; }
            internal bool Exited
            {
                get
                {
                    uint result = WaitForSingleObject(handle, 0);
                    if (result == 0) return true;
                    if (result == Timeout) return false;
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                }
            }
            internal static OwnedProcess Open(int id)
            {
                IntPtr handle = OpenProcess(Query | Synchronize, false, (uint)id);
                if (handle == IntPtr.Zero) return null; // Unrelated/protected processes cannot be identified safely.
                StringBuilder path = new StringBuilder(32768); int length = path.Capacity;
                if (!QueryFullProcessImageName(handle, 0, path, ref length) || WaitForSingleObject(handle, 0) != Timeout)
                { CloseHandle(handle); return null; }
                return new OwnedProcess(handle, id, path.ToString());
            }
            internal void CloseWindows()
            {
                if (Exited) return;
                Stopwatch clock = Stopwatch.StartNew();
                EnumWindows(delegate(IntPtr window, IntPtr ignored)
                {
                    uint owner; GetWindowThreadProcessId(window, out owner);
                    // Ignore framework parking/message-only windows: closing
                    // those can stop dispatch before the application saves.
                    if (owner == id && !Exited && (GetWindowLong(window, -16) & 0x00080000) != 0)
                    {
                        IntPtr result;
                        SendMessageTimeout(window, 0x10, IntPtr.Zero, IntPtr.Zero, 2, 100, out result);
                    }
                    return clock.ElapsedMilliseconds < 500;
                }, IntPtr.Zero);
            }
            internal void Stop()
            {
                if (Exited) return;
                IntPtr target = OpenProcess(Query | Synchronize | Terminate, false, (uint)id);
                if (target == IntPtr.Zero)
                {
                    if (Exited) return;
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "无法结束旧伴侣进程。");
                }
                try
                {
                    long created, exited, kernel, user, targetCreated, targetExited, targetKernel, targetUser;
                    if (!GetProcessTimes(handle, out created, out exited, out kernel, out user)
                        || !GetProcessTimes(target, out targetCreated, out targetExited, out targetKernel, out targetUser))
                        throw new Win32Exception(Marshal.GetLastWin32Error());
                    if (created != targetCreated || Exited) return; // PID was reused; the new process is outside this snapshot.
                    if (!TerminateProcess(target, 0) && !Exited) throw new Win32Exception(Marshal.GetLastWin32Error(), "无法结束旧伴侣进程。");
                }
                finally { CloseHandle(target); }
            }
            public void Dispose() { if (handle != IntPtr.Zero) { CloseHandle(handle); handle = IntPtr.Zero; } }
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct ProcessEntry
        {
            internal uint Size, Usage, ProcessId; internal IntPtr Heap; internal uint ModuleId, Threads, ParentProcessId; internal int Priority; internal uint Flags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] internal string Executable;
        }
        private delegate bool WindowCallback(IntPtr window, IntPtr parameter);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(uint access, bool inherit, uint id);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool QueryFullProcessImageName(IntPtr handle, int flags, StringBuilder path, ref int length);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern bool ProcessIdToSessionId(uint id, out uint session);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GetProcessTimes(IntPtr handle, out long creation, out long exit, out long kernel, out long user);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern bool TerminateProcess(IntPtr process, uint code);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint id);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool Process32First(IntPtr snapshot, ref ProcessEntry entry);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool Process32Next(IntPtr snapshot, ref ProcessEntry entry);
        [DllImport("user32.dll")] private static extern bool EnumWindows(WindowCallback callback, IntPtr parameter);
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint id);
        [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr window, int index);
        [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr first, IntPtr second, uint flags, uint timeout, out IntPtr result);
    }
}
