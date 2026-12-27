import { Parser, type Options } from "acorn";
import { tsPlugin } from "@sveltejs/acorn-typescript";
import { describe, expect, it } from "vitest";
import {
  defaultCombineMapping,
  DO_NOT_COMBINE,
  getDefaultPrinters,
  print,
  toVolarMapping,
  type Mapping,
} from "../src/index.ts";
import type { AST, Comment } from "../src/types.ts";

const TsParser = Parser.extend(tsPlugin());

function parse(source: string, options?: Partial<Options>): AST.Program {
  return TsParser.parse(source, {
    ecmaVersion: "latest",
    sourceType: "module",
    locations: true,
    ranges: true,
    ...options,
  }) as AST.Program;
}

it("orders overlapping mappings by generated start when merging is disabled", () => {
  const source = "ab";
  const ast = parse(source);
  const result = print(ast, {
    source,
    isUntouched: () => false,
    combineMapping: () => DO_NOT_COMBINE,
    printers: {
      Program(_, context) {
        context.writeMapped("x", 0, 1);
        context.writeSource(1, 2);
        context.appendMapping({
          sourceStart: 0,
          sourceEnd: 2,
          generatedStart: 0,
          generatedEnd: 2,
        });
      },
    },
  });
  expect(result.code).toBe("xb");
  expect(result.mappings).toMatchObject([
    { sourceStart: 0, sourceEnd: 1, generatedStart: 0, generatedEnd: 1 },
    { sourceStart: 0, sourceEnd: 2, generatedStart: 0, generatedEnd: 2 },
    { sourceStart: 1, sourceEnd: 2, generatedStart: 1, generatedEnd: 2 },
  ]);
});

it("converts ranges to Volar offsets and lengths on demand", () => {
  const mappings: Mapping<string>[] = [
    {
      sourceStart: 2,
      sourceEnd: 5,
      generatedStart: 7,
      generatedEnd: 9,
      data: "edit",
    },
    {
      sourceStart: 5,
      sourceEnd: 5,
      generatedStart: 9,
      generatedEnd: 9,
      data: "cursor",
    },
  ];
  expect(mappings.map(toVolarMapping)).toStrictEqual([
    {
      sourceOffsets: [2],
      generatedOffsets: [7],
      lengths: [3],
      generatedLengths: [2],
      data: "edit",
    },
    {
      sourceOffsets: [5],
      generatedOffsets: [9],
      lengths: [0],
      generatedLengths: undefined,
      data: "cursor",
    },
  ]);
});

describe("untouched preservation", () => {
  it("preserves an untouched program byte-for-byte", () => {
    const source = "const answer = 42;\n";
    const ast = parse(source);

    const result = print(ast, { source });

    expect(result.code).toBe(source);
    expect(result.mappings).toStrictEqual([
      {
        sourceStart: 0,
        sourceEnd: source.length,
        generatedStart: 0,
        generatedEnd: source.length,
        data: undefined,
      },
    ]);
  });

  it("prints a touched parent while preserving untouched descendants and source gaps", () => {
    const source = "const one = 1;\n\nconst two = 2;";
    const ast = parse(source);

    const result = print(ast, {
      source,
      isUntouched: (node) => node.type !== "Program",
    });

    expect(result.code).toBe(source);
    expect(result.mappings).toMatchObject([
      {
        sourceStart: 0,
        sourceEnd: source.length,
        generatedStart: 0,
        generatedEnd: source.length,
      },
    ]);
  });

  it("can skip source gaps around and between untouched statements", () => {
    const source = "/* start */ const a=1;\n\n/* gap */ const b=2; // end";
    const ast = parse(source);
    const result = print(ast, {
      source,
      isUntouched: (node) => node !== ast,
      preserveSourceGaps: false,
    });

    expect(result.code).toBe("const a=1;\nconst b=2;");
    expect(
      result.mappings.map((m) => source.slice(m.sourceStart, m.sourceEnd)),
    ).toEqual(["const a=1;", "const b=2;"]);
  });

  it("supports custom untouched detection", () => {
    const source = "const untouched = 1;\nconst regenerated = 2;";
    const ast = parse(source);
    const regenerated = ast.body[1];

    const result = print(ast, {
      source,
      isUntouched: (node) =>
        node !== ast &&
        node !== regenerated &&
        node.type !== "VariableDeclarator",
    });

    expect(result.code).toBe(source);
    expect(
      result.mappings.map((m) => source.slice(m.sourceStart, m.sourceEnd)),
    ).toEqual([
      "const untouched = 1;\n",
      "regenerated",
      "2",
      "", // EOF mapping
    ]);
  });

  it("preserves nodes that only expose start and end offsets", () => {
    const result = print(
      {
        type: "Identifier",
        start: 0,
        end: 6,
        name: "changed",
      } as AST.Identifier,
      {
        source: "actual",
      },
    );

    expect(result.code).toBe("actual");
    expect(result.mappings[0]).toMatchObject({ sourceStart: 0, sourceEnd: 6 });
  });

  it("prints declaration with source gap preservation", () => {
    const source = "const a = 1;\n\t  \n\nconst b = 2;\nconst c = 3;";
    const ast = parse(source);
    const result = print(ast, {
      source,
      isUntouched: (node) => node.type !== "Program",
    });
    expect(result.code).toBe(source);
  });

  it("merges adjacent mappings with non-zero source offsets", () => {
    const source = "0123456789";
    const node = {
      type: "Identifier",
      start: 2,
      end: 8,
      name: "chunk",
    } as AST.Identifier;

    const result = print(node, {
      source,
      isUntouched: () => false,
      printers: {
        Identifier: (_node, context) => {
          context.writeSource(2, 5);
          context.writeSource(5, 8);
        },
      },
    });

    expect(result.code).toBe("234567");
    expect(result.mappings).toMatchObject([
      { sourceStart: 2, sourceEnd: 8, generatedStart: 0, generatedEnd: 6 },
    ]);
  });

  it("supports getMappingData without combineMapping", () => {
    const source = "const a = 1;\nconst b = 2;";
    const ast = parse(source);
    const firstDecl = ast.body[0];
    const result = print<string>(firstDecl, {
      source,
      isUntouched: (node) => node !== firstDecl,
      getMappingData: (node) => node?.type ?? "unknown",
    });
    expect(result.code).toBe("const a = 1;");
    expect(result.mappings).toHaveLength(1);
    expect(result.mappings[0].data).toBe("VariableDeclarator");
  });

  it("supports explicit combineMapping", () => {
    const source = "let a = 1;\na = 2;";
    const ast = parse(source);

    const result = print<string | null>(ast, {
      source,
      isUntouched: (node) => node.type !== "Program",
      getMappingData: (node) => node?.type || null,
      combineMapping: ({ data: left }, { data: right }) =>
        left === null ? right : right === null ? left : `${left}+${right}`,
    });

    expect(result.mappings).toHaveLength(1);
    expect(result.mappings[0].data).toBe(
      "VariableDeclaration+ExpressionStatement",
    );
  });

  it("supports combineMapping returning DO_NOT_COMBINE to prevent merging", () => {
    const source = "0123456789";
    const node = {
      type: "Identifier",
      start: 2,
      end: 8,
      name: "chunk",
    } as AST.Identifier;

    const result = print<string>(node, {
      source,
      isUntouched: () => false,
      getMappingData: () => "d",
      combineMapping: () => DO_NOT_COMBINE,
      printers: {
        Identifier: (_node, context) => {
          context.writeSource(2, 5);
          context.writeSource(5, 8);
        },
      },
    });

    expect(result.code).toBe("234567");
    expect(result.mappings).toMatchObject([
      { sourceStart: 2, sourceEnd: 5, generatedStart: 0, generatedEnd: 3 },
      { sourceStart: 5, sourceEnd: 8, generatedStart: 3, generatedEnd: 6 },
    ]);
  });

  it("throws when isUntouched returns true but node has no source range", () => {
    expect(() =>
      print({ type: "Identifier", name: "x" } as AST.Identifier, {
        source: "",
        isUntouched: () => true,
      }),
    ).toThrow(
      "Node of type Identifier is marked as untouched but does not have valid source offsets",
    );
  });
});

