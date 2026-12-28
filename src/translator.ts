import {equals, expect, is, test, which} from "@benchristel/taste"
import {LexiconIndex, TargetLexicons} from "./lexicon"
import {Diagnostic, formatDiagnostics} from "./lib/diagnostic"
import {_} from "./lib/functions"
import {Maybe} from "./lib/maybe"
import {compound, Gloss, inflection, literal, pointer} from "./gloss"
import {get} from "./lib/objects"
import {exhausted} from "./lib/exhaust"
import {failure, Result, success} from "./lib/result"
import {matches} from "./lib/strings"
import {
  invalid,
  map as mapValidated,
  toResult,
  traverse,
  valid,
  Validated,
} from "./lib/validated"
import {
  capitalize,
  Morphology,
  replace,
  compound as makeCompound,
} from "./morphology"
import {
  applyTargetPost,
  OutputMode,
  requireExplicit,
  TargetConfig,
  TargetResults,
} from "./targets"

export type TranslateFn = (gloss: Gloss) => string
export type MultiTargetTranslateFn = (gloss: Gloss) => TargetResults<string>
;() => Translator as (lexiconIndex: LexiconIndex) => TranslateFn

test("a Translator", {
  "translates literals to themselves"() {
    const translate = Translator({})
    expect(translate(literal("foo")), is, "foo")
  },

  "leaves unrecognized words untranslated, and marks them"() {
    const translate = Translator({})
    expect(translate(pointer("dog")), is, "(dog??)")
  },

  "translates a pointer into its referent"() {
    const translate = Translator({dog: literal("kanu")})
    expect(translate(pointer("dog")), is, "kanu")
  },

  "can translate from a lexicon with multiple words"() {
    const translate = Translator({
      dog: literal("kanu"),
      bird: literal("aiwe"),
      stone: literal("pedra"),
    })
    expect(translate(pointer("dog")), is, "kanu")
    expect(translate(pointer("bird")), is, "aiwe")
    expect(translate(pointer("stone")), is, "pedra")
  },

  "follows pointers in the lexicon"() {
    const translate = Translator({
      dog: literal("kanu"),
      hound: pointer("dog"),
    })
    expect(translate(pointer("hound")), is, "kanu")
  },

  "compounds"() {
    const translate = Translator({
      bear: literal("arth"),
      dog: literal("kanu"),
    })
    const bearDog = compound([pointer("bear"), pointer("dog")])
    expect(translate(bearDog), is, "arthkanu")
  },

  "inflects"() {
    const translate = Translator(
      {
        bear: literal("arth"),
      },
      {
        inflections: {
          PL: replace(/$/, "ec"),
        },
        compound: makeCompound([]),
      },
    )
    expect(
      translate(inflection(pointer("bear"), ["PL"])),
      is,
      "arthec",
    )
  },

  "leaves unrecognized inflections unapplied, and marks them"() {
    const translate = Translator({
      bear: literal("arth"),
    })
    expect(
      translate(inflection(pointer("bear"), ["PL"])),
      is,
      "(arth#PL??)",
    )
  },

  "applies multiple inflections"() {
    const translate = Translator(
      {
        bear: literal("arth"),
      },
      {
        inflections: {
          PL: replace(/$/, "s"),
          DIM: replace(/$/, "ling"),
        },
        compound: makeCompound([]),
      },
    )
    expect(
      translate(inflection(pointer("bear"), ["DIM", "PL"])),
      is,
      "arthlings",
    )
  },

  "applies compounding rules"() {
    const translate = Translator(
      {
        bear: compound([
          literal("bru"),
          literal("weth"),
          literal("ar"),
        ]),
      },
      {
        inflections: {},
        compound: makeCompound([[/(u)$/, /^(w)/, "$1", "ff"]]),
      },
    )
    expect(translate(pointer("bear")), is, "bruffethar")
  },
})

