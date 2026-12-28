import {
  curry,
  equals,
  expect,
  test,
  which,
  debug,
} from "@benchristel/taste"
import {Gloss, parseGlossRaw, serializeGloss} from "./gloss"
import {Diagnostic, formatDiagnostics} from "./lib/diagnostic"
import {_} from "./lib/functions"
import {failure, Result, success} from "./lib/result"
import {matches} from "./lib/strings"
import {
  invalid,
  sequence,
  toResult,
  valid,
  Validated,
} from "./lib/validated"
import {
  escapeHtml,
  escapeHtmlAttr,
  formatTargetResults,
  PresentationMode,
  wrapSource,
} from "./presentation"
import {TargetResults} from "./targets"
import {TranslateFn} from "./translator"

export type Text = Array<Segment>
export type Segment =
  | {translatable: false; string: string}
  | {translatable: true; gloss: Gloss; target?: string}

const dummyTranslate = () => ""

test("parse and toString", {
  "round-trip the empty string"() {
    const result = _(
      "",
      parseText,
      Result.map(toString(dummyTranslate)),
    )
    expect(result, equals, success(""))
  },

  "round-trip a string with no translatable segments"() {
    const result = _(
      "English text",
      parseText,
      Result.map(toString(dummyTranslate)),
    )
    expect(result, equals, success("English text"))
  },

  "round-trip a string with only a translatable segment"() {
    const result = _(
      "__bear#PL__",
      parseText,
      Result.map(toString(() => "bäryn")),
    )
    expect(result, equals, success("__bäryn__"))
  },

  "round-trips a string with several segments"() {
    const result = _(
      "the word for bears is __bear#PL__ and also __bear#PL__!",
      parseText,
      Result.map(toString(() => "bäryn")),
    )
    expect(
      result,
      equals,
      success("the word for bears is __bäryn__ and also __bäryn__!"),
    )
  },

  "translates a gloss with spaces and punctuation"() {
    const result = _(
      "__foo, bar, & baz.__",
      parseText,
      Result.map(toString(() => "translated")),
    )
    expect(
      result,
      equals,
      success("__translated, translated, & translated.__"),
    )
  },

  "fails if a gloss can't be parsed"() {
    const result = _(
      "the word for bears is __[[__!",
      parseText,
      Result.map(toString(() => "")),
    )
    expect(
      result,
      equals,
      failure(which(matches(/1:27: failed to parse gloss "\[\["/))),
    )
  },

  "accumulates multiple gloss parse errors across a .md.au document in one pass"() {
    const doc = [
      "First __[bad1__ and __ok__.",
      "Second line has __]bad2__ and __[bad3__!",
    ].join("\n")
    const result = parseTextValidated(doc, {file: "story.md.au"})
    expect(result.type, equals, "invalid")
    if (result.type === "invalid") {
      expect(result.errors.length, equals, 3)
      expect(
        result.errors.map((e) => e.type),
        equals,
        [
          "document_gloss_parse_error",
          "document_gloss_parse_error",
          "document_gloss_parse_error",
        ],
      )
      expect(
        formatDiagnostics(result.errors),
        which(
          matches(
            /story\.md\.au:1:14: failed to parse gloss "\[bad1"[\s\S]*story\.md\.au:2:19: failed to parse gloss "\]bad2"[\s\S]*story\.md\.au:2:38: failed to parse gloss "\[bad3"/,
          ),
        ),
      )
    }
  },

  "outputs the source glosses if requested"() {
    const result = _(
      "__foo!__",
      parseText,
      Result.map(toString(() => "translated", {includeSource: true})),
    )
    expect(
      result,
      equals,
      success("__<x-out>translated<x-src>foo</x-src></x-out>!__"),
    )
  },

  "treats hyphens as punctuation"() {
    // I'd like to also treat em and en dashes as punctuation, but Bun has
    // a bug that makes it impossible to match them with a regex.
    const result = _(
      "__a-b__",
      parseText,
      Result.map(toString(() => "tr")),
    )
    expect(result, equals, success("__tr-tr__"))
  },

  "treats curly quotes, guillemets, dashes, and ellipsis as punctuation"() {
    const result = _(
      "__“a b” ‘c’ «d» e–f g—h i…__",
      parseText,
      Result.map(toString(() => "tr")),
    )
    expect(result, equals, success("__“tr tr” ‘tr’ «tr» tr–tr tr—tr tr…__"))
  },
})

