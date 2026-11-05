using System.Text.Json;
using System.Diagnostics;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Input;
using Avalonia.Interactivity;
using Avalonia.Layout;
using Avalonia.LogicalTree;
using Avalonia.Media;
using Avalonia.Threading;

namespace Zoo.Desktop;

public sealed partial class OverlayWindow
{
    private const double OrbSize = 88;
    private readonly OceanOrb _orb = new();
    private readonly Canvas _canvas = new();
    private OverlayDetailsWindow? _detailsWindow;
    private readonly Border _details = new()
    {
        Background = Brush("#D51B202A"), BorderBrush = Brush("#584F6074"), BorderThickness = new Thickness(1),
        CornerRadius = new CornerRadius(22), Padding = new Thickness(22), IsVisible = false,
        BoxShadow = BoxShadows.Parse("0 8 24 0 #40000000")
    };
    private readonly TextBlock _orbHeading = new() { FontSize = 21, FontWeight = FontWeight.SemiBold, TextWrapping = TextWrapping.Wrap };
    private readonly TextBlock _orbDetail = Label("悬停查看，拖动移动。", 12);
    private readonly DispatcherTimer _hoverTimer = new() { Interval = TimeSpan.FromMilliseconds(180) };
    private readonly DispatcherTimer _leaveTimer = new() { Interval = TimeSpan.FromMilliseconds(420) };
    private readonly Stopwatch _pointerClock = Stopwatch.StartNew();
    private double _lastPointerTime;
    private PixelPoint _lastPointer;
    private PixelPoint _lastSampleWindowPosition;
    private PixelPoint _dragAnchor;
    private JsonElement _orbStatus;
    private JsonElement _orbContext;
    private JsonElement[] _orbTasks = [];
    private bool _tasksEnabled;
    private bool _expanded;
    private bool _closingOverlay;
    private bool _pinned;
    private bool _dragging;
    private PointerPressedEventArgs? _press;
    private PixelPoint _pressedAt;
    private OverlayOrbView _orbView = new(OverlayOrbMode.Idle, "静候对局", "悬停查看，拖动移动。", 0);

