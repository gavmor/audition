import {equals, expect, is, test} from "@benchristel/taste"
import {TargetResults} from "./targets"

export type PresentationMode = "plain" | "html"

export type FormatOptions = {
  mode: PresentationMode
  includeSource?: boolean
  source?: string
  separator?: string
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

export function escapeHtmlAttr(s: string): string {
  return escapeHtml(s)
}

export function wrapSource(
  output: string,
  source: string,
  options: {escape?: boolean} = {},
): string {
  const escapedSource = options.escape ? escapeHtml(source) : source
  return `<x-out>${output}<x-src>${escapedSource}</x-src></x-out>`
}

export function formatTargetResultsPlain(
  results: TargetResults,
  options: Omit<FormatOptions, "mode"> = {},
): string {
  const separator = options.separator ?? " "
  const rendered = results.map((entry) => entry.result).join(separator)
  if (options.includeSource && options.source !== undefined) {
    return wrapSource(rendered, options.source, {escape: false})
  }
  return rendered
}

export function formatTargetResultsHtml(
  results: TargetResults,
  options: Omit<FormatOptions, "mode"> = {},
): string {
  const separator = options.separator ?? ""
  const rendered = results
    .map(
      ({target, result}) =>
        `<span class="au-target au-${escapeHtmlAttr(target)}">${escapeHtml(
          result,
        )}</span>`,
    )
    .join(separator)
  if (options.includeSource && options.source !== undefined) {
    return wrapSource(rendered, options.source, {escape: true})
  }
  return rendered
}

export function formatTargetResults(
  results: TargetResults,
  options: FormatOptions,
): string {
  return options.mode === "html"
    ? formatTargetResultsHtml(results, options)
    : formatTargetResultsPlain(results, options)
}

test("escapeHtml", {
  "escapes &, <, >, double quotes, and single quotes"() {
    expect(
      escapeHtml(`<script attr="a" single='b'>&</script>`),
      is,
      "&lt;script attr=&quot;a&quot; single=&#39;b&#39;&gt;&amp;&lt;/script&gt;",
    )
  },

  "preserves Unicode and non-breaking spaces"() {
    expect(escapeHtml("bäryn \u00A0 bæɾɪn"), is, "bäryn \u00A0 bæɾɪn")
  },
})

test("formatTargetResultsPlain", {
  "renders a single target as plain text"() {
    expect(
      formatTargetResultsPlain([
        {target: "transliteration", result: "kanu"},
      ]),
      is,
      "kanu",
    )
  },

  "renders multiple targets in order"() {
    expect(
      formatTargetResultsPlain([
        {target: "transliteration", result: "kanu"},
        {target: "ipa", result: "kɑnu"},
        {target: "dinlih", result: "kanu\u00A0"},
      ]),
      is,
      "kanu kɑnu kanu\u00A0",
    )
  },

  "respects target ordering and custom separator"() {
    expect(
      formatTargetResultsPlain(
        [
          {target: "ipa", result: "kɑnu"},
          {target: "transliteration", result: "kanu"},
        ],
        {separator: " | "},
      ),
      is,
      "kɑnu | kanu",
    )
  },

  "does not HTML-escape plain text output"() {
    expect(
      formatTargetResultsPlain([
        {target: "transliteration", result: `a & b < "c"`},
      ]),
      is,
      `a & b < "c"`,
    )
  },

  "wraps output with -s <x-out>/<x-src> for single and multi-target"() {
    expect(
      formatTargetResultsPlain(
        [{target: "transliteration", result: "bäryn"}],
        {includeSource: true, source: "bear#PL"},
      ),
      is,
      "<x-out>bäryn<x-src>bear#PL</x-src></x-out>",
    )
    expect(
      formatTargetResultsPlain(
        [
          {target: "transliteration", result: "bäryn"},
          {target: "ipa", result: "bæɾɪn"},
        ],
        {includeSource: true, source: "bear#PL"},
      ),
      is,
      "<x-out>bäryn bæɾɪn<x-src>bear#PL</x-src></x-out>",
    )
  },

  "preserves unresolved forms"() {
    expect(
      formatTargetResultsPlain(
        [{target: "transliteration", result: "(dog??)"}],
        {includeSource: true, source: "dog"},
      ),
      is,
      "<x-out>(dog??)<x-src>dog</x-src></x-out>",
    )
  },

  "handles empty target results"() {
    expect(formatTargetResultsPlain([]), is, "")
    expect(
      formatTargetResultsPlain([], {includeSource: true, source: "x"}),
      is,
      "<x-out><x-src>x</x-src></x-out>",
    )
  },
})

test("formatTargetResultsHtml", {
  "wraps each target in <span class=\"au-target au-<target>\">"() {
    expect(
      formatTargetResultsHtml([
        {target: "transliteration", result: "kanu"},
      ]),
      is,
      '<span class="au-target au-transliteration">kanu</span>',
    )
  },

  "renders multiple targets in order"() {
    expect(
      formatTargetResultsHtml([
        {target: "ipa", result: "kɑnu"},
        {target: "transliteration", result: "kanu"},
      ]),
      is,
      '<span class="au-target au-ipa">kɑnu</span><span class="au-target au-transliteration">kanu</span>',
    )
  },

  "escapes HTML special characters in content and target attribute"() {
    expect(
      formatTargetResultsHtml([
        {
          target: `x" onclick="alert(1)<tag>&'`,
          result: `<img src=x onerror="alert(1)"> & 'test'`,
        },
      ]),
      is,
      '<span class="au-target au-x&quot; onclick=&quot;alert(1)&lt;tag&gt;&amp;&#39;">&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;test&#39;</span>',
    )
  },

  "wraps HTML spans with -s <x-out>/<x-src> and escapes source"() {
    expect(
      formatTargetResultsHtml(
        [
          {target: "transliteration", result: "bäryn"},
          {target: "ipa", result: "bæɾɪn"},
        ],
        {includeSource: true, source: "bear#PL"},
      ),
      is,
      '<x-out><span class="au-target au-transliteration">bäryn</span><span class="au-target au-ipa">bæɾɪn</span><x-src>bear#PL</x-src></x-out>',
    )
    expect(
      formatTargetResultsHtml(
        [{target: "transliteration", result: "x"}],
        {includeSource: true, source: "a<b&c"},
      ),
      is,
      '<x-out><span class="au-target au-transliteration">x</span><x-src>a&lt;b&amp;c</x-src></x-out>',
    )
  },

  "preserves unresolved forms and whitespace in HTML"() {
    expect(
      formatTargetResultsHtml([
        {target: "transliteration", result: "(arth#PL??)"},
        {target: "dinlih", result: "a \u00A0 b"},
      ]),
      is,
      '<span class="au-target au-transliteration">(arth#PL??)</span><span class="au-target au-dinlih">a \u00A0 b</span>',
    )
  },
})

test("formatTargetResults", {
  "dispatches to plain or html mode"() {
    const results: TargetResults = [
      {target: "transliteration", result: "a & b"},
    ]
    expect(formatTargetResults(results, {mode: "plain"}), is, "a & b")
    expect(
      formatTargetResults(results, {mode: "html"}),
      is,
      '<span class="au-target au-transliteration">a &amp; b</span>',
    )
  },
})