test("formatText", {
  "renders single-target plain text identically to toString"() {
    const result = _(
      "the word for bears is __bear#PL__!",
      parseText,
      Result.map(
        formatText(
          () => [{target: "transliteration", result: "bäryn"}],
          {mode: "plain"},
        ),
      ),
    )
    expect(result, equals, success("the word for bears is __bäryn__!"))
  },

  "renders single-target plain text with -s <x-out>/<x-src>"() {
    const result = _(
      "__bear#PL!__",
      parseText,
      Result.map(
        formatText(
          () => [{target: "transliteration", result: "bäryn"}],
          {mode: "plain", includeSource: true},
        ),
      ),
    )
    expect(
      result,
      equals,
      success("__<x-out>bäryn<x-src>bear#PL</x-src></x-out>!__"),
    )
  },

  "renders multi-target HTML spans in target order"() {
    const result = _(
      "__bear#PL__",
      parseText,
      Result.map(
        formatText(
          () => [
            {target: "transliteration", result: "bäryn"},
            {target: "ipa", result: "bæɾɪn"},
          ],
          {mode: "html"},
        ),
      ),
    )
    expect(
      result,
      equals,
      success(
        '__<span class="au-target au-transliteration">bäryn</span>\n<span class="au-target au-ipa">bæɾɪn</span>__',
      ),
    )
  },

  "renders multi-word multi-target HTML blocks grouped by target"() {
    const evalWord = (gloss: Gloss) => {
      const word = serializeGloss("implicit-pointers", gloss)
      return [
        {target: "transliteration", result: word.toUpperCase()},
        {target: "ipa", result: `/${word}/`},
      ]
    }
    const result = _(
      "__a b.__",
      parseText,
      Result.map(formatText(evalWord, {mode: "html"})),
    )
    expect(
      result,
      equals,
      success(
        '__<span class="au-target au-transliteration">A B.</span>\n<span class="au-target au-ipa">/a/ /b/.</span>__',
      ),
    )
  },

  "supports @target prefix to select a single target inline"() {
    const evalWord = (gloss: Gloss) => {
      const word = serializeGloss("implicit-pointers", gloss)
      return [
        {target: "transliteration", result: word.toUpperCase()},
        {target: "ipa", result: `/${word}/`},
      ]
    }
    const result = _(
      "Say __@ipa a b__ inline.",
      parseText,
      Result.map(formatText(evalWord, {mode: "html"})),
    )
    expect(
      result,
      equals,
      success(
        'Say __<span class="au-target-inline au-ipa">/a/</span> <span class="au-target-inline au-ipa">/b/</span>__ inline.',
      ),
    )
  },

  "renders multi-target HTML spans with -s <x-out>/<x-src>"() {
    const result = _(
      "__bear#PL!__",
      parseText,
      Result.map(
        formatText(
          () => [
            {target: "transliteration", result: "bäryn"},
            {target: "ipa", result: "bæɾɪn"},
          ],
          {mode: "html", includeSource: true},
        ),
      ),
    )
    expect(
      result,
      equals,
      success(
        '__<x-out><span class="au-target au-transliteration">bäryn</span>\n<span class="au-target au-ipa">bæɾɪn</span><x-src>bear#PL</x-src></x-out>!__',
      ),
    )
  },

  "escapes HTML in rendered content and target attributes without escaping prose"() {
    const result = _(
      "<em>Prose</em> __foo__",
      parseText,
      Result.map(
        formatText(
          () => [
            {
              target: 't"bad',
              result: "<script>alert('xss')</script> & more",
            },
          ],
          {mode: "html"},
        ),
      ),
    )
    expect(
      result,
      equals,
      success(
        '<em>Prose</em> __<span class="au-target au-t&quot;bad">&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt; &amp; more</span>__',
      ),
    )
  },

  "preserves unresolved forms across plain, HTML, and -s modes"() {
    const evalUnresolved = () => [
      {target: "transliteration", result: "(unknown??)"},
    ]
    expect(
      _(
        "__unknown__",
        parseText,
        Result.map(formatText(evalUnresolved, {mode: "plain"})),
      ),
      equals,
      success("__(unknown??)__"),
    )
    expect(
      _(
        "__unknown__",
        parseText,
        Result.map(
          formatText(evalUnresolved, {mode: "plain", includeSource: true}),
        ),
      ),
      equals,
      success("__<x-out>(unknown??)<x-src>unknown</x-src></x-out>__"),
    )
    expect(
      _(
        "__unknown__",
        parseText,
        Result.map(
          formatText(evalUnresolved, {mode: "html", includeSource: true}),
        ),
      ),
      equals,
      success(
        '__<x-out><span class="au-target au-transliteration">(unknown??)</span><x-src>unknown</x-src></x-out>__',
      ),
    )
  },

  "preserves whitespace edge cases"() {
    const evalWord = () => [{target: "transliteration", result: "x"}]
    expect(
      _(
        "  \t\n__a   b\n\tc__\r\n  ____  ",
        parseText,
        Result.map(formatText(evalWord, {mode: "plain"})),
      ),
      equals,
      success("  \t\n__x   x\n\tx__\r\n  ____  "),
    )
    expect(
      _(
        "  \t\n__a   b__\r\n",
        parseText,
        Result.map(formatText(evalWord, {mode: "html"})),
      ),
      equals,
      success(
        '  \t\n__<span class="au-target au-transliteration">x</span>   <span class="au-target au-transliteration">x</span>__\r\n',
      ),
    )
  },
})

