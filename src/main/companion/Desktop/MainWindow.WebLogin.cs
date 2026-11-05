using System.Globalization;
using System.Text.Json;
using Avalonia.Controls;

namespace Zoo.Desktop;

public sealed partial class MainWindow
{
    private CancellationTokenSource? _webLoginCancellation;
    private string? _webLoginPath;
    private string? _webLoginAuthorizationId;
    private Task<JsonElement>? _webLoginCancelRequest;
    private bool _webLoginCancelled;
    private bool _passwordLoginMode;

    private void CancelCurrentWebLogin()
    {
        if (_webLoginCancellation is null || _webLoginCancellation.IsCancellationRequested) return;
        if (!_isPreview && !string.IsNullOrEmpty(_webLoginAuthorizationId))
            _webLoginCancelRequest ??= _session.CancelWebLoginAsync(_webLoginAuthorizationId);
        _webLoginCancellation.Cancel();
        UpdateLoginForm();
    }

    internal bool TryActivateWebLogin(string state)
    {
        if (_webLoginCancellation is null || _webLoginCancellation.IsCancellationRequested ||
            string.IsNullOrEmpty(state) || !string.Equals(state, _webLoginAuthorizationId, StringComparison.Ordinal)) return false;
        Show();
        WindowState = WindowState.Normal;
        Activate();
        return true;
    }

    private void TogglePasswordLogin()
    {
        if (_loggingIn) return;
        _passwordLoginMode = !_passwordLoginMode;
        C<TextBox>("AccountPasswordInput").Text = "";
        UpdateLoginForm();
        if (_passwordLoginMode) C<TextBox>("AccountNameInput").Focus();
    }

    private async Task<JsonElement> AwaitWebLoginAsync(JsonElement authorization)
    {
        using var cancellation = new CancellationTokenSource();
        var authorizationId = authorization.Text("authorizationId");
        _webLoginCancellation = cancellation;
        var clearAuthorization = false;
        try
        {
            _webLoginPath = WebLoginFlow.VerificationPath(_server, authorization);
            _webLoginAuthorizationId = authorizationId;
            _hasOperationStatus = false;
            DisplayStatus("");
            C<TextBlock>("WebLoginPendingMessage").Text = WebLoginFlow.WaitingMessage;
            UpdateLoginForm();
            var status = await WebLoginFlow.WaitAsync(_server, authorization,
                () => _session.SendAsync("pollWebLogin"), path => _session.OpenBrowser(_server, path), cancellation.Token,
                onProgress: message => C<TextBlock>("WebLoginPendingMessage").Text = message);
            return status;
        }
        catch (OperationCanceledException) when (cancellation.IsCancellationRequested) { clearAuthorization = true; throw; }
        catch (WebLoginEndedException) { clearAuthorization = true; throw; }
        finally
        {
            _webLoginCancelled = cancellation.IsCancellationRequested;
            if (clearAuthorization)
            {
                // Only an explicit cancellation or expiry discards the capability.
                // Recoverable polling and credential-store failures keep it.
                try
                {
                    if (!string.IsNullOrEmpty(authorizationId))
                    {
                        try { if (_webLoginCancelRequest is not null) await _webLoginCancelRequest; }
                        finally { await _session.CancelWebLoginAsync(authorizationId); }
                    }
                }
                catch { /* The next begin operation replaces an unreachable authorization. */ }
            }
            _webLoginCancellation = null;
            _webLoginPath = null;
            _webLoginAuthorizationId = null;
            _webLoginCancelRequest = null;
            UpdateLoginForm();
        }
    }

    private void ReopenWebLogin()
    {
        if (_webLoginCancellation is null || _webLoginCancellation.IsCancellationRequested || _webLoginPath is null) return;
        try { _session.OpenBrowser(_server, _webLoginPath); }
        catch (Exception error) { SetStatus(AgentSession.FriendlyError(error)); }
    }
}