    private void ConfigureOrbInteraction()
    {
        _details.Child = _scroll;
        _canvas.Children.Add(_orb);
        Content = _canvas;
        _orb.PointerEntered += (_, _) => { _leaveTimer.Stop(); if (!_dragging && !_isPreview) _hoverTimer.Start(); };
        _orb.PointerExited += (_, _) => { _hoverTimer.Stop(); ScheduleCollapse(); };
        _details.PointerEntered += (_, _) => _leaveTimer.Stop();
        _details.PointerExited += (_, _) => ScheduleCollapse();
        // Once a user starts a form, keep it open while focus moves to a field
        // or a select popup. A deactivation from that interaction is not a leave.
        _details.AddHandler(InputElement.PointerPressedEvent, (_, _) => { _pinned = true; _leaveTimer.Stop(); },
            RoutingStrategies.Tunnel, handledEventsToo: true);
        _canvas.PointerExited += (_, _) => ScheduleCollapse();
        _hoverTimer.Tick += (_, _) => { _hoverTimer.Stop(); if (_orb.IsPointerOver && !_dragging) ExpandDetails(); };
        _leaveTimer.Tick += (_, _) =>
        {
            _leaveTimer.Stop();
            if (!_orb.IsPointerOver && !_details.IsPointerOver && !_pinned) CollapseDetails();
        };
        _orb.PointerPressed += (_, e) =>
        {
            if (e.GetCurrentPoint(_orb).Properties.PointerUpdateKind != PointerUpdateKind.LeftButtonPressed) return;
            _hoverTimer.Stop(); _press = e; _pressedAt = this.PointToScreen(e.GetPosition(this));
            _dragAnchor = OrbScreenPosition(); _lastSampleWindowPosition = _dragAnchor; _lastPointer = _pressedAt; _lastPointerTime = _pointerClock.Elapsed.TotalSeconds;
            e.Pointer.Capture(_orb); e.Handled = true;
        };
        _orb.PointerMoved += (_, e) =>
        {
            if (_press is null || !e.GetCurrentPoint(_orb).Properties.IsLeftButtonPressed) return;
            var position = this.PointToScreen(e.GetPosition(this));
            if (!_dragging && Math.Abs(position.X - _pressedAt.X) + Math.Abs(position.Y - _pressedAt.Y) < 6) return;
            if (!_dragging) { _dragging = true; _pinned = false; CollapseDetails(); _orb.BeginDrag(); }
            if (position == _lastPointer) return; // Moving a window can synthesize an unchanged screen-pointer sample.
            _lastPointer = position;
            Position = new PixelPoint(_dragAnchor.X + position.X - _pressedAt.X, _dragAnchor.Y + position.Y - _pressedAt.Y);
            ClampDraggedOrb();
            double time = _pointerClock.Elapsed.TotalSeconds, dt = time - _lastPointerTime;
            if (dt > .001)
            {
                var sample = new Vector((Position.X - _lastSampleWindowPosition.X) / Math.Min(dt, .05) / RenderScaling, (Position.Y - _lastSampleWindowPosition.Y) / Math.Min(dt, .05) / RenderScaling);
                _orb.SetDragVelocity(sample);
                _lastPointerTime = time; _lastSampleWindowPosition = Position;
            }
            e.Handled = true;
        };
        _orb.PointerReleased += (_, e) =>
        {
            if (_press is null || e.InitialPressMouseButton != MouseButton.Left) return;
            _press = null;
            bool dragged = _dragging; _dragging = false;
            e.Pointer.Capture(null);
            if (dragged) { ClampOrbToScreen(); _orb.EndDrag(); }
            else if (_pinned) { _pinned = false; CollapseDetails(); }
            else { _pinned = true; ExpandDetails(); }
            e.Handled = true;
        };
        _orb.PointerCaptureLost += (_, _) => { _press = null; if (_dragging) _orb.EndDrag(); _dragging = false; };
        _orb.KeyDown += (_, e) =>
        {
            if (e.Key is Key.Enter or Key.Space) { _pinned = true; ExpandDetails(); FocusDetails(); e.Handled = true; }
            else if (e.Key is Key.Left or Key.Right or Key.Up or Key.Down)
            {
                _pinned = false; CollapseDetails();
                var step = e.KeyModifiers.HasFlag(KeyModifiers.Shift) ? 20 : 5;
                Position = new PixelPoint(Position.X + (e.Key == Key.Left ? -step : e.Key == Key.Right ? step : 0),
                    Position.Y + (e.Key == Key.Up ? -step : e.Key == Key.Down ? step : 0));
                ClampOrbToScreen(); e.Handled = true;
            }
        };
        KeyDown += (_, e) => { if (e.Key == Key.Escape) { _pinned = false; CollapseDetails(); _orb.Focus(); e.Handled = true; } };
        var close = new MenuItem { Header = "关闭悬浮球" };
        close.Click += (_, _) => Close();
        var motion = new MenuItem { Header = "暂停动效" };
        motion.Click += (_, _) => { _orb.Animated = !_orb.Animated; motion.Header = _orb.Animated ? "暂停动效" : "开启动效"; };
        var details = new MenuItem { Header = "查看当前任务" };
        details.Click += (_, _) => { _pinned = true; ExpandDetails(); };
        _orb.ContextMenu = new ContextMenu { ItemsSource = new object[] { details, motion, new Separator(), close } };
        _orb.ContextMenu.Opened += (_, _) => { _hoverTimer.Stop(); _leaveTimer.Stop(); };
        _orb.ContextMenu.Closed += (_, _) => ScheduleCollapse();
        Closing += (_, _) => _closingOverlay = true;
        Closed += (_, _) => { _detailsWindow?.Close(); _detailsWindow = null; };

    }

    private void ScheduleCollapse()
    {
        if (!_isPreview && !_pinned && !_dragging && _orb.ContextMenu?.IsOpen != true && !_leaveTimer.IsEnabled)
            _leaveTimer.Start();
    }