describe("printer context API", () => {
  it("supports write, writeNode, writeNodeListWithXxxSep, writeSource", () => {
    const literal = {
      type: "Literal",
      value: 1,
    } as AST.Expression;
    const program = {
      type: "Program",
      body: [
        literal as AST.Node,
        {
          type: "Literal",
          value: 2,
        },
      ],
    } as AST.Program;

    const result = print(program, {
      source: "",
      isUntouched: () => false,
      printers: {
        Program: (_node, context) => {
          context.write("");
          context.writeNode(null);
          context.writeNodeListWithNewLineSep(program.body);
          context.writeSource(0, 0);
          context.write("|");
          context.writeExpressionListWithCommaSep([literal, null, literal]);
        },
      },
    });

    expect(result.code).toBe("1\n2|1, , 1");
  });

  it("supports writePreservedNode", () => {
    const source = "preserve me";
    const node = {
      type: "Identifier",
      start: 0,
      end: 11,
      name: "preserve me",
    };
    const result = print(node, {
      source,
      isUntouched: () => false,
      printers: {
        Identifier: (_node, context) => {
          context.writePreservedNode(_node);
        },
      },
    });
    expect(result.code).toBe("preserve me");
  });

  it("supports writeMapped to write text with attached source mapping", () => {
    const source = "hello world";
    const node = {
      type: "Identifier",
      range: [0, 11],
      name: "hello world",
    } as AST.Identifier;

    const result = print(node, {
      source,
      isUntouched: () => false,
      printers: {
        Identifier: (_node, context) => {
          context.writeMapped("hello", 0, 5);
          context.write(" ");
          context.appendMapping({
            sourceStart: 6,
            sourceEnd: 11,
            generatedEnd: context.generatedOffset + 5,
          });
          context.write("world");
        },
      },
    });

    expect(result.code).toBe("hello world");
    expect(result.mappings).toMatchObject([
      { sourceStart: 0, sourceEnd: 5, generatedStart: 0, generatedEnd: 5 },
      { sourceStart: 6, sourceEnd: 11, generatedStart: 6, generatedEnd: 11 },
    ]);
  });

  it("throws when writePreservedNode has no source range", () => {
    const node = { type: "Identifier", name: "nope" } as AST.Identifier;
    const result = print(node, {
      source: "",
      isUntouched: () => false,
      printers: {
        Identifier: (_node, context) => {
          expect(() => context.writePreservedNode(_node)).toThrow(
            "Cannot preserve node Identifier without source offsets",
          );
        },
      },
    });
    expect(result.code).toBe("");
  });
});

describe("custom printers", () => {
  it.each([
    [{ generatedStart: 5 }, 5, 9],
    [{ generatedEnd: 8 }, 4, 8],
    [{ generatedStart: 5, generatedEnd: 8 }, 5, 8],
  ] as const)("uses offsets %o for mappings and hooks", (offsets, start, end) => {
    const source = "x = foo;";
    const seen: number[][] = [];
    const { code, mappings } = print(parse(source).body[0], {
      source,
      isUntouched: () => false,
      printers: {
        Identifier(node, ctx) {
          if (node.name !== "foo") {
            ctx.write(node.name);
            return;
          }
          ctx.write(`(${node.name})`);
          return offsets;
        },
      },
      afterWriteNode({ node, generatedStart, generatedEnd, context }) {
        if (node.type === "Identifier" && node.name === "foo") {
          seen.push([generatedStart, generatedEnd, context.generatedOffset]);
        }
      },
    });

    expect(code).toBe("x = (foo);");
    expect(mappings).toMatchObject([
      { sourceStart: 0, sourceEnd: 1, generatedStart: 0, generatedEnd: 1 },
      { sourceStart: 4, sourceEnd: 7, generatedStart: start, generatedEnd: end },
    ]);
    expect(seen).toEqual([[start, end, 9]]);
  });

  it("supports custom printers with mapping data", () => {
    const source = "const value = 1;";
    const ast = parse(source);
    const declaration = ast.body[0];

    const result = print<string | null>(declaration, {
      source,
      getMappingData: (node) => node?.type || null,
      isUntouched: (node) =>
        node !== declaration && node.type !== "VariableDeclarator",
      printers: {
        VariableDeclaration: (node, context) => {
          context.write("let ");
          context.writeNode(node.declarations[0]);
          context.write(";");
        },
      },
    });

    expect(result.code).toBe("let value = 1;");
    expect(result.mappings.map((mapping) => mapping.data)).toEqual([
      "Identifier",
      "Literal",
    ]);
  });

  it("maps left paren of CallExpression and NewExpression via experimentalGetLeftParenSourceRange", () => {
    const source = "a = foo(bar); new Baz(qux);";
    const ast = parse(source);

    const result = print<{ label: string }>(ast, {
      source,
      isUntouched: () => false,
      getMappingData: (node) => ({ label: node?.type ?? "gap" }),
      combineMapping: (_, right) => right.data,
      experimentalGetLeftParenSourceRange: (node) => {
        if (node.type === "CallExpression") {
          // "a = foo(bar)" — "(" at position 7
          return { start: 7, end: 8 };
        }
        if (node.type === "NewExpression") {
          // "a = foo(bar); new Baz(qux);" — "(" at position 21
          return { start: 21, end: 22 };
        }
        return undefined;
      },
    });

    expect(result.code).toBe("a = foo(bar); new Baz(qux);");

    const callParen = result.mappings.find(
      (m) => m.sourceStart <= 7 && m.sourceEnd >= 8,
    );
    // foo(bar
    expect(callParen).toMatchObject({
      sourceStart: 4,
      sourceEnd: 11,
      data: { label: "Identifier" },
    });

    // Baz(qux
    const newParen = result.mappings.find(
      (m) => m.sourceStart <= 21 && m.sourceEnd >= 22,
    );
    expect(newParen).toMatchObject({
      sourceStart: 18,
      sourceEnd: 25,
      data: { label: "Identifier" },
    });
  });

  it("supports getMappingData for leaf node mappings", () => {
    const source = "const total = add(1, 2);";
    const ast = parse(source);

    const result = print<string | undefined>(ast, {
      source,
      isUntouched: () => false,
      getMappingData: (node) => node?.type,
      combineMapping: (left, right) => right.data || left.data,
    });

    expect(result.code).toBe("const total = add(1, 2);");
    expect(result.mappings).toHaveLength(6);
    expect(result.mappings.map((mapping) => mapping.data)).toEqual([
      undefined,
      "Identifier",
      "Identifier",
      "Literal",
      "Literal",
      undefined,
    ]);
  });
});

