namespace Zoo.Platform;

/// <summary>炉石的日志、日志配置与安装位置，以及游戏进程。</summary>
public interface IGameEnvironment
{
    /// <summary>炉石日志配置文件（log.config）的位置。</summary>
    string LogConfigurationPath { get; }

    /// <summary>自动找到的炉石日志目录；找不到时为 null。</summary>
    string? LocateLogDirectory();

    /// <summary>目录是不是炉石的安装目录。</summary>
    bool IsGameInstallation(string directory);

    /// <summary>当前正在运行的炉石进程编号。</summary>
    IReadOnlyList<int> GameProcessIds();
}