    private void UpdateOrb()
    {
        var tasks = _notifications.WithLocalReceipts(_skillTasks.WithLocalReceipts(_orbTasks));
        _orbView = _tasksEnabled ? OverlayOrbPresentation.Read(_orbStatus, _orbContext, tasks)
            : new(OverlayOrbMode.Idle, _stage.Text ?? "正在连接", "连接确认后，技能和通知会自动同步。", 0);
        _orb.SetState(_orbView.Mode, _orbView.Headline);
        _orbHeading.Text = _orbView.Headline;
        _orbDetail.Text = _orbView.Detail;
        _orbDetail.IsVisible = _orbView.PendingCount == 0;
        _orbHeading.Foreground = Brush(_orbView.Mode switch { OverlayOrbMode.Attention => "#FFB5AE", OverlayOrbMode.Ready => "#EFCE8F", _ => "#A9D4F4" });
    }

    private PixelPoint OrbScreenPosition() => Position;

    private void ExpandDetails()
    {
        _leaveTimer.Stop();
        if (_expanded) return;
        var anchor = OrbScreenPosition();
        var screen = Screens.ScreenFromPoint(anchor) ?? Screens.Primary;
        double scale = screen?.Scaling ?? RenderScaling;
        var area = screen?.WorkingArea ?? new PixelRect(0, 0, 1920, 1080);
        var layout = OverlayOrbPlacement.Read(area, scale, anchor);
        if (!layout.HasDetailsSpace) return;
        _detailsWindow ??= CreateDetailsWindow();
        _expanded = true;
        _details.Width = layout.CardWidth; _details.Height = layout.CardMaxHeight;
        _detailsWindow.Width = layout.CardWidth; _detailsWindow.Height = layout.CardMaxHeight;
        _detailsWindow.Position = new PixelPoint(layout.Position.X + (int)Math.Round(layout.CardX * scale),
            layout.Position.Y + (int)Math.Round(layout.CardY * scale));
        _details.IsVisible = true;
        _detailsWindow.Show(this);
    }

    private void CollapseDetails()
    {
        _hoverTimer.Stop(); _leaveTimer.Stop();
        if (!_expanded) return;
        _expanded = false; _details.IsVisible = false;
        _detailsWindow?.Hide();
    }

    private OverlayDetailsWindow CreateDetailsWindow()
    {
        var window = new OverlayDetailsWindow(_details) { FontFamily = FontFamily, Foreground = Foreground };
        window.PointerEntered += (_, _) => _leaveTimer.Stop();
        window.PointerExited += (_, _) => ScheduleCollapse();
        window.KeyDown += (_, e) =>
        {
            if (e.Key != Key.Escape) return;
            _pinned = false; CollapseDetails(); _orb.Focus(); e.Handled = true;
        };
        window.Closing += (_, e) =>
        {
            if (_closingOverlay || e.CloseReason != WindowCloseReason.WindowClosing) return;
            e.Cancel = true; _pinned = false; CollapseDetails();
        };
        return window;
    }

    private void FocusDetails()
    {
        _detailsWindow?.Activate();
        var field = _details.GetLogicalDescendants().OfType<Control>()
            .FirstOrDefault(control => control is TextBox or ComboBox or Button
                && control.Focusable && control.IsEffectivelyVisible && control.IsEnabled);
        (field ?? _scroll).Focus();
    }

    private void ClampOrbToScreen()
    {
        if (_expanded) return;
        var screen = Screens.ScreenFromPoint(Position) ?? Screens.Primary;
        if (screen is null) return;
        int size = (int)Math.Ceiling(OrbSize * screen.Scaling);
        Position = new PixelPoint(Math.Clamp(Position.X, screen.WorkingArea.X, Math.Max(screen.WorkingArea.X, screen.WorkingArea.Right - size)),
            Math.Clamp(Position.Y, screen.WorkingArea.Y, Math.Max(screen.WorkingArea.Y, screen.WorkingArea.Bottom - size)));
    }

    private void ClampDraggedOrb()
    {
        // Adjacent monitors are one drag surface. Clamping each sample to a
        // single monitor would jump a full orb width at the shared edge.
        var areas = Screens.All.Select(screen => screen.WorkingArea).ToArray();
        if (areas.Length == 0) return;
        int size = (int)Math.Ceiling(OrbSize * RenderScaling);
        int left = areas.Min(a => a.X), top = areas.Min(a => a.Y);
        int right = areas.Max(a => a.Right), bottom = areas.Max(a => a.Bottom);
        Position = new PixelPoint(Math.Clamp(Position.X, left, Math.Max(left, right - size)),
            Math.Clamp(Position.Y, top, Math.Max(top, bottom - size)));
    }

}
