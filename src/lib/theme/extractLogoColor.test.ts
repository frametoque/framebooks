import test from "node:test";
import assert from "node:assert/strict";
import { extractKeyColorsFromRgba } from "./extractLogoColor.ts";

function buildRgba(pixels: [number, number, number, number][]): Uint8ClampedArray {
  const arr = new Uint8ClampedArray(pixels.length * 4);
  pixels.forEach(([r, g, b, a], idx) => {
    arr[idx * 4] = r;
    arr[idx * 4 + 1] = g;
    arr[idx * 4 + 2] = b;
    arr[idx * 4 + 3] = a;
  });
  return arr;
}

test("extractKeyColorsFromRgba identifies brand key color over white background and black text", () => {
  const pixels: [number, number, number, number][] = [];
  // 200 white background pixels
  for (let i = 0; i < 200; i++) pixels.push([255, 255, 255, 255]);
  // 60 black text pixels
  for (let i = 0; i < 60; i++) pixels.push([15, 15, 15, 255]);
  // 40 transparent pixels
  for (let i = 0; i < 40; i++) pixels.push([0, 0, 0, 0]);
  // 35 vivid purple/magenta brand mark pixels (#A21CAF -> 162, 28, 175)
  for (let i = 0; i < 35; i++) pixels.push([162, 28, 175, 255]);

  const result = extractKeyColorsFromRgba(buildRgba(pixels));
  assert.equal(result.primaryHex, "#A21CAF");
  assert.ok(result.paletteHexes.includes("#A21CAF"));
});

test("extractKeyColorsFromRgba falls back to neutral tone for monochrome logos", () => {
  const pixels: [number, number, number, number][] = [];
  for (let i = 0; i < 100; i++) pixels.push([255, 255, 255, 255]);
  for (let i = 0; i < 50; i++) pixels.push([71, 85, 105, 255]); // #475569 slate

  const result = extractKeyColorsFromRgba(buildRgba(pixels));
  assert.equal(result.primaryHex, "#475569");
});

test("extractKeyColorsFromRgba returns null when image is entirely transparent or white", () => {
  const pixels: [number, number, number, number][] = [
    [255, 255, 255, 255],
    [0, 0, 0, 0],
  ];
  const result = extractKeyColorsFromRgba(buildRgba(pixels));
  assert.equal(result.primaryHex, null);
  assert.deepEqual(result.paletteHexes, []);
});
