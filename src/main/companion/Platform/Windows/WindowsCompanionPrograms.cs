using System.Diagnostics;

namespace Zoo.Platform.Windows;

/// <summary>Windows 可执行文件带 .exe；目录交给资源管理器，网址交给外壳。</summary>
public sealed class WindowsCompanionPrograms : ICompanionPrograms
{
    public string ExecutableName(string program) => program + ".exe";

    public void OpenFolder(string directory)
    {
        var start = new ProcessStartInfo("explorer.exe") { UseShellExecute = true };
        start.ArgumentList.Add(directory);
        Process.Start(start);
    }

    public void OpenUrl(Uri target) => Process.Start(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true });
}
