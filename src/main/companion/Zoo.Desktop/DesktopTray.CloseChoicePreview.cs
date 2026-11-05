using System.Text.Json;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Interactivity;
using Avalonia.Media.Imaging;
using Avalonia.Threading;

namespace Zoo.Desktop;

internal sealed partial class DesktopTray
{
    private Func<Task>? _previewStopAgent;
    private Action? _previewShutdown;
    private bool _closeChoicePreviewStarted;

    private void InitializeCloseChoicePreview()
    {
        if (AgentSession.ArgumentValue(_session.Arguments, "--smoke-close-choice-report") is not { } report ||
            AgentSession.ArgumentValue(_session.Arguments, "--preview-scene") is null ||
            !_session.Arguments.Contains("--smoke-ui") ||
            AgentSession.ArgumentValue(_session.Arguments, "--data-dir") is null) return;
        // This mode never calls Agent or an updater; use a fresh --data-dir fixture.
        _previewStopAgent = () => Task.CompletedTask;
        _previewShutdown = () => { };
        _window.Opened += async (_, _) =>
        {
            if (_closeChoicePreviewStarted) return;
            _closeChoicePreviewStarted = true;
            await VerifyCloseChoicesAsync(report);
        };
    }

    private async Task VerifyCloseChoicesAsync(string reportPath)
    {
        var checks = new Dictionary<string, bool>();
        string? error = null;
        var stopCount = 0;
        var shutdownCount = 0;
        try
        {
            if (File.Exists(_closeBehavior.FilePath)) throw new InvalidOperationException("Use a fresh isolated close-choice data directory.");
            _previewStopAgent = () => { stopCount++; return Task.CompletedTask; };
            _previewShutdown = () => shutdownCount++;
            await Dispatcher.UIThread.InvokeAsync(() => { }, DispatcherPriority.Background);

            var dialog = await OpenChoiceAsync();
            _window.Close();
            checks["repeatedCloseKeepsOneDialog"] = ReferenceEquals(dialog, _closeChoiceDialog) && _closeChoiceInProgress;
            await Task.Delay(140);
            SaveCloseChoiceScreenshot(dialog, Path.ChangeExtension(reportPath, ".png"));
            dialog.RememberChoice.IsChecked = true;
            dialog.Close();
            await WaitForCloseChoiceAsync(() => !_closeChoiceInProgress);
            checks["dialogCloseCancelsWithoutRemembering"] = _window.IsVisible && _window.IsEnabled && _closeBehavior.Load() is null && stopCount == 0;

            dialog = await OpenChoiceAsync();
            Directory.CreateDirectory(_session.DataDirectory);
            using (var lockedPreference = new FileStream(_closeBehavior.FilePath, FileMode.Create, FileAccess.ReadWrite, FileShare.Read))
            {
                dialog.RememberChoice.IsChecked = true;
                ClickChoice(dialog.MinimizeButton);
                checks["saveFailureKeepsChoiceVisible"] = dialog.IsVisible && dialog.SaveError.IsVisible && _window.IsVisible && stopCount == 0;
                await Task.Delay(40);
                SaveCloseChoiceScreenshot(dialog, Path.Combine(Path.GetDirectoryName(reportPath)!, "close-choice-save-error.png"));
                ClickChoice(dialog.CancelButton);
                await WaitForCloseChoiceAsync(() => !_closeChoiceInProgress);
            }
            File.Delete(_closeBehavior.FilePath);
            checks["cancelButtonDoesNotRememberOrStop"] = _window.IsVisible && _window.IsEnabled && _closeBehavior.Load() is null && stopCount == 0;

            dialog = await OpenChoiceAsync();
            ClickChoice(dialog.MinimizeButton);
            await WaitForCloseChoiceAsync(() => !_closeChoiceInProgress);
            checks["minimizeLeavesAgentAndTrayRunning"] = !_window.IsVisible && _icon.IsVisible && stopCount == 0 && shutdownCount == 0 && _closeBehavior.Load() is null;
            Restore();
            checks["trayRestoreShowsMainWindow"] = _window.IsVisible && _window.IsEnabled;

            dialog = await OpenChoiceAsync();
            dialog.RememberChoice.IsChecked = true;
            ClickChoice(dialog.MinimizeButton);
            await WaitForCloseChoiceAsync(() => !_closeChoiceInProgress);
            checks["rememberMinimizePersistsInProfile"] = new CloseBehaviorStore(_session.DataDirectory).Load() == CloseBehavior.MinimizeToTray;
            Restore();
            _window.Close();
            await WaitForCloseChoiceAsync(() => !_closeChoiceInProgress);
            checks["rememberedMinimizeSkipsDialog"] = !_window.IsVisible && _closeChoiceDialog is null && stopCount == 0;
            Restore();

            File.Delete(_closeBehavior.FilePath);
            var drain = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            _previewStopAgent = () => { stopCount++; return drain.Task; };
            dialog = await OpenChoiceAsync();
            ClickChoice(dialog.ExitButton);
            await WaitForCloseChoiceAsync(() => _exitInProgress);
            _window.Close(); Restore();
            checks["exitWaitsForStopAndIgnoresRepeatedClose"] = stopCount == 1 && shutdownCount == 0 && !_window.IsEnabled && !_exitItem.IsEnabled && _closeChoiceDialog is null;
            drain.SetException(new IOException("Synthetic stop failure"));
            await WaitForCloseChoiceAsync(() => !_closeChoiceInProgress);
            checks["stopFailureRestoresMainWindowAndTray"] = _window.IsVisible && _window.IsEnabled && _exitItem.IsEnabled && !_exitInProgress && !_exiting && shutdownCount == 0;

            _previewStopAgent = () => { stopCount++; return Task.CompletedTask; };
            dialog = await OpenChoiceAsync();
            dialog.RememberChoice.IsChecked = true;
            ClickChoice(dialog.ExitButton);
            await WaitForCloseChoiceAsync(() => !_closeChoiceInProgress);
            checks["rememberExitPersistsInProfile"] = new CloseBehaviorStore(_session.DataDirectory).Load() == CloseBehavior.Exit && _exiting && shutdownCount == 1;
            ResetSyntheticExit();
            _window.Close();
            await WaitForCloseChoiceAsync(() => !_closeChoiceInProgress);
            checks["rememberedExitSkipsDialog"] = _exiting && _closeChoiceDialog is null && stopCount == 3 && shutdownCount == 2;
            ResetSyntheticExit();
            File.Delete(_closeBehavior.FilePath);

            dialog = await OpenChoiceAsync();
            await _window.ExitApplicationAsync!();
            await WaitForCloseChoiceAsync(() => !_closeChoiceInProgress);
            checks["explicitExitDismissesPendingDialog"] = !dialog.IsVisible && _exiting && shutdownCount == 3;
            ResetSyntheticExit();

            var handoffs = 0;
            await _window.ExitForUpdateAsync!(() => handoffs++);
            checks["updateRestartDoesNotAskAgain"] = _exiting && _closeChoiceDialog is null && handoffs == 1 && shutdownCount == 4;
            ResetSyntheticExit();
            await _window.ExitForDataDirectoryChangeAsync!(() => { handoffs++; return Task.CompletedTask; });
            checks["dataMigrationDoesNotAskAgain"] = _exiting && _closeChoiceDialog is null && handoffs == 2 && shutdownCount == 5;
            ResetSyntheticExit();
            // Exercise the shutdown predicate used by the real event handler,
            // without asking Windows to end the user's session.
            foreach (var reason in new[] { WindowCloseReason.OSShutdown, WindowCloseReason.ApplicationShutdown })
            {
                checks[reason + "DoesNotAskAgain"] = BypassCloseChoice(false, reason) && _closeChoiceDialog is null && !_closeChoiceInProgress;
            }
        }
        catch (Exception e) { error = e.ToString(); }
        finally
        {
            var target = Path.GetFullPath(reportPath);
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            await File.WriteAllTextAsync(target, JsonSerializer.Serialize(new { checks, error }));
            _exiting = true;
            _desktop.Shutdown();
        }
    }