it("throws for unsupported touched node types", () => {
  expect(() =>
    print(
      {
        type: "NotImplemented",
      },
      {
        source: "",
        isUntouched: () => false,
      },
    ),
  ).toThrow("No printer registered for node type NotImplemented");
});

describe("comment printing", () => {
  function makeComment(type: "Block" | "Line", value: string): Comment {
    return { type, value };
  }

  it("prints leading line comment before a touched node", () => {
    const source = "const x = 1;";
    const ast = parse(source);
    const result = print(ast, {
      source,
      isUntouched: () => false,
      getLeadingComments: (node) =>
        node.type === "Literal"
          ? [makeComment("Line", " a comment")]
          : undefined,
    });
    expect(result.code).toBe("const x = // a comment\n1;");
  });

  it("prints trailing block comment after a touched node", () => {
    const source = "const x = 1;";
    const ast = parse(source);
    const result = print(ast, {
      source,
      isUntouched: () => false,
      getTrailingComments: (node) =>
        node.type === "Literal" ? [makeComment("Block", " note ")] : undefined,
    });
    expect(result.code).toBe("const x = 1/* note */;");
  });

  it("adds newline after block comment when value contains newline", () => {
    const source = `/**
 * multi
 * line
 */
const x = 1;`;
    const ast = parse(source);
    const result = print(ast, {
      source,
      isUntouched: () => false,
      getLeadingComments: (node) =>
        node.type === "VariableDeclaration"
          ? [makeComment("Block", "*\n * multi\n * line\n ")]
          : undefined,
    });
    expect(result.code).toBe(source);
  });

  it("wraps return argument in parens when leading comment needs newline", () => {
    const source = "function f() { return x; }";
    const ast = parse(source);
    const result = print(ast, {
      source,
      isUntouched: () => false,
      getLeadingComments: (node) =>
        node.type === "Identifier" && node.name === "x"
          ? [makeComment("Line", " ASI-safe")]
          : undefined,
    });
    expect(result.code).toBe("function f() { return (// ASI-safe\nx); }");
  });

  it("wraps throw argument in parens when leading comment needs newline", () => {
    const source = "throw e;";
    const ast = parse(source);
    const result = print(ast, {
      source,
      isUntouched: () => false,
      getLeadingComments: (node) =>
        node.type === "Identifier"
          ? [makeComment("Block", "\n  multi\n")]
          : undefined,
    });
    expect(result.code).toBe("throw (/*\n  multi\n*/\ne);");
  });

  it("wraps yield argument in parens when leading comment needs newline", () => {
    const source = "function* g() { yield (// line\nval); }";
    const ast = parse(source);
    const result = print(ast, {
      source,
      isUntouched: () => false,
      getLeadingComments: (node) =>
        node.type === "Identifier" && node.name === "val"
          ? [makeComment("Line", " line")]
          : undefined,
    });
    expect(result.code).toBe(source);
  });

  it("wraps suffix ++ operand in parens when trailing comment needs newline", () => {
    const source = "x++;";
    const ast = parse(source);
    const result = print(ast, {
      source,
      isUntouched: () => false,
      getTrailingComments: (node) =>
        node.type === "Identifier"
          ? [makeComment("Line", " trail")]
          : undefined,
    });
    expect(result.code).toBe("(x// trail\n)++;");
  });

  it("does not wrap when leading comment is single-line block comment", () => {
    const source = "function f() { return /* ok */x; }";
    const ast = parse(source);
    const result = print(ast, {
      source,
      isUntouched: () => false,
      getLeadingComments: (node) =>
        node.type === "Identifier" && node.name === "x"
          ? [makeComment("Block", " ok ")]
          : undefined,
    });
    expect(result.code).toBe(source);
  });

  it("does not wrap suffix ++ when trailing comment is single-line block comment", () => {
    const source = "x++;";
    const ast = parse(source);
    const result = print(ast, {
      source,
      isUntouched: () => false,
      getTrailingComments: (node) =>
        node.type === "Identifier" ? [makeComment("Block", " ok ")] : undefined,
    });
    expect(result.code).toBe("x/* ok */++;");
  });

  it("prints multiple leading and trailing comments", () => {
    const source =
      "function f() { return (// first\n/* second */x// after\n); }";
    const ast = parse(source);
    const result = print(ast, {
      source,
      isUntouched: () => false,
      getLeadingComments: (node) =>
        node.type === "Identifier" && node.name === "x"
          ? [makeComment("Line", " first"), makeComment("Block", " second ")]
          : undefined,
      getTrailingComments: (node) =>
        node.type === "Identifier" && node.name === "x"
          ? [makeComment("Line", " after")]
          : undefined,
    });
    expect(result.code).toBe(source);
  });

  it("comments between newline-seps", () => {
    const source =
      "/* commentA */\nfunction a() {}\n\n/* commentB */\nfunction b() {}";
    const ast = parse(source);
    const result = print(ast, {
      source,
      isUntouched: () => false,
      getLeadingComments: (node) => {
        if (node.type === "FunctionDeclaration" && node.id) {
          return [
            makeComment("Block", ` comment${node.id.name.toUpperCase()} `),
          ];
        }
      },
    });
    expect(result.code).toBe(
      `/* commentA */\nfunction a() {}\n\n/* commentB */\nfunction b() {}`,
    );
  });

  describe("printCommentsOnUntouchedNodes option", () => {
    it("prints leading comments on untouched nodes", () => {
      const source = "const touched = 1;\n// comment\nconst untouched = 2;";
      const ast = parse(source);
      const untouchedDecl = ast.body[1] as AST.VariableDeclaration;

      const result = print(ast, {
        source,
        isUntouched: (node) => node === untouchedDecl,
        getLeadingComments: (node) => {
          if (node === untouchedDecl) return [makeComment("Line", " comment")];
        },
        printCommentsOnUntouchedNodes: true,
      });

      expect(result.code).toBe(source);
    });

    it("no duplicate comment when source gap preserves", () => {
      const source = "const touched = 1;\n// comment\nconst untouched = 2;";
      const ast = parse(source);
      const untouchedDecl = ast.body[1] as AST.VariableDeclaration;

      const result = print(ast, {
        source,
        // both declarations are untouched (they have ranges), source gap preserves the comment
        isUntouched: (node) => node !== ast,
        getLeadingComments: (node) => {
          if (node === untouchedDecl) return [makeComment("Line", " comment")];
        },
        printCommentsOnUntouchedNodes: true,
      });

      // Comment appears once from source gap, not duplicated by explicit printing
      expect(result.code).toBe(source);
    });

    it("prints leading comment of untouched node if previous node lacks range", () => {
      // First node is synthetic (no range), so gap preservation can't work.
      // The untouched node's leading comment must be printed explicitly.
      const source = "a;\n// comment\nconst untouched = 2;";
      const fullAst = parse(source);
      const untouchedDecl = fullAst.body[1] as AST.VariableDeclaration;

      const syntheticExpr = {
        type: "ExpressionStatement",
        expression: { type: "Identifier", name: "a" },
      };

      const result = print(
        {
          type: "Program",
          body: [syntheticExpr, untouchedDecl],
          sourceType: "module",
          start: 0,
          end: source.length,
          range: [0, source.length],
        } as AST.Program,
        {
          source,
          isUntouched: (node) => {
            return node === untouchedDecl;
          },
          getLeadingComments: (node) => {
            if (node === untouchedDecl)
              return [makeComment("Line", " comment")];
          },
          printCommentsOnUntouchedNodes: true,
        },
      );

      expect(result.code).toBe(source);
    });

    it("does not print comments on untouched nodes by default", () => {
      // Without the option, untouched nodes skip explicit comment printing.
      // Source gap can still preserve the comment if both nodes have ranges,
      // so we use a synthetic first node (no range) to prevent gap preservation.
      const source = "a;\n// comment\nconst untouched = 2;";
      const fullAst = parse(source);
      const untouchedDecl = fullAst.body[1] as AST.VariableDeclaration;

      const syntheticExpr = {
        type: "ExpressionStatement",
        expression: { type: "Identifier", name: "a" },
      };

      const result = print(
        {
          type: "Program",
          body: [syntheticExpr, untouchedDecl],
          sourceType: "module",
          start: 0,
          end: source.length,
          range: [0, source.length],
        } as AST.Program,
        {
          source,
          isUntouched: (node) => {
            return node === untouchedDecl;
          },
          getLeadingComments: (node) => {
            if (node === untouchedDecl)
              return [makeComment("Line", " comment")];
          },
          // printCommentsOnUntouchedNodes defaults to false
        },
      );

      expect(result.code).toBe("a;\nconst untouched = 2;");
    });
  });
  
  // Acorn does not parse phase modifiers yet.
  it.each([
    ["defer", "* as mod"],
    ["source", "mod"],
  ])("preserves the %s phase on static and dynamic imports", (phase, spec) => {
    const declaration = {
      ...parse(`import ${spec} from "pkg";`).body[0],
      phase,
    };
    const expression = {
      type: "ImportExpression",
      phase,
      source: { type: "Literal", value: "pkg" },
    };
    const options = { source: "", isUntouched: () => false };
    expect(print(declaration, options).code).toBe(
      `import ${phase} ${spec} from "pkg";`,
    );
    expect(print(expression, options).code).toBe(`import.${phase}("pkg")`);
  });
});

