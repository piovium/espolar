# espolar

ESTree-compatible AST printer designed for JavaScript/TypeScript language tooling.

## Features

- **Source preservation** — untouched nodes (configurable) are printed verbatim from the original source, preserving whitespace, comments, formatting, and ASI safety.
- **Source mappings** — records source and generated ranges, with configurable merging and adapters for Source Map V3 and Volar.js.
- **Full TypeScript support** — handles all `@typescript-eslint/types` AST node types (TSESTree), compatible with acorn-typescript parsed ASTs.
- **Extensible** — every aspect is customizable: untouched detection, mapping data, comments injection, printer overrides per node type.
- **Zero runtime dependencies** — about 12 kB gzipped.

## Install

```bash
pnpm add espolar
```

Requires Node.js >= 26.

## Usage

The examples use [Acorn](https://github.com/acornjs/acorn) to parse JavaScript.
You can use any compatible ESTree parser.

```ts
import { parse } from "acorn";
import { print, toVolarMapping } from "espolar";

const source = "fn(1);";
const ast = parse(source, {
  ecmaVersion: "latest",
  locations: true,
  ranges: true,
});

const result = print(ast, { source });

console.log(result.code);
console.log(result.mappings); // espolar ranges
const volarMappings = result.mappings.map(toVolarMapping);
```

### Source Map V3

Pass the print result and the same original text to `toSourceMap`.
It returns a `SourceMap` instance from `magic-string`.

```ts
import { toSourceMap } from "espolar";

const map = toSourceMap(result, {
  source,
  sourceFile: "input.ts",
  file: "output.js",
});
const mapJSON = map.toString();
```

`sourceFile` identifies the original file. The generated filename `file` is
optional. Set `includeContent: false` to omit `sourcesContent`.

Equal-length ranges map each UTF-16 column to its corresponding source
position. Other ranges point to their source start on each generated line.
Generated gaps stay unmapped. For overlaps, the latest start wins, then
the shortest range, then the first input mapping. Empty generated ranges
and custom mapping data are ignored.

### Custom printer

The following examples reuse `ast` and `source` from above. Set `isUntouched`
to return `false` so the printer visits the literal inside the call.

```ts
import { print } from "espolar";

const result = print(ast, {
  source,
  isUntouched: () => false,
  printers: {
    Literal(node, ctx) {
      ctx.write(`"overridden"`);
    },
  },
});
```

A printer may return `{ generatedStart?, generatedEnd? }` to override the
generated span used for the node's fallback mapping and `afterWriteNode`.
Both offsets are absolute. Omit either endpoint to use the corresponding
boundary of the printer's output. Returning a span leaves the text and
`ctx.generatedOffset` unchanged.

### Custom mapping data

```ts
import { print } from "espolar";

const result = print<string[]>(ast, {
  source,
  isUntouched: (node) => node.type !== "Program",
  getMappingData: (node) => (node ? [node.type] : []),
  combineMapping: (left, right) => [...left.data, ...right.data],
});
```

### Keeping selected mappings separate

Use `appendMapping` to add a range without writing text. Tag ranges that
must stay separate and return `DO_NOT_COMBINE` when either side has that
tag. This also keeps two adjacent ranges with the same tag separate.

```ts
import { defaultCombineMapping, DO_NOT_COMBINE, print } from "espolar";

const result = print<"source" | "diagnostic">(ast, {
  source,
  isUntouched: () => false,
  getMappingData: () => "source",
  printers: {
    Program(_, ctx) {
      // Give the callee and opening parenthesis separate ranges.
      ctx.writeSource(0, 2, "diagnostic");
      ctx.appendMapping({
        sourceStart: 2,
        sourceEnd: 3,
        generatedEnd: ctx.generatedOffset + 1,
        data: "diagnostic",
      });
      ctx.write("(");
      ctx.writeSource(3, source.length);
    },
  },
  combineMapping(left, right) {
    if (left.data === "diagnostic" || right.data === "diagnostic") {
      return DO_NOT_COMBINE;
    }
    return defaultCombineMapping(left, right);
  },
});

// The three mappings cover "fn", "(" and "1);".
```

## API

### `print(node, options)`

Main entry point. Returns `PrintResult<Data>`.

#### `PrintOptions<Data>`

| Option                          | Type                               | Description                                                                                |
| ------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------ |
| `source`                        | `string`                           | The original source code (required)                                                        |
| `isUntouched`                   | `(node) => boolean \| SourceRange` | Preserve a node from source. Defaults to checking `range` or `start` and `end` |
| `getMappingData`                | `(node?) => Data`                  | Provide mapping data. Required when `Data` is not `undefined`                            |
| `mappingMode`                   | `"all" \| "disjoint"`              | Keep overlapping mappings (default) or produce disjoint generated ranges |
| `sortMapping`                   | `(left, right) => number`          | Compare mappings before filtering. In disjoint mode, break ties at equal generated starts |
| `filterMapping`                 | `(mapping) => boolean`             | Keep individual mappings before resolving overlaps and merging |
| `combineMapping`                | `(left, right) => Data \| typeof DO_NOT_COMBINE` | Return merged data or keep two eligible mappings separate |
| `printers`                      | `Printers<Data>`                   | Override printers for specific `AST_NODE_TYPES`                                            |
| `beforeWriteNode`               | `(context) => void \| false`       | Hooks executed before writing a node                                                       |
| `afterWriteNode`                | `(context) => void `               | Hooks executed after writing a node                                                        |
| `getLeadingComments`            | `(node) => Comment[] \| undefined` | Return comments to print before a touched node                                             |
| `getTrailingComments`           | `(node) => Comment[] \| undefined` | Return comments to print after a touched node                                              |
| `preserveSourceGaps`           | `boolean`                          | Preserve source boundary gaps instead of plain `\n` (default `true`) |
| `printCommentsOnUntouchedNodes` | `boolean`                          | Print comments on untouched nodes when gaps cannot preserve them                 |

#### `PrintResult<Data>`

| Field      | Type              | Description                               |
| ---------- | ----------------- | ----------------------------------------- |
| `code`     | `string`          | The generated source code                 |
| `mappings` | `Mapping<Data>[]` | Source and generated ranges with mapping data |

#### `Mapping<Data>`

Each mapping contains two half-open ranges, `[sourceStart, sourceEnd)` and
`[generatedStart, generatedEnd)`, plus `data`. Offsets use UTF-16 code units.

#### Mapping order and merging

After printing, espolar sorts mappings by ascending `generatedStart` by
default. Pass `sortMapping(left, right)` to customize the order. Return
a negative number to put `left` first, a positive number to put `right`
first, or zero to keep creation order.

- In `"all"` mode, the comparator controls the full order. For example,
  `sortMapping: (a, b) => a.sourceStart - b.sourceStart` sorts by source
  position. Use `sortMapping: () => 0` to keep creation order throughout.
- In `"disjoint"` mode, the printer scans in ascending `generatedStart`
  order and calls the comparator only for ties. For example,
  `sortMapping: (a, b) => b.generatedEnd - a.generatedEnd` gives the
  longest range at each start first priority.

The printer processes each mapping in the resulting order.

1. **Filter.** Skip the mapping if `filterMapping(mapping)` returns `false`.
2. **Resolve overlaps.** The default `"all"` mode allows overlaps. In
   `"disjoint"` mode, skip a mapping if it starts before the end of the
   last accepted generated range. Source ranges may still overlap.
   To keep a zero-width cursor at the start of a token, add the cursor first
   and give it distinct data so the default combiner preserves it.
3. **Merge.** Call `combineMapping(left, right)` only when both mappings
   preserve length and touch exactly in both texts. This requires
   `left.sourceEnd === right.sourceStart` and
   `left.generatedEnd === right.generatedStart`. The left mapping includes
   any earlier merges. Return the merged data or `DO_NOT_COMBINE` to keep
   the boundary.

By default, `defaultCombineMapping` merges eligible mappings when
`left.data === right.data`, even for equal-length text replacements.
`sortMapping`, `filterMapping` and `combineMapping` receive read-only
mappings. Use method syntax to access the original source and the complete
generated code through `this.source` and `this.code`.

For example, this printer changes `fn(1);` to `fn(2);`. It merges the
copied `fn` and `(` but keeps the replacement `2` separate.

```ts
import {
  defaultCombineMapping,
  DO_NOT_COMBINE,
  print,
  type Mapping,
} from "espolar";

const result = print(ast, {
  source,
  isUntouched: () => false,
  mappingMode: "disjoint",
  filterMapping: (m) => m.generatedStart < m.generatedEnd,
  printers: {
    Program(_, ctx) {
      ctx.writeSource(0, 2);
      ctx.writeSource(2, 3);
      ctx.writeMapped("2", 3, 4);
      ctx.writeSource(4, source.length);
    },
  },
  combineMapping(left, right) {
    const matchesSource = (m: Mapping) =>
      this.source.slice(m.sourceStart, m.sourceEnd) ===
      this.code.slice(m.generatedStart, m.generatedEnd);
    return matchesSource(left) && matchesSource(right)
      ? defaultCombineMapping(left, right)
      : DO_NOT_COMBINE;
  },
});
```

### `PrinterContext<Data>`

The context object passed to each printer function.

| Method/Property                                      | Description                                     |
| ---------------------------------------------------- | ----------------------------------------------- |
| `readonly source: string`                            | The original source string                      |
| `readonly generatedOffset: number`                   | Current output position                         |
| `write(text: string)`                                | Emit text to the output                         |
| `writeMapped(text: string, srcStart, srcEnd, data?)` | Emit text to the output with mappings           |
| `writeNode(node)`                                    | Dispatch to a printer (preserving if untouched) |
| `writeNodeList(nodes, sep)`                          | Print a list with explicit separator            |
| `writeNodeListWithNewLineSep(nodes, listRange?)`     | Preserve available source gaps and use newlines otherwise |
| `writeSource(start, end, data?)`                     | Copy source range and add mapping               |
| `writePreservedNode(node)`                           | Force-preserve a node from source               |
| `appendMapping(mapping)`                             | Add a mapping without writing text              |

#### `appendMapping(mapping)`

Pass a `MappingInput<Data>` object with `sourceStart` and `sourceEnd`.
Each omitted generated endpoint defaults to `ctx.generatedOffset` at the
time of the call. Omit both for a zero-width generated range. Omitted
`data` defaults to `getMappingData(null)`.

The printer clamps the source range to the source text. Generated offsets
can refer to text written later, so ensure they fit the final output.
Appended mappings participate in filtering, overlap resolution and merging.
They also count when the printer decides whether to add a fallback mapping
for a node. Filtering happens after that decision.

### Exported helpers

| Export                      | Description                          |
| --------------------------- | ------------------------------------ |
| `defaultIsUntouched`        | Default untouched detection function |
| `defaultCombineMapping`     | Combine mappings with strictly equal data |
| `DO_NOT_COMBINE`            | Keep adjacent mappings separate      |
| `toVolarMapping`            | Convert one range to a Volar.js mapping |
| `toSourceMap`               | Convert a print result to a Source Map V3 object |

## Architecture

The printer walks the AST once and finalizes mappings after printing.

1. If a node is **untouched** (has source range and `isUntouched` returns truthy), its original source text is copied verbatim with a 1:1 mapping.
2. Otherwise, the node is dispatched to its registered **printer function**, which recursively calls `writeNode` on children.
3. After joining the output, the printer sorts and filters mappings, resolves overlaps according to `mappingMode`, then combines eligible mappings.

This design preserves original formatting for unmodified code while only reconstructing the parts that changed.

## Development

```bash
pnpm install        # Install dependencies
pnpm test           # Run tests (vitest)
pnpm coverage       # Run tests with V8 coverage
pnpm typecheck      # TypeScript type checking
pnpm build          # Build via tsdown
```

Tests use `acorn` + `@sveltejs/acorn-typescript` to parse TypeScript source into AST inputs.

## License

MIT
