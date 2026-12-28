import {spawnSync} from "child_process"
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "fs"
import {tmpdir} from "os"
import {join, resolve} from "path"
import {equals, expect, is, test, which} from "@benchristel/taste"
import {literal} from "./gloss"
import {loadTargetColumn, loadTargetLexicons, parseLexicon} from "./lexicon"
import {failure, Result, success} from "./lib/result"
import {matches, trimMargin} from "./lib/strings"
import {parseMorphology} from "./morphology"

const AU_BIN = join(resolve(__dirname, ".."), "au")

// Reconstruction notation that the gloss grammar rejects or misreads: a
// leading `*` is a pointer, and `( ) / . ~ ? ,` are not word characters.
const STARRED = "*-ŋamʔ (?)"
const ALTERNATION = "*cin/cən"

const LEXICON = `id,translation,generator,proto\nfoot,chân,,"${ALTERNATION}"\nnasal,ngậm,,"${STARRED}"\nblank,x,,\n`

test("cell: verbatim, loading", {
  "reads a cell as a literal even when it is not a valid gloss"() {
    const lexicon = Result.assert(parseLexicon(LEXICON))
    expect(
      loadTargetColumn(lexicon, "proto", {cell: "verbatim"}),
      equals,
      success({foot: literal(ALTERNATION), nasal: literal(STARRED)}),
    )
  },

  "still skips blank cells"() {
    const lexicon = Result.assert(parseLexicon(LEXICON))
    const loaded = Result.assert(
      loadTargetColumn(lexicon, "proto", {cell: "verbatim"}),
    )
    expect("blank" in loaded, is, false)
  },

  "leaves the default behaviour alone: the same cells are gloss errors"() {
    const lexicon = Result.assert(parseLexicon(LEXICON))
    expect(
      loadTargetColumn(lexicon, "proto"),
      equals,
      failure(which(matches(/in column "proto" for lexeme "foot"/))),
    )
  },

  "applies only to the targets that ask for it"() {
    const lexicon = Result.assert(
      parseLexicon(trimMargin`
        id,translation,generator,proto,ipa
        foot,chân,,*cin/cən,ˈkanu
      `),
    )
    const morphology = Result.assert(
      parseMorphology(trimMargin`
        inflections: {}
        targets:
          proto:
            cell: verbatim
          ipa: {}
      `),
    )
    expect(
      loadTargetLexicons(lexicon, morphology.targets!),
      equals,
      success({
        proto: {foot: literal("*cin/cən")},
        ipa: {foot: literal("ˈkanu")},
      }),
    )
  },
})

test("cell: verbatim, morphology.yaml", {
  "parses cell: verbatim, and treats gloss and an absent key as the default"() {
    const morphology = Result.assert(
      parseMorphology(trimMargin`
        inflections: {}
        targets:
          a:
            cell: verbatim
          b:
            cell: gloss
          c: {}
      `),
    )
    expect(morphology.targets!.a.cell, is, "verbatim")
    expect(morphology.targets!.b.cell, is, undefined)
    expect(morphology.targets!.c.cell, is, undefined)
  },

  "rejects an unknown cell mode"() {
    expect(
      parseMorphology(trimMargin`
        inflections: {}
        targets:
          a:
            cell: raw
      `),
      equals,
      failure(
        which(
          matches(
            /target "a": invalid cell "raw": expected one of gloss, verbatim/,
          ),
        ),
      ),
    )
  },

  "rejects verbatim on the translation column, which is always a gloss"() {
    expect(
      parseMorphology(trimMargin`
        inflections: {}
        targets:
          a:
            column: translation
            cell: verbatim
      `),
      equals,
      failure(which(matches(/target "a": invalid cell "verbatim": .*translation/))),
    )
  },
})

test("cell: verbatim, command line", {
  "renders source notation unchanged and lets a descendant target rewrite it"() {
    const dir = mkdtempSync(join(tmpdir(), "audition-verbatim-"))
    try {
      writeFileSync(
        join(dir, "lexicon.csv"),
        `id,translation,generator,proto\nfoot,chân,,"${ALTERNATION}"\nnasal,ngậm,,"${STARRED}"\n`,
      )
      writeFileSync(
        join(dir, "morphology.yaml"),
        trimMargin`
          inflections: {}
          targets:
            modern:
              column: translation
            proto:
              cell: verbatim
            later:
              fallback:
                convertFrom: proto
              post:
                - ["^\\\\*", ""]
        `,
      )
      writeFileSync(join(dir, "t.md.au"), "__foot__ and __nasal__\n")
      const proc = spawnSync(
        AU_BIN,
        ["-C", dir, "--targets", "proto,later"],
        {encoding: "utf8"},
      )
      expect(proc.status, is, 0)
      const span = (target: string, text: string) =>
        `<span class="au-target au-${target}">${text}</span>`
      expect(
        readFileSync(join(dir, "t.md"), "utf8"),
        is,
        `__${span("proto", ALTERNATION)}\n${span("later", "cin/cən")}__` +
          ` and __${span("proto", STARRED)}\n${span("later", "-ŋamʔ (?)")}__\n`,
      )
    } finally {
      rmSync(dir, {recursive: true, force: true})
    }
  },
})
