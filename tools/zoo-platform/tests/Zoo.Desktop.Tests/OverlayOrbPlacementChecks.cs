using Avalonia;
using Zoo.Desktop;

internal static class OverlayOrbPlacementChecks
{
    public static void Run(Action<bool, string> check)
    {
        const double epsilon = .000001;
        bool Fits(PixelRect area, double scale, PixelPoint anchor, OverlayOrbLayout layout)
        {
            int orbPixels = (int)Math.Ceiling(88 * scale);
            int expectedX = Math.Clamp(anchor.X, area.X, area.Right - orbPixels);
            int expectedY = Math.Clamp(anchor.Y, area.Y, area.Bottom - orbPixels);
            bool windowFits = layout.Position.X >= area.X && layout.Position.Y >= area.Y &&
                layout.Position.X + layout.Width * scale <= area.Right + epsilon &&
                layout.Position.Y + layout.Height * scale <= area.Bottom + epsilon;
            bool anchorPreserved = layout.Position.X + Math.Round(layout.OrbX * scale) == expectedX &&
                layout.Position.Y + Math.Round(layout.OrbY * scale) == expectedY;
            bool orbFits = layout.OrbX >= 0 && layout.OrbY >= 0 && layout.OrbX + 88 <= layout.Width + epsilon &&
                layout.OrbY + 88 <= layout.Height + epsilon;
            bool cardFits = layout.CardX >= 0 && layout.CardY >= 0 && layout.CardWidth <= 342 + epsilon &&
                layout.CardMaxHeight <= 620 + epsilon && layout.CardX + layout.CardWidth <= layout.Width + epsilon &&
                layout.CardY + layout.CardMaxHeight <= layout.Height + epsilon;
            bool separated = !layout.HasDetailsSpace ||
                layout.CardX + layout.CardWidth + 10 <= layout.OrbX + epsilon ||
                layout.OrbX + 88 + 10 <= layout.CardX + epsilon ||
                layout.CardY + layout.CardMaxHeight + 10 <= layout.OrbY + epsilon ||
                layout.OrbY + 88 + 10 <= layout.CardY + epsilon;
            return windowFits && anchorPreserved && orbFits && cardFits && separated;
        }

        var highDpiArea = new PixelRect(0, 0, 1366, 728);
        var highDpiAnchor = new PixelPoint(600, 220);
        var highDpi = OverlayOrbPlacement.Read(highDpiArea, 2, highDpiAnchor);
        check(Fits(highDpiArea, 2, highDpiAnchor, highDpi) && highDpi.CardWidth == 290 && highDpi.OrbX > highDpi.CardX,
            "a centered orb on a 1366-pixel 200-percent screen keeps its anchor and narrows the card to fit on the left");

        var standard = OverlayOrbPlacement.Read(new PixelRect(0, 0, 1920, 1040), 1, new PixelPoint(1800, 80));
        check(standard.CardWidth == 342 && standard.Height == 620 && standard.CardMaxHeight == 620,
            "a normal desktop retains a 342-unit card and a maximum 620-unit height");
        var narrowArea = new PixelRect(0, 0, 360, 760);
        var narrowAnchor = new PixelPoint(136, 80);
        var below = OverlayOrbPlacement.Read(narrowArea, 1, narrowAnchor);
        check(Fits(narrowArea, 1, narrowAnchor, below) && below.CardY >= below.OrbY + 98 && below.CardWidth == 342,
            "a narrow screen places a readable card below the orb without covering it");
        var bottomAnchor = new PixelPoint(136, 660);
        var above = OverlayOrbPlacement.Read(narrowArea, 1, bottomAnchor);
        check(Fits(narrowArea, 1, bottomAnchor, above) && above.CardY + above.CardMaxHeight + 10 <= above.OrbY,
            "a narrow screen near the bottom places the card above the orb");
        var shortArea = new PixelRect(0, 0, 300, 160);
        var shortAnchor = new PixelPoint(106, 36);
        var shortLayout = OverlayOrbPlacement.Read(shortArea, 1, shortAnchor);
        check(Fits(shortArea, 1, shortAnchor, shortLayout) && shortLayout.HasDetailsSpace && shortLayout.CardMaxHeight == 160,
            "a short screen retains a narrow side card and a bounded vertical scrolling area");

        (PixelRect Area, double Scale)[] screens = [
            (new PixelRect(0, 0, 1920, 1040), 1),
            (new PixelRect(0, 0, 1366, 728), 2),
            (new PixelRect(-1920, -140, 1920, 1040), 1.25),
            (new PixelRect(1920, -900, 1280, 900), 1.5),
            (new PixelRect(-800, -1000, 800, 1000), 2.5),
            (new PixelRect(0, 0, 360, 760), 1),
            (new PixelRect(0, 0, 300, 160), 1),
            (new PixelRect(-500, 80, 400, 800), 1.75)
        ];
        foreach (var (area, scale) in screens)
        {
            int orb = (int)Math.Ceiling(88 * scale);
            PixelPoint[] anchors = [new(area.X, area.Y), new(area.Right - orb, area.Y),
                new(area.X, area.Bottom - orb), new(area.Right - orb, area.Bottom - orb),
                new(area.X + (area.Width - orb) / 2, area.Y + (area.Height - orb) / 2),
                new(area.X - 150, area.Bottom + 200), new(area.Right + 200, area.Y - 150)];
            foreach (var anchor in anchors)
            {
                var layout = OverlayOrbPlacement.Read(area, scale, anchor);
                check(Fits(area, scale, anchor, layout),
                    $"orb/card bounds and the clamped anchor hold at scale {scale} on {area} from {anchor}");
                var restored = new PixelPoint(layout.Position.X + (int)Math.Round(layout.OrbX * scale),
                    layout.Position.Y + (int)Math.Round(layout.OrbY * scale));
                check(OverlayOrbPlacement.Read(area, scale, restored) == layout,
                    "expanding again after collapse produces the same bounded layout without anchor drift");
            }
        }
        var exactArea = new PixelRect(-88, 0, 88, 88);
        var exact = OverlayOrbPlacement.Read(exactArea, 1, new PixelPoint(-88, 0));
        check(!exact.HasDetailsSpace && Fits(exactArea, 1, new PixelPoint(-88, 0), exact),
            "an orb-sized working area reports no card space instead of covering the orb");
        foreach (var scale in new[] { 0d, -1d, double.NaN, double.PositiveInfinity })
        {
            bool rejected = false;
            try { OverlayOrbPlacement.Read(narrowArea, scale, narrowAnchor); }
            catch (ArgumentOutOfRangeException) { rejected = true; }
            check(rejected, "invalid display scaling is rejected before calculating positions");
        }
        bool tooSmall = false;
        try { OverlayOrbPlacement.Read(new PixelRect(0, 0, 80, 88), 1, new PixelPoint(0, 0)); }
        catch (ArgumentOutOfRangeException) { tooSmall = true; }
        check(tooSmall, "a working area smaller than the fixed orb cannot claim a valid placement");
    }
}