internal static class WebLoginFlow
{
    internal const string WaitingMessage = "请在浏览器完成安全验证并确认登录。完成后会自动返回伴侣。";
    internal static object CreateRequest(bool rememberMe) => new { rememberMe, privacyAccepted = true,
        privacyVersion = ConnectionPresentation.PrivacyVersion, deviceName = Environment.MachineName };
    internal static string VerificationPath(string server, JsonElement authorization)
    {
        var path = authorization.Text("verificationUri");
        if (Uri.TryCreate(path, UriKind.Absolute, out var absolute) &&
            Uri.TryCreate(server, UriKind.Absolute, out var origin) && absolute.Scheme == origin.Scheme &&
            absolute.Authority == origin.Authority && absolute.UserInfo.Length == 0)
            path = absolute.PathAndQuery + absolute.Fragment;
        if (path.Length == 0 || TaskPresentation.ResolveWebUri(server, path) is null)
            throw new InvalidOperationException("网页登录地址无效，请重新发起登录。");
        return path;
    }

    internal static async Task<JsonElement> WaitAsync(string server, JsonElement authorization,
        Func<Task<JsonElement>> poll, Action<string> openBrowser, CancellationToken cancellationToken,
        Func<DateTimeOffset>? clock = null, Func<TimeSpan, CancellationToken, Task>? delay = null,
        Action<string>? onProgress = null)
    {
        clock ??= () => DateTimeOffset.UtcNow;
        delay ??= Task.Delay;
        var path = VerificationPath(server, authorization);
        if (authorization.Text("status") != "web_authorization_required" ||
            string.IsNullOrWhiteSpace(authorization.Text("authorizationId")) ||
            !DateTimeOffset.TryParse(authorization.Text("expiresAt"), CultureInfo.InvariantCulture,
                DateTimeStyles.RoundtripKind, out var expiresAt))
            throw new InvalidOperationException("网页登录授权信息不完整，请重新发起。");
        cancellationToken.ThrowIfCancellationRequested();
        if (clock() >= expiresAt) throw Expired();
        openBrowser(path);
        var interval = TimeSpan.FromSeconds(2);
        while (true)
        {
            var remaining = expiresAt - clock();
            if (remaining <= TimeSpan.Zero) throw Expired();
            await delay(remaining < interval ? remaining : interval, cancellationToken);
            cancellationToken.ThrowIfCancellationRequested();
            if (clock() >= expiresAt) throw Expired();
            JsonElement result;
            try { result = await poll().WaitAsync(cancellationToken); }
            catch (Exception error) when (!cancellationToken.IsCancellationRequested && error is IOException or TimeoutException or OperationCanceledException)
            {
                onProgress?.Invoke("暂时无法连接采集后台，正在重试网页登录。你也可以取消后重新发起。");
                interval = TimeSpan.FromSeconds(2);
                continue;
            }
            cancellationToken.ThrowIfCancellationRequested();
            interval = TimeSpan.FromSeconds(2);
            if (result.Text("status") == "pending") { onProgress?.Invoke(WaitingMessage); continue; }
            if (result.Text("status") == "retry")
            {
                var seconds = result.Number("retryAfterSeconds");
                interval = TimeSpan.FromSeconds(Math.Clamp(seconds, 2, 3600));
                onProgress?.Invoke(result.Text("message", "网页登录暂未完成，正在自动重试。"));
                continue;
            }
            if (result.Text("status") == "expired") throw Expired();
            if (result.Text("status") == "cancelled") throw new WebLoginEndedException("网页登录已取消，可重新发起。");
            if (result.Text("status") == "denied")
                throw new InvalidOperationException("网页登录已取消，可重新发起。");
            if (!ConnectionPresentation.CanEnterWorkspace(result))
                throw new InvalidOperationException("网页尚未确认账号身份，请重新发起登录。");
            return result;
        }
    }

    private static WebLoginEndedException Expired() => new("网页登录已过期，请重新发起。");
}

internal sealed class WebLoginEndedException(string message) : InvalidOperationException(message);
