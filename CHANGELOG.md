# CHANGELOG

## 0.9.x

- Add `toSourceMap(result, { source, sourceFile, file })` to generate a
  Source Map V3 object from a print result.
- Set `preserveSourceGaps: false` to make `writeNodeListWithNewLineSep`
  skip source gaps at list boundaries and join nodes with a single newline.
- Replace `defaultPrinters` with `getDefaultPrinters(options)`. Use
  `excludeGeneratedTypeAnnotation(node)` to map just the binding when adding
  an optional marker or a type annotation without source offsets.
- Node printers can return `{ generatedStart?, generatedEnd? }` to override
  either endpoint of the fallback mapping and the span in `afterWriteNode`.

## 0.8.x

- Replace `createExtraMapping` and positional `appendMapping`
  calls with `appendMapping({ sourceStart, sourceEnd, generatedStart, generatedEnd, data })`.
  Each omitted generated endpoint uses the current output offset. Omitted
  data uses `getMappingData(null)`. Appended mappings now participate in
  node fallback decisions and merging. To keep selected mappings separate,
  tag them in `data` and return `DO_NOT_COMBINE` when either side has the tag.
- Rename `combineMappingData` to `combineMapping` and
  `defaultCombineMappingData` to `defaultCombineMapping`. Both now take
  read-only mappings. Access the previous arguments as `left.data` and
  `right.data`.
- Mappings are sorted by `generatedStart` before filtering and merging by
  default. Use `sortMapping(left, right)` to customize the order in `"all"`
  mode or break ties at equal generated starts in `"disjoint"` mode.
  Returning zero preserves creation order.
- Use `filterMapping` to drop individual mappings before overlap resolution
  and `mappingMode: "disjoint"` to skip overlapping generated ranges.
  `sortMapping`, `filterMapping` and `combineMapping` run after printing and
  provide the original and generated text through `this.source` and `this.code`.

## 0.7.x

- `print()` now returns espolar's own `Mapping<Data>[]` in
  `result.mappings`. Each entry contains two half-open ranges,
  `[sourceStart, sourceEnd)` and `[generatedStart, generatedEnd)`, plus `data`.
  To restore the previous Volar.js format, import `toVolarMapping` from
  `espolar` and use `result.mappings.map(toVolarMapping)`.

## 0.6.x
- The default merging behavior of `left !== right` is abortion the merging, instead of throwing

## 0.5.x
- `writeNodeListWithNewLineSep` also preserve trailing whitespaces of node list if possible

## 0.4.x
- `writeNodeListWithNewLineSep` now preserve leading whitespaces of node list if possible

## 0.3.x
- `writeNodeListWithSourceGaps` removed, use `writeNodeListWithNewLineSep` instead

## 0.2.x
- Remove exposed `defaultGetMappingData` API
- The default mapping data now gets `undefined`
- The default merging behavior now throws when `left !== right`

## 0.1.x

Initial release
