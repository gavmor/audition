import {readFileSync, writeFileSync} from "fs"
import {equals, expect, test, which} from "@benchristel/taste"
import {AuArgs, parseAuArgs} from "./args"
import {compileGenerator, parseGenerator} from "./generator"
import {Gloss, parseGloss, parseGlossRaw} from "./gloss"
import {
  Lexicon,
  LexiconIndex,
  loadTargetLexiconsValidated,
  parseLexicon,
  parseLexiconValidated,
  TargetLexicons,
} from "./lexicon"
import {parseArgs} from "./lib/args"
import {Diagnostic, formatDiagnostics} from "./lib/diagnostic"
import {exhausted} from "./lib/exhaust"
import {listRecursively} from "./lib/files"
import {_} from "./lib/functions"
import {exitOnFailure} from "./lib/process"
import {failure, Result, success} from "./lib/result"
import {matches, trimMargin} from "./lib/strings"
import {
  invalid,
  map as mapValidated,
  map2,
  map3,
  toResult,
  traverse,
  valid,
  Validated,
} from "./lib/validated"
import {
  Morphology,
  parseMorphology,
  parseMorphologyValidated,
} from "./morphology"
import {formatTargetResults, PresentationMode} from "./presentation"
import {multiTarget, OutputMode, singleTarget} from "./targets"
import {
  formatText,
  parseText,
  parseTextValidated,
  Text,
  toString,
} from "./text"
import {
  defaultTargetConfigs,
  MultiTargetTranslator,
  MultiTargetTranslatorValidated,
  Translator,
  validateTargetGraphValidated,
} from "./translator"

export function main() {
  const args = _(
    process.argv.slice(2),
    parseArgs,
    parseAuArgs,
    exitOnFailure(),
  )

  process.chdir(args.workingDirectory)

  const result = (() => {
    switch (args.subcommand) {
      case "":
        return defaultSubcommand(args)
      case "tr":
        return tr(args)
      case "gen":
        return gen(args)
      default:
        throw exhausted(args)
    }
  })()

  exitOnFailure()(result)
}

export function validateProjectInputs(
  lexiconRaw: string,
  morphologyRaw: string,
  textFiles: Array<[string, string]>,
): Validated<
  Diagnostic,
  {lexicon: Lexicon; morphology: Morphology; texts: Array<[string, Text]>}
> {
  return map3(
    parseLexiconValidated(lexiconRaw, {file: "lexicon.csv"}),
    parseMorphologyValidated(morphologyRaw, {file: "morphology.yaml"}),
    traverse(textFiles, ([filename, raw]) =>
      _(
        parseTextValidated(raw, {file: filename}),
        mapValidated((text): [string, Text] => [filename, text]),
      ),
    ),
    (lexicon, morphology, texts) => ({lexicon, morphology, texts}),
  )
}

function defaultSubcommand(args: Extract<AuArgs, {subcommand: ""}>) {
  const inputsResult = _(
    map3(
      loadLexiconValidated(),
      loadMorphologyValidated(),
      loadTextsValidated(),
      (lexicon, morphology, texts) => ({lexicon, morphology, texts}),
    ),
    toResult,
    Result.mapFailure(formatDiagnostics),
  )

  return _(
    inputsResult,
    Result.flatMap(({lexicon, morphology, texts}) =>
      translateTexts(lexicon, morphology, texts, {
        includeSources: args.includeSources,
        targets: args.targets,
      }),
    ),
    Result.map((texts) => {
      texts
        .map(first(removeAuExtension))
        .map(([filename, translated]) =>
          writeFileSync(filename, translated),
        )
    }),
  )
}

