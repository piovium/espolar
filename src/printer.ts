import type {
  MappingInput,
  NodePrinter,
  NodePrinterResult,
  PrintOptions,
  PrintResult,
  PrinterContext,
  Printers,
} from "./api.ts";
import {
  getDefaultPrinters,
  expectAssignmentExprNeedsParen,
  writeComment,
} from "./printers.ts";
import type { AST, AST_NODE_TYPES, NodeLike } from "./types.ts";
import {
  getNodeRange,
  finalizeMappings,
  type Mapping,
  type SourceRange,
} from "./mappings.ts";

interface InternalPrinterContext extends PrinterContext<any> {
  // make typescript happy about complex types
  options: any;
  _skipLeadingComment: boolean;
  result(): PrintResult<any>;
}

export function print<Data = undefined>(
  node: AST.Node,
  options: PrintOptions<Data>,
): PrintResult<Data>;
export function print<Data = undefined>(
  node: import("estree").Node,
  options: PrintOptions<Data>,
): PrintResult<Data>;
export function print<Data = undefined>(
  node: NodeLike,
  options: PrintOptions<Data>,
): PrintResult<Data>;
export function print<Data = undefined>(
  node: unknown,
  options: PrintOptions<Data>,
): PrintResult<Data> {
  const context = createPrinterContext(options);
  context.writeNode(node as AST.Node);
  return context.result();
}

export function defaultIsUntouched(node: AST.Node): boolean | SourceRange {
  return getNodeRange(node) || false;
}

const builtInPrinters = getDefaultPrinters();

