/// <reference types="node" />
import { SourceMap } from "node:module";
import { Parser } from "acorn";
import { tsPlugin } from "@sveltejs/acorn-typescript";
import { expect, it } from "vitest";
import { print, toSourceMap, type AST, type Mapping } from "../src/index.ts";

function range(
  generatedStart: number,
  generatedEnd: number,
  sourceStart: number,
  sourceEnd: number,
): Mapping {
  return { generatedStart, generatedEnd, sourceStart, sourceEnd, data: null };
}

it("maps only starts by default, including empty ranges and EOF", () => {
  const map = toSourceMap(
    {
      code: "ab--x\r\ny\n",
      mappings: [
        range(9, 9, 4, 4),
        range(0, 2, 0, 2),
        range(3, 3, 2, 3),
        range(4, 8, 3, 3),
      ],
    },
    { source: "abcd", sourceFile: "in.js" },
  );
  expect(map.mappings).toBe("AAAA,GAAE,CAAC;;AAAC");
});

it("controls column mapping and gap markers independently", () => {
  const result = { code: "ab--", mappings: [range(0, 2, 0, 2)] };
  const options = { source: "ab", sourceFile: "in.js" };
  expect(toSourceMap(result, options).mappings).toBe("AAAA");
  expect(toSourceMap(result, { ...options, hires: true }).mappings).toBe(
    "AAAA,CAAC",
  );
  expect(toSourceMap(result, { ...options, markUnmappedGaps: true }).mappings)
    .toBe("AAAA,E");
});

it("preserves UTF-16 columns and JS line breaks in a merged print result", () => {
  const source = '"😀";\r\nfoo();\rbar();\u2028baz();\u2029end();';
  const ast = Parser.extend(tsPlugin()).parse(source, {
    ecmaVersion: "latest",
    locations: true,
    ranges: true,
  }) as AST.Program;
  const map = toSourceMap(print(ast, { source }), {
    source,
    sourceFile: "input.ts",
    file: "output.js",
    hires: true,
  });
  expect(map).toMatchObject({
    file: "output.js",
    sources: ["input.ts"],
    sourcesContent: [source],
    names: [],
  });
  const consumer = new SourceMap(JSON.parse(map.toString()));
  for (let line = 0; line < 5; line++) {
    expect(consumer.findEntry(line, 4)).toMatchObject({
      originalSource: "input.ts",
      originalLine: line,
      originalColumn: 4,
    });
  }
});

it("anchors replacements on each line and leaves gaps unmapped", () => {
  const source = "a\n" + " ".repeat(600) + "b";
  const mappings = [range(9, 10, 0, 1), range(1, 7, 602, 603)];
  const map = toSourceMap(
    { code: "!abc\nde--a", mappings },
    {
      source,
      sourceFile: "in.js",
      includeContent: false,
      hires: true,
      markUnmappedGaps: true,
    },
  );
  const serialized = JSON.parse(map.toString());
  expect(serialized).not.toHaveProperty("sourcesContent");
  expect(serialized).not.toHaveProperty("file");
  expect(mappings[0].generatedStart).toBe(9);
  const consumer = new SourceMap({
    sourceRoot: "",
    file: "",
    sourcesContent: [],
    ...serialized,
  });
  expect(consumer.findEntry(0, 0)).toEqual({});
  for (const line of [0, 1]) {
    expect(consumer.findEntry(line, 1)).toMatchObject({
      originalLine: 1,
      originalColumn: 600,
    });
  }
  expect(consumer.findEntry(1, 2)).toMatchObject({ originalSource: undefined });
  expect(consumer.findEntry(1, 4)).toMatchObject({
    originalLine: 0,
    originalColumn: 0,
  });
});

it("resumes outer ranges after overlaps and ignores empty ranges", () => {
  const map = toSourceMap(
    {
      code: "abcd",
      mappings: [
        range(0, 4, 0, 4),
        range(1, 2, 4, 5),
        range(1, 2, 5, 6),
        range(1, 3, 5, 7),
        range(3, 3, 0, 0),
      ],
    },
    { source: "abcdefg", sourceFile: "in.js", hires: true },
  );
  expect(map.mappings).toBe("AAAA,CAAI,CAAE,CAAH");
});

it("emits an empty mappings string for empty output", () => {
  const map = toSourceMap(
    { code: "", mappings: [] },
    { source: "", sourceFile: "in.js" },
  );
  expect(map.mappings).toBe("");
});
