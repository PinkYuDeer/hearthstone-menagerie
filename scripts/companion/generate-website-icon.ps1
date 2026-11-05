$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'paths.ps1')
$websiteIconAssets = Join-Path $zooPaths.companionRoot 'Zoo.Desktop/Assets'
Add-Type -AssemblyName System.Drawing
# Exact vector from src/main/web/index.html's existing favicon; no new logo is drawn.
$svg = [xml](Get-Content -LiteralPath (Join-Path $websiteIconAssets 'zoo-logo.svg') -Raw)
if ($svg.svg.path.d -ne 'M7 8h18v4L13 20h12v4H7v-4l12-8H7z') { throw 'Update the path renderer to match the website SVG.' }
$iconFrames = [System.Collections.Generic.List[byte[]]]::new()
$sizes = @(16, 24, 32, 48, 64, 128, 256)
foreach ($size in $sizes) {
    $bitmap = [System.Drawing.Bitmap]::new($size, $size)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $graphics.ScaleTransform($size / 32.0, $size / 32.0)
        $background = [System.Drawing.Drawing2D.GraphicsPath]::new()
        $background.AddArc(0, 0, 16, 16, 180, 90)
        $background.AddArc(16, 0, 16, 16, 270, 90)
        $background.AddArc(16, 16, 16, 16, 0, 90)
        $background.AddArc(0, 16, 16, 16, 90, 90)
        $background.CloseFigure()
        $ink = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml($svg.svg.rect.fill))
        $gold = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml($svg.svg.path.fill))
        $graphics.FillPath($ink, $background)
        [System.Drawing.PointF[]]$points = @(
            [System.Drawing.PointF]::new(7,8), [System.Drawing.PointF]::new(25,8),
            [System.Drawing.PointF]::new(25,12), [System.Drawing.PointF]::new(13,20),
            [System.Drawing.PointF]::new(25,20), [System.Drawing.PointF]::new(25,24),
            [System.Drawing.PointF]::new(7,24), [System.Drawing.PointF]::new(7,20),
            [System.Drawing.PointF]::new(19,12), [System.Drawing.PointF]::new(7,12))
        $graphics.FillPolygon($gold, $points)
        $stream = [System.IO.MemoryStream]::new()
        $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
        $iconFrames.Add($stream.ToArray())
        if ($size -eq 256) { $bitmap.Save((Join-Path $websiteIconAssets 'zoo-logo.png'), [System.Drawing.Imaging.ImageFormat]::Png) }
        $stream.Dispose(); $ink.Dispose(); $gold.Dispose(); $background.Dispose()
    } finally { $graphics.Dispose(); $bitmap.Dispose() }
}
$output = [System.IO.File]::Create((Join-Path $websiteIconAssets 'zoo-logo.ico'))
$writer = [System.IO.BinaryWriter]::new($output)
try {
    $writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    for ($index = 0; $index -lt $sizes.Count; $index++) {
        $dimension = if ($sizes[$index] -eq 256) { 0 } else { $sizes[$index] }
        $writer.Write([byte]$dimension); $writer.Write([byte]$dimension)
        $writer.Write([byte]0); $writer.Write([byte]0)
        $writer.Write([uint16]1); $writer.Write([uint16]32)
        $writer.Write([uint32]$iconFrames[$index].Length); $writer.Write([uint32]$offset)
        $offset += $iconFrames[$index].Length
    }
    foreach ($frame in $iconFrames) { $writer.Write($frame) }
} finally { $writer.Dispose(); $output.Dispose() }
