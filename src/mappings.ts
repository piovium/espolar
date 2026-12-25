import type { Mapping as VolarMapping } from "@volar/source-map";
import type { AST } from "./types.ts";
import {
  DO_NOT_COMBINE,
  type MappingOperationContext,
  type PrintOptionsBase,
} from "./api.ts";

/** Half-open ranges in the original source and the generated code. */
export interface Mapping<Data = unknown> {
  sourceStart: number;
  sourceEnd: number;
  generatedStart: number;
  generatedEnd: number;
  data: Data;
}

export interface SourceRange {
  start: number;
  end: number;
}

export function getNodeRange(node: AST.Node): SourceRange | undefined {
  if (Array.isArray(node.range) && node.range.length === 2) {
    const [start, end] = node.range;
    if (Number.isInteger(start) && Number.isInteger(end) && start <= end) {
      return { start, end };
    }
  }
  const { start, end } = node;
  if (
    typeof start === "number" &&
    typeof end === "number" &&
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start <= end
  ) {
    return { start, end };
  }

  return undefined;
}

export function defaultCombineMapping<Data>(
  left: Readonly<Mapping<Data>>,
  right: Readonly<Mapping<Data>>,
): Data | typeof DO_NOT_COMBINE {
  return left.data === right.data ? left.data : DO_NOT_COMBINE;
}

export function finalizeMappings<Data>(
  mappings: Mapping<Data>[],
  code: string,
  options: PrintOptionsBase<Data>,
): Mapping<Data>[] {
  const {
    source,
    sortMapping,
    filterMapping = () => true,
    combineMapping = defaultCombineMapping,
  } = options;
  const ctx: MappingOperationContext = { source, code };
  const disjoint = options.mappingMode === "disjoint";
  const sorted = mappings.toSorted((left, right) => {
    // The disjoint scan relies on nondecreasing generated starts.
    const byStart = left.generatedStart - right.generatedStart;
    if (!sortMapping || (disjoint && byStart !== 0)) {
      return byStart;
    }
    return sortMapping.call(ctx, left, right);
  });

  const result: Mapping<Data>[] = [];
  let previous: Mapping<Data> | undefined;
  for (const mapping of sorted) {
    mapping.generatedStart = Math.min(mapping.generatedStart, code.length);
    mapping.generatedEnd = Math.min(mapping.generatedEnd, code.length);
    if (!filterMapping.call(ctx, mapping)) {
      continue;
    }
    if (disjoint && mapping.generatedStart < (previous?.generatedEnd ?? 0)) {
      continue;
    }

    if (previous && canMerge(previous, mapping)) {
      const data = combineMapping.call(ctx, previous, mapping);
      if (data !== DO_NOT_COMBINE) {
        previous.sourceEnd = mapping.sourceEnd;
        previous.generatedEnd = mapping.generatedEnd;
        previous.data = data;
        continue;
      }
    }
    result.push(mapping);
    previous = mapping;
  }
  return result;
}

function preservesLength(mapping: Mapping): boolean {
  return (
    mapping.sourceEnd - mapping.sourceStart ===
    mapping.generatedEnd - mapping.generatedStart
  );
}

function canMerge(left: Mapping, right: Mapping): boolean {
  return (
    preservesLength(left) &&
    preservesLength(right) &&
    left.sourceEnd === right.sourceStart &&
    left.generatedEnd === right.generatedStart
  );
}

export function toVolarMapping<Data>(
  mapping: Mapping<Data>,
): VolarMapping<Data> {
  const sourceLength = mapping.sourceEnd - mapping.sourceStart;
  const generatedLength = mapping.generatedEnd - mapping.generatedStart;
  return {
    sourceOffsets: [mapping.sourceStart],
    generatedOffsets: [mapping.generatedStart],
    lengths: [sourceLength],
    generatedLengths:
      generatedLength !== sourceLength ? [generatedLength] : undefined,
    data: mapping.data,
  };
}
