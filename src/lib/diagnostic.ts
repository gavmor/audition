import {equals, expect, is, test} from "@benchristel/taste"
import {exhausted} from "./exhaust"

export type YamlParseErrorDiagnostic = {
  type: "yaml_parse_error"
  message: string
  file?: string
  line?: number
  column?: number
}

export type MorphologySchemaErrorDiagnostic = {
  type: "morphology_schema_error"
  message: string
  path?: string
  file?: string
}

export type InvalidRegexDiagnostic = {
  type: "invalid_regex"
  pattern: string
  reason: string
  context?: string
  target?: string
  ruleIndex?: number
  file?: string
}

export type InvalidTargetPolicyDiagnostic = {
  type: "invalid_target_policy"
  target: string
  field: "column" | "capPolicy" | "fallback" | "normalize" | "cell"
  value?: string
  reason: string
  file?: string
}

export type InvalidRuleReferenceDiagnostic = {
  type: "invalid_rule_reference"
  reference: string
  reason: string
  context?: string
  file?: string
}

export type UnknownTargetDiagnostic = {
  type: "unknown_target"
  target: string
  referencedFrom?: string
  file?: string
}

export type CyclicFallbackDiagnostic = {
  type: "cyclic_fallback"
  cycle: Array<string>
  file?: string
}

export type CsvParseErrorDiagnostic = {
  type: "csv_parse_error"
  message: string
  file?: string
  line?: number
  column?: number
}

export type MissingHeaderRowDiagnostic = {
  type: "missing_header_row"
  file?: string
}

export type MissingHeaderColumnsDiagnostic = {
  type: "missing_header_columns"
  columns: Array<string>
  file?: string
}

export type MissingTargetColumnDiagnostic = {
  type: "missing_target_column"
  column: string
  target?: string
  file?: string
}

export type MissingTargetStemDiagnostic = {
  type: "missing_target_stem"
  lexemeId: string
  target: string
  column?: string
  file?: string
  line?: number
}

export type DuplicateLexemeIdDiagnostic = {
  type: "duplicate_lexeme_id"
  lexemeId: string
  file?: string
  line?: number
  firstLine?: number
}

export type LexiconGlossParseErrorDiagnostic = {
  type: "lexicon_gloss_parse_error"
  lexemeId: string
  column: string
  input: string
  reason: string
  file?: string
  line?: number
}

export type DocumentGlossParseErrorDiagnostic = {
  type: "document_gloss_parse_error"
  input: string
  reason: string
  file?: string
  line?: number
  column?: number
}

export type CyclicPointerDiagnostic = {
  type: "cyclic_pointer"
  cycle: Array<string>
  target?: string
  file?: string
}

export type Diagnostic =
  | YamlParseErrorDiagnostic
  | MorphologySchemaErrorDiagnostic
  | InvalidRegexDiagnostic
  | InvalidTargetPolicyDiagnostic
  | InvalidRuleReferenceDiagnostic
  | UnknownTargetDiagnostic
  | CyclicFallbackDiagnostic
  | CsvParseErrorDiagnostic
  | MissingHeaderRowDiagnostic
  | MissingHeaderColumnsDiagnostic
  | MissingTargetColumnDiagnostic
  | MissingTargetStemDiagnostic
  | DuplicateLexemeIdDiagnostic
  | LexiconGlossParseErrorDiagnostic
  | DocumentGlossParseErrorDiagnostic
  | CyclicPointerDiagnostic

function formatLocationPrefix(loc: {
  file?: string
  line?: number
  column?: number | string
}): string {
  if (loc.file == null && loc.line == null) return ""
  const parts: Array<string> = []
  if (loc.file != null) parts.push(loc.file)
  if (loc.line != null) {
    parts.push(String(loc.line))
    if (typeof loc.column === "number") parts.push(String(loc.column))
  }
  return `${parts.join(":")}: `
}

