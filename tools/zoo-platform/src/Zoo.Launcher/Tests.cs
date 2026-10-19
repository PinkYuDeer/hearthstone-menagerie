using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace Zoo.Launcher
{
    internal static class Tests
    {
        [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CommandLineToArgvW(string commandLine, out int count);
        [DllImport("kernel32.dll")]
        private static extern IntPtr LocalFree(IntPtr memory);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr LoadLibraryExW(string name, IntPtr reserved, uint flags);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr FindResourceW(IntPtr module, IntPtr name, IntPtr type);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr LoadResource(IntPtr module, IntPtr resource);
        [DllImport("kernel32.dll")]
        private static extern IntPtr LockResource(IntPtr resource);
        [DllImport("kernel32.dll")]
        private static extern uint SizeofResource(IntPtr module, IntPtr resource);
        [DllImport("kernel32.dll")]
        private static extern bool FreeLibrary(IntPtr module);

        private static void Require(bool value, string message)
        {
            if (!value) throw new Exception(message);
        }

        private static int Main(string[] arguments)
        {
            string[] values = { "", "plain", "有 空格", "\t", "a\"b", "\\", "C:\\目录 with space\\", "\\\\server\\share\\", "slashes\\\\\"quoted\"\\", "https://example.test/path?a=1&b=two words" };
            ProcessStartInfo start = Program.CreateStartInfo(@"C:\应用目录", values);
            Require(start.FileName == @"C:\应用目录\app\Zoo.Desktop.exe", "The launcher must target app/Zoo.Desktop.exe.");
            Require(start.WorkingDirectory == @"C:\应用目录\app", "The app directory must be the working directory.");
            Require(!start.UseShellExecute, "The Desktop must inherit the elevated token directly.");
            int count;
            IntPtr parsed = CommandLineToArgvW("Zoo.Desktop.exe " + start.Arguments, out count);
            Require(parsed != IntPtr.Zero, "Windows argument parsing failed.");
            try
            {
                Require(count == values.Length + 1, "Argument count changed.");
                for (int index = 0; index < values.Length; index++)
                {
                    string actual = Marshal.PtrToStringUni(Marshal.ReadIntPtr(parsed, (index + 1) * IntPtr.Size));
                    Require(actual == values[index], "Forwarded argument changed at index " + index);
                }
            }
            finally { LocalFree(parsed); }

            // Load resources as data, never execute the elevated GUI launcher.
            IntPtr module = LoadLibraryExW(Path.GetFullPath(arguments[0]), IntPtr.Zero, 2);
            Require(module != IntPtr.Zero, "Cannot inspect the compiled launcher resources.");
            try
            {
                IntPtr manifest = FindResourceW(module, new IntPtr(1), new IntPtr(24));
                Require(manifest != IntPtr.Zero, "The launcher has no embedded manifest.");
                IntPtr resource = LockResource(LoadResource(module, manifest));
                byte[] bytes = new byte[SizeofResource(module, manifest)];
                Marshal.Copy(resource, bytes, 0, bytes.Length);
                string xml = Encoding.UTF8.GetString(bytes);
                Require(xml.Contains("level=\"requireAdministrator\""), "The launcher must request administrator privileges.");
                Require(FindResourceW(module, new IntPtr(32512), new IntPtr(14)) != IntPtr.Zero ||
                    FindResourceW(module, new IntPtr(1), new IntPtr(14)) != IntPtr.Zero, "The launcher must embed the Zoo icon.");
            }
            finally { FreeLibrary(module); }
            Console.WriteLine("Launcher checks passed: app path, inherited elevation, argument round trip, embedded administrator manifest and logo.");
            return 0;
        }
    }
}