export function translateTexts(
  lexicon: Lexicon,
  morphology: Morphology,
  texts: Array<[string, Text]>,
  options: {includeSources: boolean; targets?: Array<string>},
): Result<Array<[string, string]>, string> {
  if (options.targets === undefined) {
    const translate = Translator(index(lexicon), morphology)
    return success(
      texts.map(
        second(
          toString(translate, {includeSource: options.includeSources}),
        ),
      ),
    )
  }

  const targetConfigs = morphology.targets ?? defaultTargetConfigs()
  return _(
    toOutputMode(options.targets),
    Result.flatMap((requestedMode) => {
      const requestedTargets =
        requestedMode.type === "single"
          ? [requestedMode.target]
          : requestedMode.targets
      // `__@target gloss__` may name any configured target, not only the ones
      // rendered for ordinary spans; evaluate those as well.
      const inlineTargets =
        requestedMode.type === "multi"
          ? inlineOnlyTargets(
              texts.map(([, text]) => text),
              requestedTargets,
            )
          : []
      const evaluatedTargets = [...requestedTargets, ...inlineTargets]
      const outputMode: Result<OutputMode, string> =
        inlineTargets.length === 0
          ? success(requestedMode)
          : multiTarget(evaluatedTargets)
      return _(
        outputMode,
        Result.flatMap((evaluatedMode) =>
          _(
            map2(
              loadTargetLexiconsValidated(lexicon, targetConfigs),
              validateTargetGraphValidated(evaluatedTargets, targetConfigs),
              (targetLexicons) => targetLexicons,
            ),
            toResult,
            Result.mapFailure(formatDiagnostics),
            Result.flatMap((targetLexicons) =>
              _(
                MultiTargetTranslator(targetLexicons, morphology, evaluatedMode),
                Result.map((evaluate) => {
                  const mode: PresentationMode =
                    evaluatedMode.type === "single" ? "plain" : "html"
                  return texts.map(
                    second(
                      formatText(evaluate, {
                        mode,
                        includeSource: options.includeSources,
                        blockTargets: requestedTargets,
                      }),
                    ),
                  )
                }),
              ),
            ),
          ),
        ),
      )
    }),
  )
}

/** Targets named by `@target` prefixes in `texts` that are not already requested. */
function inlineOnlyTargets(
  texts: Array<Text>,
  requested: Array<string>,
): Array<string> {
  const extra = new Set<string>()
  for (const text of texts) {
    for (const seg of text) {
      if (
        seg.translatable &&
        seg.target !== undefined &&
        !requested.includes(seg.target)
      ) {
        extra.add(seg.target)
      }
    }
  }
  return [...extra]
}

function tr(
  args: Extract<AuArgs, {subcommand: "tr"}>,
): Result<void, string> {
  const glossesV = traverse(args.glossesToTranslate, (g) => {
    const parsed = parseGlossRaw("implicit-pointers", g)
    if (parsed.type === "success") {
      return valid(parsed.value)
    }
    return invalid<Diagnostic>({
      type: "document_gloss_parse_error",
      input: g,
      reason: parsed.detail.reason,
      ...(parsed.detail.line !== undefined ? {line: parsed.detail.line} : {}),
      ...(parsed.detail.column !== undefined
        ? {column: parsed.detail.column}
        : {}),
    })
  })

  const inputsResult = _(
    map3(
      loadLexiconValidated(),
      loadMorphologyValidated(),
      glossesV,
      (lexicon, morphology, glossesToTranslate) => ({
        lexicon,
        morphology,
        glossesToTranslate,
      }),
    ),
    toResult,
    Result.mapFailure(formatDiagnostics),
  )

  return _(
    inputsResult,
    Result.flatMap(({lexicon, morphology, glossesToTranslate}) =>
      translateGlosses(lexicon, morphology, glossesToTranslate, args.targets),
    ),
    Result.map((output) => {
      console.log(output)
    }),
  )
}

