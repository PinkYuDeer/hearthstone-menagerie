using Avalonia;

namespace Zoo.Desktop;

/// <summary>Window position is in screen pixels; all sizes and child offsets are logical units.</summary>
public sealed record OverlayOrbLayout(PixelPoint Position, double Width, double Height,
    double OrbX, double OrbY, double CardX, double CardY, double CardWidth, double CardMaxHeight)
{
    public bool HasDetailsSpace => CardWidth > 0 && CardMaxHeight > 0;
}

public static class OverlayOrbPlacement
{
    private const double OrbSize = 88;
    private const double CardWidth = 342;
    private const double CardHeight = 620;
    private const double Gap = 10;

    public static OverlayOrbLayout Read(PixelRect workArea, double scale, PixelPoint orbAnchor)
    {
        if (!double.IsFinite(scale) || scale <= 0 || scale > int.MaxValue / CardHeight)
            throw new ArgumentOutOfRangeException(nameof(scale));

        // Reserve complete pixels around the fixed-size orb. Rounding child
        // offsets back to pixels therefore preserves its original screen anchor.
        int orb = (int)Math.Ceiling(OrbSize * scale), gap = (int)Math.Ceiling(Gap * scale);
        if (workArea.Width < orb || workArea.Height < orb)
            throw new ArgumentOutOfRangeException(nameof(workArea), "The working area must fit the 88-unit orb.");
        int preferredWidth = Math.Max(1, (int)Math.Floor(CardWidth * scale));
        int preferredHeight = Math.Max(1, (int)Math.Floor(CardHeight * scale));
        int anchorX = Math.Clamp(orbAnchor.X, workArea.X, workArea.Right - orb);
        int anchorY = Math.Clamp(orbAnchor.Y, workArea.Y, workArea.Bottom - orb);
        int left = Math.Max(0, anchorX - workArea.X - gap);
        int right = Math.Max(0, workArea.Right - anchorX - orb - gap);
        int above = Math.Max(0, anchorY - workArea.Y - gap);
        int below = Math.Max(0, workArea.Bottom - anchorY - orb - gap);
        int horizontalSpace = Math.Max(left, right), verticalSpace = Math.Max(above, below);

        // On narrow screens a full-width card above/below the orb is more useful
        // than squeezing its form into a narrow column. Short screens retain a
        // side card and its vertical scrolling area instead.
        bool vertical = verticalSpace > 0 && (horizontalSpace == 0 ||
            horizontalSpace < Math.Ceiling(220 * scale) && verticalSpace >= Math.Ceiling(140 * scale));
        if (vertical)
        {
            bool placeAbove = above > below;
            int cardWidth = Math.Min(preferredWidth, workArea.Width);
            int cardHeight = Math.Min(preferredHeight, placeAbove ? above : below);
            int width = Math.Max(orb, cardWidth), height = orb + gap + cardHeight;
            int x = Math.Clamp(anchorX, workArea.X, workArea.Right - width);
            int y = placeAbove ? anchorY - gap - cardHeight : anchorY;
            return new(new PixelPoint(x, y), width / scale, height / scale,
                (anchorX - x) / scale, (anchorY - y) / scale,
                0, placeAbove ? 0 : (orb + gap) / scale, cardWidth / scale, cardHeight / scale);
        }
        if (horizontalSpace > 0)
        {
            bool placeLeft = left >= preferredWidth || right < preferredWidth && left >= right;
            int cardWidth = Math.Min(preferredWidth, placeLeft ? left : right);
            int cardHeight = Math.Min(preferredHeight, workArea.Height);
            int width = orb + gap + cardWidth, height = Math.Max(orb, cardHeight);
            int x = placeLeft ? anchorX - gap - cardWidth : anchorX;
            int y = Math.Clamp(anchorY, workArea.Y, workArea.Bottom - height);
            return new(new PixelPoint(x, y), width / scale, height / scale,
                (anchorX - x) / scale, (anchorY - y) / scale,
                placeLeft ? 0 : (orb + gap) / scale, 0, cardWidth / scale, cardHeight / scale);
        }

        // A working area barely larger than the orb has no separate card space.
        // The caller can keep it collapsed rather than place a card over the orb.
        return new(new PixelPoint(anchorX, anchorY), orb / scale, orb / scale, 0, 0, 0, 0, 0, 0);
    }
}
