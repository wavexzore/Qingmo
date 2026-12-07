/**
 * Single source of truth for Live Preview affordability.
 *
 * `full`    <= 400_000 UTF-16 units: inline formatting + block widgets.
 * `partial` <= 2_000_000 units: inline formatting only; block widgets stay
 *           source because their layout/rendering cost is unbounded.
 * `source`  > 2_000_000 units: Live Preview is disabled entirely.
 *
 * The full boundary is 400_000, not 200_000, because generated API references
 * (one table per endpoint, 600+ tables at 300 KB) sit just past the old line
 * and lost every block widget. Measured on that shape: ~37 ms per keystroke at
 * 240 KB and ~40 ms at 399 KB (browser, warmed), so full-tier typing runs over
 * a frame; 401 KB drops to ~8 ms as partial. Keep the bounds below so 1 MiB
 * documents stay on inline-only preview.
 *
 * `MAX_FILE_BYTES` deliberately does not live here: Rust owns the 16MiB
 * read/write limit, while this module only decides whether preview decoration
 * is affordable.
 */
export const PREVIEW_FULL_MAX_UNITS = 400_000;
export const PREVIEW_PARTIAL_MAX_UNITS = 2_000_000;

export type PreviewTier = "full" | "partial" | "source";

/**
 * Maps a document length to its preview tier.
 *
 * Non-finite and negative inputs (NaN, Infinity, -1) fail safe to `source`:
 * an unknown length must never enable expensive decorations.
 */
export function previewTierFor(units: number): PreviewTier {
  if (!Number.isFinite(units) || units < 0) {
    return "source";
  }
  if (units <= PREVIEW_FULL_MAX_UNITS) {
    return "full";
  }
  if (units <= PREVIEW_PARTIAL_MAX_UNITS) {
    return "partial";
  }
  return "source";
}

/**
 * Click/hover detection has to feel instant, so the menu probe gets a tight
 * budget; explicit format commands may parse a whole 399k document and use
 * 250 ms per round instead.
 */
export const SYNTAX_TREE_BUDGET_MS = 8;
export const MAX_LINE_UNITS = 10_000;

/**
 * Outline affordability and work-budget constants. The scan bound tracks
 * `PREVIEW_FULL_MAX_UNITS` so a document does not get block widgets while its
 * table of contents silently stops halfway. It stays a separate constant
 * because the outline owns its own chunked parser and may drift.
 */
export const OUTLINE_SCAN_MAX_UNITS = 400_000;
export const OUTLINE_SAFETY_MAX_ENTRIES = 5_000;
export const OUTLINE_PANEL_MAX_ENTRIES = 500;
export const OUTLINE_PARSE_CHUNK_UNITS = 50_000;
export const OUTLINE_PARSE_MAX_ATTEMPTS_PER_CHUNK = 16;
export const OUTLINE_PARSE_CHROMIUM_SLICE_MS = 8;
export const OUTLINE_PARSE_WEBKIT_DELAY_MS = 64;
export const OUTLINE_PARSE_WEBKIT_SLICE_MS = 4;
export const OUTLINE_SCROLL_MARGIN = 10;