export function formatDiagnostic(diagnostic: Diagnostic): string {
  switch (diagnostic.type) {
    case "yaml_parse_error": {
      const prefix = formatLocationPrefix(diagnostic)
      return `${prefix}YAML parse error: ${diagnostic.message}`
    }
    case "morphology_schema_error": {
      const prefix = formatLocationPrefix(diagnostic)
      const pathPart = diagnostic.path ? ` at ${diagnostic.path}` : ""
      return `${prefix}morphology schema error${pathPart}: ${diagnostic.message}`
    }
    case "invalid_regex": {
      const prefix = formatLocationPrefix(diagnostic)
      const context =
        diagnostic.context ??
        (diagnostic.target != null
          ? diagnostic.ruleIndex != null
            ? `target "${diagnostic.target}" post[${diagnostic.ruleIndex}]`
            : `target "${diagnostic.target}"`
          : undefined)
      const ctxPrefix = context ? `${context}: ` : ""
      return `${prefix}${ctxPrefix}invalid regex ${JSON.stringify(
        diagnostic.pattern,
      )}: ${diagnostic.reason}`
    }
    case "invalid_target_policy": {
      const prefix = formatLocationPrefix(diagnostic)
      const valPart =
        diagnostic.value !== undefined
          ? ` ${JSON.stringify(diagnostic.value)}`
          : ""
      return `${prefix}target "${diagnostic.target}": invalid ${diagnostic.field}${valPart}: ${diagnostic.reason}`
    }
    case "invalid_rule_reference": {
      const prefix = formatLocationPrefix(diagnostic)
      const ctx = diagnostic.context ? `${diagnostic.context}: ` : ""
      return `${prefix}${ctx}invalid rule reference ${JSON.stringify(
        diagnostic.reference,
      )}: ${diagnostic.reason}`
    }
    case "unknown_target": {
      const prefix = formatLocationPrefix(diagnostic)
      if (diagnostic.referencedFrom != null) {
        return `${prefix}target ${JSON.stringify(
          diagnostic.referencedFrom,
        )}: unknown source target ${JSON.stringify(diagnostic.target)}`
      }
      return `${prefix}unknown target ${JSON.stringify(diagnostic.target)}`
    }
    case "cyclic_fallback": {
      const prefix = formatLocationPrefix(diagnostic)
      return `${prefix}cyclic fallback policy: ${diagnostic.cycle.join(
        " -> ",
      )}`
    }
    case "csv_parse_error": {
      const prefix = formatLocationPrefix(diagnostic)
      return `${prefix}CSV parse error: ${diagnostic.message}`
    }
    case "missing_header_row": {
      const prefix = formatLocationPrefix(diagnostic)
      return `${prefix}missing header row`
    }
    case "missing_header_columns": {
      const prefix = formatLocationPrefix(diagnostic)
      return `${prefix}missing header columns: ${diagnostic.columns.join(
        ", ",
      )}`
    }
    case "missing_target_column": {
      const prefix = formatLocationPrefix(diagnostic)
      const targetPart =
        diagnostic.target != null
          ? ` for target "${diagnostic.target}"`
          : ""
      return `${prefix}missing target column${targetPart}: ${diagnostic.column}`
    }
    case "missing_target_stem": {
      const prefix = formatLocationPrefix(diagnostic)
      const colPart =
        diagnostic.column != null
          ? ` (column "${diagnostic.column}")`
          : ""
      return `${prefix}missing stem for lexeme "${diagnostic.lexemeId}" in target "${diagnostic.target}"${colPart}`
    }
    case "duplicate_lexeme_id": {
      const prefix = formatLocationPrefix(diagnostic)
      const firstPart =
        diagnostic.firstLine != null
          ? ` (first seen at line ${diagnostic.firstLine})`
          : ""
      return `${prefix}duplicate lexeme id "${diagnostic.lexemeId}"${firstPart}`
    }
    case "lexicon_gloss_parse_error": {
      const prefix = formatLocationPrefix(diagnostic)
      return `${prefix}in column "${diagnostic.column}" for lexeme "${diagnostic.lexemeId}": failed to parse gloss ${JSON.stringify(
        diagnostic.input,
      )}: ${diagnostic.reason}`
    }
    case "document_gloss_parse_error": {
      const prefix = formatLocationPrefix(diagnostic)
      return `${prefix}failed to parse gloss ${JSON.stringify(
        diagnostic.input,
      )}: ${diagnostic.reason}`
    }
    case "cyclic_pointer": {
      const prefix = formatLocationPrefix(diagnostic)
      const targetPart =
        diagnostic.target != null
          ? ` in target "${diagnostic.target}"`
          : ""
      return `${prefix}cyclic pointer${targetPart}: ${diagnostic.cycle.join(
        " -> ",
      )}`
    }
    default:
      throw exhausted(diagnostic)
  }
}

