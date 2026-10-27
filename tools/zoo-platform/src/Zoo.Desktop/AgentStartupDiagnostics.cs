using System.Diagnostics;
using System.Globalization;
using System.Text;
using Zoo.Agent;

namespace Zoo.Desktop;

/// <summary>Retains one allowlisted code, never raw child output.</summary>
public sealed class AgentStartupDiagnostics
{
    public const int MaximumLineLength = 96;
    private readonly StringBuilder line = new(MaximumLineLength);
    private bool discardLine;
    private string code = AgentStartupErrors.Unknown;
    public string Code => Volatile.Read(ref code);

    public void Append(ReadOnlySpan<char> text)
    {
        foreach (var character in text)
        {
            if (character == '\n') { FinishLine(); continue; }
            if (discardLine) continue;
            if (line.Length == MaximumLineLength) { line.Clear(); discardLine = true; continue; }
            line.Append(character);
        }
    }

    public void Complete() => FinishLine();

    private void FinishLine()
    {
        if (!discardLine)
        {
            var record = line.ToString().TrimEnd('\r');
            if (record.StartsWith(AgentStartupErrors.Prefix, StringComparison.Ordinal))
            {
                var candidate = record[AgentStartupErrors.Prefix.Length..];
                if (AgentStartupErrors.IsKnown(candidate)) Volatile.Write(ref code, candidate);
            }
        }
        line.Clear(); discardLine = false;
    }

    public async Task DrainAsync(TextReader reader)
    {
        var buffer = new char[1024];
        try
        {
            int count;
            while ((count = await reader.ReadAsync(buffer.AsMemory()).ConfigureAwait(false)) > 0)
                Append(buffer.AsSpan(0, count));
        }
        catch (Exception error) when (error is IOException or ObjectDisposedException) { }
        finally { Complete(); }
    }
}

public sealed class AgentStartupException : Exception
{
    public string Code { get; }
    public int? ExitCode { get; }
    public AgentStartupException(string code, int? exitCode) : base(MessageFor(code, exitCode))
    {
        Code = AgentStartupErrors.IsKnown(code) ? code : AgentStartupErrors.Unknown;
        ExitCode = exitCode;
    }

    private static string MessageFor(string code, int? exitCode)
    {
        if (!AgentStartupErrors.IsKnown(code)) code = AgentStartupErrors.Unknown;
        var detail = code switch
        {
            "SERVER_SCOPE_MISMATCH" => "此数据目录属于另一网站。请使用原伴侣完成同步，或为当前网站指定独立数据目录；原数据已保留。",
            "DATA_IN_USE" => "已有采集后台使用此数据目录。请从托盘退出旧伴侣，再从当前主目录的 Zoo.exe 打开。",
            "DATA_RETIRED" => "此数据目录已迁移或需要恢复。请从当前主目录的 Zoo.exe 打开，并检查数据目录恢复说明。",
            "ACCESS_DENIED" => "当前 Windows 账户无法访问后台所需资源。请从主目录的 Zoo.exe 重新打开；原数据已保留。",
            "CREDENTIAL_UNAVAILABLE" => "当前 Windows 账户无法读取已保存的登录。请使用原账户打开或联系支持；原数据已保留。",
            "INVALID_CONFIGURATION" => "后台启动配置无效。请检查应用主目录的配置，保留完整的 app 文件夹。",
            "LOCAL_STORAGE_FAILED" => "本机缓存暂时无法打开。请检查磁盘空间和目录权限；原数据已保留。",
            _ => "请保留完整的 app 文件夹并重新连接；原数据已保留。"
        };
        var status = exitCode?.ToString(CultureInfo.InvariantCulture) ?? "未知";
        return $"采集后台未能启动（{code}，退出码 {status}）。{detail}";
    }
}

/// <summary>Owns the child handle and drains stderr until exit, including after IPC becomes ready.</summary>
public sealed class AgentStartupProcess
{
    public Task<AgentStartupException> Exited { get; }

    private AgentStartupProcess(Process process)
    {
        var diagnostics = new AgentStartupDiagnostics();
        var stderr = diagnostics.DrainAsync(process.StandardError);
        // Keep the long-lived Agent from inheriting the Desktop's console or a
        // smoke-test stdout pipe after the UI exits. Agent stdout is not a
        // diagnostic channel and is deliberately drained without retention.
        var stdout = process.StandardOutput.ReadToEndAsync();
        Exited = ObserveExitAsync(process, diagnostics, stderr, stdout);
    }

    public static AgentStartupProcess Start(ProcessStartInfo info)
    {
        info.RedirectStandardOutput = true;
        info.RedirectStandardError = true;
        try
        {
            return new AgentStartupProcess(Process.Start(info) ?? throw new InvalidOperationException());
        }
        catch (Exception error) when (error is System.ComponentModel.Win32Exception or IOException or
            UnauthorizedAccessException or InvalidOperationException or ArgumentException)
        {
            throw new AgentStartupException(AgentStartupErrors.CodeFor(error), null);
        }
    }

    private static async Task<AgentStartupException> ObserveExitAsync(Process process, AgentStartupDiagnostics diagnostics,
        Task stderr, Task stdout)
    {
        int? exitCode = null;
        try
        {
            await process.WaitForExitAsync().ConfigureAwait(false);
            exitCode = process.ExitCode;
            // A descendant can inherit stderr. Do not wait forever for its EOF
            // after the Agent itself exits; the fixed code normally precedes exit.
            await Task.WhenAll(Task.WhenAny(stderr, Task.Delay(250)), Task.WhenAny(stdout, Task.Delay(250))).ConfigureAwait(false);
            return new AgentStartupException(diagnostics.Code, exitCode);
        }
        catch (Exception error) when (error is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            return new AgentStartupException(AgentStartupErrors.Unknown, exitCode);
        }
        finally { process.StandardOutput.Dispose(); process.StandardError.Dispose(); process.Dispose(); }
    }
}
