import type { Mapping as VolarMapping } from "@volar/source-map";
import type { Mapping } from "./mappings.ts";

export type { VolarMapping };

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