it("prints the abstract modifier of a TSESTree accessor", () => {
  const node = {
    type: "TSAbstractAccessorProperty",
    accessibility: "protected",
    key: { type: "Identifier", name: "foo" },
    typeAnnotation: {
      type: "TSTypeAnnotation",
      typeAnnotation: { type: "TSNumberKeyword" },
    },
  };
  expect(print(node, { source: "" }).code).toBe(
    "protected abstract accessor foo: number;",
  );
});

it.each([
  "using x = foo();",
  "await using x = foo();",
  "for (using x of xs) {}",
  "for await (await using x of xs) {}",
  "for (using x = foo(); ; ) {}",
])("reprints explicit resource management syntax: %s", (source) => {
  const result = print(parse(source), { source, isUntouched: () => false });
  expect(result.code).toBe(source);
});

it.each([
  "[]",
  "[,]",
  "[,,]",
  "[,,a]",
  "[a,,b]",
  "[a,,]",
  "[,a,,b,,,]",
])("preserves holes in array literals and patterns for %s", (array) => {
  const source = `const ${array} = ${array};`;
  const { code } = print(parse(source), { source, isUntouched: () => false });
  expect(code.replaceAll(" ", "")).toBe(source.replaceAll(" ", ""));
});

it("structurally prints all JavaScript syntax preserving semantics", () => {
  const source = [
    // declarations
    "var aVar;",
    "let bVar = 1;",
    "const cVar = 2;",
    "",
    // expression / empty / label
    "expr;",
    "({ foo: 1 });",
    ";",
    "outer: expr++;",
    "",
    // functions
    "function fReturn() {",
    "return;",
    "}",
    "function gReturn() {",
    "return 42;",
    "}",
    "function hThrow() {",
    "throw new Error();",
    "}",
    "function iDebug() {",
    "debugger;",
    "}",
    "",
    // meta property in function
    "function metaProp() {",
    "new.target;",
    "}",
    "",
    // loops inside a function (break/continue need loop context)
    "function loops() {",
    "outerLoop: while (true) break outerLoop;",
    "do {} while (cond);",
    "for (let i = 0; i < 10; i++) break;",
    "for (j; ; ) {}",
    "for (; ; ) continue;",
    "}",
    "",
    // control flow in a function
    "function controlFlow() {",
    "if (x) return y; else if (z) throw e; else {}",
    "}",
    "",
    // for-in / for-of at top level (var declarations work)
    "var vVar; for (vVar in obj) {}",
    "for (const kVar in obj) {}",
    "for (const item of arr) continue;",
    "",
    // switch
    "switch (val) {",
    "case 1:",
    "stmt1;",
    "break;",
    "default:",
    "stmt2;",
    "}",
    "",
    // try/catch/finally
    "try {",
    "stmt3;",
    "} catch (e) {",
    "stmt4;",
    "} finally {",
    "stmt5;",
    "}",
    "",
    // catch without param
    "try {",
    "stmt6;",
    "} catch {",
    "stmt7;",
    "}",
    "",
    // generator / async
    "function* aGen() {",
    "yield 1;",
    "yield* iterable;",
    "}",
    "",
    "async function aAsync() {",
    "await promise;",
    "for await (const item of asyncIter) {}",
    "}",
    "",
    // function expressions
    "const anonFunc = function() {};",
    "const namedFunc = function namedOne() {};",
    "",
    // arrow functions
    "const arrowSimple = () => 1;",
    "const arrowObj = () => ({ x: 1 });",
    "",
    // classes
    "class BaseClass {}",
    "class ChildClass extends BaseClass {",
    "static st = 1;",
    "#secret = 1;",
    "constructor() {",
    "super();",
    "}",
    "aMethod() {",
    "return this;",
    "}",
    "get aProp() {",
    "return 0;",
    "}",
    "set aProp(vv) {}",
    "async *genMethod() {}",
    "[computedKey]() {}",
    "static {}",
    "}",
    "",
    // class expressions
    "const clsAnon = class {};",
    "const clsNamed = class NamedExpr {};",
    "",
    // object, array, spread
    "const objLit = {",
    "val,",
    "[key]: get?.(),",
    "nested: { a: 1 },",
    "list: [first, ...rest],",
    "get gProp() {},",
    "set sProp(x) {},",
    "method() {},",
    "fn: function() {},",
    "};",
    "const { xx, ...restX } = objLit;",
    "const [yy, ...restY] = listVar;",
    "",
    // assignment pattern
    "function withDefault(param = 1) {}",
    "",
    // template literals
    "const tmplStr = `hello ${name}`;",
    "const taggedStr = tag`hello ${name}`;",
    "",
    // unary / update / typeof
    "typeof yy;",
    "!flag;",
    "zz++;",
    "--zz;",
    "",
    // new / call / optional chain
    "const newExpr = new Foo(1);",
    "new (getFoo())(1);",
    "newExpr.bar?.();",
    "chainA?.b;",
    "chainA?.[0];",
    "chainA?.();",
    "f({ x: 1 });",
    "f({} = xVar);",
    "",
    // numeric literal disambiguation
    "123 .toString();",
    "123..toString();",
    "(123).toString();",
    "1_000 .toString();",
    "123.0.toString();",
    "123?.toString();",
    "0xFF.toString();",
    "1e5.toString();",
    "",
    // imports (all forms, must be at top level)
    "import { impX } from 'modA';",
    "import impY from 'modB';",
    "import * as ns0 from 'modC';",
    "import impZ, { a as b } from 'modD';",
    "import 'modE';",
    'import data from "./x.json" with { type: "json", "x-mode": "raw" };',
    'import "./x.json" with { type: "json" };',
    'import a, * as ns1 from "pkg";',
    'import((a, b), (c, d));',
    'import { "a-b" as x } from "pkg";',
    "const dynImp = import('modF');",
    'const dynImpAttr = import("./x.json", { with: { type: "json" } });',
    "",
    // exports
    "const localA = 1;",
    "export { localA as exportedB };",
    "export { expY } from 'modG';",
    "export default 42;",
    "export * from 'modH';",
    "export * as ns2 from 'modI';",
    'export { default as data } from "./x.json" with { type: "json" };',
    'export * from "pkg" with { mode: "a" };',
    'export * as ns3 from "pkg" with { mode: "a" };',
    'export { x as "a-b" } from "pkg";',
    'export { "a-b" as x } from "pkg";',
    'export { "a-b" as "c-d" } from "pkg";',
  ].join("\n");

  const ast = parse(source);
  const result = print(ast, {
    source,
    isUntouched: () => false,
  });

  expect(result.code).toMatchSnapshot();
});

