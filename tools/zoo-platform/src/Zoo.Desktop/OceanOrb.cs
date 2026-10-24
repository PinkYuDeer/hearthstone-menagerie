using System.Diagnostics;
using Avalonia;
using Avalonia.Automation;
using Avalonia.Controls;
using Avalonia.Input;
using Avalonia.Media;
using Avalonia.Threading;

namespace Zoo.Desktop;

/// <summary>Translucent frosted colour fields. Only the liquid responds to drag acceleration.</summary>
public sealed class OceanOrb : Control
{
    private readonly DispatcherTimer _motion = new();
    private readonly Stopwatch _clock = Stopwatch.StartNew();
    // One continuous alpha mask for the complete liquid layer avoids repeatedly
    // blending hard clipped edges (which produces bright jagged fringes at 1x).
    private static readonly Rect SphereBounds = new(0, 0, 100, 100);
    private static readonly IBrush SphereMask = Radial(.5, .5, .5,
        (0, "#ADFFFFFF"), (.935, "#ADFFFFFF"), (.965, "#92FFFFFF"), (.985, "#47FFFFFF"), (1, "#00FFFFFF"));
    private static readonly IBrush Milk = new SolidColorBrush(Color.Parse("#60EEF5FD"));
    private static readonly IBrush Mist = Radial(.5, .5, .5, (0, "#98FFFFFF"), (.5, "#78FCFDFF"), (.8, "#30FCFDFF"), (1, "#00FCFDFF"));
    private static readonly IBrush Air = Radial(.5, .5, .5, (0, "#70FFFFFF"), (.5, "#40FFFFFF"), (1, "#00FFFFFF"));
    private static readonly Palette Blue = new("#3679EF", "#75CBFB", "#1347D3");
    private static readonly Palette Red = new("#F26C80", "#FFB8B6", "#D73162");
    private static readonly Palette Gold = new("#E9BB55", "#F8DF9A", "#BF861D");
    private OverlayOrbMode _mode;
    private bool _animated = true;
    private double _radius = 23;
    private double _targetRadius = 23;
    private OrbWaveState _wave;
    private Vector _dragVelocity;
    private bool _dragActive;
    private double _lastWaveTime;
    private double _lastDragSample;
    public bool WaveMoving => _wave.Moving;
    public Vector WaveOffset => new(_wave.X, _wave.Y);
    // Native surfaces only change size with the semantic state. Resizing a
    // second compositor surface each animation tick exposes mismatched frames.
    public Rect GlassBounds => new(44 - (_targetRadius - 3), 44 - (_targetRadius - 3),
        (_targetRadius - 3) * 2, (_targetRadius - 3) * 2);
    public event Action? FrameChanged;
    public OverlayOrbMode Mode => _mode;
    public bool Animated
    {
        get => _animated;
        set
        {
            _animated = value;
            if (!value) { _wave = default; _dragVelocity = default; _radius = _targetRadius; }
            UpdateClock(); InvalidateVisual();
        }
    }
    public bool IsPreview { get; set; }
    public double Diameter => _targetRadius * 2;

    public OceanOrb()
    {
        Width = Height = 88;
        RenderOptions.SetEdgeMode(this, EdgeMode.Antialias);
        Focusable = true;
        Cursor = new Cursor(StandardCursorType.Hand);
        AutomationProperties.SetName(this, "动物园悬浮球，悬停查看，点击保持展开，拖动移动");
        _motion.Tick += (_, _) =>
        {
            double now = _clock.Elapsed.TotalSeconds;
            double dt = Math.Max(0, now - _lastWaveTime);
            AdvanceTo(now);
            _radius += (_targetRadius - _radius) * (1 - Math.Exp(-dt * 8));
            UpdateClock(); InvalidateVisual();
        };
        AttachedToVisualTree += (_, _) => UpdateClock();
        DetachedFromVisualTree += (_, _) => { _motion.Stop(); _wave = default; _dragVelocity = default; _dragActive = false; };
        PointerEntered += (_, _) => UpdateClock();
        PointerExited += (_, _) => UpdateClock();
        PropertyChanged += (_, e) => { if (e.Property == IsVisibleProperty) UpdateClock(); };
    }