export function Translator(
  lexiconIndex: LexiconIndex,
  morphology: Morphology = {
    inflections: {},
    compound: (a, b) => a + b,
  },
): TranslateFn {
  return function translate(gloss: Gloss): string {
    switch (gloss.type) {
      case "literal":
        return gloss.string
      case "pointer":
        return _(
          lexiconIndex,
          get(gloss.lexeme),
          Maybe.map(translate),
          Maybe.recover(untranslatable(gloss.lexeme)),
        )
      case "inflection":
        return gloss.inflections.reduce(
          (stem, inflection) =>
            _(morphology.inflections, get(inflection))?.(stem)?.[0] ??
            untranslatable(`${stem}#${inflection}`),
          translate(gloss.stem),
        )
      case "compound":
        if (gloss.elements.length === 0) return ""
        return gloss.elements
          .map(translate)
          .reduce(morphology.compound)
      default:
        throw exhausted(gloss)
    }
  }

  function untranslatable(s: string): string {
    return `(${s}??)`
  }
}

function noopCap(s: string): [string, "applied" | "does-not-match"] {
  return [s, "applied"]
}

export function defaultTargetConfigs(): {[name: string]: TargetConfig} {
  return {
    transliteration: {
      name: "transliteration",
      column: "translation",
      fallbackPolicy: requireExplicit(),
      capPolicy: "ApplyCap",
      post: [],
    },
  }
}

export function validateTargetGraphValidated(
  requestedTargets: Array<string>,
  targets: {[name: string]: TargetConfig},
  file?: string,
): Validated<Diagnostic, void> {
  const visited = new Set<string>()
  const reportedUnknown = new Set<string>()

  function visit(
    name: string,
    visiting: Array<string>,
    fromTarget?: string,
  ): Validated<Diagnostic, void> {
    const config = targets[name]
    if (config == null) {
      if (reportedUnknown.has(name)) {
        return valid(undefined)
      }
      reportedUnknown.add(name)
      return invalid({
        type: "unknown_target",
        target: name,
        ...(fromTarget != null ? {referencedFrom: fromTarget} : {}),
        ...(file !== undefined ? {file} : {}),
      })
    }
    const cycleStart = visiting.indexOf(name)
    if (cycleStart !== -1) {
      const cycle = [...visiting.slice(cycleStart), name]
      return invalid({
        type: "cyclic_fallback",
        cycle,
        ...(file !== undefined ? {file} : {}),
      })
    }
    if (visited.has(name)) {
      return valid(undefined)
    }
    if (
      config.fallbackPolicy.type === "convert-from" ||
      config.fallbackPolicy.type === "fallback-to"
    ) {
      const depResult = visit(
        config.fallbackPolicy.sourceTarget,
        [...visiting, name],
        name,
      )
      if (depResult.type === "invalid") {
        return depResult
      }
    }
    visited.add(name)
    return valid(undefined)
  }

  return _(
    traverse(requestedTargets, (name) => visit(name, [])),
    mapValidated(() => undefined),
  )
}

export function MultiTargetTranslator(
  targetLexicons: TargetLexicons,
  morphology: Morphology,
  outputMode: OutputMode,
): Result<MultiTargetTranslateFn, string> {
  return _(
    MultiTargetTranslatorValidated(targetLexicons, morphology, outputMode),
    toResult,
    Result.mapFailure(formatDiagnostics),
  )
}