export function parseText(raw: string): Result<Text, string> {
  return _(
    parseTextValidated(raw),
    toResult,
    Result.mapFailure(formatDiagnostics),
  )
}

export function parseTextValidated(
  raw: string,
  options: {file?: string} = {},
): Validated<Diagnostic, Text> {
  const file = options.file
  const parts = raw.split(/(__)/)
  const segmentValidations: Array<Validated<Diagnostic, Segment>> = []
  let offset = 0

  for (let i = 0; i < parts.length; i++) {
    const rawSegment = parts[i]
    if (i % 4 === 2) {
      const targetMatch = rawSegment.match(/^@([a-zA-Z0-9_-]+)[ \t]+([\s\S]*)$/)
      const targetOverride = targetMatch?.[1]
      const glossBody = targetMatch ? targetMatch[2] : rawSegment
      const bodyOffset = offset + (rawSegment.length - glossBody.length)
      segmentValidations.push(
        ...parseGlossesValidated(raw, glossBody, bodyOffset, file, targetOverride),
      )
    } else {
      segmentValidations.push(
        valid({translatable: false, string: rawSegment}),
      )
    }
    offset += rawSegment.length
  }

  return sequence(segmentValidations)
}

export type ToStringOptions = {includeSource: boolean}

export type FormatTextOptions = {
  mode: PresentationMode
  includeSource?: boolean
  separator?: string
  /**
   * In html mode: the targets rendered for ordinary `__gloss__` spans. The
   * evaluator may also supply other targets, which are then only reachable
   * through an `__@target gloss__` span. Defaults to every evaluated target.
   */
  blockTargets?: Array<string>
}

export const toString =
  (
    translate: TranslateFn,
    options: ToStringOptions = {includeSource: false},
  ) =>
  (text: Text): string =>
    formatText(
      (gloss) => [{target: "transliteration", result: translate(gloss)}],
      {mode: "plain", includeSource: options.includeSource},
    )(text)

