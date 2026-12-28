import {
  test,
  expect,
  equals,
  not,
  which,
  is,
  curry,
} from "@benchristel/taste"
import {failure, success, Result} from "./lib/result"
import {parseCsvValidated, serializeCsv} from "./lib/csv"
import {Diagnostic, formatDiagnostics} from "./lib/diagnostic"
import {empty, setDiff} from "./lib/indexables"
import {isBlank, matches, trimMargin} from "./lib/strings"
import "./lib/functions"
import {_} from "./lib/functions"
import {
  Gloss,
  literal,
  parseGlossRaw,
  serializeGloss,
} from "./gloss"
import {fill} from "./lib/arrays"
import {
  invalid,
  map as mapValidated,
  map2,
  toResult,
  traverse,
  valid,
  Validated,
} from "./lib/validated"
import {CellMode, TargetConfig} from "./targets"

const REQUIRED_COLUMNS = ["id", "translation", "generator"]

export type Lexicon = {
  columnOrder: Array<string>
  lexemes: Array<Lexeme>
}

export type Lexeme = {
  id: string
  translation: Gloss
  generator: string
  userColumns: Array<string>
}

export type LexiconIndex = {
  [id: string]: Gloss
}

export type ParseLexiconResult = Result<Lexicon, string>
;() => parseLexicon as (csv: string) => ParseLexiconResult

test("parseLexicon", {
  "fails given an empty string"() {
    expect(parseLexicon(""), equals, failure("missing header row"))
  },

  "fails given a blank string"() {
    expect(parseLexicon("   "), equals, failure("missing header row"))
  },

  "fails given empty lines"() {
    expect(
      parseLexicon("\n\n"),
      equals,
      failure("missing header row"),
    )
  },

  "fails given a header that's missing all required columns"() {
    expect(
      parseLexicon("invalid"),
      equals(
        failure("missing header columns: id, translation, generator"),
      ),
    )
  },

  "fails given a header that's missing one required column"() {
    expect(
      parseLexicon("id,generator"),
      equals(failure("missing header columns: translation")),
    )
  },

  "succeeds given a header with all required columns"() {
    expect(
      parseLexicon("id,translation,generator"),
      equals(
        success({
          columnOrder: ["id", "translation", "generator"],
          lexemes: [],
        }),
      ),
    )
  },

  "allows user-defined columns"() {
    expect(
      parseLexicon("foobar,id,translation,baz,generator,kludge"),
      equals(
        success({
          columnOrder: [
            "foobar",
            "id",
            "translation",
            "baz",
            "generator",
            "kludge",
          ],
          lexemes: [],
        }),
      ),
    )
  },

  "allows quoted column headers"() {
    expect(
      parseLexicon(`"id","translation","generator"`),
      equals(
        success({
          columnOrder: ["id", "translation", "generator"],
          lexemes: [],
        }),
      ),
    )
  },

  "ignores blank lines"() {
    expect(
      parseLexicon(
        trimMargin`
          id,translation,generator


        `,
      ),
      equals(
        success({
          columnOrder: ["id", "translation", "generator"],
          lexemes: [],
        }),
      ),
    )
  },

  "parses a lexeme"() {
    const result = _(
      trimMargin`
        id,translation,generator
        foo,bar,baz`,
      parseLexicon,
      Result.map((l) => l.lexemes),
    )

    const expected = success([
      {
        id: "foo",
        translation: literal("bar"),
        generator: "baz",
        userColumns: [],
      },
    ])

    expect(result, equals(expected))
  },

  "respects column order"() {
    const csvContent = trimMargin`
      translation,generator,id
      foo,bar,the-id`
    const lexicon = _(csvContent, parseLexicon)
    expect(
      lexicon,
      equals,
      success({
        columnOrder: ["translation", "generator", "id"],
        lexemes: [
          {
            id: "the-id",
            translation: literal("foo"),
            generator: "bar",
            userColumns: [],
          },
        ],
      }),
    )
  },

  "reflects data from user-defined columns"() {
    const csvContent = trimMargin`
      translation,generator,id,my-column
      foo,bar,the-id,my-data`
    const lexicon = _(csvContent, parseLexicon)
    expect(
      lexicon,
      equals,
      success({
        columnOrder: ["translation", "generator", "id", "my-column"],
        lexemes: [
          {
            id: "the-id",
            translation: literal("foo"),
            generator: "bar",
            userColumns: ["my-data"],
          },
        ],
      }),
    )
  },

  "allows rows with too few columns"() {
    const csvContent = trimMargin`
      id,translation,generator,my-column
      foo,bar`
    const lexemes = _(
      csvContent,
      parseLexicon,
      Result.map((l) => l.lexemes),
    )
    expect(
      lexemes,
      equals,
      success([
        {
          id: "foo",
          translation: literal("bar"),
          generator: "",
          userColumns: [""],
        },
      ]),
    )
  },

  "fails if a translation can't be parsed"() {
    const csvContent = trimMargin`
      id,translation,generator,my-column
      foo,spaces aren't allowed,bar`
    const lexemes = _(
      csvContent,
      parseLexicon,
      Result.map((l) => l.lexemes),
    )
    expect(
      lexemes,
      equals,
      failure(
        which(
          matches(
            /in column "translation" for lexeme "foo": failed to parse gloss "spaces aren't allowed"/,
          ),
        ),
      ),
    )
  },

  "accumulates multiple gloss parse errors and duplicate lexeme IDs in one pass"() {
    const csvContent = trimMargin`
      id,translation,generator
      dog,bad gloss one,syl
      cat,kanu,syl
      dog,bad gloss two,syl
      bird,[unclosed,syl`
    const result = parseLexiconValidated(csvContent, {file: "lexicon.csv"})
    expect(result.type, equals, "invalid")
    if (result.type === "invalid") {
      expect(
        result.errors.map((e) => e.type),
        equals,
        [
          "lexicon_gloss_parse_error",
          "duplicate_lexeme_id",
          "lexicon_gloss_parse_error",
          "lexicon_gloss_parse_error",
        ],
      )
      expect(
        formatDiagnostics(result.errors),
        which(
          matches(
            /lexicon\.csv:2: in column "translation" for lexeme "dog": failed to parse gloss "bad gloss one"[\s\S]*lexicon\.csv:4: duplicate lexeme id "dog" \(first seen at line 2\)[\s\S]*lexicon\.csv:4: in column "translation" for lexeme "dog": failed to parse gloss "bad gloss two"[\s\S]*lexicon\.csv:5: in column "translation" for lexeme "bird": failed to parse gloss "\[unclosed"/,
          ),
        ),
      )
    }
  },
})