export function translateGlosses(
  lexicon: Lexicon,
  morphology: Morphology,
  glossesToTranslate: Array<Gloss>,
  targets?: Array<string>,
): Result<string, string> {
  if (targets === undefined) {
    const translate = Translator(index(lexicon), morphology)
    return success(glossesToTranslate.map(translate).join(" "))
  }

  const targetConfigs = morphology.targets ?? defaultTargetConfigs()
  return _(
    toOutputMode(targets),
    Result.flatMap((outputMode) => {
      const requestedTargets =
        outputMode.type === "single"
          ? [outputMode.target]
          : outputMode.targets
      return _(
        map2(
          loadTargetLexiconsValidated(lexicon, targetConfigs),
          validateTargetGraphValidated(requestedTargets, targetConfigs),
          (targetLexicons) => targetLexicons,
        ),
        toResult,
        Result.mapFailure(formatDiagnostics),
        Result.flatMap((targetLexicons) =>
          _(
            MultiTargetTranslator(targetLexicons, morphology, outputMode),
            Result.map((evaluate) => {
              const mode: PresentationMode =
                outputMode.type === "single" ? "plain" : "html"
              return glossesToTranslate
                .map((g) => formatTargetResults(evaluate(g), {mode}))
                .join(" ")
            }),
          ),
        ),
      )
    }),
  )
}

function toOutputMode(targets: Array<string>): Result<OutputMode, string> {
  if (targets.length === 1) {
    return success(singleTarget(targets[0]))
  }
  return multiTarget(targets)
}

function gen(
  args: Extract<AuArgs, {subcommand: "gen"}>,
): Result<void, string> {
  type Inputs = {
    generator: Result<(ruleName?: string) => string, string>
  }
  return _(
    Result.objAll<Inputs, string>({
      generator: _(
        readFileSync("generator.txt").toString(),
        parseGenerator,
        Result.flatMap(compileGenerator(Math.random)),
      ),
    }),
    Result.map(({generator}) => {
      for (let i = 0; i < 30; i++) {
        console.log(generator(args.generator))
      }
    }),
  )
}

function loadLexiconValidated(): Validated<Diagnostic, Lexicon> {
  return parseLexiconValidated(readFileSync("lexicon.csv").toString(), {
    file: "lexicon.csv",
  })
}

function loadMorphologyValidated(): Validated<Diagnostic, Morphology> {
  return parseMorphologyValidated(
    readFileSync("morphology.yaml").toString(),
    {file: "morphology.yaml"},
  )
}

function loadTextsValidated(): Validated<
  Diagnostic,
  Array<[string, Text]>
> {
  const filenames = listRecursively(".").filter(matches(/\.au$/))
  return traverse(filenames, (filename) =>
    _(
      parseTextValidated(readFileSync(filename).toString(), {
        file: filename,
      }),
      mapValidated((text): [string, Text] => [filename, text]),
    ),
  )
}

function first<A, B, Out>(
  f: (arg: A) => Out,
): (arg: [A, B]) => [Out, B] {
  return ([a, b]) => [f(a), b]
}

function second<A, B, Out>(
  f: (arg: B) => Out,
): (arg: [A, B]) => [A, Out] {
  return ([a, b]) => [a, f(b)]
}

function index(lexicon: Lexicon): LexiconIndex {
  const lexiconIndex: {[id: string]: Gloss} = {}
  for (const lexeme of lexicon.lexemes) {
    lexiconIndex[lexeme.id] = lexeme.translation
  }
  return lexiconIndex
}

function removeAuExtension(filename: string): string {
  return filename.replace(/\.au$/, "")
}