function createPrinterContext<Data>(
  options: PrintOptions<Data>,
): InternalPrinterContext {
  const chunks: string[] = [];
  const mappings: Mapping<Data>[] = [];
  let generatedOffset = 0;

  const isUntouched = options.isUntouched ?? defaultIsUntouched;
  const getMappingData = options.getMappingData ?? ((): any => undefined);
  const printers: Printers<Data> = {
    ...builtInPrinters,
    ...options.printers,
  };

  function mappingFromInput({
    sourceStart,
    sourceEnd,
    generatedStart = generatedOffset,
    generatedEnd = generatedOffset,
    data = getMappingData(null),
  }: MappingInput<Data>): Mapping<Data> {
    sourceStart = Math.max(0, Math.min(sourceStart, options.source.length));
    sourceEnd = Math.max(
      sourceStart,
      Math.min(sourceEnd, options.source.length),
    );
    generatedStart = Math.max(0, generatedStart);
    generatedEnd = Math.max(generatedStart, generatedEnd);
    return { sourceStart, sourceEnd, generatedStart, generatedEnd, data };
  }

  const context: InternalPrinterContext = {
    options: options,
    _skipLeadingComment: false,
    source: options.source,
    get generatedOffset() {
      return generatedOffset;
    },
    write(text) {
      if (text.length === 0) {
        return;
      }
      chunks.push(text);
      generatedOffset += text.length;
    },
    writeMapped(text, sourceStart, sourceEnd, data) {
      if (sourceEnd < sourceStart) {
        return;
      }
      const generatedStart = generatedOffset;
      context.write(text);
      mappings.push({
        sourceStart,
        sourceEnd,
        generatedStart,
        generatedEnd: generatedOffset,
        data: data ?? getMappingData(null),
      });
    },
    writeNode(node, writeOpt = {}) {
      if (!node) {
        return;
      }

      const range = getNodeRange(node);
      const untouched = isUntouched(node);

      if (options.beforeWriteNode) {
        const result = options.beforeWriteNode({
          node,
          range,
          isUntouched: untouched,
          generatedOffset,
          context: context as PrinterContext<Data>,
        });
        if (result === false) {
          return;
        }
      }

      const printComments = !untouched || options.printCommentsOnUntouchedNodes;
      if (printComments && !writeOpt.noLeadingComment) {
        const leadingComments = options.getLeadingComments?.(node);
        if (leadingComments && !context._skipLeadingComment) {
          for (const comment of leadingComments) {
            writeComment(comment, context);
          }
        }
      }

      const nodeStart = generatedOffset;
      const firstMappingIdx = mappings.length;
      let result: NodePrinterResult | void = undefined;
      if (untouched) {
        const sourceRange = untouched === true ? range : untouched;
        if (!sourceRange) {
          throw new Error(
            `Node of type ${node.type} is marked as untouched but does not have valid source offsets`,
          );
        }
        context.writeSource(
          sourceRange.start,
          sourceRange.end,
          getMappingData(node),
        );
      } else {
        const printer = printers[node.type] as
          | NodePrinter<AST_NODE_TYPES, Data>
          | undefined;
        if (!printer) {
          throw new Error(`No printer registered for node type ${node.type}`);
        }
        result = printer(node, context);
      }

      const generatedStart = result?.generatedStart ?? nodeStart;
      const generatedEnd = result?.generatedEnd ?? generatedOffset;

      if (printComments && !writeOpt.noTrailingComment) {
        const trailingComments = options.getTrailingComments?.(node);
        if (trailingComments) {
          for (const comment of trailingComments) {
            writeComment(comment, context);
          }
        }
      }

      // Mappings in an excluded suffix don't cover the node's selected span.
      let lastMappingIdx = mappings.length - 1;
      if (result?.generatedEnd !== undefined) {
        while (
          lastMappingIdx >= firstMappingIdx &&
          mappings[lastMappingIdx].generatedStart >= generatedEnd
        ) {
          lastMappingIdx--;
        }
      }
      if (
        range &&
        (mappings[lastMappingIdx]?.generatedEnd ?? 0) <= generatedStart
      ) {
        mappings.push({
          sourceStart: range.start,
          sourceEnd: range.end,
          generatedStart,
          generatedEnd,
          data: getMappingData(node),
        });
      }

      if (options.afterWriteNode) {
        options.afterWriteNode({
          node,
          range,
          isUntouched: untouched,
          generatedOffset: nodeStart,
          generatedStart,
          // recompute generateEnd because of trailing comments
          generatedEnd: result?.generatedEnd ?? generatedOffset,
          context: context as PrinterContext<Data>,
        });
      }
    },
    writeNodeList(nodes, separator) {
      let needsSeparator = false;
      for (const node of nodes) {
        if (!node) {
          if (needsSeparator) {
            context.write(separator);
          }
          continue;
        }

        if (needsSeparator) {
          context.write(separator);
        }
        context.writeNode(node);
        needsSeparator = true;
      }
    },
    writeExpressionListWithCommaSep(nodes) {
      let needsSeparator = false;
      for (const node of nodes) {
        if (!node) {
          if (needsSeparator) {
            context.write(", ");
          }
          continue;
        }

        if (needsSeparator) {
          context.write(", ");
        }
        const needsParens = expectAssignmentExprNeedsParen(node);
        if (needsParens) {
          context.write("(");
          context.writeNode(node);
          context.write(")");
        } else {
          context.writeNode(node);
        }
        needsSeparator = true;
      }
    },
    writeNodeListWithNewLineSep(nodes, parentRange) {
      let lastRangeEnd: number | undefined;
      let trailingSepEnd: number | undefined;
      if (parentRange) {
        lastRangeEnd = parentRange.start;
        trailingSepEnd = parentRange.end;
      }
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const range = getNodeRange(node);
        let noLeadingComment = false;
        let noTrailingComment =
          i < nodes.length - 1
            ? true
            : range !== undefined && parentRange !== undefined;
        if (
          lastRangeEnd !== undefined &&
          range &&
          range.start >= lastRangeEnd
        ) {
          context.writeSource(lastRangeEnd, range.start, getMappingData(null));
          noLeadingComment = true;
        } else if (i > 0) {
          context.write("\n");
        }
        context.writeNode(node, {
          noLeadingComment,
          noTrailingComment,
        });
        if (range) {
          lastRangeEnd = range.end;
        } else {
          lastRangeEnd = undefined;
        }
      }
      if (trailingSepEnd !== undefined && lastRangeEnd !== undefined) {
        context.writeSource(lastRangeEnd, trailingSepEnd, getMappingData(null));
      }
    },
    writeSource(start, end, data) {
      context.writeMapped(options.source.slice(start, end), start, end, data);
    },
    writePreservedNode(node) {
      const range = getNodeRange(node);
      if (!range) {
        throw new Error(
          `Cannot preserve node ${node.type} without source offsets`,
        );
      }
      context.writeSource(range.start, range.end, getMappingData(node));
    },
    appendMapping(mapping) {
      mappings.push(mappingFromInput(mapping));
    },
    result() {
      const code = chunks.join("");
      return {
        code,
        mappings: finalizeMappings(mappings, code, options),
      };
    },
  };

  return context;
}
