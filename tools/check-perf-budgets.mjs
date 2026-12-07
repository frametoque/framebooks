#!/usr/bin/env node
/**
 * Checks Next.js production build outputs (.next/static and .nft.json trace sizes)
 * against performance & Vercel resource budgets defined in PERFORMANCE.md.
 * Usage: node tools/check-perf-budgets.mjs (run after `npm run build`)
 */

import fs from "node:fs";
import path from "node:path";

const NEXT_DIR = path.resolve(process.cwd(), ".next");

if (!fs.existsSync(NEXT_DIR)) {
  console.error("Missing .next directory. Run `npm run build` first.");
  process.exit(1);
}

const BUDGETS = {
  maxSingleChunkBytes: 650 * 1024, // 650 KB uncompressed JS
  maxSingleFunctionTraceBytes: 5.5 * 1024 * 1024, // 5.5 MB
  maxTotalFunctionTraceBytes: 290 * 1024 * 1024, // 290 MB across all routes
};

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const failures = [];

// 1. Check client JS chunks
const staticChunksDir = path.join(NEXT_DIR, "static", "chunks");
const jsFiles = walk(staticChunksDir).filter((f) => f.endsWith(".js"));
let totalJsBytes = 0;
let largestChunk = { name: "", bytes: 0 };
const forbiddenClientPatterns = ["crypto-browserify", "stream-browserify"];

for (const file of jsFiles) {
  const size = fs.statSync(file).size;
  totalJsBytes += size;
  const rel = path.relative(NEXT_DIR, file);
  if (size > largestChunk.bytes) largestChunk = { name: rel, bytes: size };
  if (size > BUDGETS.maxSingleChunkBytes) {
    failures.push(`Chunk ${rel} is ${(size / 1024).toFixed(1)} KB (> ${(BUDGETS.maxSingleChunkBytes / 1024).toFixed(0)} KB budget)`);
  }
  const content = fs.readFileSync(file, "utf8");
  for (const pat of forbiddenClientPatterns) {
    if (content.includes(pat)) {
      failures.push(`Forbidden polyfill "${pat}" found in client chunk ${rel}`);
    }
  }
}

// 2. Check .nft.json serverless function traces
const serverAppDir = path.join(NEXT_DIR, "server", "app");
const nftFiles = walk(serverAppDir).filter((f) => f.endsWith(".nft.json"));
const statCache = new Map();
const safeSize = (abs) => {
  if (statCache.has(abs)) return statCache.get(abs);
  let s = 0;
  try {
    s = fs.statSync(abs).size;
  } catch {}
  statCache.set(abs, s);
  return s;
};

let totalTraceBytes = 0;
let largestFn = { name: "", bytes: 0 };
const tracedSdkFiles = new Set();

for (const nftPath of nftFiles) {
  const dir = path.dirname(nftPath);
  const data = JSON.parse(fs.readFileSync(nftPath, "utf8"));
  let fnBytes = 0;
  for (const f of data.files || []) {
    const resolved = path.resolve(dir, f);
    if (resolved.includes(`${path.sep}@aws-sdk${path.sep}`)) {
      tracedSdkFiles.add(resolved);
    }
    fnBytes += safeSize(resolved);
  }
  totalTraceBytes += fnBytes;
  const relFn = path.relative(serverAppDir, nftPath);
  if (fnBytes > largestFn.bytes) largestFn = { name: relFn, bytes: fnBytes };
  if (fnBytes > BUDGETS.maxSingleFunctionTraceBytes) {
    failures.push(
      `Function ${relFn} traces ${(fnBytes / (1024 * 1024)).toFixed(2)} MB (> ${(BUDGETS.maxSingleFunctionTraceBytes / (1024 * 1024)).toFixed(2)} MB budget)`
    );
  }
}

if (totalTraceBytes > BUDGETS.maxTotalFunctionTraceBytes) {
  failures.push(
    `Total trace sum ${(totalTraceBytes / (1024 * 1024)).toFixed(2)} MB (> ${(BUDGETS.maxTotalFunctionTraceBytes / (1024 * 1024)).toFixed(2)} MB budget)`
  );
}
if (tracedSdkFiles.size > 0) {
  failures.push(`Unexpected @aws-sdk files traced into serverless functions (${tracedSdkFiles.size} files)`);
}

console.log("=== Framebooks Performance Budget Summary ===");
console.log(`Client JS chunks: ${jsFiles.length} files, ${(totalJsBytes / 1024).toFixed(1)} KB total`);
console.log(`Largest JS chunk: ${largestChunk.name} (${(largestChunk.bytes / 1024).toFixed(1)} KB)`);
console.log(`Serverless functions (.nft.json): ${nftFiles.length} functions, ${(totalTraceBytes / (1024 * 1024)).toFixed(2)} MB total`);
console.log(`Largest function trace: ${largestFn.name} (${(largestFn.bytes / (1024 * 1024)).toFixed(2)} MB)`);

if (failures.length > 0) {
  console.error("\nBudget violations:");
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}

console.log("\nAll performance budgets passed.");