export const formatText =
  (
    evaluate: (gloss: Gloss) => TargetResults,
    options: FormatTextOptions = {mode: "plain", includeSource: false},
  ) =>
  (text: Text): string => {
    if (options.mode !== "html") {
      return text
        .map((segment) =>
          segment.translatable
            ? formatTargetResults(evaluate(segment.gloss), {
                mode: options.mode,
                includeSource: options.includeSource,
                source: serializeGloss("implicit-pointers", segment.gloss),
                separator: options.separator,
              })
            : segment.string,
        )
        .join("")
    }

    const blockTargets = options.blockTargets
    const forBlock = (results: TargetResults): TargetResults =>
      blockTargets === undefined
        ? results
        : results.filter((r) => blockTargets.includes(r.target))

    const out: Array<string> = []
    let i = 0
    while (i < text.length) {
      const seg = text[i]
      if (!seg.translatable && seg.string === "__") {
        let end = i + 1
        while (end < text.length) {
          const endSeg = text[end]
          if (!endSeg.translatable && endSeg.string === "__") break
          end++
        }
        if (end < text.length) {
          const inner = text.slice(i + 1, end)
          const evaluatedInner = inner.map((s) =>
            s.translatable
              ? {
                  translatable: true as const,
                  source: serializeGloss("implicit-pointers", s.gloss),
                  results:
                    s.target !== undefined
                      ? evaluate(s.gloss)
                      : forBlock(evaluate(s.gloss)),
                }
              : {translatable: false as const, string: s.string},
          )
          const translatableCount = evaluatedInner.filter(
            (x) => x.translatable,
          ).length
          const hasTargetOverride = inner.some(
            (s) => s.translatable && s.target !== undefined,
          )
          const firstMulti = evaluatedInner.find(
            (x) => x.translatable && x.results.length > 1,
          )
          if (
            !hasTargetOverride &&
            translatableCount > 1 &&
            firstMulti &&
            firstMulti.translatable
          ) {
            const targetNames = firstMulti.results.map((r) => r.target)
            const targetSeparator = options.separator ?? "\n"
            const renderedBlock = targetNames
              .map((targetName, tIdx) => {
                const body = evaluatedInner
                  .map((item) => {
                    if (!item.translatable) {
                      return escapeHtml(item.string)
                    }
                    const entry =
                      item.results.find((r) => r.target === targetName) ??
                      item.results[tIdx]
                    const val = escapeHtml(entry?.result ?? "")
                    return options.includeSource
                      ? wrapSource(val, item.source, {escape: true})
                      : val
                  })
                  .join("")
                const cls = escapeHtmlAttr(targetName)
                return `<span class="au-target au-${cls}">${body}</span>`
              })
              .join(targetSeparator)
            out.push("__", renderedBlock, "__")
            i = end + 1
            continue
          }
        }
      }
      if (seg.translatable && seg.target !== undefined) {
        const allResults = evaluate(seg.gloss)
        const matched = allResults.find((r) => r.target === seg.target)
        const val = escapeHtml(matched?.result ?? `(${seg.target}??)`)
        const wrapped = options.includeSource
          ? wrapSource(val, serializeGloss("implicit-pointers", seg.gloss), {
              escape: true,
            })
          : val
        const cls = escapeHtmlAttr(seg.target)
        out.push(`<span class="au-target-inline au-${cls}">${wrapped}</span>`)
        i++
        continue
      }
      out.push(
        seg.translatable
          ? formatTargetResults(
              seg.target !== undefined
                ? evaluate(seg.gloss).filter((r) => r.target === seg.target)
                : forBlock(evaluate(seg.gloss)),
              {
                mode: options.mode,
                includeSource: options.includeSource,
                source: serializeGloss("implicit-pointers", seg.gloss),
                separator: options.separator ?? "\n",
              },
            )
          : seg.string,
      )
      i++
    }
    return out.join("")
  }

// Runs of these characters separate glosses and are passed through untouched.
// Besides ASCII punctuation, this includes typographic punctuation that
// languages with curly quotes (e.g. Vietnamese prose) put directly against
// words: single/double curly quotes, guillemets, en/em dashes, and ellipsis.
// The characters are written as \u escapes; literal en/em dashes were not
// matched reliably by Bun's regex engine.
const GLOSS_SEPARATORS =
  /([~`!@\$%&\(\)\-\=\{\}\\\|;:'",<\.>/\? \t\n\r\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u201F\u00AB\u00BB\u2039\u203A\u2013\u2014\u2026]+)/

function parseGlossesValidated(
  fullText: string,
  rawSegment: string,
  baseOffset: number,
  file?: string,
  target?: string,
): Array<Validated<Diagnostic, Segment>> {
  const tokens = rawSegment.split(GLOSS_SEPARATORS)
  const results: Array<Validated<Diagnostic, Segment>> = []
  let offset = baseOffset

  for (let i = 0; i < tokens.length; i++) {
    const s = tokens[i]
    if (i % 2 === 0 && s.length) {
      const parsed = parseGlossRaw("implicit-pointers", s)
      if (parsed.type === "success") {
        results.push(
          valid({
            translatable: true,
            gloss: parsed.value,
            ...(target !== undefined ? {target} : {}),
          }),
        )
      } else {
        const loc = lineAndColumnAt(fullText, offset)
        const relLine = parsed.detail.line ?? 1
        const line = loc.line + (relLine - 1)
        const column =
          relLine === 1
            ? loc.column + ((parsed.detail.column ?? 1) - 1)
            : parsed.detail.column ?? 1
        results.push(
          invalid({
            type: "document_gloss_parse_error",
            input: s,
            reason: parsed.detail.reason,
            ...(file !== undefined ? {file} : {}),
            line,
            column,
          }),
        )
      }
    } else {
      results.push(valid({translatable: false, string: s}))
    }
    offset += s.length
  }

  return results
}

function lineAndColumnAt(
  text: string,
  offset: number,
): {line: number; column: number} {
  let line = 1
  let lastNewline = -1
  for (let i = 0; i < offset; i++) {
    if (text[i] === "\n") {
      line++
      lastNewline = i
    }
  }
  return {line, column: offset - lastNewline}
}
