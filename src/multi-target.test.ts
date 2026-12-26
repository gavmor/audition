import {spawnSync} from "child_process"
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "fs"
import {tmpdir} from "os"
import {join, resolve} from "path"
import {equals, expect, is, test, which} from "@benchristel/taste"
import {compound, inflection, literal, parseGloss, pointer} from "./gloss"
import {loadTargetLexicons, parseLexicon, TargetLexicons} from "./lexicon"
import {_} from "./lib/functions"
import {failure, Result, success} from "./lib/result"
import {matches, trimMargin} from "./lib/strings"
import {translateGlosses, translateTexts} from "./main"
import {
  capitalize,
  compound as makeCompound,
  Morphology,
  parseMorphology,
  replace,
} from "./morphology"
import {
  escapeHtml,
  formatTargetResults,
  formatTargetResultsHtml,
  formatTargetResultsPlain,
} from "./presentation"
import {
  applyPostRule,
  applyPostRules,
  compilePostRule,
  convertFrom,
  fallbackTo,
  multiTarget,
  requireExplicit,
  singleTarget,
} from "./targets"
import {formatText, parseText, toString} from "./text"
import {MultiTargetTranslator, Translator} from "./translator"

const REPO_ROOT = resolve(__dirname, "..")
const AU_BIN = join(REPO_ROOT, "au")

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "audition-test-"))
  try {
    fn(dir)
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
}

function runAu(args: Array<string>): {
  status: number | null
  stdout: string
  stderr: string
} {
  const proc = spawnSync(AU_BIN, args, {
    encoding: "utf8",
  })
  return {
    status: proc.status,
    stdout: proc.stdout ?? "",
    stderr: proc.stderr ?? "",
  }
}

