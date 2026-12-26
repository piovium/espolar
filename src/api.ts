import type { AST, AST_NODE_TYPES, Comment } from "./types.ts";
import type { Mapping, SourceRange } from "./mappings.ts";

export interface PrintResult<Data> {
  code: string;
  mappings: Mapping<Data>[];
}

export const DO_NOT_COMBINE: unique symbol = Symbol.for(
  "espolar/do-not-combine",
);

export interface BeforeWriteNodeHookContext<Data = undefined> {
  node: AST.Node;
  range?: SourceRange;
  isUntouched: boolean | SourceRange;
  generatedOffset: number;
  context: PrinterContext<Data>;
}

export interface AfterWriteNodeHookContext<Data = undefined>
  extends BeforeWriteNodeHookContext<Data> {
  generatedStart: number;
  generatedEnd: number;
}

export interface MappingOperationContext {
  source: string;
  code: string;
}
export interface SourceRangeWithData<Data = unknown> extends SourceRange {
  data?: Data;
}

export interface PrintOptionsBase<Data> {
  source: string;
  isUntouched?: (node: AST.Node) => boolean | SourceRange;
  /** Allow overlaps (default) or skip overlapping ranges in generated order. */
  mappingMode?: "all" | "disjoint";
  /**
   * Compare mappings before filtering and merging. Defaults to ascending
   * generatedStart. In disjoint mode, only breaks ties at the same start.
   * Return zero to preserve creation order.
   */
  sortMapping?: (
    this: MappingOperationContext,
    left: Readonly<Mapping<Data>>,
    right: Readonly<Mapping<Data>>,
  ) => number;
  /** Return false to skip a mapping before resolving overlaps or merging. */
  filterMapping?: (
    this: MappingOperationContext,
    mapping: Readonly<Mapping<Data>>,
  ) => boolean;
  /**
   * Return merged data or DO_NOT_COMBINE for length-preserving mappings
   * that touch in both texts. Access the texts via this.source and this.code.
   * Defaults to merging when left.data === right.data.
   */
  combineMapping?: (
    this: MappingOperationContext,
    left: Readonly<Mapping<Data>>,
    right: Readonly<Mapping<Data>>,
  ) => NoInfer<Data> | typeof DO_NOT_COMBINE;
  printers?: Printers<Data>;
  getLeadingComments?: (node: AST.Node) => Comment[] | undefined;
  getTrailingComments?: (node: AST.Node) => Comment[] | undefined;
  /**
   * When true, leading/trailing comments on untouched nodes are printed if it's
   * unable to be printed via gap preservation.
   * @default false
   */
  printCommentsOnUntouchedNodes?: boolean;
  /**
   * Provide additional source range for the left parenthesis of `CallExpression` and `NewExpression`.
   * This is useful for language tools that want to provide signature hints when user enter `(`.
   *
   * @notes This hook will not interact with parentheses around the callee.
   *
   * @param node The `CallExpression` or `NewExpression` node.
   * @returns The source range of the left parenthesis, `undefined` if not available.
   */
  experimentalGetLeftParenSourceRange?: (
    node: AST.CallExpression | AST.NewExpression,
  ) => SourceRangeWithData<Data> | undefined;
  /**
   * Called before writing each node. Return `false` to skip writing the node entirely.
   */
  beforeWriteNode?: (ctx: BeforeWriteNodeHookContext<Data>) => boolean | void;
  /**
   * Called after writing each node.
   */
  afterWriteNode?: (ctx: AfterWriteNodeHookContext<Data>) => void;
}

export interface MappingDataOptions<Data> {
  getMappingData: (node?: AST.Node | null) => Data;
}

type MappingDataUndefinedOptions = {
  [K in keyof MappingDataOptions<0>]?: undefined;
};

export type PrintOptions<Data> = PrintOptionsBase<Data> &
  ([Data] extends [undefined]
    ? MappingDataUndefinedOptions
    : MappingDataOptions<Data>);

export interface WriteNodeOptions {
  noLeadingComment?: boolean;
  noTrailingComment?: boolean;
}

export interface MappingInput<Data> {
  sourceStart: number;
  sourceEnd: number;
  /** Defaults to the current generated offset. */
  generatedStart?: number;
  /** Defaults to the current generated offset. */
  generatedEnd?: number;
  /** Defaults to getMappingData(null). */
  data?: Data;
}

export interface PrinterContext<Data = any> {
  readonly options: PrintOptions<Data>;
  readonly source: string;
  readonly generatedOffset: number;
  write(text: string): void;
  writeMapped(
    text: string,
    sourceStart: number,
    sourceEnd: number,
    data?: Data,
  ): void;
  writeNode(node: AST.Node | null | undefined, options?: WriteNodeOptions): void;
  writeNodeList(nodes: readonly (AST.Node | null)[], separator: string): void;
  writeExpressionListWithCommaSep(
    nodes: readonly (AST.Expression | AST.SpreadElement | null)[],
  ): void;
  /**
   * Write `nodes` with "newline" separator, but if for node either:
   * - it is the first or the last node, ranged, and `listRange` is also provided,
   * - two adjacent nodes are both ranged,
   * Then the source text ranging between the two adjacent nodes/boundaries will be preserved 
   * instead of printing a newline character.
   * @param nodes 
   * @param lastRangeEnd 
   */
  writeNodeListWithNewLineSep(
    nodes: readonly (AST.ProgramStatement | AST.ClassElement)[],
    listRange?: SourceRange,
  ): void;
  writeSource(start: number, end: number, data?: Data): void;
  writePreservedNode(node: AST.Node): void;
  /** Add a mapping without writing text. It participates in node fallback and merging. */
  appendMapping(mapping: MappingInput<Data>): void;
}

/** Absolute offsets for the node's fallback mapping and afterWriteNode hook. */
export interface NodePrinterResult {
  /** Defaults to the offset before the printer runs. */
  generatedStart?: number;
  /** Defaults to the offset after the printer runs. */
  generatedEnd?: number;
}

export type Binding =
  | AST.Identifier
  | AST.ArrayPattern
  | AST.ObjectPattern
  | AST.RestElement;

export interface DefaultPrintersOptions {
  /**
   * Map only the binding when printing a generated optional marker or
   * "unranged" type annotation.
   * @default () => false
   */
  excludeGeneratedTypeAnnotation?: (node: Binding) => boolean;
}

export type NodePrinter<Key extends AST_NODE_TYPES, Data> = (
  node: Extract<AST.Node, { type: Key }>,
  context: PrinterContext<Data>,
) => void | NodePrinterResult;

export type Printers<Data> = {
  [K in AST_NODE_TYPES]?: NodePrinter<K, Data>;
};
