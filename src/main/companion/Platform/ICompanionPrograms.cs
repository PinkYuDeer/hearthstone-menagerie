namespace Zoo.Platform;

/// <summary>伴侣各程序的可执行文件名，以及交给系统打开的网址和目录。</summary>
public interface ICompanionPrograms
{
    /// <summary>程序名对应的可执行文件名，例如 Zoo.Agent。</summary>
    string ExecutableName(string program);

    /// <summary>用系统的文件管理器打开目录。</summary>
    void OpenFolder(string directory);

    /// <summary>用系统默认浏览器打开网址。</summary>
    void OpenUrl(Uri target);
}