test("RFC Backward-compatibility law: single-target and legacy modes", {
  "matches legacy Translator byte-for-byte across literals, pointers, compounds, inflections, CAP, and unresolved tokens"() {
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,generator
        dog,kanu,
        bear,arth,
        hound,*dog,
        beardog,[*bear+*dog],
      `),
    )
    const morphology = Result.assert(
      parseMorphology(trimMargin`
        inflections:
          PL:
            - ["$", "ec"]
        compound:
          - ["(h)$", "^(k)", "$1", "g"]
      `),
    )

    const targetLexicons = Result.assert(
      loadTargetLexicons(lexicon, {
        transliteration: {
          name: "transliteration",
          column: "translation",
          fallbackPolicy: requireExplicit(),
          capPolicy: "ApplyCap",
          post: [],
        },
      }),
    )

    const legacy = Translator(targetLexicons.transliteration, morphology)
    const single = Result.assert(
      MultiTargetTranslator(
        targetLexicons,
        morphology,
        singleTarget("transliteration"),
      ),
    )

    const cases = [
      literal("raw"),
      pointer("dog"),
      pointer("hound"),
      pointer("beardog"),
      inflection(pointer("beardog"), ["PL", "CAP"]),
      pointer("unknown"),
      inflection(pointer("dog"), ["NOPE"]),
      compound([pointer("bear"), pointer("unknown")]),
    ]

    for (const gloss of cases) {
      expect(single(gloss), equals, [
        {target: "transliteration", result: legacy(gloss)},
      ])
    }
  },

  "matches legacy toString byte-for-byte for whitespace, punctuation, unresolved tokens, and -s"() {
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,generator
        bear,arth,
        dog,kanu,
      `),
    )
    const morphology = Result.assert(
      parseMorphology(trimMargin`
        inflections:
          PL:
            - ["$", "yn"]
      `),
    )

    const sample =
      "  Lead\tprose __bear#CAP#PL, dog-unknown!__  \n\nNext line __missing#PL__.\n"
    const parsedText = Result.assert(parseText(sample))

    for (const includeSources of [false, true]) {
      const legacy = Result.assert(
        translateTexts(lexicon, morphology, [["doc.md.au", parsedText]], {
          includeSources,
        }),
      )
      const explicitSingle = Result.assert(
        translateTexts(lexicon, morphology, [["doc.md.au", parsedText]], {
          includeSources,
          targets: ["transliteration"],
        }),
      )
      expect(explicitSingle, equals, legacy)
    }
  },

  "CLI default and tr subcommands match legacy output and exit codes"() {
    withTempDir((dir) => {
      writeFileSync(
        join(dir, "lexicon.csv"),
        trimMargin`
          id,translation,generator,ipa,dinlih
          bear,arth,,ɑrθ,
          dog,kanu,,kɑnu,
        `,
      )
      writeFileSync(
        join(dir, "morphology.yaml"),
        trimMargin`
          inflections:
            PL:
              - ["$", "yn"]
          targets:
            transliteration:
              column: translation
              fallback: require-explicit
              capPolicy: ApplyCap
            ipa:
              column: ipa
              fallback: require-explicit
              capPolicy: NoOp
            dinlih:
              column: dinlih
              fallback:
                convertFrom: transliteration
              capPolicy: NoOp
              post:
                - [" ", " \u00A0 "]
        `,
      )
      writeFileSync(
        join(dir, "sample.md.au"),
        "  __bear#CAP#PL__ and __missing__.\n",
      )

      const legacyRun = runAu(["-C", dir])
      expect(legacyRun.status, is, 0)
      const legacyOut = readFileSync(join(dir, "sample.md"), "utf8")
      expect(legacyOut, is, "  __Arthyn__ and __(missing??)__.\n")

      const singleRun = runAu(["-C", dir, "--targets", "transliteration"])
      expect(singleRun.status, is, 0)
      expect(readFileSync(join(dir, "sample.md"), "utf8"), is, legacyOut)

      const legacySourceRun = runAu(["-C", dir, "-s"])
      expect(legacySourceRun.status, is, 0)
      const legacySourceOut = readFileSync(join(dir, "sample.md"), "utf8")
      expect(
        legacySourceOut,
        is,
        "  __<x-out>Arthyn<x-src>bear#CAP#PL</x-src></x-out>__ and __<x-out>(missing??)<x-src>missing</x-src></x-out>__.\n",
      )

      const singleSourceRun = runAu([
        "-C",
        dir,
        "-s",
        "--targets=transliteration",
      ])
      expect(singleSourceRun.status, is, 0)
      expect(
        readFileSync(join(dir, "sample.md"), "utf8"),
        is,
        legacySourceOut,
      )

      const multiRun = runAu([
        "-C",
        dir,
        "-s",
        "--targets=transliteration,ipa",
      ])
      expect(multiRun.status, is, 0)
      expect(
        readFileSync(join(dir, "sample.md"), "utf8"),
        is,
        '  __<x-out><span class="au-target au-transliteration">Arthyn</span>\n<span class="au-target au-ipa">ɑrθyn</span><x-src>bear#CAP#PL</x-src></x-out>__ and __<x-out><span class="au-target au-transliteration">(missing??)</span>\n<span class="au-target au-ipa">(missing??)</span><x-src>missing</x-src></x-out>__.\n',
      )

      const trLegacy = runAu(["-C", dir, "tr", "bear#CAP", "missing"])
      expect(trLegacy.status, is, 0)
      expect(trLegacy.stdout, is, "Arth (missing??)\n")

      const trMulti = runAu([
        "-C",
        dir,
        "--targets",
        "ipa,transliteration",
        "tr",
        "bear#CAP",
      ])
      expect(trMulti.status, is, 0)
      expect(
        trMulti.stdout,
        is,
        '<span class="au-target au-ipa">ɑrθ</span><span class="au-target au-transliteration">Arth</span>\n',
      )
    })
  },

  "CLI returns non-zero exit code on error cases"() {
    withTempDir((dir) => {
      writeFileSync(
        join(dir, "lexicon.csv"),
        "id,translation,generator\ndog,kanu,\n",
      )
      writeFileSync(join(dir, "morphology.yaml"), "inflections: {}\n")
      writeFileSync(join(dir, "a.md.au"), "__dog__\n")

      const unknownTarget = runAu(["-C", dir, "--targets", "nope"])
      expect(unknownTarget.status, is, 1)
      expect(unknownTarget.stderr, which(matches(/unknown target "nope"/)))

      const emptyTargets = runAu(["-C", dir, "--targets="])
      expect(emptyTargets.status, is, 1)

      const emptySegment = runAu(["-C", dir, "--targets", "a,,b"])
      expect(emptySegment.status, is, 1)

      const badSubcmd = runAu(["-C", dir, "bogus"])
      expect(badSubcmd.status, is, 1)
      expect(badSubcmd.stderr, which(matches(/Unrecognized subcommand bogus/)))

      writeFileSync(
        join(dir, "morphology.yaml"),
        trimMargin`
          inflections: {}
          targets:
            ipa:
              post:
                - ["[unclosed", "x"]
        `,
      )
      const badRegex = runAu(["-C", dir, "--targets", "ipa"])
      expect(badRegex.status, is, 1)
      expect(badRegex.stderr, which(matches(/invalid regex/)))
    })
  },
})

