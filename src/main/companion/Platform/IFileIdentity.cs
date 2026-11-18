namespace Zoo.Platform;

/// <summary>日志文件在文件系统里的稳定身份，用来识别轮换与改写。</summary>
public interface IFileIdentity
{
    /// <summary>同一个文件改名、追加后仍相同，换成新文件后不同。</summary>
    string Read(FileStream stream);

    /// <summary>文件的硬链接数；平台不提供时为 null。</summary>
    int? LinkCount(FileStream stream);
}