export function formatDiagnostics(
  diagnostics: ReadonlyArray<Diagnostic>,
): string {
  return diagnostics.map(formatDiagnostic).join("\n")
}

test("Diagnostic construction and narrowing", {
  "narrows by discriminant across union variants"() {
    const diagnostics: Array<Diagnostic> = [
      {
        type: "missing_target_stem",
        lexemeId: "dog",
        target: "ipa",
        column: "ipa",
        file: "lexicon.csv",
        line: 4,
      },
      {
        type: "invalid_regex",
        pattern: "[unclosed",
        reason: "Unterminated character class",
        target: "ipa",
        ruleIndex: 0,
        file: "morphology.yaml",
      },
      {
        type: "document_gloss_parse_error",
        input: "[blah",
        reason: 'Expected "+", "#", or "]"',
        file: "story.md.au",
        line: 12,
        column: 8,
      },
    ]

    const summaries = diagnostics.map((d) => {
      switch (d.type) {
        case "missing_target_stem":
          return `${d.lexemeId}@${d.target}`
        case "invalid_regex":
          return `${d.pattern}:${d.ruleIndex}`
        case "document_gloss_parse_error":
          return `${d.input}@${d.line}:${d.column}`
        default:
          return d.type
      }
    })

    expect(summaries, equals, [
      "dog@ipa",
      "[unclosed:0",
      "[blah@12:8",
    ])
  },
})

