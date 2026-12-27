import type { PrintResult } from "./api.ts";
import type { Mapping } from "./mappings.ts";
import { SourceMap, type SourceMapSegment } from "magic-string";

export type { SourceMap };

export interface SourceMapOptions {
  /** Original text passed to print(). */
  source: string;
  /** Path or URL of the original source. */
  sourceFile: string;
  /** Generated file name. */
  file?: string;
  /** Embed the original text. Defaults to true. */
  includeContent?: boolean;
  /** Map each UTF-16 column of equal-length ranges. Defaults to false. */
  hires?: boolean;
  /** End mappings explicitly at generated gaps. Defaults to false. */
  markUnmappedGaps?: boolean;
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (const match of text.matchAll(/\r\n|[\r\n\u2028\u2029]/g)) {
    starts.push(match.index + match[0].length);
  }
  return starts;
}

function findLine(starts: number[], offset: number): number {
  let low = 0;
  let high = starts.length;
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (starts[mid] <= offset) low = mid;
    else high = mid;
  }
  return low;
}

/** Convert a print result to a single-source, encoded Source Map V3. */
export function toSourceMap<Data = undefined>(
  { code, mappings }: PrintResult<Data>,
  {
    source,
    sourceFile,
    file,
    includeContent = true,
    hires = false,
    markUnmappedGaps = false,
  }: SourceMapOptions,
): SourceMap {
  const starts = lineStarts(source);
  let originalLine = 0;
  function segment(column: number, offset: number): SourceMapSegment {
    if (
      offset < starts[originalLine] ||
      offset >= (starts[originalLine + 1] ?? Infinity)
    ) {
      originalLine = findLine(starts, offset);
    }
    return [column, 0, originalLine, offset - starts[originalLine]];
  }

  const lines = hires
    ? mapRanges(code, mappings, segment, markUnmappedGaps)
    : mapStarts(code, mappings, segment, markUnmappedGaps);
  return new SourceMap({
    ...(file !== undefined && { file }),
    sources: [sourceFile],
    ...(includeContent && { sourcesContent: [source] }),
    names: [],
    mappings: lines,
  });
}

type MakeSegment = (column: number, offset: number) => SourceMapSegment;

function mapStarts(
  code: string,
  mappings: Mapping[],
  segment: MakeSegment,
  markUnmappedGaps: boolean,
): SourceMapSegment[][] {
  const starts = lineStarts(code);
  const lines = starts.map((): SourceMapSegment[] => []);
  let line = 0;
  let end = 0;

  function markGap(next: number) {
    if (
      lines[line].length &&
      end < next &&
      end < (starts[line + 1] ?? code.length) &&
      !"\r\n\u2028\u2029".includes(code[end])
    ) {
      lines[line].push([end - starts[line]]);
    }
  }

  const sorted = mappings.toSorted(
    (a, b) => a.generatedStart - b.generatedStart,
  );
  for (const { generatedStart, generatedEnd, sourceStart } of sorted) {
    if (markUnmappedGaps) {
      markGap(generatedStart);
      // Keep a zero-length anchor visible at its own column.
      end = Math.max(end, generatedEnd, generatedStart + 1);
    }
    line = findLine(starts, generatedStart);
    lines[line].push(segment(generatedStart - starts[line], sourceStart));
  }
  if (markUnmappedGaps) markGap(code.length);
  return lines;
}

function mapRanges(
  code: string,
  mappings: Mapping[],
  segment: MakeSegment,
  markUnmappedGaps: boolean,
): SourceMapSegment[][] {
  // Later starts take precedence. At equal starts prefer the shorter range,
  // then the first input mapping. Resume outer ranges when inner ones end.
  const sorted = mappings.toSorted(
    (a, b) =>
      a.generatedStart - b.generatedStart || b.generatedEnd - a.generatedEnd,
  );
  const active: Mapping[] = [];
  let next = 0;
  let segments: SourceMapSegment[] = [];
  const lines = [segments];
  let lineStart = 0;
  let previousOffset: number | undefined;

  for (let i = 0; i < code.length; i++) {
    if ("\r\n\u2028\u2029".includes(code[i])) {
      if (code[i] === "\r" && code[i + 1] === "\n") i++;
      segments = [];
      lines.push(segments);
      lineStart = i + 1;
      previousOffset = undefined;
      continue;
    }

    while (next < sorted.length && sorted[next].generatedStart <= i) {
      const range = sorted[next++];
      const top = active.at(-1);
      if (
        top?.generatedStart !== range.generatedStart ||
        top.generatedEnd !== range.generatedEnd
      ) {
        active.push(range);
      }
    }
    let range = active.at(-1);
    while (range && range.generatedEnd <= i) {
      active.pop();
      range = active.at(-1);
    }
    let offset: number | undefined;
    if (range) {
      const sameLength =
        range.sourceEnd - range.sourceStart ===
        range.generatedEnd - range.generatedStart;
      offset = range.sourceStart + (sameLength ? i - range.generatedStart : 0);
    }
    if (offset === previousOffset) continue;
    previousOffset = offset;

    const column = i - lineStart;
    // A one-field segment stops the preceding mapping in a generated gap.
    if (offset === undefined) {
      if (markUnmappedGaps) {
        segments.push([column]);
      }
      continue;
    }

    segments.push(segment(column, offset));
  }

  return lines;
}