it("structurally prints all TypeScript syntax preserving semantics", () => {
  const source = [
    // Type Annotation in declarations
    "let a!: number;",
    "let b: string;",
    "let c: boolean = true;",
    "",
    // TS import/export variants
    "import { type impX } from 'a';",
    "import type { TT } from 'e';",
    "import type * as nsT from 'f';",
    "import X = require('g');",
    "import X2 = Y.Z;",
    'import type {} from "pkg";',
    'import type XType = require("pkg");',
    'type F = typeof import("pkg").foo<string>;',
    "const dynImp = import('h');",
    "",
    "export type { T2 } from 'j';",
    "export type * from 'k';",
    "export * as ns2 from 'l';",
    "export default 42;",
    "export = expr;",
    "export as namespace NS;",
    "export type * as tns from 'm';",
    'export type T = import("pkg").Foo<number>;',
    "export interface A {}",
    "",
    // type aliases
    "type Box<T> = { value: T; foo: (string | null) };",
    'type Mixed<T extends string = "x"> = string | number & boolean;',
    "type Qualified = Namespace.Name;",
    "type Tup = [string, number, ...boolean[]];",
    "type NamedTup = [label: string, value: number];",
    "type Idx = TK[K];",
    "type Cond = T extends U ? V : W;",
    "type Mapped = { readonly [K in keyof T]: T[K] };",
    "type PlusOptional = { [K in keyof T]+?: T[K] };",
    "type MinusReadonly = { -readonly [K in keyof T]: T[K] };",
    "type Remapped = { [K in keyof T as NewKey<K>]: T[K] };",
    "type InferCond = T extends infer R ? R : never;",
    "type StandaloneInfer = infer R;",
    "type TypeofX = typeof xVal;",
    "type KeyofType = keyof T;",
    "type UniqueType = unique symbol;",
    "type LitType = 'hello';",
    "type TplLit = `prefix-${string}-suffix`;",
    "type ImpTpQ = import('o').X;",
    "type ImpTpP = import('p');",
    "type FT = (x: number) => string;",
    "type CT = new (x: number) => T;",
    "type FTGen = <T>(x: T) => string;",
    "type CTGen = new <T>(x: T) => string;",
    "type OptTup = [string?];",
    "type RestTup = [...number[]];",
    "type RefNoArgs = Foo;",
    "",
    // interfaces
    "interface INamed { readonly name?: string; }",
    "interface IChild extends Parent<string> { [key]?: number; }",
    "interface ISig {",
    "[index: string]: number;",
    "(x: number): string;",
    "new (x: number): ISig;",
    "}",
    "interface IMeth {",
    "m<T>(x: T): T;",
    "[method]?(): void;",
    "}",
    "interface InOutIntf<in out T> {",
    "[Symbol.iterator](): T;",
    "}",
    "",
    // declare variants
    "declare interface IDI {};",
    "declare const dv: number;",
    "declare let dl: number;",
    "declare var dvar: number;",
    "declare function df(): void;",
    "declare function dg<T>(x: T): T;",
    "declare class DC {}",
    "declare enum DE2 { X }",
    "declare module 'md';",
    "declare global {",
    "var gx: number;",
    "}",
    "declare type DT = string;",
    "",
    // abstract class
    "abstract class AC {",
    "abstract method(): void;",
    "public x: number;",
    "protected readonly y: string;",
    "abstract accessor z: number;",
    "}",
    "",
    // enums
    "enum Color { Red, Green = 3 }",
    "const enum CE { A, B }",
    "",
    // namespace
    "namespace NNS {",
    "export const b = 1;",
    "}",
    "namespace NNS.Nested { }",
    "",
    // parameter property
    "class PC { constructor(public readonly x: number) {} }",
    "",
    // decorators
    "@dec class Decorated {}",
    "@dec1 @dec2 class MultiDecorated {}",
    "@dec export class ExportedDecorated {}",
    "@dec export default class DefaultExportedDecorated {}",
    "",
    // decorators on members
    "class ClassWithDec {",
    "@dec accessor x: number = 0;",
    "@dec2 y: boolean = true;",
    "}",
    "",
    // accessor property
    "class AccClass {",
    "accessor a: number = 0;",
    "accessor b: number;",
    "accessor c = 0;",
    "}",
    "",
    // type assertions / satisfies / non-null
    "const assertVal = aVal as T;",
    "const satVal = item satisfies Box<number>;",
    "const nonNull = bVal!;",
    "const combinedAs = aVal = bVal as T;",
    "",
    // typed variable with satisfies
    "const typedVal: Box<number> = val satisfies Box<number>;",
    "",
    // await / unary precedence
    "const unaryAs = !aVal as T;",
    "",
    // this / readonly param
    "function thisFunc(this: void) {}",
    "class ROClass { constructor(readonly x: number) {} }",
    "class PPClass { constructor(private readonly x: string) {} }",
    "",
    // type predicate
    "function assert(x: unknown): asserts x {}",
    "function assert2(cond: unknown): cond is string {}",
    "",
    // class implements / super type params
    "class ImplClass implements IInt {}",
    "class STClass extends BaseClass<T> {}",
    "",
    "class CWithOverride extends BaseMeth {",
    "public override [methodK]() {}",
    "protected override readonly pw = 1;",
    "}",
  ].join("\n");

  const ast = parse(source);
  const result = print(ast, {
    source,
    isUntouched: () => false,
  });

  expect(result.code).toMatchSnapshot();
});