test("CLI multi-target integration (translateTexts and translateGlosses)", {
  "preserves legacy single-target output when --targets is omitted"() {
    const lexicon = Result.assert(
      parseLexicon("id,translation,generator,ipa\nbear,arth,,ɑrθ\n"),
    )
    const morphology = Result.assert(
      parseMorphology(`
inflections:
  PL:
    - ["$", "yn"]
targets:
  transliteration:
    column: translation
  ipa:
    column: ipa
    fallback: require-explicit
    capPolicy: NoOp
`),
    )
    const text = Result.assert(parseText("  __bear#CAP#PL unknown.__\n"))

    const plain = translateTexts(lexicon, morphology, [["a.md.au", text]], {
      includeSources: false,
    })
    expect(plain, equals, success([["a.md.au", "  __Arthyn (unknown??).__\n"]]))

    const withSrc = translateTexts(lexicon, morphology, [["a.md.au", text]], {
      includeSources: true,
    })
    expect(
      withSrc,
      equals,
      success([
        [
          "a.md.au",
          "  __<x-out>Arthyn<x-src>bear#CAP#PL</x-src></x-out> <x-out>(unknown??)<x-src>unknown</x-src></x-out>.__\n",
        ],
      ]),
    )
  },

  "renders multi-target HTML spans in --targets order end-to-end"() {
    const lexicon = Result.assert(
      parseLexicon("id,translation,generator,ipa,dinlih\nbear,arth,,ɑrθ,\n"),
    )
    const morphology = Result.assert(
      parseMorphology(`
inflections:
  PL:
    - ["$", "yn"]
targets:
  transliteration:
    column: translation
    capPolicy: ApplyCap
  ipa:
    column: ipa
    fallback: require-explicit
    capPolicy: NoOp
    inflections:
      PL:
        - ["$", "ɪn"]
  dinlih:
    column: dinlih
    fallback:
      convertFrom: transliteration
    capPolicy: NoOp
    post:
      - [" ", " \u00A0 "]
`),
    )
    const text = Result.assert(parseText("__bear#CAP#PL__"))

    const ordered = translateTexts(lexicon, morphology, [["a.md.au", text]], {
      includeSources: false,
      targets: ["dinlih", "ipa", "transliteration"],
    })
    expect(
      ordered,
      equals,
      success([
        [
          "a.md.au",
          '__<span class="au-target au-dinlih">arthyn</span>\n<span class="au-target au-ipa">ɑrθɪn</span>\n<span class="au-target au-transliteration">Arthyn</span>__',
        ],
      ]),
    )
  },

  "an @target prefix may name a configured target that --targets does not list"() {
    const lexicon = Result.assert(
      parseLexicon("id,translation,generator,ipa\nbear,arth,,ɑrθ\n"),
    )
    const morphology = Result.assert(
      parseMorphology(`
inflections: {}
targets:
  transliteration:
    column: translation
  ipa:
    column: ipa
    fallback: require-explicit
    capPolicy: NoOp
  shout:
    fallback:
      convertFrom: transliteration
    post:
      - ["a", "A"]
`),
    )
    const text = Result.assert(
      parseText("__bear bear__ and __@shout bear__ but __@ipa bear__"),
    )

    const result = translateTexts(lexicon, morphology, [["a.md.au", text]], {
      includeSources: false,
      targets: ["transliteration", "ipa"],
    })
    expect(
      result,
      equals,
      success([
        [
          "a.md.au",
          '__<span class="au-target au-transliteration">arth arth</span>\n<span class="au-target au-ipa">ɑrθ ɑrθ</span>__ and __<span class="au-target-inline au-shout">Arth</span>__ but __<span class="au-target-inline au-ipa">ɑrθ</span>__',
        ],
      ]),
    )
  },

  "an @target prefix naming an unknown target is an error, not a (target??) placeholder"() {
    const lexicon = Result.assert(parseLexicon("id,translation,generator\nbear,arth,\n"))
    const morphology = Result.assert(
      parseMorphology(`
inflections: {}
targets:
  transliteration:
    column: translation
  ipa:
    column: ipa
`),
    )
    const text = Result.assert(parseText("__@nope bear__"))
    expect(
      translateTexts(lexicon, morphology, [["a.md.au", text]], {
        includeSources: false,
        targets: ["transliteration", "ipa"],
      }),
      equals,
      failure(which(matches(/unknown target "nope"/))),
    )
  },

  "renders single explicit --targets <name> as plain text"() {
    const lexicon = Result.assert(
      parseLexicon("id,translation,generator,ipa\nbear,arth,,ɑrθ\n"),
    )
    const morphology = Result.assert(
      parseMorphology(`
inflections: {}
targets:
  transliteration:
    column: translation
  ipa:
    column: ipa
    fallback: require-explicit
    capPolicy: NoOp
`),
    )
    const text = Result.assert(parseText("__bear#CAP__"))

    const result = translateTexts(lexicon, morphology, [["a.md.au", text]], {
      includeSources: true,
      targets: ["ipa"],
    })
    expect(
      result,
      equals,
      success([["a.md.au", "__<x-out>ɑrθ<x-src>bear#CAP</x-src></x-out>__"]]),
    )
  },

  "returns Result failure for unknown targets"() {
    const lexicon = Result.assert(
      parseLexicon("id,translation,generator\nbear,arth,\n"),
    )
    const morphology = Result.assert(parseMorphology("inflections: {}"))
    const text = Result.assert(parseText("__bear__"))

    const result = translateTexts(lexicon, morphology, [["a.md.au", text]], {
      includeSources: false,
      targets: ["ipa"],
    })
    expect(result, equals, failure('unknown target "ipa"'))
  },

  "translates glosses in tr subcommand with and without --targets"() {
    const lexicon = Result.assert(
      parseLexicon("id,translation,generator,ipa\ndog,kanu,,kɑnu\n"),
    )
    const morphology = Result.assert(
      parseMorphology(`
inflections: {}
targets:
  transliteration:
    column: translation
  ipa:
    column: ipa
    fallback: require-explicit
    capPolicy: NoOp
`),
    )
    const gloss = Result.assert(parseGloss("implicit-pointers", "dog#CAP"))

    expect(
      translateGlosses(lexicon, morphology, [gloss]),
      equals,
      success("Kanu"),
    )
    expect(
      translateGlosses(lexicon, morphology, [gloss], ["ipa"]),
      equals,
      success("kɑnu"),
    )
    expect(
      translateGlosses(lexicon, morphology, [gloss], ["transliteration", "ipa"]),
      equals,
      success(
        '<span class="au-target au-transliteration">Kanu</span><span class="au-target au-ipa">kɑnu</span>',
      ),
    )
  },

  "accumulates diagnostics across lexicon.csv, morphology.yaml, and multiple .md.au files in one pass"() {
    const validated = validateProjectInputs(
      trimMargin`
        id,translation,generator
        dog,bad gloss,syl
        dog,kanu,syl
      `,
      trimMargin`
        inflections:
          PL:
            - ["(unclosed", "s"]
        targets:
          ipa:
            capPolicy: InvalidCap
            post:
              - ["[bad", "x"]
      `,
      [
        ["chapter1.md.au", "Hello __[oops1__ and __]oops2__."],
        ["chapter2.md.au", "Another __[oops3__."],
      ],
    )

    expect(validated.type, equals, "invalid")
    const result = _(
      validated,
      toResult,
      Result.mapFailure(formatDiagnostics),
    )
    expect(result.type, equals, "failure")
    if (result.type === "failure") {
      expect(
        result.detail,
        which(
          matches(
            /lexicon\.csv:2: in column "translation" for lexeme "dog": failed to parse gloss "bad gloss"[\s\S]*lexicon\.csv:3: duplicate lexeme id "dog" \(first seen at line 2\)[\s\S]*morphology\.yaml: inflections\.PL\[0\]: invalid regex "\(unclosed"[\s\S]*morphology\.yaml: target "ipa": invalid capPolicy "InvalidCap"[\s\S]*morphology\.yaml: target "ipa" post\[0\]: invalid regex "\[bad"[\s\S]*chapter1\.md\.au:1:15: failed to parse gloss "\[oops1"[\s\S]*chapter1\.md\.au:1:24: failed to parse gloss "\]oops2"[\s\S]*chapter2\.md\.au:1:17: failed to parse gloss "\[oops3"/,
          ),
        ),
      )
    }
  },
})
