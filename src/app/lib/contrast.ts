export type ContrastFinding = {
  selector: string;
  text: string;
  foreground: string;
  background: string;
  ratio: number;
  requiredRatio: number;
  criterion: "1.4.3 Contrast (Minimum)";
  suggestedForeground?: string;
  suggestedRatio?: number;
};

export type ContrastScan = {
  findings: ContrastFinding[];
  omitted: number;
};

function relativeLuminance(hex: string): number | null {
  const channels = hex.match(/[0-9a-f]{2}/gi);
  if (!channels || channels.length !== 3) return null;

  const [red, green, blue] = channels
    .map((channel) => parseInt(channel, 16) / 255)
    .map((value) =>
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    );

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function calculateContrastRatio(
  foreground: string,
  background: string
): number | null {
  const foregroundLuminance = relativeLuminance(foreground);
  const backgroundLuminance = relativeLuminance(background);
  if (foregroundLuminance === null || backgroundLuminance === null) return null;

  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function recommendForeground(
  foreground: string,
  background: string,
  requiredRatio: number
): { color: string; ratio: number } | null {
  const currentRatio = calculateContrastRatio(foreground, background);
  if (currentRatio === null) return null;
  if (currentRatio >= requiredRatio) return { color: foreground, ratio: currentRatio };

  const channels = foreground.match(/[0-9a-f]{2}/gi);
  if (!channels || channels.length !== 3) return null;
  const source = channels.map((channel) => parseInt(channel, 16));
  let best: { color: string; ratio: number; distance: number } | null = null;

  // Search toward black and white, choosing the smallest measured color change
  // that reaches the requested threshold.
  for (const target of [0, 255]) {
    for (let step = 1; step <= 100; step += 1) {
      const color = `#${source
        .map((value) =>
          Math.round(value + ((target - value) * step) / 100)
            .toString(16)
            .padStart(2, "0")
        )
        .join("")}`;
      const ratio = calculateContrastRatio(color, background);
      if (ratio === null || ratio < requiredRatio) continue;

      const distance = source.reduce((sum, value, index) => {
        const next = parseInt(color.slice(1 + index * 2, 3 + index * 2), 16);
        return sum + (value - next) ** 2;
      }, 0);
      if (!best || distance < best.distance) best = { color, ratio, distance };
      break;
    }
  }

  return best ? { color: best.color, ratio: best.ratio } : null;
}