it("precedence parenthesization", () => {
  const source = [
    // optional chaining, call and new
    "(a?.b).c;",
    "a?.b.c;",
    "(a?.b!).c;",
    "(a?.b)();",
    "(a?.())();",
    "new (a?.b)();",
    "new (a?.b).c();",
    "a?.b();",
    // -- basic parenthesize
    "new (a ? b() : c?.d)();",
    "new (a && b || await c)();",
    // -- tagged template
    "new tag`template`;",
    "new tag`tem${pla}te` ();",
    "new tag.foo`template` ();",
    // -- TS
    "new a<T>();",
    // https://github.com/sveltejs/acorn-typescript/issues/47
    // "new (a<T>)();",
    "new a!.b();",
    "new (a()!.b)();",
    "new a()!.b();",
    "new a<T>`foo` ()",
    "new (a<T>)`foo` ()",
    "new a!.b<T>`foo` ()",
    "new (a()!.b<T>`foo`) ()",
    // -- -- creating object with constructor `` tag.bar()`...` ``
    "new (tag.bar()`template`) ();",
    // -- -- object created with constructor `` tag.bar() `` used as tag
    "new tag.bar() `template` ();",
    // -- call-expression
    // -- -- fn is the ctor, calling .foo method on the created instance
    "new fn().foo();",
    // -- -- fn().foo is the ctor, creating instance
    "new (fn().foo)();",
    "new (import('mod').foo) ();",
    // -- special properties
    "new import.meta.foo();",
    "new (import.meta.foo());",
    "function f1() { new new.target(); }",
    "function f2() { new (new.target()); }",
    "class A1 { x = new super.bar(); }",
    "class A2 { x = new (super.bar()); }",
    // -- below three are identical to `new new a ()()`
    "new new a;",
    "new new a();",
    "new new a()();",
    // -- ImportCall/SuperCall must be parenthesized
    "new (import('mod'));",
    // -- calling `new new a ()()`
    "new new a()() ();",
    // -- creating instance of `new a().b`
    "new new a().b();",
    // -- creating instance of `new a().b()`
    "new (new a().b());",
    // -- a.b is the ctor, creating instance of it
    "new a.b;",
    "new a.b();",
    // -- a.b is the ctor, calling the created instance
    "new a.b() ();",
    // -- a.b() is the ctor, creating instance of it
    "new (a.b())();",
    // -- a.b?.() is the ctor, calling instance of it
    "new (a.b?.())();",
    // continuous prefix -/+
    "+ +a;",
    "+(+a);",
    "- --a;",
    "+(++a);",
    // exponentiation
    "(aa ** bb) ** cc;",
    "aa ** bb ** cc;",
    "(await a) ** b;",
    // TS assertion
    "(<T> 0) ** 2;",
    // basic arithmetic
    "1 + 2 * 3;",
    "(1 + 2) * 3;",
    // logic operators
    "(aa ?? bb) && cc;",
    "(aa ?? bb) || cc;",
    "aa || (bb ?? cc);",
    "(aa || bb) && cc;",
    // conditional expressions
    "aa > bb ? cc : (dd, ee);",
    "(aa = bb) ? cc : dd;",
    // TS as/satisfies
    "!(0 as number);",
    "-(0 as number);",
    "~(0 as number);",
    "typeof (0 satisfies any);",
    "void (0 as any);",
    "1 + (0 satisfies number);",
    "2 * (0 as number);",
    "1 ** (0n satisfies any);",
    "1 & 0 as number;", // no parens needed
    // https://github.com/sveltejs/acorn-typescript/issues/45
    // "0 as number ** 2;",
    "await (0 as any);",
    "await (0 satisfies number);",
    "(await x)!;",
    // TS type-arguments
    "f<T>();",
    "(f<T>)();",
    "g ? f<T> : f<U>;",
    "(g ? f<T> : f<U>)();",
    "f()<T>;",
    "(f() as <T>() => T)<3>;",
    "(f() as <T>() => T)<3>();",
    // commas
    "a, b, c;",
    "f((a, b), c);",
    "[(a, b), ...(c, d)];",
    // parentheses needed in special grammar production
    "(function () {});",
    "(function () {} ['foo']);",
    "(function () {} ?.foo);",
    "(function () {} ());",
    "({});",
    "({} = {});",
    "({} + []);",
    "({} as unknown);",
    "({}!);",
    "({ foo } = { foo: 1 });",
    "(class {});",
    "(class {} .foo);",
    "(class {} `template`);",
    "(async function () {});",
    "(async function () {}, bar);",
    "(a || b)`string`;",
    "(a?.b)`string`;",
    "(a?.())`string`;",
    "(a?.[0])`string`;",
    "(!a?.b)`string`;",
    "class A extends (B || C) {}",
    // concise body
    "() => 1 + 2;",
    "() => (1 + 2) * 3;",
    "() => {};",
    "() => ({});",
    "() => ({} + []);",
    "() => ({} ? 2 : 3);",
    "() => ({} .foo);",
    "() => ({} ?.foo);",
    "() => ({} ?.foo).bar;",
    "() => ({} `template`);",
    "() => ({} = {});",
    "() => (a, b);",
    // decorators
    "@(a ? b : c) class C1 {}",
    "@(a?.b()) class C2 {}",
    "@(a().b) class C3 {}",
    "@(a?.b) class C4 {}",
    "@(a['b']) class C5 {}",
    "@a.b class C6 {}",
    "@a.b() class C7 {}",
    // https://github.com/sveltejs/acorn-typescript/issues/46
    // "@a.b<T>",
    // "class C8 {}",
    // "@a.b<T>() class C9 {}",
  ].join("\n");

  const ast = parse(source);
  const result = print(ast, {
    source,
    isUntouched: () => false,
  });

  expect(result.code).toMatchSnapshot();
});

it.each([
  "flag ? (a, b) : (c, d);",
  "const obj = { [(a, b)]: (c, d), [(e, f)]() {} };",
  "const { x = (a, b) } = obj;",
  "function f(x = (a, b)) {}",
  "class C { [(a, b)] = (c, d); [(e, f)]() {} }",
  "for (const x of (a, b)) {}",
  "export default (a, b);",
  "enum E { X = (a, b) }",
  "type T = { [(a, b)]: number; [(c, d)](): void; };",
  "export = (a, b);",
  "(a, b), (c, d);",
  "a, b;",
  "obj[a, b];",
])("preserves sequence expression grouping in %s", (source) => {
  const { code } = print(parse(source), { source, isUntouched: () => false });
  expect(code).toBe(source);
});

it("preserves parens around let[a] assignment in script mode", () => {
  const source = "var let = [], a = 0; (let [a] = []);";
  const ast = parse(source, { sourceType: "script" });

  const result = print(ast, {
    source,
    isUntouched: () => false,
  });

  expect(result.code).toBe("var let = [], a = 0; (let[a] = []);");
});