export function parseLexicon(raw: string): ParseLexiconResult {
  return _(
    parseLexiconValidated(raw),
    toResult,
    Result.mapFailure(formatDiagnostics),
  )
}

export function parseLexiconValidated(
  raw: string,
  options: {file?: string} = {},
): Validated<Diagnostic, Lexicon> {
  const file = options.file
  const csvResult = parseCsvValidated(raw, file)
  if (csvResult.type === "invalid") {
    return csvResult
  }

  const nonEmptyRows = csvResult.value
    .map((row, idx) => ({row, line: idx + 1}))
    .filter(({row}) => !emptyRow(row))

  const [headerEntry, ...dataEntries] = nonEmptyRows
  if (headerEntry == null) {
    return invalid({
      type: "missing_header_row",
      ...(file !== undefined ? {file} : {}),
    })
  }
  const headerRow = headerEntry.row

  const missingHeaders = setDiff(REQUIRED_COLUMNS, headerRow)
  if (!empty(missingHeaders)) {
    return invalid({
      type: "missing_header_columns",
      columns: missingHeaders,
      ...(file !== undefined ? {file} : {}),
    })
  }

  const idColumnIndex = headerRow.indexOf("id")
  const translationColumnIndex = headerRow.indexOf("translation")
  const generatorColumnIndex = headerRow.indexOf("generator")
  const appColumnIndices = [
    idColumnIndex,
    translationColumnIndex,
    generatorColumnIndex,
  ]
  type Cells = Array<string>
  const getId = (cells: Cells) => cells[idColumnIndex]
  const getTranslation = (cells: Cells) => cells[translationColumnIndex]
  const getGenerator = (cells: Cells) => cells[generatorColumnIndex]
  const getUserColumns = (cells: Cells) =>
    cells.filter((_, i) => !appColumnIndices.includes(i))

  const seenIds = new Map<string, number>()

  const lexemesV = traverse(dataEntries, ({row, line}) => {
    const cells = fill("", headerRow.length)(row)
    const lexemeId = getId(cells)

    let idV: Validated<Diagnostic, string>
    if (seenIds.has(lexemeId)) {
      idV = invalid({
        type: "duplicate_lexeme_id",
        lexemeId,
        ...(file !== undefined ? {file} : {}),
        line,
        firstLine: seenIds.get(lexemeId),
      })
    } else {
      seenIds.set(lexemeId, line)
      idV = valid(lexemeId)
    }

    const translationV = parseLexicalGlossValidated(
      getTranslation(cells),
      {
        lexemeId,
        column: "translation",
        ...(file !== undefined ? {file} : {}),
        line,
      },
    )

    return map2(
      idV,
      translationV,
      (id, translation): Lexeme => ({
        id,
        translation,
        generator: getGenerator(cells),
        userColumns: getUserColumns(cells),
      }),
    )
  })

  return _(
    lexemesV,
    mapValidated((lexemes): Lexicon => ({
      columnOrder: headerRow,
      lexemes,
    })),
  )
}