    private async Task<CloseChoiceDialog> OpenChoiceAsync()
    {
        _window.Close();
        await WaitForCloseChoiceAsync(() => _closeChoiceDialog is { IsVisible: true });
        return _closeChoiceDialog!;
    }

    private static void ClickChoice(Button button) => button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));

    private static async Task WaitForCloseChoiceAsync(Func<bool> complete)
    {
        for (var attempt = 0; attempt < 100; attempt++)
        {
            if (complete()) return;
            await Task.Delay(20);
        }
        throw new TimeoutException("Close choice preview did not settle.");
    }

    private void ResetSyntheticExit()
    {
        _exiting = false; _exitInProgress = false;
        _window.IsEnabled = true; _exitItem.IsEnabled = true;
        Restore();
    }

    private static void SaveCloseChoiceScreenshot(CloseChoiceDialog dialog, string file)
    {
        dialog.UpdateLayout();
        var scale = dialog.RenderScaling;
        var size = new PixelSize((int)(dialog.Bounds.Width * scale), (int)(dialog.Bounds.Height * scale));
        using var bitmap = new RenderTargetBitmap(size, new Vector(96 * scale, 96 * scale));
        bitmap.Render(dialog);
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(file))!);
        using var stream = File.Create(file);
        bitmap.Save(stream, PngBitmapEncoderOptions.Default);
    }
}