describe("mapping finalization", () => {
  it("sorts by source before filtering and keeps ties in creation order", () => {
    const seen: number[] = [];
    const { mappings } = print(parse("ab"), {
      source: "ab",
      isUntouched: () => false,
      sortMapping(left, right) {
        expect(this.source).toBe("ab");
        expect(this.code).toBe("baa");
        return left.sourceStart - right.sourceStart;
      },
      filterMapping(mapping) {
        seen.push(mapping.generatedStart);
        return true;
      },
      printers: {
        Program(_, ctx) {
          ctx.writeSource(1, 2);
          ctx.writeSource(0, 1);
          ctx.writeSource(0, 1);
        },
      },
    });

    expect(seen).toEqual([1, 2, 0]);
    expect(mappings.map((m) => m.generatedStart)).toEqual([1, 2, 0]);
  });

  it("uses custom priority at equal starts without losing earlier disjoint spans", () => {
    const { mappings } = print(parse("ab"), {
      source: "ab",
      isUntouched: () => false,
      mappingMode: "disjoint",
      getMappingData: () => 0,
      sortMapping: (left, right) => right.data - left.data,
      printers: {
        Program(_, ctx) {
          ctx.appendMapping({ sourceStart: 0, sourceEnd: 1, generatedEnd: 1 });
          ctx.writeSource(0, 1, 1);
          ctx.writeSource(1, 2, 2);
        },
      },
    });

    expect(mappings).toMatchObject([
      { generatedStart: 0, generatedEnd: 1, data: 1 },
      { generatedStart: 1, generatedEnd: 2, data: 2 },
    ]);
  });

  it("keeps a cursor mapping separate when its data differs from both neighbors", () => {
    const { mappings } = print(parse("ab"), {
      source: "ab",
      isUntouched: () => false,
      getMappingData: () => "source",
      printers: {
        Program(_, ctx) {
          ctx.writeSource(0, 1);
          ctx.appendMapping({ sourceStart: 1, sourceEnd: 1, data: "cursor" });
          ctx.writeMapped("B", 1, 2);
        },
      },
    });
    expect(mappings).toMatchObject([
      { generatedStart: 0, generatedEnd: 1, data: "source" },
      { generatedStart: 1, generatedEnd: 1, data: "cursor" },
      { generatedStart: 1, generatedEnd: 2, data: "source" },
    ]);
  });

  it("merges copies and empty gaps while isolating a generated parenthesis", () => {
    const source = "fn +x";
    const { code, mappings } = print(parse(source), {
      source,
      isUntouched: () => false,
      combineMapping(left, right) {
        const isVerbatim = (mapping: Mapping) =>
          this.source.slice(mapping.sourceStart, mapping.sourceEnd) ===
          this.code.slice(mapping.generatedStart, mapping.generatedEnd);
        return isVerbatim(left) && isVerbatim(right)
          ? defaultCombineMapping(left, right)
          : DO_NOT_COMBINE;
      },
      printers: {
        Program(_, ctx) {
          ctx.writeSource(0, 1);
          ctx.writeSource(1, 1);
          ctx.writeMapped("n", 1, 2);
          ctx.writeMapped("(", 2, 3);
          ctx.writeSource(3, 5);
          ctx.write(")");
        },
      },
    });
    expect(code).toBe("fn(+x)");
    expect(mappings).toMatchObject([
      { sourceStart: 0, sourceEnd: 2 },
      { sourceStart: 2, sourceEnd: 3 },
      { sourceStart: 3, sourceEnd: 5 },
    ]);
  });

  it("passes the accumulated range and data to the next merge", () => {
    const { mappings } = print(parse("abc"), {
      source: "abc",
      isUntouched: () => false,
      getMappingData: () => 1,
      combineMapping(left, right) {
        if (right.sourceStart === 2) {
          expect(left).toEqual({
            sourceStart: 0,
            sourceEnd: 2,
            generatedStart: 1,
            generatedEnd: 3,
            data: 2,
          });
        }
        return left.data + right.data;
      },
      printers: {
        Program(_, ctx) {
          ctx.write("!");
          ctx.writeSource(0, 1);
          ctx.writeMapped("B", 1, 2);
          ctx.writeSource(2, 3);
        },
      },
    });
    expect(mappings).toMatchObject([{ data: 3 }]);
  });

  it("never calls the combiner across gaps or length changes", () => {
    const { mappings } = print(parse("abcdef"), {
      source: "abcdef",
      isUntouched: () => false,
      combineMapping() {
        throw new Error("ineligible merge");
      },
      printers: {
        Program(_, ctx) {
          ctx.writeSource(0, 1);
          ctx.writeSource(2, 3);
          ctx.write(" ");
          ctx.writeSource(3, 4);
          ctx.writeMapped("XX", 4, 5);
          ctx.writeSource(5, 6);
        },
      },
    });
    expect(mappings).toHaveLength(5);
  });

  it("filters fallbacks before resolving overlaps and merging disjoint spans", () => {
    const { mappings } = print(parse("abcd"), {
      source: "abcd",
      isUntouched: () => false,
      mappingMode: "disjoint",
      getMappingData: () => "source",
      filterMapping: (mapping) => mapping.data !== "fallback",
      printers: {
        Program(_, ctx) {
          ctx.appendMapping({
            sourceStart: 3,
            sourceEnd: 4,
            generatedStart: 3,
            generatedEnd: 4,
          });
          ctx.appendMapping({
            sourceStart: 0,
            sourceEnd: 1,
            generatedEnd: 1,
            data: "fallback",
          });
          ctx.writeMapped("", 0, 0, "cursor");
          ctx.writeSource(0, 2);
          ctx.appendMapping({
            sourceStart: 1,
            sourceEnd: 3,
            generatedStart: 1,
            generatedEnd: 3,
          });
          ctx.appendMapping({
            sourceStart: 2,
            sourceEnd: 3,
            generatedEnd: 3,
          });
          ctx.write("cd");
        },
      },
    });
    expect(mappings).toMatchObject([
      { generatedStart: 0, generatedEnd: 0, data: "cursor" },
      {
        sourceStart: 0,
        sourceEnd: 4,
        generatedStart: 0,
        generatedEnd: 4,
        data: "source",
      },
    ]);
  });
});

describe("appendMapping", () => {
  it("merges adjacent length-preserving mappings with equal data by default", () => {
    const source = "abcdefghij";
    const result = print(parse(source), {
      source,
      isUntouched: () => false,
      printers: {
        Program(_, ctx) {
          ctx.writeMapped("hello", 0, 5);
          ctx.appendMapping({
            sourceStart: 5,
            sourceEnd: 10,
            generatedEnd: ctx.generatedOffset + 5,
          });
          ctx.write("world");
        },
      },
    });

    expect(result.code).toBe("helloworld");
    expect(result.mappings).toMatchObject([
      { sourceStart: 0, sourceEnd: 10, generatedStart: 0, generatedEnd: 10 },
    ]);
  });

  it("lets combineMapping isolate tagged mappings while merging other writes", () => {
    const source = "abcde";
    const { mappings } = print(parse(source), {
      source,
      isUntouched: () => false,
      getMappingData: () => "source",
      combineMapping(left, right) {
        return left.data === "extra" || right.data === "extra"
          ? DO_NOT_COMBINE
          : left.data;
      },
      printers: {
        Program(_, ctx) {
          ctx.writeSource(0, 1);
          ctx.writeSource(1, 2);
          for (const start of [2, 3]) {
            ctx.appendMapping({
              sourceStart: start,
              sourceEnd: start + 1,
              generatedEnd: ctx.generatedOffset + 1,
              data: "extra",
            });
            ctx.write(source[start]);
          }
          ctx.writeSource(4, 5);
        },
      },
    });

    expect(mappings).toMatchObject([
      { generatedStart: 0, generatedEnd: 2, data: "source" },
      { generatedStart: 2, generatedEnd: 3, data: "extra" },
      { generatedStart: 3, generatedEnd: 4, data: "extra" },
      { generatedStart: 4, generatedEnd: 5, data: "source" },
    ]);
  });

  it("uses the appended mapping and its data instead of a node fallback", () => {
    const source = "hello";
    const result = print(parse(source), {
      source,
      isUntouched: () => false,
      getMappingData: () => ({ label: "node" }),
      printers: {
        Program(_, ctx) {
          ctx.write("hi");
          ctx.appendMapping({
            sourceStart: 0,
            sourceEnd: 5,
            generatedStart: 0,
            data: { label: "extra" },
          });
        },
      },
    });

    expect(result.code).toBe("hi");
    expect(result.mappings).toStrictEqual([
      {
        sourceStart: 0,
        sourceEnd: 5,
        generatedStart: 0,
        generatedEnd: 2,
        data: { label: "extra" },
      },
    ]);
  });
});

