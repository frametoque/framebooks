import type { StockItem } from "./stock-service";

export type PosSearchMatchMode = "smart" | "exact";
export type PosSearchSortBy =
  | "relevance"
  | "price_asc"
  | "price_desc"
  | "stock_desc"
  | "name_asc";

export type PosMatchKind =
  | "barcode"
  | "sku"
  | "exact"
  | "prefix"
  | "phrase"
  | "tokens"
  | "brand_category"
  | "notes"
  | "fuzzy"
  | "partial";

export interface PosSearchResult {
  item: StockItem;
  score: number;
  matchKind: PosMatchKind;
  matchedFields: Array<"barcode" | "sku" | "name" | "brand" | "category" | "notes">;
  matchedTokens: string[];
}

export interface PosSearchOutput {
  results: PosSearchResult[];
  suggestions: string[];
  hasFuzzyMatches: boolean;
  hasPartialMatches: boolean;
}

export interface HighlightSegment {
  text: string;
  matched: boolean;
}

interface ParsedQuery {
  raw: string;
  normalized: string;
  stripped: string;
  phrases: string[];
  tokens: string[];
}

/**
 * Normalize whitespace and case for consistent matching.
 */
export function normalizeSearchText(value: string): string {
  return (value || "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Remove non-alphanumeric characters so queries like "usbc" match "USB-C".
 */
export function stripAlnum(value: string): string {
  return (value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Parse a raw search string into quoted phrases and deduplicated tokens.
 */
export function parseSearchQuery(rawQuery: string): ParsedQuery {
  const raw = rawQuery || "";
  const normalized = normalizeSearchText(raw);
  const stripped = stripAlnum(raw);

  const phrases: string[] = [];
  const withoutQuotes = normalized.replace(/"([^"]+)"/g, (_, inner: string) => {
    const clean = inner.trim();
    if (clean) phrases.push(clean);
    return " ";
  });

  const seen = new Set<string>();
  const tokens: string[] = [];

  for (const part of withoutQuotes.split(/\s+/)) {
    const clean = part.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    tokens.push(clean);
  }

  for (const phrase of phrases) {
    for (const part of phrase.split(/\s+/)) {
      const clean = part.trim();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      tokens.push(clean);
    }
  }

  return { raw, normalized, stripped, phrases, tokens };
}

/**
 * Bounded Damerau-Levenshtein distance (supports adjacent transpositions like "chgr" / "samsng").
 * Returns `maxDist + 1` early if edit distance exceeds `maxDist`.
 */
export function damerauLevenshtein(a: string, b: string, maxDist: number): number {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  if (lenA === 0) return lenB <= maxDist ? lenB : maxDist + 1;
  if (lenB === 0) return lenA <= maxDist ? lenA : maxDist + 1;

  const dp: number[][] = Array.from({ length: lenA + 1 }, () =>
    new Array<number>(lenB + 1).fill(0)
  );

  for (let i = 0; i <= lenA; i++) dp[i][0] = i;
  for (let j = 0; j <= lenB; j++) dp[0][j] = j;

  for (let i = 1; i <= lenA; i++) {
    let rowMin = maxDist + 1;
    const chA = a[i - 1];
    for (let j = 1; j <= lenB; j++) {
      const chB = b[j - 1];
      const cost = chA === chB ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && chA === b[j - 2] && a[i - 2] === chB) {
        val = Math.min(val, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }

  return dp[lenA][lenB];
}

function getAllowedFuzzyDistance(tokenLength: number): number {
  if (tokenLength <= 2) return 0;
  if (tokenLength <= 5) return 1;
  return 2;
}

function extractWords(value: string): string[] {
  return normalizeSearchText(value)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

interface TokenEvaluation {
  matched: boolean;
  isFuzzy: boolean;
  score: number;
  fields: Set<"barcode" | "sku" | "name" | "brand" | "category" | "notes">;
}

function evaluateToken(
  token: string,
  itemNorm: {
    name: string;
    nameStripped: string;
    nameWords: string[];
    sku: string;
    skuStripped: string;
    barcode: string;
    barcodeStripped: string;
    brand: string;
    brandWords: string[];
    category: string;
    categoryWords: string[];
    notes: string;
  },
  allowFuzzy: boolean
): TokenEvaluation {
  const tokenStripped = stripAlnum(token);
  const fields = new Set<"barcode" | "sku" | "name" | "brand" | "category" | "notes">();
  let bestScore = 0;
  let matched = false;
  let isFuzzy = false;

  // 1. Barcode & SKU checks
  if (itemNorm.barcode) {
    if (itemNorm.barcode === token || (tokenStripped && itemNorm.barcodeStripped === tokenStripped)) {
      fields.add("barcode");
      bestScore = Math.max(bestScore, 140);
      matched = true;
    } else if (itemNorm.barcode.includes(token) || (tokenStripped.length >= 3 && itemNorm.barcodeStripped.includes(tokenStripped))) {
      fields.add("barcode");
      bestScore = Math.max(bestScore, 95);
      matched = true;
    }
  }

  if (itemNorm.sku) {
    if (itemNorm.sku === token || (tokenStripped && itemNorm.skuStripped === tokenStripped)) {
      fields.add("sku");
      bestScore = Math.max(bestScore, 130);
      matched = true;
    } else if (itemNorm.sku.startsWith(token) || (tokenStripped && itemNorm.skuStripped.startsWith(tokenStripped))) {
      fields.add("sku");
      bestScore = Math.max(bestScore, 100);
      matched = true;
    } else if (itemNorm.sku.includes(token) || (tokenStripped.length >= 2 && itemNorm.skuStripped.includes(tokenStripped))) {
      fields.add("sku");
      bestScore = Math.max(bestScore, 80);
      matched = true;
    }
  }

  // 2. Item name literal & word-boundary checks
  if (itemNorm.name) {
    if (itemNorm.name === token) {
      fields.add("name");
      bestScore = Math.max(bestScore, 135);
      matched = true;
    } else if (itemNorm.name.startsWith(token)) {
      fields.add("name");
      bestScore = Math.max(bestScore, 110);
      matched = true;
    } else if (itemNorm.nameWords.some((w) => w === token)) {
      fields.add("name");
      bestScore = Math.max(bestScore, 105);
      matched = true;
    } else if (itemNorm.nameWords.some((w) => w.startsWith(token))) {
      fields.add("name");
      bestScore = Math.max(bestScore, 92);
      matched = true;
    } else if (itemNorm.name.includes(token)) {
      fields.add("name");
      bestScore = Math.max(bestScore, 76);
      matched = true;
    } else if (tokenStripped.length >= 2 && itemNorm.nameStripped.includes(tokenStripped)) {
      fields.add("name");
      bestScore = Math.max(bestScore, 72);
      matched = true;
    }
  }

  // 3. Brand & Category checks
  if (itemNorm.brand) {
    if (itemNorm.brandWords.some((w) => w === token || w.startsWith(token)) || itemNorm.brand.includes(token)) {
      fields.add("brand");
      bestScore = Math.max(bestScore, 68);
      matched = true;
    }
  }

  if (itemNorm.category) {
    if (itemNorm.categoryWords.some((w) => w === token || w.startsWith(token)) || itemNorm.category.includes(token)) {
      fields.add("category");
      bestScore = Math.max(bestScore, 55);
      matched = true;
    }
  }

  // 4. Notes / attributes fallback
  if (itemNorm.notes && itemNorm.notes.includes(token)) {
    fields.add("notes");
    bestScore = Math.max(bestScore, 40);
    matched = true;
  }

  // 5. Fuzzy typo recovery (only if literal match failed and fuzzy mode is enabled)
  if (!matched && allowFuzzy) {
    const maxDist = getAllowedFuzzyDistance(token.length);
    if (maxDist > 0) {
      let bestDist = maxDist + 1;

      for (const word of itemNorm.nameWords) {
        if (word.length < 3) continue;
        // Compare against full word and prefix of equal length for partial-word typing with typos
        const dFull = damerauLevenshtein(token, word, maxDist);
        if (dFull < bestDist) {
          bestDist = dFull;
          fields.add("name");
        }
        if (word.length > token.length + 1 && token.length >= 4) {
          const dPrefix = damerauLevenshtein(token, word.slice(0, token.length), Math.min(1, maxDist));
          if (dPrefix < bestDist) {
            bestDist = dPrefix;
            fields.add("name");
          }
        }
      }

      for (const word of itemNorm.brandWords) {
        if (word.length < 3) continue;
        const d = damerauLevenshtein(token, word, maxDist);
        if (d < bestDist) {
          bestDist = d;
          fields.add("brand");
        }
      }

      for (const word of itemNorm.categoryWords) {
        if (word.length < 3) continue;
        const d = damerauLevenshtein(token, word, maxDist);
        if (d < bestDist) {
          bestDist = d;
          fields.add("category");
        }
      }

      if (bestDist <= maxDist) {
        matched = true;
        isFuzzy = true;
        bestScore = Math.max(bestScore, bestDist === 1 ? 45 : 28);
      }
    }
  }

  return { matched, isFuzzy, score: bestScore, fields };
}

/**
 * Search and rank POS stock items with Ajax Search Pro-style multi-token,
 * punctuation-normalized, weighted-field, and fuzzy typo-tolerant matching.
 */
export function searchPosProducts(
  products: StockItem[],
  rawQuery: string,
  options?: {
    category?: string;
    inStockOnly?: boolean;
    matchMode?: PosSearchMatchMode;
    sortBy?: PosSearchSortBy;
  }
): PosSearchOutput {
  const category = options?.category ?? "All";
  const inStockOnly = options?.inStockOnly ?? false;
  const matchMode = options?.matchMode ?? "smart";
  const sortBy = options?.sortBy ?? "relevance";

  const baseFiltered = products.filter((p) => {
    if (category !== "All" && p.category !== category) return false;
    if (inStockOnly && p.quantity <= 0) return false;
    return true;
  });

  const parsed = parseSearchQuery(rawQuery);
  if (!parsed.normalized || parsed.tokens.length === 0) {
    const sorted = [...baseFiltered].sort((a, b) => compareBySort(a, b, sortBy, 0, 0));
    return {
      results: sorted.map((item) => ({
        item,
        score: 0,
        matchKind: "exact",
        matchedFields: [],
        matchedTokens: [],
      })),
      suggestions: [],
      hasFuzzyMatches: false,
      hasPartialMatches: false,
    };
  }

  const allowFuzzy = matchMode === "smart";
  const exactOrAllTokenMatches: PosSearchResult[] = [];
  const partialMatches: PosSearchResult[] = [];
  const vocabulary = new Set<string>();

  for (const item of baseFiltered) {
    const name = normalizeSearchText(item.item_name);
    const sku = normalizeSearchText(item.sku);
    const barcode = normalizeSearchText(item.barcode || "");
    const brand = normalizeSearchText(item.brand || "");
    const itemCat = normalizeSearchText(item.category || "");
    const notes = normalizeSearchText(item.notes || "");

    const nameWords = extractWords(name);
    const brandWords = extractWords(brand);
    const categoryWords = extractWords(itemCat);

    for (const w of nameWords) {
      if (w.length >= 3) vocabulary.add(w);
    }
    for (const w of brandWords) {
      if (w.length >= 3) vocabulary.add(w);
    }

    const itemNorm = {
      name,
      nameStripped: stripAlnum(name),
      nameWords,
      sku,
      skuStripped: stripAlnum(sku),
      barcode,
      barcodeStripped: stripAlnum(barcode),
      brand,
      brandWords,
      category: itemCat,
      categoryWords,
      notes,
    };

    // Quoted exact phrase constraint
    if (parsed.phrases.length > 0) {
      const allPhrasesMatch = parsed.phrases.every(
        (ph) =>
          name.includes(ph) ||
          sku.includes(ph) ||
          barcode.includes(ph) ||
          brand.includes(ph) ||
          notes.includes(ph)
      );
      if (!allPhrasesMatch) continue;
    }

    const matchedFields = new Set<"barcode" | "sku" | "name" | "brand" | "category" | "notes">();
    const matchedTokens: string[] = [];
    let totalScore = 0;
    let fuzzyCount = 0;

    for (const token of parsed.tokens) {
      const evalRes = evaluateToken(token, itemNorm, allowFuzzy);
      if (evalRes.matched) {
        matchedTokens.push(token);
        totalScore += evalRes.score;
        if (evalRes.isFuzzy) fuzzyCount++;
        evalRes.fields.forEach((f) => matchedFields.add(f));
      }
    }

    if (matchedTokens.length === 0) continue;

    const allTokensMatched = matchedTokens.length === parsed.tokens.length;

    // Whole-query bonuses for strong ranking
    let matchKind: PosMatchKind = "tokens";
    const fullQuery = parsed.normalized;
    const fullStripped = parsed.stripped;

    if (barcode && (barcode === fullQuery || (fullStripped && itemNorm.barcodeStripped === fullStripped))) {
      totalScore += 500;
      matchKind = "barcode";
      matchedFields.add("barcode");
    } else if (sku && (sku === fullQuery || (fullStripped && itemNorm.skuStripped === fullStripped))) {
      totalScore += 450;
      matchKind = "sku";
      matchedFields.add("sku");
    } else if (name === fullQuery) {
      totalScore += 420;
      matchKind = "exact";
    } else if (name.startsWith(fullQuery)) {
      totalScore += 280;
      matchKind = "prefix";
    } else if (name.includes(fullQuery)) {
      totalScore += 200;
      matchKind = "phrase";
    } else if (fullStripped.length >= 3 && itemNorm.nameStripped.includes(fullStripped)) {
      totalScore += 160;
      matchKind = "phrase";
    } else if (fuzzyCount > 0) {
      matchKind = "fuzzy";
    } else if (!matchedFields.has("name") && (matchedFields.has("brand") || matchedFields.has("category"))) {
      matchKind = "brand_category";
    } else if (!matchedFields.has("name") && matchedFields.has("notes")) {
      matchKind = "notes";
    }

    // Small stock availability tie-breaker (keeps in-stock items ahead of 0-stock items at equal relevance)
    if (item.quantity > 0) {
      totalScore += 8;
    }

    const resultEntry: PosSearchResult = {
      item,
      score: totalScore,
      matchKind: allTokensMatched ? matchKind : "partial",
      matchedFields: Array.from(matchedFields),
      matchedTokens,
    };

    if (allTokensMatched) {
      exactOrAllTokenMatches.push(resultEntry);
    } else if (
      allowFuzzy &&
      parsed.tokens.length >= 2 &&
      matchedTokens.length >= Math.ceil(parsed.tokens.length / 2)
    ) {
      partialMatches.push({
        ...resultEntry,
        score: Math.max(1, Math.floor(totalScore * 0.45)),
      });
    }
  }

  let finalResults =
    exactOrAllTokenMatches.length > 0 ? exactOrAllTokenMatches : partialMatches;
  const hasPartialMatches =
    exactOrAllTokenMatches.length === 0 && partialMatches.length > 0;
  const hasFuzzyMatches = finalResults.some((r) => r.matchKind === "fuzzy");

  finalResults = [...finalResults].sort((a, b) =>
    compareBySort(a.item, b.item, sortBy, a.score, b.score)
  );

  // Generate "Did you mean?" suggestions when results are empty or fuzzy-only
  const suggestions =
    finalResults.length === 0 || (finalResults.length <= 2 && hasFuzzyMatches)
      ? buildDidYouMeanSuggestions(parsed.tokens, vocabulary)
      : [];

  return {
    results: finalResults,
    suggestions,
    hasFuzzyMatches,
    hasPartialMatches,
  };
}

function compareBySort(
  a: StockItem,
  b: StockItem,
  sortBy: PosSearchSortBy,
  scoreA: number,
  scoreB: number
): number {
  switch (sortBy) {
    case "price_asc":
      return a.selling_price - b.selling_price || a.item_name.localeCompare(b.item_name);
    case "price_desc":
      return b.selling_price - a.selling_price || a.item_name.localeCompare(b.item_name);
    case "stock_desc":
      return b.quantity - a.quantity || a.item_name.localeCompare(b.item_name);
    case "name_asc":
      return a.item_name.localeCompare(b.item_name);
    case "relevance":
    default:
      if (scoreB !== scoreA) return scoreB - scoreA;
      return a.item_name.localeCompare(b.item_name);
  }
}

function buildDidYouMeanSuggestions(tokens: string[], vocabulary: Set<string>): string[] {
  if (vocabulary.size === 0 || tokens.length === 0) return [];

  const vocabList = Array.from(vocabulary);
  const correctedPerToken: string[] = [];
  let changed = false;

  for (const token of tokens) {
    if (vocabulary.has(token) || token.length < 3) {
      correctedPerToken.push(token);
      continue;
    }

    const maxDist = Math.max(1, getAllowedFuzzyDistance(token.length));
    let bestWord = token;
    let bestDist = maxDist + 1;

    for (const candidate of vocabList) {
      if (Math.abs(candidate.length - token.length) > maxDist) continue;
      const dist = damerauLevenshtein(token, candidate, maxDist);
      if (dist > 0 && dist < bestDist) {
        bestDist = dist;
        bestWord = candidate;
      }
    }

    if (bestWord !== token) changed = true;
    correctedPerToken.push(bestWord);
  }

  const out: string[] = [];
  if (changed) {
    out.push(correctedPerToken.join(" "));
  }

  // Also suggest top single-word replacements if multi-word didn't produce alternatives
  if (out.length === 0 && tokens.length === 1 && tokens[0].length >= 3) {
    const token = tokens[0];
    const ranked: Array<{ word: string; dist: number }> = [];
    for (const candidate of vocabList) {
      const dist = damerauLevenshtein(token, candidate, 2);
      if (dist > 0 && dist <= 2) {
        ranked.push({ word: candidate, dist });
      }
    }
    ranked.sort((a, b) => a.dist - b.dist || a.word.localeCompare(b.word));
    for (const r of ranked.slice(0, 3)) {
      out.push(r.word);
    }
  }

  return out;
}

/**
 * Split text into matched / unmatched segments for safe JSX <mark> highlighting.
 * Handles multi-word tokens and punctuation-insensitive matches (e.g. "usbc" highlights "USB-C").
 */
export function getHighlightSegments(text: string, rawQuery: string): HighlightSegment[] {
  if (!text) return [];
  const parsed = parseSearchQuery(rawQuery);
  if (parsed.tokens.length === 0) {
    return [{ text, matched: false }];
  }

  const lower = text.toLowerCase();
  const ranges: Array<[number, number]> = [];

  // Map stripped alphanumeric character indices back to original string indices
  const alnumMap: number[] = [];
  let strippedText = "";
  for (let i = 0; i < text.length; i++) {
    const ch = lower[i];
    if ((ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9")) {
      alnumMap.push(i);
      strippedText += ch;
    }
  }

  for (const token of parsed.tokens) {
    if (!token) continue;

    // Direct substring occurrences
    let pos = 0;
    while (pos < lower.length) {
      const idx = lower.indexOf(token, pos);
      if (idx === -1) break;
      ranges.push([idx, idx + token.length]);
      pos = idx + token.length;
    }

    // Punctuation-stripped occurrences (e.g., "usbc" -> "USB-C")
    const tokenStripped = stripAlnum(token);
    if (tokenStripped.length >= 2 && strippedText) {
      let sPos = 0;
      while (sPos < strippedText.length) {
        const sIdx = strippedText.indexOf(tokenStripped, sPos);
        if (sIdx === -1) break;
        const startOrig = alnumMap[sIdx];
        const endOrig = alnumMap[sIdx + tokenStripped.length - 1] + 1;
        ranges.push([startOrig, endOrig]);
        sPos = sIdx + tokenStripped.length;
      }
    }
  }

  if (ranges.length === 0) {
    return [{ text, matched: false }];
  }

  // Merge overlapping or adjacent ranges
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of ranges) {
    if (merged.length === 0 || start > merged[merged.length - 1][1]) {
      merged.push([start, end]);
    } else {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], end);
    }
  }

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), matched: false });
    }
    segments.push({ text: text.slice(start, end), matched: true });
    cursor = end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), matched: false });
  }

  return segments;
}
