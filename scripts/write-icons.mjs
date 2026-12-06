import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceIcon = resolve(root, 'Icon.png');
const outputDir = resolve(root, 'public/icons');
const sizes = [16, 32, 48, 128];

if (!existsSync(sourceIcon)) {
  throw new Error(`Source icon not found: ${sourceIcon}`);
}

mkdirSync(outputDir, { recursive: true });

if (process.platform === 'win32') {
  const escapedSource = sourceIcon.replace(/'/g, "''");
  const escapedOutput = outputDir.replace(/'/g, "''");
  const script = `
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile('${escapedSource}')
try {
  foreach ($size in @(${sizes.join(',')})) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    try {
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      try {
        $g.Clear([System.Drawing.Color]::Transparent)
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
        $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
        $scale = [Math]::Min($size / [double]$src.Width, $size / [double]$src.Height)
        $drawW = [Math]::Max(1, [int][Math]::Round($src.Width * $scale))
        $drawH = [Math]::Max(1, [int][Math]::Round($src.Height * $scale))
        $offsetX = [int][Math]::Floor(($size - $drawW) / 2.0)
        $offsetY = [int][Math]::Floor(($size - $drawH) / 2.0)
        $g.DrawImage($src, $offsetX, $offsetY, $drawW, $drawH)
      } finally {
        $g.Dispose()
      }
      $outPath = Join-Path '${escapedOutput}' "$size.png"
      $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
      $bmp.Dispose()
    }
  }
} finally {
  $src.Dispose()
}
`;
  execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'inherit' });
} else {
  // Non-Windows fallback: verify pre-generated PNG icons already exist.
  for (const size of sizes) {
    const target = resolve(outputDir, `${size}.png`);
    if (!existsSync(target)) {
      throw new Error(`Icon ${target} is missing and cannot be generated on ${process.platform}.`);
    }
  }
}

for (const size of sizes) {
  const target = resolve(outputDir, `${size}.png`);
  const png = readFileSync(target);
  if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error(`Generated icon ${size} is not a PNG.`);
  }
}