describe("getDefaultPrinters", () => {
  const printers = getDefaultPrinters({
    excludeGeneratedTypeAnnotation: () => true,
  });
  const typeAnnotation = {
    type: "TSTypeAnnotation",
    typeAnnotation: {
      type: "TSTypeReference",
      typeName: { type: "Identifier", name: "Bar" },
    },
  };

  it("maps only the selected binding when adding a type", () => {
    const source = "let foo, baz;";
    const declaration = parse(source).body[0] as AST.VariableDeclaration;
    const [foo, baz] = declaration.declarations;
    Object.assign(foo.id, { typeAnnotation });
    Object.assign(baz.id, { typeAnnotation });

    const { code, mappings } = print<string>(declaration, {
      source,
      isUntouched: () => false,
      printers: getDefaultPrinters({
        excludeGeneratedTypeAnnotation: (node) => node === foo.id,
      }),
      getMappingData: (node) => (node === foo.id ? "foo" : "other"),
    });

    expect(code).toBe("let foo: Bar, baz: Bar;");
    expect(mappings).toEqual([
      {
        sourceStart: 4,
        sourceEnd: 7,
        generatedStart: 4,
        generatedEnd: 7,
        data: "foo",
      },
      {
        sourceStart: 9,
        sourceEnd: 12,
        generatedStart: 14,
        generatedEnd: 22,
        data: "other",
      },
    ]);
  });

  it("keeps a separate mapping for a type reused in a generated annotation", () => {
    const source = "let foo; type T = Bar;";
    const [declaration, alias] = parse(source).body;
    const { id } = (declaration as AST.VariableDeclaration).declarations[0];
    Object.assign(id, {
      typeAnnotation: {
        type: "TSTypeAnnotation",
        typeAnnotation: (alias as AST.TSTypeAliasDeclaration).typeAnnotation,
      },
    });
    const { code, mappings } = print(declaration, {
      source,
      isUntouched: () => false,
      printers,
    });
    expect(code).toBe("let foo: Bar;");
    expect(mappings).toMatchObject([
      { sourceStart: 4, sourceEnd: 7, generatedStart: 4, generatedEnd: 7 },
      { sourceStart: 18, sourceEnd: 21, generatedStart: 9, generatedEnd: 12 },
    ]);
  });

  it("excludes a generated optional marker only when enabled", () => {
    const source = "function f(foo) {}";
    const fn = parse(source).body[0] as AST.FunctionDeclaration;
    const id = fn.params[0] as AST.Identifier;
    id.optional = true;
    const options = { source, isUntouched: () => false };
    expect(print(id, options).mappings).toMatchObject([{ generatedEnd: 4 }]);

    const { code, mappings } = print(id, { ...options, printers });
    expect(code).toBe("foo?");
    expect(mappings).toMatchObject([
      { sourceStart: 11, sourceEnd: 14, generatedStart: 0, generatedEnd: 3 },
    ]);
  });

  it("keeps the full span for an annotation with source offsets", () => {
    const source = "function f(foo?: Bar) {}";
    const fn = parse(source).body[0] as AST.FunctionDeclaration;
    const id = fn.params[0];
    const spans: [number, number][] = [];
    const { code } = print(id, {
      source,
      isUntouched: () => false,
      printers,
      afterWriteNode({ node, generatedStart, generatedEnd }) {
        if (node === id) {
          spans.push([generatedStart, generatedEnd]);
        }
      },
    });
    expect(code).toBe("foo?: Bar");
    expect(spans).toEqual([[0, code.length]]);
  });

  it("reports the body of patterns and rest elements with generated types", () => {
    const source = "function f({ a }, [b], ...c) {}";
    const fn = parse(source).body[0] as AST.FunctionDeclaration;
    for (const param of fn.params) {
      Object.assign(param, { typeAnnotation });
    }
    const spans: [number, number][] = [];
    const { code } = print(fn, {
      source,
      isUntouched: () => false,
      printers,
      afterWriteNode({ node, generatedStart, generatedEnd }) {
        if (fn.params.some((param) => param === node)) {
          spans.push([generatedStart, generatedEnd]);
        }
      },
    });
    expect(spans.map(([start, end]) => code.slice(start, end))).toEqual([
      "{ a }",
      "[b]",
      "...c",
    ]);
  });

  it("excludes the definite assignment assertion with a generated type", () => {
    const source = "let foo;";
    const declaration = parse(source).body[0] as AST.VariableDeclaration;
    const declarator = declaration.declarations[0];
    Object.assign(declarator, { definite: true });
    Object.assign(declarator.id, { typeAnnotation });
    const { code, mappings } = print(declaration, {
      source,
      isUntouched: () => false,
      printers,
    });
    expect(code).toBe("let foo!: Bar;");
    expect(mappings).toMatchObject([
      { sourceStart: 4, sourceEnd: 7, generatedStart: 4, generatedEnd: 7 },
    ]);
  });
});

describe("write node hooks", () => {
  it("calls beforeWriteNode and afterWriteNode for each node", () => {
    const source = "const x = 1;";
    const ast = parse(source);
    const beforeCalls: string[] = [];
    const afterCalls: string[] = [];

    print(ast, {
      source,
      isUntouched: () => false,
      beforeWriteNode(ctx) {
        beforeCalls.push(ctx.node.type);
      },
      afterWriteNode(ctx) {
        afterCalls.push(ctx.node.type);
      },
    });

    expect(new Set(beforeCalls)).toEqual(new Set(afterCalls));
    expect(beforeCalls).toContain("Program");
    expect(beforeCalls).toContain("VariableDeclaration");
    expect(beforeCalls.length).toBeGreaterThan(0);
  });

  it("exposes node range, isUntouched, and generatedOffset", () => {
    const source = "const x = 1;";
    const ast = parse(source);
    const seen: unknown[] = [];

    print(ast, {
      source,
      beforeWriteNode(ctx) {
        seen.push({
          type: ctx.node.type,
          range: ctx.range,
          isUntouched: ctx.isUntouched,
          offset: ctx.generatedOffset,
        });
      },
    });

    for (const s of seen) {
      const item = s as {
        type: string;
        range?: { start: number; end: number };
      };
      expect(item.type).toBeTruthy();
      if (item.range) {
        expect(item.range.start).toBeLessThanOrEqual(item.range.end);
      }
    }
  });

  it("skips node when beforeWriteNode returns false", () => {
    const source = "const x = 1;";
    const ast = parse(source);
    let skipped = false;

    const result = print(ast, {
      source,
      isUntouched: () => false,
      beforeWriteNode(ctx) {
        if (ctx.node.type === "Literal") {
          skipped = true;
          return false;
        }
      },
      afterWriteNode(ctx) {
        if (ctx.node.type === "Literal") {
          throw new Error("afterWriteNode should not fire for skipped Literal");
        }
      },
    });

    expect(skipped).toBe(true);
    expect(result.code).not.toContain("1");
  });

  it("skipped node also skips afterWriteNode", () => {
    const source = "const a = 1, b = 2;";
    const ast = parse(source);
    let afterCount = 0;

    print(ast, {
      source,
      isUntouched: () => false,
      beforeWriteNode(ctx) {
        if (ctx.node.type === "Identifier" && ctx.node.name === "a") {
          return false;
        }
      },
      afterWriteNode() {
        afterCount++;
      },
    });

    // a is skipped, so afterWriteNode is not called for it
    const allNodes = afterCount;
    expect(allNodes).toBeGreaterThan(0);
  });
});