    public void SetState(OverlayOrbMode mode, string label)
    {
        _mode = mode;
        _targetRadius = mode switch { OverlayOrbMode.Attention => 33, OverlayOrbMode.Ready => 28, _ => 23 };
        _radius = _targetRadius;
        AutomationProperties.SetName(this, label + "。悬停查看，点击保持展开，拖动移动，Esc 收起。");
        UpdateClock(); InvalidateVisual(); FrameChanged?.Invoke();
    }

    public void BeginDrag()
    {
        double now = _clock.Elapsed.TotalSeconds;
        AdvanceTo(now);
        _dragActive = true; _dragVelocity = default;
        _lastWaveTime = _lastDragSample = now;
        UpdateClock();
    }

    public void SetDragVelocity(Vector velocity)
    {
        if (!_dragActive) return;
        double now = _clock.Elapsed.TotalSeconds;
        AdvanceTo(now);
        _lastDragSample = now;
        ApplyDragVelocity(velocity);
    }

    private void ApplyDragVelocity(Vector velocity)
    {
        if (!double.IsFinite(velocity.X) || !double.IsFinite(velocity.Y)) velocity = default;
        if (velocity.Length > 1800) velocity *= 1800 / velocity.Length;
        if (_animated) _wave = OrbWaveMotion.ApplyVelocityChange(_wave, velocity - _dragVelocity);
        _dragVelocity = velocity;
        UpdateClock(); InvalidateVisual();
    }

    public void EndDrag()
    {
        if (!_dragActive) return;
        double now = _clock.Elapsed.TotalSeconds;
        AdvanceTo(now);
        ApplyDragVelocity(default);
        _dragActive = false;
        UpdateClock();
    }

    private void AdvanceWave(double seconds) => _wave = OrbWaveMotion.Step(_wave, seconds);

    private void AdvanceTo(double now)
    {
        if (IsPreview) { _lastWaveTime = now; return; }
        // Insert a stationary-pointer stop at its actual time, then integrate
        // the remaining pause. Resuming after a stall must not create a new wave.
        double stoppedAt = _lastDragSample + .09;
        if (_dragActive && _dragVelocity != default && stoppedAt <= now)
        {
            AdvanceWave(Math.Max(0, stoppedAt - _lastWaveTime));
            if (_animated) _wave = OrbWaveMotion.ApplyVelocityChange(_wave, -_dragVelocity);
            _dragVelocity = default;
            _lastWaveTime = Math.Max(_lastWaveTime, stoppedAt);
        }
        AdvanceWave(Math.Max(0, now - _lastWaveTime));
        _lastWaveTime = now;
    }

    // The isolated preview drives the same liquid model without an OS pointer
    // or a real account. Production position is never advanced by this clock.
    internal void AdvancePreviewWave(double seconds)
    {
        if (!IsPreview) throw new InvalidOperationException("Wave fixture requires an isolated preview.");
        AdvanceWave(seconds); InvalidateVisual();
    }

    private void UpdateClock()
    {
        _motion.Interval = TimeSpan.FromMilliseconds(_dragActive || _wave.Moving ? 16
            : _mode == OverlayOrbMode.Attention || IsPointerOver ? 50 : 125);
        if (_animated && !IsPreview && IsEffectivelyVisible && VisualRoot is not null)
        {
            if (!_motion.IsEnabled) { AdvanceTo(_clock.Elapsed.TotalSeconds); _motion.Start(); }
        }
        else _motion.Stop();
    }

