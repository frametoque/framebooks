// src/lib/theme/extractLogoColor.ts

export interface ExtractedLogoColors {
  primaryHex: string | null;
  paletteHexes: string[];
}

interface ColorBucket {
  count: number;
  sumR: number;
  sumG: number;
  sumB: number;
  sumSat: number;
  sumLum: number;
}

function componentToHex(c: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(c)));
  return clamped.toString(16).padStart(2, "0").toUpperCase();
}

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${componentToHex(r)}${componentToHex(g)}${componentToHex(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) {
    return { h: 0, s: 0, l };
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  h /= 6;

  return { h, s, l };
}

function colorDistance(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number }
): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Extract the key brand color(s) from raw RGBA pixel data.
 * Ignores transparent, near-white background, and near-black text pixels when
 * chromatic brand colors are present, falling back to neutral tones for monochrome logos.
 */
export function extractKeyColorsFromRgba(
  data: Uint8ClampedArray | number[],
  maxColors = 4
): ExtractedLogoColors {
  const chromaticBuckets = new Map<string, ColorBucket>();
  const neutralBuckets = new Map<string, ColorBucket>();

  for (let i = 0; i + 3 < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];

    // Skip transparent / heavily faded pixels
    if (a < 128) continue;

    // Skip near-white background pixels
    if (r >= 238 && g >= 238 && b >= 238) continue;

    const { s, l } = rgbToHsl(r, g, b);
    const key = `${r >> 3}_${g >> 3}_${b >> 3}`;

    if (s >= 0.16 && l >= 0.08 && l <= 0.9) {
      const existing = chromaticBuckets.get(key);
      if (existing) {
        existing.count += 1;
        existing.sumR += r;
        existing.sumG += g;
        existing.sumB += b;
        existing.sumSat += s;
        existing.sumLum += l;
      } else {
        chromaticBuckets.set(key, {
          count: 1,
          sumR: r,
          sumG: g,
          sumB: b,
          sumSat: s,
          sumLum: l,
        });
      }
    } else if (l >= 0.06 && l <= 0.85) {
      const existing = neutralBuckets.get(key);
      if (existing) {
        existing.count += 1;
        existing.sumR += r;
        existing.sumG += g;
        existing.sumB += b;
        existing.sumSat += s;
        existing.sumLum += l;
      } else {
        neutralBuckets.set(key, {
          count: 1,
          sumR: r,
          sumG: g,
          sumB: b,
          sumSat: s,
          sumLum: l,
        });
      }
    }
  }

  const scoreBuckets = (buckets: Map<string, ColorBucket>, preferChromatic: boolean) => {
    return Array.from(buckets.values())
      .map((b) => {
        const avgR = b.sumR / b.count;
        const avgG = b.sumG / b.count;
        const avgB = b.sumB / b.count;
        const avgSat = b.sumSat / b.count;
        const avgLum = b.sumLum / b.count;
        const lumWeight = 1.15 - Math.abs(avgLum - 0.48);
        const satWeight = preferChromatic ? 0.35 + avgSat * 1.65 : 1;
        const score = b.count * satWeight * Math.max(0.25, lumWeight);
        return { r: avgR, g: avgG, b: avgB, score };
      })
      .sort((a, b) => b.score - a.score);
  };

  const primaryCandidates =
    chromaticBuckets.size > 0
      ? scoreBuckets(chromaticBuckets, true)
      : scoreBuckets(neutralBuckets, false);

  const selected: { r: number; g: number; b: number; hex: string }[] = [];
  for (const cand of primaryCandidates) {
    if (selected.length >= maxColors) break;
    const tooClose = selected.some((s) => colorDistance(s, cand) < 48);
    if (tooClose) continue;
    selected.push({
      r: cand.r,
      g: cand.g,
      b: cand.b,
      hex: rgbToHex(cand.r, cand.g, cand.b),
    });
  }

  const paletteHexes = selected.map((s) => s.hex);
  return {
    primaryHex: paletteHexes[0] || null,
    paletteHexes,
  };
}

/**
 * Browser helper: decodes an uploaded image File onto an offscreen canvas
 * and extracts its dominant brand key color(s).
 */
export async function extractKeyColorsFromFile(file: File): Promise<ExtractedLogoColors> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { primaryHex: null, paletteHexes: [] };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to decode uploaded logo image"));
      el.src = objectUrl;
    });

    const maxDim = 96;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || maxDim) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || maxDim) * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return { primaryHex: null, paletteHexes: [] };

    ctx.drawImage(img, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    return extractKeyColorsFromRgba(imageData.data);
  } catch {
    return { primaryHex: null, paletteHexes: [] };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