test("formatDiagnostic", {
  "formats yaml_parse_error with and without location"() {
    expect(
      formatDiagnostic({
        type: "yaml_parse_error",
        message: "Unexpected }",
      }),
      is,
      "YAML parse error: Unexpected }",
    )
    expect(
      formatDiagnostic({
        type: "yaml_parse_error",
        message: "Unexpected }",
        file: "morphology.yaml",
        line: 3,
        column: 1,
      }),
      is,
      "morphology.yaml:3:1: YAML parse error: Unexpected }",
    )
  },

  "formats morphology_schema_error"() {
    expect(
      formatDiagnostic({
        type: "morphology_schema_error",
        message:
          'expected $.inflections to be an object, but got "foobar"',
        file: "morphology.yaml",
      }),
      is,
      'morphology.yaml: morphology schema error: expected $.inflections to be an object, but got "foobar"',
    )
  },

  "formats invalid_regex for post: rules and explicit contexts"() {
    expect(
      formatDiagnostic({
        type: "invalid_regex",
        pattern: "[unclosed",
        reason: "Unterminated character class",
        target: "ipa",
        ruleIndex: 0,
        file: "morphology.yaml",
      }),
      is,
      'morphology.yaml: target "ipa" post[0]: invalid regex "[unclosed": Unterminated character class',
    )
    expect(
      formatDiagnostic({
        type: "invalid_regex",
        pattern: "(bad",
        reason: "Unterminated group",
        context: "inflections.PL[0]",
      }),
      is,
      'inflections.PL[0]: invalid regex "(bad": Unterminated group',
    )
  },

  "formats invalid_target_policy"() {
    expect(
      formatDiagnostic({
        type: "invalid_target_policy",
        target: "ipa",
        field: "capPolicy",
        value: "Lowercase",
        reason: 'expected "ApplyCap" or "NoOp"',
      }),
      is,
      'target "ipa": invalid capPolicy "Lowercase": expected "ApplyCap" or "NoOp"',
    )
  },

  "formats unknown_target for direct and source target references"() {
    expect(
      formatDiagnostic({
        type: "unknown_target",
        target: "ipa",
      }),
      is,
      'unknown target "ipa"',
    )
    expect(
      formatDiagnostic({
        type: "unknown_target",
        target: "translit",
        referencedFrom: "ipa",
      }),
      is,
      'target "ipa": unknown source target "translit"',
    )
  },

  "formats cyclic_fallback"() {
    expect(
      formatDiagnostic({
        type: "cyclic_fallback",
        cycle: ["a", "b", "a"],
      }),
      is,
      "cyclic fallback policy: a -> b -> a",
    )
  },

  "formats csv_parse_error, missing_header_row, and missing_header_columns"() {
    expect(
      formatDiagnostic({
        type: "csv_parse_error",
        message: 'Expected ","',
        file: "lexicon.csv",
        line: 2,
      }),
      is,
      'lexicon.csv:2: CSV parse error: Expected ","',
    )
    expect(
      formatDiagnostic({
        type: "missing_header_row",
        file: "lexicon.csv",
      }),
      is,
      "lexicon.csv: missing header row",
    )
    expect(
      formatDiagnostic({
        type: "missing_header_columns",
        columns: ["id", "translation"],
        file: "lexicon.csv",
      }),
      is,
      "lexicon.csv: missing header columns: id, translation",
    )
  },

  "formats missing_target_column and missing_target_stem"() {
    expect(
      formatDiagnostic({
        type: "missing_target_column",
        column: "ipa",
        target: "ipa",
        file: "lexicon.csv",
      }),
      is,
      'lexicon.csv: missing target column for target "ipa": ipa',
    )
    expect(
      formatDiagnostic({
        type: "missing_target_stem",
        lexemeId: "dog",
        target: "ipa",
        column: "ipa",
        file: "lexicon.csv",
        line: 5,
      }),
      is,
      'lexicon.csv:5: missing stem for lexeme "dog" in target "ipa" (column "ipa")',
    )
  },

  "formats duplicate_lexeme_id"() {
    expect(
      formatDiagnostic({
        type: "duplicate_lexeme_id",
        lexemeId: "dog",
        file: "lexicon.csv",
        line: 8,
        firstLine: 2,
      }),
      is,
      'lexicon.csv:8: duplicate lexeme id "dog" (first seen at line 2)',
    )
  },

  "formats lexicon_gloss_parse_error and document_gloss_parse_error"() {
    expect(
      formatDiagnostic({
        type: "lexicon_gloss_parse_error",
        lexemeId: "dog",
        column: "ipa",
        input: "bad gloss",
        reason: "unexpected space",
        file: "lexicon.csv",
        line: 3,
      }),
      is,
      'lexicon.csv:3: in column "ipa" for lexeme "dog": failed to parse gloss "bad gloss": unexpected space',
    )
    expect(
      formatDiagnostic({
        type: "document_gloss_parse_error",
        input: "[[",
        reason: "unexpected end of input",
        file: "chapter1.md.au",
        line: 14,
        column: 22,
      }),
      is,
      'chapter1.md.au:14:22: failed to parse gloss "[[": unexpected end of input',
    )
  },

  "formats cyclic_pointer"() {
    expect(
      formatDiagnostic({
        type: "cyclic_pointer",
        cycle: ["hound", "dog", "hound"],
        target: "transliteration",
      }),
      is,
      'cyclic pointer in target "transliteration": hound -> dog -> hound',
    )
  },
})

test("formatDiagnostics", {
  "returns empty string for no diagnostics"() {
    expect(formatDiagnostics([]), is, "")
  },

  "joins multiple formatted diagnostics with newlines"() {
    const out = formatDiagnostics([
      {type: "missing_header_row", file: "lexicon.csv"},
      {type: "unknown_target", target: "ipa"},
    ])
    expect(
      out,
      is,
      'lexicon.csv: missing header row\nunknown target "ipa"',
    )
  },
})