    public override void Render(DrawingContext context)
    {
        base.Render(context);
        var palette = _mode switch { OverlayOrbMode.Attention => Red, OverlayOrbMode.Ready => Gold, _ => Blue };
        double t = _animated && !IsPreview ? _clock.Elapsed.TotalSeconds : 1.6;
        double breath = _mode == OverlayOrbMode.Attention ? Math.Sin(t * 2.1) * .9 : Math.Sin(t * .8) * .3;
        double radius = _radius + breath;
        var center = new Point(44, 44);
        using (context.PushTransform(Matrix.CreateScale(radius / 50, radius / 50) * Matrix.CreateTranslation(center.X - radius, center.Y - radius)))
        {
            using (context.PushOpacityMask(SphereMask, SphereBounds))
            {
                // Translucent milk and broad diffuse fields form a frosted finish;
                // the desktop remains visible through every part of the sphere.
                // No desktop capture, bitmap noise or opaque backing is used.
                context.DrawRectangle(Milk, null, SphereBounds);
                double drift = Math.Sin(t * .48), tide = Math.Sin(t * .67 + 1);
                double x = _wave.X * 52, y = _wave.Y * 52;
                double pressureX = Math.Clamp(Math.Abs(_wave.X) * 1.5, 0, 1);
                double pressureY = Math.Clamp(Math.Abs(_wave.Y) * 1.5, 0, 1);
                // A slower pressure field piles mist against any edge. Its
                // normal radius compresses while its tangent fans out, then
                // both return with the same damped physical displacement.
                double squeezeX = 1 - pressureX * .48 + pressureY * .12;
                double squeezeY = 1 - pressureY * .48 + pressureX * .12;
                double edgeX = 50 + Math.Clamp(x * 1.6, -44, 44);
                double edgeY = 50 + Math.Clamp(y * 1.6, -44, 44);
                context.DrawEllipse(palette.Cloud, null, new Point(56 + drift * 10 + x, 71 + tide * 8 + y), 65 * squeezeX, 45 * squeezeY);
                context.DrawEllipse(palette.Deep, null, new Point(77 - drift * 9 + x * 1.2, 69 - tide * 5 + y * .9), 41 * squeezeX, 30 * squeezeY);
                context.DrawEllipse(palette.Light, null, new Point(19 + tide * 9 + x * .6, 68 + drift * 7 + y * 1.2), 50 * squeezeX, 34 * squeezeY);
                context.DrawEllipse(palette.Cloud, null, new Point(31 - drift * 8 + x * .8, 94 + tide * 5 + y), 47 * squeezeX, 28 * squeezeY);
                using (context.PushOpacity(Math.Max(pressureX, pressureY) * .75))
                    context.DrawEllipse(palette.Cloud, null, new Point(edgeX, edgeY), 40 * squeezeX, 40 * squeezeY);
                context.DrawEllipse(Mist, null, new Point(36 + drift * 9 - x * .35, 21 + tide * 5 - y * .25), 67, 39);
                context.DrawEllipse(Air, null, new Point(77 + tide * 5 - x * .3, 99 + drift * 4 - y * .2), 46, 22);
            }
            if (IsKeyboardFocusWithin) context.DrawEllipse(null, new Pen(palette.Focus, 1.4), new Point(50, 50), 48, 48);
        }
    }

    private static RadialGradientBrush Radial(double x, double y, double radius, params (double Offset, string Color)[] stops) => new()
    {
        Center = new RelativePoint(x, y, RelativeUnit.Relative), GradientOrigin = new RelativePoint(x, y, RelativeUnit.Relative),
        RadiusX = new RelativeScalar(radius, RelativeUnit.Relative), RadiusY = new RelativeScalar(radius, RelativeUnit.Relative),
        GradientStops = [.. stops.Select(s => new GradientStop(Color.Parse(s.Color), s.Offset))]
    };
    private sealed class Palette
    {
        public IBrush Cloud { get; }
        public IBrush Deep { get; }
        public IBrush Light { get; }
        public IBrush Focus { get; }
        public Palette(string mid, string light, string deep)
        {
            Cloud = Radial(.5, .5, .5, (0, "#C8" + mid[1..]), (.38, "#B0" + mid[1..]), (.7, "#60" + mid[1..]), (1, "#00" + mid[1..]));
            Deep = Radial(.5, .5, .5, (0, "#A0" + deep[1..]), (.4, "#78" + deep[1..]), (.72, "#35" + deep[1..]), (1, "#00" + deep[1..]));
            Light = Radial(.5, .5, .5, (0, "#B8" + light[1..]), (.35, "#A0" + light[1..]), (.7, "#70" + light[1..]), (1, "#00" + light[1..]));
            Focus = new SolidColorBrush(Color.Parse(deep));
        }
    }
}