export function MultiTargetTranslatorValidated(
  targetLexicons: TargetLexicons,
  morphology: Morphology,
  outputMode: OutputMode,
  options: {file?: string} = {},
): Validated<Diagnostic, MultiTargetTranslateFn> {
  const targets = morphology.targets ?? defaultTargetConfigs()
  const requestedTargets =
    outputMode.type === "single" ? [outputMode.target] : outputMode.targets

  const validation = validateTargetGraphValidated(
    requestedTargets,
    targets,
    options.file,
  )
  if (validation.type === "invalid") {
    return validation
  }

  function translateTarget(targetName: string, gloss: Gloss): string {
    const config = targets[targetName]
    const evaluated = evalInTarget(targetName, gloss)
    return applyTargetPost(config, evaluated)
  }

  function evalInTarget(targetName: string, gloss: Gloss): string {
    const config = targets[targetName]
    const lexiconIndex = targetLexicons[targetName] ?? {}
    const baseInflections = config.inflections ?? morphology.inflections
    const inflections = {
      ...baseInflections,
      CAP:
        config.capPolicy === "NoOp"
          ? noopCap
          : baseInflections.CAP ?? morphology.inflections.CAP ?? capitalize,
    }
    const compoundFn = config.compound ?? morphology.compound

    return evalGloss(gloss)

    function evalGloss(g: Gloss): string {
      switch (g.type) {
        case "literal":
          return g.string
        case "pointer": {
          const referent = lexiconIndex[g.lexeme]
          if (referent != null) {
            return evalGloss(referent)
          }
          return resolveMissingPointer(targetName, g.lexeme, evalGloss)
        }
        case "inflection":
          return g.inflections.reduce(
            (stem, inf) =>
              _(inflections, get(inf))?.(stem)?.[0] ??
              untranslatable(`${stem}#${inf}`),
            evalGloss(g.stem),
          )
        case "compound":
          if (g.elements.length === 0) return ""
          return g.elements.map(evalGloss).reduce(compoundFn)
        default:
          throw exhausted(g)
      }
    }
  }

  function resolveMissingPointer(
    targetName: string,
    lexeme: string,
    evalInCurrent: (g: Gloss) => string,
  ): string {
    const config = targets[targetName]
    switch (config.fallbackPolicy.type) {
      case "require-explicit":
        return untranslatable(lexeme)
      case "fallback-to": {
        const sourceName = config.fallbackPolicy.sourceTarget
        const sourceLexicon = targetLexicons[sourceName] ?? {}
        const sourceReferent = sourceLexicon[lexeme]
        if (sourceReferent != null) {
          return evalInCurrent(sourceReferent)
        }
        return resolveMissingPointer(sourceName, lexeme, evalInCurrent)
      }
      case "convert-from": {
        const sourceName = config.fallbackPolicy.sourceTarget
        const sourceConfig = targets[sourceName]
        const sourceLexicon = targetLexicons[sourceName] ?? {}
        const sourceReferent = sourceLexicon[lexeme]
        // The source target's own post rules must run at every hop of a
        // convertFrom chain, including when the source has no explicit stem
        // and itself falls back or converts from a further target.
        const resolved =
          sourceReferent != null
            ? evalInCurrent(sourceReferent)
            : resolveMissingPointer(sourceName, lexeme, evalInCurrent)
        return applyTargetPost(sourceConfig, resolved)
      }
      default:
        throw exhausted(config.fallbackPolicy)
    }
  }

  function untranslatable(s: string): string {
    return `(${s}??)`
  }

  return valid((gloss: Gloss): TargetResults<string> =>
    requestedTargets.map((target) => ({
      target,
      result: translateTarget(target, gloss),
    })),
  )
}