test("serializeLexicon", {
  "includes just the header row when there are no lexemes"() {
    const result = serializeLexicon({
      columnOrder: ["id", "translation", "generator"],
      lexemes: [],
    })
    expect(result, is, "id,translation,generator")
  },

  "includes a lexeme"() {
    const result = serializeLexicon({
      columnOrder: ["id", "translation", "generator"],
      lexemes: [
        {
          id: "the-id",
          translation: literal("the-translation"),
          generator: "the-generator",
          userColumns: [],
        },
      ],
    })
    expect(
      result,
      is,
      trimMargin`
        id,translation,generator
        the-id,the-translation,the-generator
      `,
    )
  },

  "puts data in the correct columns"() {
    const result = serializeLexicon({
      columnOrder: ["translation", "generator", "id"],
      lexemes: [
        {
          id: "the-id",
          translation: literal("the-translation"),
          generator: "the-generator",
          userColumns: [],
        },
      ],
    })
    expect(
      result,
      is,
      trimMargin`
        translation,generator,id
        the-translation,the-generator,the-id
      `,
    )
  },

  "includes user-defined columns"() {
    const result = serializeLexicon({
      columnOrder: [
        "foo",
        "translation",
        "bar",
        "generator",
        "id",
        "baz",
      ],
      lexemes: [
        {
          id: "the-id",
          translation: literal("the-translation"),
          generator: "the-generator",
          userColumns: ["the-foo", "the-bar", "the-baz"],
        },
      ],
    })
    expect(
      result,
      is,
      trimMargin`
        foo,translation,bar,generator,id,baz
        the-foo,the-translation,the-bar,the-generator,the-id,the-baz
      `,
    )
  },
})

export function serializeLexicon(lexicon: Lexicon): string {
  return serializeCsv([
    lexicon.columnOrder,
    ...lexicon.lexemes.map(rowFromLexeme(lexicon.columnOrder)),
  ])
}

const rowFromLexeme = curry(
  (columnOrder: Array<string>, lexeme: Lexeme): Array<string> => {
    let nextUserColumnIndex = 0
    return columnOrder.map((column) => {
      switch (column) {
        case "id":
          return lexeme.id
        case "translation":
          return serializeGloss(
            "implicit-literals",
            lexeme.translation,
          )
        case "generator":
          return lexeme.generator
        default:
          return lexeme.userColumns[nextUserColumnIndex++]
      }
    })
  },
  "rowFromLexeme",
)

export function indexEntry(lexeme: Lexeme): [string, Gloss] {
  return [lexeme.id, lexeme.translation]
}

test("emptyRow", {
  "is true for a row with one empty cell"() {
    expect([""], emptyRow)
  },

  "is false for a row with two empty cells"() {
    expect(["", ""], not(emptyRow))
  },

  "is true for a row with one blank cell"() {
    expect([" \t"], emptyRow)
  },

  "is false for a row with one non-blank cell"() {
    expect([" foo "], not(emptyRow))
  },
})

function emptyRow(row: Array<string>): boolean {
  return equals([which(matches(/^\s*$/))], row)
}