test("RFC Multi-target behavior: policies, capPolicy, independence, ordering, nested glosses", {
  "enforces RequireExplicit, ConvertFrom, and FallbackTo with explicit overrides"() {
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,generator,ipa,dinlih,gloss_alt
        dog,kanu,,ˈkɑnu,,
        bear,arth,,,,
        cat,miao,,,miao_override,
      `),
    )
    const morphology = Result.assert(
      parseMorphology(trimMargin`
        inflections: {}
        targets:
          transliteration:
            column: translation
            fallback: require-explicit
            capPolicy: ApplyCap
          ipa:
            column: ipa
            fallback: require-explicit
            capPolicy: NoOp
          dinlih:
            column: dinlih
            fallback:
              convertFrom: transliteration
            capPolicy: NoOp
            post:
              - ["a", "ä"]
          alt:
            column: gloss_alt
            fallback:
              fallbackTo: transliteration
            capPolicy: NoOp
      `),
    )
    const targetLexicons = Result.assert(
      loadTargetLexicons(lexicon, morphology.targets!),
    )
    const evalFn = Result.assert(
      MultiTargetTranslator(
        targetLexicons,
        morphology,
        Result.assert(multiTarget(["transliteration", "ipa", "dinlih", "alt"])),
      ),
    )

    // dog: ipa has explicit ˈkɑnu, dinlih converts from transliteration ("kanu" -> "känu"), alt falls back to transliteration ("kanu")
    expect(evalFn(inflection(pointer("dog"), ["CAP"])), equals, [
      {target: "transliteration", result: "Kanu"},
      {target: "ipa", result: "ˈkɑnu"},
      {target: "dinlih", result: "känu"},
      {target: "alt", result: "kanu"},
    ])

    // bear: ipa is missing -> RequireExplicit yields (bear??), never falls back to "arth"
    expect(evalFn(pointer("bear")), equals, [
      {target: "transliteration", result: "arth"},
      {target: "ipa", result: "(bear??)"},
      {target: "dinlih", result: "ärth"},
      {target: "alt", result: "arth"},
    ])

    // cat: dinlih has explicit column override -> uses "miao_override" + post rule ("miäo_override")
    expect(evalFn(pointer("cat")), equals, [
      {target: "transliteration", result: "miao"},
      {target: "ipa", result: "(cat??)"},
      {target: "dinlih", result: "miäo_override"},
      {target: "alt", result: "miao"},
    ])
  },

  "enforces Target-Independence Law across all orders and single-target subsets"() {
    const morphology = Result.assert(
      parseMorphology(trimMargin`
        inflections:
          PL:
            - ["$", "yn"]
        compound:
          - ["(h)$", "^(k)", "$1", "g"]
        targets:
          transliteration:
            column: translation
            fallback: require-explicit
            capPolicy: ApplyCap
          ipa:
            column: ipa
            fallback:
              convertFrom: transliteration
            capPolicy: NoOp
            inflections:
              PL:
                - ["$", "ɪn"]
            post:
              - ["th", "θ"]
              - ["a", "ɑ"]
          dinlih:
            column: dinlih
            fallback:
              convertFrom: transliteration
            capPolicy: NoOp
            post:
              - [" ", " \u00A0 "]
              - ['\\.', " ."]
      `),
    )
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,generator,ipa,dinlih
        bear,arth,,ɑrθ,
        dog,kanu,,,
        phrase,[*bear+*dog],,,
      `),
    )
    const targetLexicons = Result.assert(
      loadTargetLexicons(lexicon, morphology.targets!),
    )

    const orders: Array<Array<string>> = [
      ["transliteration", "ipa", "dinlih"],
      ["dinlih", "ipa", "transliteration"],
      ["ipa", "dinlih", "transliteration"],
    ]

    const glosses = [
      inflection(pointer("bear"), ["PL", "CAP"]),
      inflection(pointer("dog"), ["CAP"]),
      inflection(pointer("phrase"), ["CAP"]),
      pointer("missing"),
    ]

    for (const target of ["transliteration", "ipa", "dinlih"]) {
      const alone = Result.assert(
        MultiTargetTranslator(targetLexicons, morphology, singleTarget(target)),
      )
      for (const order of orders) {
        const multi = Result.assert(
          MultiTargetTranslator(
            targetLexicons,
            morphology,
            Result.assert(multiTarget(order)),
          ),
        )
        const idx = order.indexOf(target)
        for (const g of glosses) {
          expect(multi(g)[idx], equals, alone(g)[0])
        }
      }
    }
  },

  "supports Neo-Chakobsa three-target pipeline with nested glosses and overrides"() {
    const morphology = Result.assert(
      parseMorphology(trimMargin`
        inflections:
          PL:
            - ["$", "i"]
        targets:
          transliteration:
            column: translation
            fallback: require-explicit
            capPolicy: ApplyCap
          ipa:
            column: ipa
            fallback:
              convertFrom: transliteration
            capPolicy: NoOp
            inflections:
              PL:
                - ["$", "i"]
            post:
              - ["th", "θ"]
              - ["a", "ɑ"]
          dinlih:
            column: dinlih
            fallback:
              convertFrom: transliteration
            capPolicy: NoOp
            post:
              - [" ", " \u00A0 "]
              - ['\\.', " ."]
      `),
    )
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,generator,ipa,dinlih
        water,atha,,ˈɑθɑ,
        path,bar,,,
        waterway,[*water+*path],,,
        glyph,x,,,x_special
      `),
    )
    const targetLexicons = Result.assert(
      loadTargetLexicons(lexicon, morphology.targets!),
    )
    const evalFn = Result.assert(
      MultiTargetTranslator(
        targetLexicons,
        morphology,
        Result.assert(multiTarget(["transliteration", "ipa", "dinlih"])),
      ),
    )

    expect(evalFn(inflection(pointer("waterway"), ["PL", "CAP"])), equals, [
      {target: "transliteration", result: "Athabari"},
      {target: "ipa", result: "ˈɑθɑbɑri"},
      {target: "dinlih", result: "athabari"},
    ])
    expect(evalFn(pointer("glyph")), equals, [
      {target: "transliteration", result: "x"},
      {target: "ipa", result: "x"},
      {target: "dinlih", result: "x_special"},
    ])
  },
})

test("RFC Edge cases & safety: regexes, missing forms, HTML escaping, statelessness", {
  "returns structured Failure for invalid post: regexes without throwing"() {
    expect(
      compilePostRule("[unclosed", "x", "ipa post[0]"),
      equals,
      failure(which(matches(/ipa post\[0\]: invalid regex/))),
    )
    expect(
      parseMorphology(trimMargin`
        inflections: {}
        targets:
          ipa:
            post:
              - ["(unclosed", "x"]
      `),
      equals,
      failure(which(matches(/target "ipa" post\[0\]: invalid regex/))),
    )
  },

  "handles missing forms and invalid glosses in lexicon.csv safely"() {
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,generator,ipa,dinlih
        short,kanu
        blank,miao,,   ,
      `),
    )
    const morphology = Result.assert(
      parseMorphology(trimMargin`
        inflections: {}
        targets:
          transliteration:
            column: translation
            fallback: require-explicit
          ipa:
            column: ipa
            fallback: require-explicit
            capPolicy: NoOp
          dinlih:
            column: dinlih
            fallback:
              fallbackTo: transliteration
            capPolicy: NoOp
      `),
    )
    const targetLexicons = Result.assert(
      loadTargetLexicons(lexicon, morphology.targets!),
    )
    const evalFn = Result.assert(
      MultiTargetTranslator(
        targetLexicons,
        morphology,
        Result.assert(multiTarget(["transliteration", "ipa", "dinlih"])),
      ),
    )

    expect(evalFn(pointer("short")), equals, [
      {target: "transliteration", result: "kanu"},
      {target: "ipa", result: "(short??)"},
      {target: "dinlih", result: "kanu"},
    ])
    expect(evalFn(pointer("blank")), equals, [
      {target: "transliteration", result: "miao"},
      {target: "ipa", result: "(blank??)"},
      {target: "dinlih", result: "miao"},
    ])

    const badCellLexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,generator,ipa
        bad,kanu,,not valid gloss
      `),
    )
    expect(
      loadTargetLexicons(badCellLexicon, morphology.targets!),
      equals,
      failure(which(matches(/in column "ipa" for lexeme "bad"/))),
    )
  },

  "escapes HTML in <span class=\"au-target au-<target>\"> and <x-src> while preserving prose and NBSP"() {
    expect(
      escapeHtml(`a&b<c>d"e'f`),
      is,
      "a&amp;b&lt;c&gt;d&quot;e&#39;f",
    )

    const html = formatTargetResultsHtml(
      [
        {
          target: `x" onclick="evil()`,
          result: `<script>alert('1') & "2"</script>`,
        },
        {
          target: "dinlih",
          result: "a \u00A0 b .",
        },
      ],
      {includeSource: true, source: `foo<bar>&"baz"`},
    )
    expect(
      html,
      is,
      '<x-out><span class="au-target au-x&quot; onclick=&quot;evil()">&lt;script&gt;alert(&#39;1&#39;) &amp; &quot;2&quot;&lt;/script&gt;</span><span class="au-target au-dinlih">a \u00A0 b .</span><x-src>foo&lt;bar&gt;&amp;&quot;baz&quot;</x-src></x-out>',
    )

    const text = Result.assert(parseText("Prose <keep> __bear__ & more"))
    const formatted = formatText(
      () => [
        {target: "transliteration", result: "<arth>"},
        {target: "dinlih", result: "a \u00A0 b"},
      ],
      {mode: "html"},
    )(text)
    expect(
      formatted,
      is,
      'Prose <keep> __<span class="au-target au-transliteration">&lt;arth&gt;</span>\n<span class="au-target au-dinlih">a \u00A0 b</span>__ & more',
    )
  },

  "applies post: regexes statelessly across repeated calls and multiple spans"() {
    const rule = Result.assert(compilePostRule("a", "ɑ"))
    const stickyRule = {pattern: /k/y, replacement: "q"}
    const globalRule = {pattern: /a/g, replacement: "ɑ"}

    for (let i = 0; i < 5; i++) {
      expect(applyPostRule(rule, "kanaka"), is, "kɑnɑkɑ")
      expect(applyPostRules([stickyRule, globalRule], "kana"), is, "qɑnɑ")
    }

    const morphology: Morphology = {
      inflections: {CAP: capitalize},
      compound: makeCompound([]),
      targets: {
        dinlih: {
          name: "dinlih",
          column: "dinlih",
          fallbackPolicy: requireExplicit(),
          capPolicy: "NoOp",
          post: [stickyRule, globalRule],
        },
      },
    }
    const lexicons: TargetLexicons = {
      dinlih: {dog: literal("kana")},
    }
    const evalFn = Result.assert(
      MultiTargetTranslator(lexicons, morphology, singleTarget("dinlih")),
    )
    const text = Result.assert(parseText("__dog__ and __dog__ and __dog__"))
    const rendered = formatText(evalFn, {mode: "plain"})(text)
    expect(rendered, is, "__qɑnɑ__ and __qɑnɑ__ and __qɑnɑ__")
  },
})