test("MultiTargetTranslator", {
  "evaluates single-target default identically to Translator when morphology.targets is omitted"() {
    const morphology: Morphology = {
      inflections: {
        CAP: capitalize,
        PL: replace(/$/, "ec"),
      },
      compound: makeCompound([[/(u)$/, /^(w)/, "$1", "ff"]]),
    }
    const lex = {
      dog: literal("kanu"),
      hound: pointer("dog"),
    }
    const legacy = Translator(lex, morphology)
    const multi = Result.assert(
      MultiTargetTranslator({transliteration: lex}, morphology, {
        type: "single",
        target: "transliteration",
      }),
    )

    const g1 = inflection(pointer("hound"), ["PL", "CAP"])
    expect(multi(g1), equals, [{target: "transliteration", result: legacy(g1)}])

    const g2 = pointer("missing")
    expect(multi(g2), equals, [{target: "transliteration", result: legacy(g2)}])
  },

  "evaluates each requested target in configured order"() {
    const morphology: Morphology = {
      inflections: {CAP: capitalize},
      compound: makeCompound([]),
      targets: {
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
          fallbackPolicy: {type: "convert-from", sourceTarget: "transliteration"},
          capPolicy: "NoOp",
          post: [
            {pattern: /th/, replacement: "θ"},
            {pattern: /a/, replacement: "ɑ"},
          ],
        },
        dinlih: {
          name: "dinlih",
          column: "dinlih",
          fallbackPolicy: {type: "convert-from", sourceTarget: "transliteration"},
          capPolicy: "NoOp",
          post: [{pattern: / /, replacement: " \u00A0 "}],
        },
      },
    }
    const lexicons: TargetLexicons = {
      transliteration: {path: literal("atha bar")},
      ipa: {},
      dinlih: {},
    }

    const evalOrdered = Result.assert(
      MultiTargetTranslator(lexicons, morphology, {
        type: "multi",
        targets: ["dinlih", "ipa", "transliteration"],
      }),
    )
    expect(evalOrdered(pointer("path")), equals, [
      {target: "dinlih", result: "atha \u00A0 bar"},
      {target: "ipa", result: "ɑθɑ bɑr"},
      {target: "transliteration", result: "atha bar"},
    ])
  },

  "applies every convertFrom hop's post rules in a multi-hop chain"() {
    const morphology: Morphology = {
      inflections: {CAP: capitalize},
      compound: makeCompound([]),
      targets: {
        base: {
          name: "base",
          column: "base",
          fallbackPolicy: {type: "require-explicit"},
          capPolicy: "ApplyCap",
          post: [],
        },
        mid: {
          name: "mid",
          column: "mid",
          fallbackPolicy: {type: "convert-from", sourceTarget: "base"},
          capPolicy: "ApplyCap",
          post: [{pattern: /tl/, replacement: "tr"}],
        },
        top: {
          name: "top",
          column: "top",
          fallbackPolicy: {type: "convert-from", sourceTarget: "mid"},
          capPolicy: "NoOp",
          post: [{pattern: /r/, replacement: "ɹ"}],
        },
      },
    }
    const lexicons: TargetLexicons = {
      base: {child: literal("tlẻ")},
      mid: {},
      top: {},
    }
    const evalAll = Result.assert(
      MultiTargetTranslator(lexicons, morphology, {
        type: "multi",
        targets: ["base", "mid", "top"],
      }),
    )
    expect(evalAll(pointer("child")), equals, [
      {target: "base", result: "tlẻ"},
      {target: "mid", result: "trẻ"},
      {target: "top", result: "tɹẻ"},
    ])
  },

  "normalizes before post rules and before a source target's post rules"() {
    const morphology: Morphology = {
      inflections: {CAP: capitalize},
      compound: makeCompound([]),
      targets: {
        spelling: {
          name: "spelling",
          column: "translation",
          fallbackPolicy: {type: "require-explicit"},
          capPolicy: "ApplyCap",
          post: [],
        },
        decomposed: {
          name: "decomposed",
          column: "decomposed",
          fallbackPolicy: {type: "convert-from", sourceTarget: "spelling"},
          capPolicy: "NoOp",
          normalize: "NFD",
          // U+0323 is the dot-below tone mark: only addressable after NFD.
          post: [{pattern: /\u0323/, replacement: "#5"}],
        },
        recomposed: {
          name: "recomposed",
          column: "recomposed",
          fallbackPolicy: {type: "convert-from", sourceTarget: "decomposed"},
          capPolicy: "NoOp",
          normalize: "NFC",
          post: [],
        },
      },
    }
    const lexicons: TargetLexicons = {
      spelling: {heavy: literal("nặng"), plain: literal("nang")},
      decomposed: {},
      recomposed: {},
    }
    const evalAll = Result.assert(
      MultiTargetTranslator(lexicons, morphology, {
        type: "multi",
        targets: ["spelling", "decomposed", "recomposed"],
      }),
    )
    expect(evalAll(pointer("heavy")), equals, [
      {target: "spelling", result: "nặng"},
      {target: "decomposed", result: "na#5\u0306ng"},
      {target: "recomposed", result: "na#5\u0306ng".normalize("NFC")},
    ])
    expect(evalAll(pointer("plain")), equals, [
      {target: "spelling", result: "nang"},
      {target: "decomposed", result: "nang"},
      {target: "recomposed", result: "nang"},
    ])
  },

  "enforces target independence regardless of target order or subset"() {
    const morphology: Morphology = {
      inflections: {CAP: capitalize},
      compound: makeCompound([]),
      targets: {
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
          fallbackPolicy: {type: "convert-from", sourceTarget: "transliteration"},
          capPolicy: "NoOp",
          post: [{pattern: /a/, replacement: "ɑ"}],
        },
      },
    }
    const lexicons: TargetLexicons = {
      transliteration: {dog: literal("kanu")},
      ipa: {},
    }

    const ipaAlone = Result.assert(
      MultiTargetTranslator(lexicons, morphology, {
        type: "single",
        target: "ipa",
      }),
    )
    const ipaWithTrans = Result.assert(
      MultiTargetTranslator(lexicons, morphology, {
        type: "multi",
        targets: ["ipa", "transliteration"],
      }),
    )

    expect(
      ipaWithTrans(inflection(pointer("dog"), ["CAP"]))[0],
      equals,
      ipaAlone(inflection(pointer("dog"), ["CAP"]))[0],
    )
    expect(ipaAlone(inflection(pointer("dog"), ["CAP"])), equals, [
      {target: "ipa", result: "kɑnu"},
    ])
  },

  "preserves nested gloss evaluation and target overrides across multi-target resolution"() {
    const morphology: Morphology = {
      inflections: {
        CAP: capitalize,
        PL: replace(/$/, "ec"),
      },
      compound: makeCompound([]),
      targets: {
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
          fallbackPolicy: {type: "convert-from", sourceTarget: "transliteration"},
          capPolicy: "NoOp",
          post: [{pattern: /a/, replacement: "ɑ"}],
        },
      },
    }
    const lexicons: TargetLexicons = {
      transliteration: {
        dog: literal("kanu"),
        bear: literal("arth"),
        hound: pointer("dog"),
        beardog: compound([pointer("bear"), pointer("dog")]),
      },
      ipa: {
        dog: literal("ˈkɑnu"),
      },
    }

    const evalFn = Result.assert(
      MultiTargetTranslator(lexicons, morphology, {
        type: "multi",
        targets: ["transliteration", "ipa"],
      }),
    )

    expect(evalFn(pointer("hound")), equals, [
      {target: "transliteration", result: "kanu"},
      {target: "ipa", result: "ˈkɑnu"},
    ])
    expect(evalFn(inflection(pointer("beardog"), ["CAP"])), equals, [
      {target: "transliteration", result: "Arthkanu"},
      {target: "ipa", result: "ɑrthˈkɑnu"},
    ])
  },

  "enforces RequireExplicit vs FallbackTo without silent fallback to translation"() {
    const morphology: Morphology = {
      inflections: {CAP: capitalize},
      compound: makeCompound([]),
      targets: {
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
          fallbackPolicy: {type: "require-explicit"},
          capPolicy: "NoOp",
          post: [],
        },
        dinlih: {
          name: "dinlih",
          column: "dinlih",
          fallbackPolicy: {type: "fallback-to", sourceTarget: "transliteration"},
          capPolicy: "NoOp",
          post: [],
        },
      },
    }
    const lexicons: TargetLexicons = {
      transliteration: {dog: literal("kanu")},
      ipa: {},
      dinlih: {},
    }

    const evalFn = Result.assert(
      MultiTargetTranslator(lexicons, morphology, {
        type: "multi",
        targets: ["transliteration", "ipa", "dinlih"],
      }),
    )

    expect(evalFn(inflection(pointer("dog"), ["CAP"])), equals, [
      {target: "transliteration", result: "Kanu"},
      {target: "ipa", result: "(dog??)"},
      {target: "dinlih", result: "kanu"},
    ])
  },

  "supports target-specific inflections and compound overrides with capPolicy"() {
    const morphology: Morphology = {
      inflections: {
        CAP: capitalize,
        PL: replace(/$/, "s"),
      },
      compound: makeCompound([]),
      targets: {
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
          fallbackPolicy: {type: "convert-from", sourceTarget: "transliteration"},
          capPolicy: "NoOp",
          inflections: {PL: replace(/$/, "z")},
          compound: (a, b) => `${a}.${b}`,
          post: [],
        },
      },
    }
    const lexicons: TargetLexicons = {
      transliteration: {
        bear: literal("arth"),
        dog: literal("kanu"),
      },
      ipa: {},
    }

    const evalFn = Result.assert(
      MultiTargetTranslator(lexicons, morphology, {
        type: "multi",
        targets: ["transliteration", "ipa"],
      }),
    )

    const g = inflection(compound([pointer("bear"), pointer("dog")]), ["PL", "CAP"])
    expect(evalFn(g), equals, [
      {target: "transliteration", result: "Arthkanus"},
      {target: "ipa", result: "arth.kanuz"},
    ])
  },

  "applies post: regexes statelessly even with /g or /y flags across repeated runs"() {
    const morphology: Morphology = {
      inflections: {CAP: capitalize},
      compound: makeCompound([]),
      targets: {
        dinlih: {
          name: "dinlih",
          column: "dinlih",
          fallbackPolicy: {type: "require-explicit"},
          capPolicy: "NoOp",
          post: [
            {pattern: /a/g, replacement: "ɑ"},
            {pattern: /k/y, replacement: "q"},
          ],
        },
      },
    }
    const lexicons: TargetLexicons = {
      dinlih: {dog: literal("kana")},
    }

    const evalFn = Result.assert(
      MultiTargetTranslator(lexicons, morphology, {
        type: "single",
        target: "dinlih",
      }),
    )

    expect(evalFn(pointer("dog")), equals, [{target: "dinlih", result: "qɑnɑ"}])
    expect(evalFn(pointer("dog")), equals, [{target: "dinlih", result: "qɑnɑ"}])
    expect(evalFn(pointer("dog")), equals, [{target: "dinlih", result: "qɑnɑ"}])
  },

  "returns structured Failure on unknown target or cyclic fallback policy"() {
    const morphology: Morphology = {
      inflections: {CAP: capitalize},
      compound: makeCompound([]),
      targets: {
        a: {
          name: "a",
          column: "a",
          fallbackPolicy: {type: "convert-from", sourceTarget: "b"},
          capPolicy: "NoOp",
          post: [],
        },
        b: {
          name: "b",
          column: "b",
          fallbackPolicy: {type: "fallback-to", sourceTarget: "a"},
          capPolicy: "NoOp",
          post: [],
        },
      },
    }

    expect(
      MultiTargetTranslator({}, morphology, {type: "single", target: "unknown"}),
      equals,
      failure(which(matches(/unknown target "unknown"/))),
    )
    expect(
      MultiTargetTranslator({}, morphology, {type: "single", target: "a"}),
      equals,
      failure(which(matches(/cyclic fallback policy: a -> b -> a/))),
    )
  },

  "accumulates multiple target graph errors in one pass"() {
    const morphology: Morphology = {
      inflections: {CAP: capitalize},
      compound: makeCompound([]),
      targets: {
        a: {
          name: "a",
          column: "a",
          fallbackPolicy: {type: "convert-from", sourceTarget: "b"},
          capPolicy: "NoOp",
          post: [],
        },
        b: {
          name: "b",
          column: "b",
          fallbackPolicy: {type: "fallback-to", sourceTarget: "a"},
          capPolicy: "NoOp",
          post: [],
        },
        c: {
          name: "c",
          column: "c",
          fallbackPolicy: {type: "convert-from", sourceTarget: "missing_src"},
          capPolicy: "NoOp",
          post: [],
        },
      },
    }
    const result = MultiTargetTranslatorValidated(
      {},
      morphology,
      {type: "multi", targets: ["unknown1", "a", "c"]},
      {file: "morphology.yaml"},
    )
    expect(result.type, equals, "invalid")
    if (result.type === "invalid") {
      expect(
        result.errors.map((e) => e.type),
        equals,
        ["unknown_target", "cyclic_fallback", "unknown_target"],
      )
      expect(
        formatDiagnostics(result.errors),
        equals,
        [
          'morphology.yaml: unknown target "unknown1"',
          "morphology.yaml: cyclic fallback policy: a -> b -> a",
          'morphology.yaml: target "c": unknown source target "missing_src"',
        ].join("\n"),
      )
    }
  },
})