function parseLexicalGlossValidated(
  raw: string,
  ctx: {
    lexemeId: string
    column: string
    file?: string
    line?: number
  },
): Validated<Diagnostic, Gloss> {
  const parsed = parseGlossRaw("implicit-literals", raw)
  switch (parsed.type) {
    case "success":
      return valid(parsed.value)
    case "failure":
      return invalid({
        type: "lexicon_gloss_parse_error",
        lexemeId: ctx.lexemeId,
        column: ctx.column,
        input: raw,
        reason: parsed.detail.reason,
        ...(ctx.file !== undefined ? {file: ctx.file} : {}),
        ...(ctx.line !== undefined ? {line: ctx.line} : {}),
      })
  }
}

export type LoadTargetColumnOptions = {
  required?: boolean
  /** `verbatim`: take each cell as a literal string instead of parsing it as a gloss. */
  cell?: CellMode
}

export type TargetLexicons = {
  [targetName: string]: LexiconIndex
}

test("loadTargetColumn", {
  "loads the translation column for single-target lexicons"() {
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,generator
        dog,kanu,syl
        cat,miao,syl
      `),
    )
    expect(
      loadTargetColumn(lexicon, "translation"),
      equals,
      success({
        dog: literal("kanu"),
        cat: literal("miao"),
      }),
    )
  },

  "loads a target column and skips blank cells while ignoring extra columns"() {
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,notes,translation,ipa,generator,extra
        dog,note1,kanu,ˈkanu,syl,foo
        cat,note2,miao,,syl,bar
      `),
    )
    expect(
      loadTargetColumn(lexicon, "ipa"),
      equals,
      success({
        dog: literal("ˈkanu"),
      }),
    )
  },

  "returns an empty index when an optional target column is missing"() {
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,generator
        dog,kanu,syl
      `),
    )
    expect(loadTargetColumn(lexicon, "ipa"), equals, success({}))
  },

  "fails when a required target column is missing"() {
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,generator
        dog,kanu,syl
      `),
    )
    expect(
      loadTargetColumn(lexicon, "ipa", {required: true}),
      equals,
      failure("missing target column: ipa"),
    )
  },

  "fails when a target column cell has an invalid gloss"() {
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,ipa,generator
        dog,kanu,bad gloss,syl
      `),
    )
    expect(
      loadTargetColumn(lexicon, "ipa"),
      equals,
      failure(which(matches(/in column "ipa" for lexeme "dog"/))),
    )
  },
})

test("loadTargetLexicons", {
  "loads indexes for each configured target"() {
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,ipa,dinlih,generator
        dog,kanu,ˈkanu,,syl
        cat,miao,,miao,syl
      `),
    )
    const targets: {[name: string]: TargetConfig} = {
      transliteration: {
        name: "transliteration",
        column: "translation",
        fallbackPolicy: {type: "require-explicit"},
        capPolicy: "ApplyCap",
        post: [],
      },
      ipa: {
        name: "ipa",
        column: "ipa",
        fallbackPolicy: {
          type: "convert-from",
          sourceTarget: "transliteration",
        },
        capPolicy: "NoOp",
        post: [],
      },
      dinlih: {
        name: "dinlih",
        column: "dinlih",
        fallbackPolicy: {
          type: "convert-from",
          sourceTarget: "transliteration",
        },
        capPolicy: "NoOp",
        post: [],
      },
    }
    expect(
      loadTargetLexicons(lexicon, targets),
      equals,
      success({
        transliteration: {
          dog: literal("kanu"),
          cat: literal("miao"),
        },
        ipa: {
          dog: literal("ˈkanu"),
        },
        dinlih: {
          cat: literal("miao"),
        },
      }),
    )
  },
  "accumulates gloss parse errors across multiple targets and lexemes in one pass"() {
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,ipa,dinlih,generator
        dog,kanu,bad one,bad two,syl
        cat,miao,[unclosed,also bad,syl
      `),
    )
    const targets: {[name: string]: TargetConfig} = {
      ipa: {
        name: "ipa",
        column: "ipa",
        fallbackPolicy: {type: "require-explicit"},
        capPolicy: "NoOp",
        post: [],
      },
      dinlih: {
        name: "dinlih",
        column: "dinlih",
        fallbackPolicy: {type: "require-explicit"},
        capPolicy: "NoOp",
        post: [],
      },
    }
    const result = loadTargetLexiconsValidated(lexicon, targets, {
      file: "lexicon.csv",
    })
    expect(result.type, equals, "invalid")
    if (result.type === "invalid") {
      expect(result.errors.length, equals, 4)
      expect(
        formatDiagnostics(result.errors),
        which(
          matches(
            /lexicon\.csv: in column "ipa" for lexeme "dog": failed to parse gloss "bad one"[\s\S]*lexicon\.csv: in column "ipa" for lexeme "cat": failed to parse gloss "\[unclosed"[\s\S]*lexicon\.csv: in column "dinlih" for lexeme "dog": failed to parse gloss "bad two"[\s\S]*lexicon\.csv: in column "dinlih" for lexeme "cat": failed to parse gloss "also bad"/,
          ),
        ),
      )
    }
  },
})

export function loadTargetColumn(
  lexicon: Lexicon,
  column: string,
  options: LoadTargetColumnOptions = {},
): Result<LexiconIndex, string> {
  return _(
    loadTargetColumnValidated(lexicon, column, options),
    toResult,
    Result.mapFailure(formatDiagnostics),
  )
}

export function loadTargetColumnValidated(
  lexicon: Lexicon,
  column: string,
  options: LoadTargetColumnOptions & {target?: string; file?: string} = {},
): Validated<Diagnostic, LexiconIndex> {
  if (column === "translation") {
    const lexiconIndex: LexiconIndex = {}
    for (const lexeme of lexicon.lexemes) {
      lexiconIndex[lexeme.id] = lexeme.translation
    }
    return valid(lexiconIndex)
  }

  const userColumnOrder = lexicon.columnOrder.filter(
    (c) => !REQUIRED_COLUMNS.includes(c),
  )
  const userColIdx = userColumnOrder.indexOf(column)
  if (userColIdx === -1) {
    if (options.required) {
      return invalid({
        type: "missing_target_column",
        column,
        ...(options.target !== undefined ? {target: options.target} : {}),
        ...(options.file !== undefined ? {file: options.file} : {}),
      })
    }
    return valid({})
  }

  const entriesV = traverse(
    lexicon.lexemes,
    (lexeme): Validated<Diagnostic, [string, Gloss] | undefined> => {
      const raw = lexeme.userColumns[userColIdx] ?? ""
      if (isBlank(raw)) return valid(undefined)
      if (options.cell === "verbatim") {
        return valid([lexeme.id, literal(raw)])
      }
      return _(
        parseLexicalGlossValidated(raw, {
          lexemeId: lexeme.id,
          column,
          ...(options.file !== undefined ? {file: options.file} : {}),
        }),
        mapValidated((gloss): [string, Gloss] => [lexeme.id, gloss]),
      )
    },
  )

  return _(
    entriesV,
    mapValidated((entries): LexiconIndex => {
      const lexiconIndex: LexiconIndex = {}
      for (const entry of entries) {
        if (entry != null) {
          lexiconIndex[entry[0]] = entry[1]
        }
      }
      return lexiconIndex
    }),
  )
}

export function loadTargetLexicons(
  lexicon: Lexicon,
  targets: {[name: string]: TargetConfig},
): Result<TargetLexicons, string> {
  return _(
    loadTargetLexiconsValidated(lexicon, targets),
    toResult,
    Result.mapFailure(formatDiagnostics),
  )
}

export function loadTargetLexiconsValidated(
  lexicon: Lexicon,
  targets: {[name: string]: TargetConfig},
  options: {file?: string} = {},
): Validated<Diagnostic, TargetLexicons> {
  const entriesV = traverse(
    Object.entries(targets),
    ([name, config]): Validated<Diagnostic, [string, LexiconIndex]> =>
      _(
        loadTargetColumnValidated(lexicon, config.column, {
          target: name,
          ...(config.cell !== undefined ? {cell: config.cell} : {}),
          ...(options.file !== undefined ? {file: options.file} : {}),
        }),
        mapValidated((idx): [string, LexiconIndex] => [name, idx]),
      ),
  )

  return _(
    entriesV,
    mapValidated((pairs): TargetLexicons => {
      const result: TargetLexicons = {}
      for (const [k, v] of pairs) {
        result[k] = v
      }
      return result
    }),
  )
}
