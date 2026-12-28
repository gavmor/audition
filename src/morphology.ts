import {curry, equals, expect, test, which} from "@benchristel/taste"
import {Diagnostic, formatDiagnostics} from "./lib/diagnostic"
import {Mold} from "./lib/mold"
import {viewCastFailure} from "./lib/mold-view"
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
import {parseYamlValidated} from "./lib/yaml"
import {_} from "./lib/functions"
import {M} from "./lib/maybe"
import {
  CapPolicy,
  CELL_MODES,
  CellMode,
  compilePostRuleValidated,
  compileRegexValidated,
  CompoundFn,
  convertFrom,
  FallbackPolicy,
  fallbackTo,
  Inflector,
  NORMALIZATION_FORMS,
  NormalizationForm,
  PostRule,
  requireExplicit,
  TargetConfig,
} from "./targets"

export type {Inflector} from "./targets"

export type Morphology = {
  inflections: {
    [id: string]: Inflector
  }
  compound: CompoundFn
  targets?: {
    [name: string]: TargetConfig
  }
  targetOrder?: Array<string>
}

type FallbackYaml =
  | string
  | {convertFrom: string}
  | {fallbackTo: string}

type PostRuleYaml = [string, string] | string

type TargetYaml = {
  column: M<string>
  fallback: M<FallbackYaml>
  capPolicy: M<string>
  normalize: M<string>
  cell: M<string>
  inflections: M<{[id: string]: Array<[string, string]>}>
  compound: M<Array<[string, string, string, string]>>
  post: M<Array<PostRuleYaml>>
}

type MorphologyYaml = {
  inflections: {
    [id: string]: Array<[string, string]>
  }
  compound: M<Array<[string, string, string, string]>>
  rules: M<{[name: string]: Array<PostRuleYaml>}>
  targets: M<{[name: string]: TargetYaml}>
}

const fallbackMold: Mold<FallbackYaml> = Mold.either(
  Mold.string,
  Mold.struct({convertFrom: Mold.string}),
  Mold.struct({fallbackTo: Mold.string}),
)

const postRuleMold: Mold<PostRuleYaml> = Mold.either(
  Mold.tuple(Mold.string, Mold.string),
  Mold.string,
)

const targetMold: Mold<TargetYaml> = Mold.struct({
  column: Mold.optional(Mold.string),
  fallback: Mold.optional(fallbackMold),
  capPolicy: Mold.optional(Mold.string),
  normalize: Mold.optional(Mold.string),
  cell: Mold.optional(Mold.string),
  inflections: Mold.optional(
    Mold.map(Mold.array(Mold.tuple(Mold.string, Mold.string))),
  ),
  compound: Mold.optional(
    Mold.array(
      Mold.tuple(Mold.string, Mold.string, Mold.string, Mold.string),
    ),
  ),
  post: Mold.optional(Mold.array(postRuleMold)),
})

const mold: Mold<MorphologyYaml> = Mold.struct({
  inflections: Mold.map(
    Mold.array(Mold.tuple(Mold.string, Mold.string)),
  ),
  compound: Mold.optional(
    Mold.array(
      Mold.tuple(Mold.string, Mold.string, Mold.string, Mold.string),
    ),
  ),
  rules: Mold.optional(Mold.map(Mold.array(postRuleMold))),
  targets: Mold.optional(Mold.map(targetMold)),
})

;() => replace as (pattern: RegExp, replacement: string) => Inflector
;() => firstThatApplies as (inflectors: Array<Inflector>) => Inflector

export const replace = curry(
  (pattern: RegExp, replacement: string, s: string) => {
    return [
      s.replace(pattern, replacement),
      pattern.test(s) ? "applied" : "does-not-match",
    ] as [string, "applied" | "does-not-match"]
  },
  "replace",
)

test("firstThatApplies", {
  "does nothing given no inflectors"() {
    const inflect = firstThatApplies([])
    expect(inflect("foo"), equals, ["foo", "does-not-match"])
  },

  "applies a matching inflection"() {
    const inflect = firstThatApplies([replace(/o/g, "e")])
    expect(inflect("foo"), equals, ["fee", "applied"])
  },

  "does not apply a non-matching inflection"() {
    const inflect = firstThatApplies([replace(/o/g, "e")])
    expect(inflect("blah"), equals, ["blah", "does-not-match"])
  },

  "applies the first non-matching inflection"() {
    const inflect = firstThatApplies([
      replace(/x/g, "z"),
      replace(/f/g, "h"),
    ])
    expect(inflect("foo"), equals, ["hoo", "applied"])
  },

  "does not apply inflections after the first match"() {
    const inflect = firstThatApplies([
      replace(/o/g, "e"),
      replace(/f/g, "h"),
    ])
    expect(inflect("foo"), equals, ["fee", "applied"])
  },
})

export const firstThatApplies = curry(
  (
    inflectors: Array<Inflector>,
    s: string,
  ): [string, "applied" | "does-not-match"] => {
    for (let inflector of inflectors) {
      const result = inflector(s)
      if (result[1] === "applied") {
        return result
      }
    }
    return [s, "does-not-match"]
  },
  "firstThatApplies",
)

export function capitalize(
  s: string,
): [string, "applied" | "does-not-match"] {
  return [s[0].toUpperCase() + s.slice(1), "applied"]
}

test("parseMorphology", {
  "fails given malformed YAML"() {
    const result = parseMorphology("}")
    expect(result, equals, failure(which(matches(/YAML.*"}"/))))
  },

  "succeeds given YAML config with an empty inflections map"() {
    const result = parseMorphology("inflections: {}")
    expect(
      result,
      equals,
      success({
        inflections: {CAP: capitalize},
        compound: compound([]),
      }),
    )
  },

  "fails given YAML config where inflections is the wrong type"() {
    const result = parseMorphology("inflections: foobar")
    expect(
      result,
      equals,
      failure(
        `morphology schema error: expected $.inflections to be an object, but got "foobar"`,
      ),
    )
  },

  "hydrates inflection rules"() {
    const result = parseMorphology(trimMargin`
      inflections:
        PL:
          - ["[aeo]$", "i"]
    `)
    expect(
      result,
      equals,
      success({
        inflections: {
          CAP: capitalize,
          PL: firstThatApplies([replace(/[aeo]$/, "i")]),
        },
        compound: compound([]),
      }),
    )
  },

  "hydrates compounding rules"() {
    const result = parseMorphology(trimMargin`
      inflections: {}
      compound:
        - ["([aeiou])$", "^t", "$1", "d"]
        - ["([aeiou])$", "^p", "$1", "b"]
    `)
    expect(
      result,
      equals,
      success({
        compound: compound([
          [/([aeiou])$/, /^t/, "$1", "d"],
          [/([aeiou])$/, /^p/, "$1", "b"],
        ]),
        inflections: {
          CAP: capitalize,
        },
      }),
    )
  },

  "parses targets configuration with fallback policies, capPolicy, and post rules"() {
    const result = parseMorphology(trimMargin`
      inflections: {}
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
          post:
            - ["th", "θ"]
        dinlih:
          fallback:
            fallbackTo: transliteration
          capPolicy: NoOp
          post:
            - [" ", " \u00A0 "]
    `)
    expect(result.type, equals, "success")
    if (result.type === "success") {
      expect(
        result.value.targetOrder,
        equals,
        ["transliteration", "ipa", "dinlih"],
      )
      expect(result.value.targets?.transliteration, equals, {
        name: "transliteration",
        column: "translation",
        fallbackPolicy: requireExplicit(),
        capPolicy: "ApplyCap",
        post: [],
      })
      expect(result.value.targets?.ipa, equals, {
        name: "ipa",
        column: "ipa",
        fallbackPolicy: convertFrom("transliteration"),
        capPolicy: "NoOp",
        post: [{pattern: /th/, replacement: "θ"}],
      })
      expect(result.value.targets?.dinlih, equals, {
        name: "dinlih",
        column: "dinlih",
        fallbackPolicy: fallbackTo("transliteration"),
        capPolicy: "NoOp",
        post: [{pattern: / /, replacement: " \u00A0 "}],
      })
    }
  },

  "parses target-specific inflections and compound overrides"() {
    const result = parseMorphology(trimMargin`
      inflections: {}
      targets:
        ipa:
          inflections:
            PL:
              - ["$", "i"]
          compound:
            - ["$", "^", "", ""]
    `)
    expect(result.type, equals, "success")
    if (result.type === "success") {
      const ipa = result.value.targets?.ipa
      expect(ipa?.inflections?.PL("kanu"), equals, ["kanui", "applied"])
      expect(ipa?.compound?.("a", "b"), equals, "ab")
    }
  },

  "fails with Result error on invalid post: regex"() {
    const result = parseMorphology(trimMargin`
      inflections: {}
      targets:
        ipa:
          post:
            - ["[unclosed", "x"]
    `)
    expect(
      result,
      equals,
      failure(which(matches(/target "ipa" post\[0\]: invalid regex/))),
    )
  },

  "fails with Result error on invalid inflection regex"() {
    const result = parseMorphology(trimMargin`
      inflections:
        PL:
          - ["(unclosed", "x"]
    `)
    expect(
      result,
      equals,
      failure(which(matches(/inflections\.PL\[0\]: invalid regex/))),
    )
  },

  "splices named rule groups into target post rules, in order"() {
    const result = Result.assert(
      parseMorphology(trimMargin`
        inflections: {}
        rules:
          core:
            - ["tl", "tr"]
          stage2:
            - "@core"
            - ["ml", "l"]
        targets:
          north:
            post:
              - ["x", "y"]
              - "@stage2"
              - ["bl", "gi"]
          south:
            post:
              - "@core"
      `),
    )
    const patterns = (t: string) =>
      result.targets![t].post.map((r) => [r.pattern.source, r.replacement])
    expect(patterns("north"), equals, [
      ["x", "y"],
      ["tl", "tr"],
      ["ml", "l"],
      ["bl", "gi"],
    ])
    expect(patterns("south"), equals, [["tl", "tr"]])
  },

  "fails on unknown, malformed, and cyclic rule references"() {
    const result = parseMorphologyValidated(
      trimMargin`
        inflections: {}
        rules:
          a:
            - "@b"
          b:
            - "@a"
          c:
            - "@nope"
            - "plain string"
        targets:
          t:
            post:
              - "@missing"
      `,
      {file: "morphology.yaml"},
    )
    expect(result.type, equals, "invalid")
    if (result.type === "invalid") {
      const text = formatDiagnostics(result.errors)
      expect(text, which(matches(/rules\.b\[0\]: invalid rule reference "a": cyclic include: a -> b -> a/)))
      expect(text, which(matches(/rules\.c\[0\]: invalid rule reference "nope": no such rule group/)))
      expect(text, which(matches(/rules\.c\[1\]: invalid rule reference "plain string"/)))
      expect(text, which(matches(/target "t" post\[0\]: invalid rule reference "missing": no such rule group/)))
    }
  },

  "reports a bad regex inside a rule group once, not once per use"() {
    const result = parseMorphologyValidated(
      trimMargin`
        inflections: {}
        rules:
          g:
            - ["[bad", "x"]
        targets:
          one:
            post: ["@g"]
          two:
            post: ["@g"]
      `,
    )
    expect(result.type, equals, "invalid")
    if (result.type === "invalid") {
      expect(result.errors.length, equals, 1)
      expect(formatDiagnostics(result.errors), which(matches(/rules\.g\[0\]: invalid regex "\[bad"/)))
    }
  },

  "parses a target's normalize form and rejects unknown ones"() {
    const ok = Result.assert(
      parseMorphology(trimMargin`
        inflections: {}
        targets:
          ipa:
            normalize: NFD
          plain: {}
      `),
    )
    expect(ok.targets!.ipa.normalize, equals, "NFD")
    expect(ok.targets!.plain.normalize, equals, undefined)

    expect(
      parseMorphology(trimMargin`
        inflections: {}
        targets:
          ipa:
            normalize: NFX
      `),
      equals,
      failure(which(matches(/target "ipa": invalid normalize "NFX": expected one of NFC, NFD, NFKC, NFKD/))),
    )
  },

  "fails on invalid capPolicy"() {
    const result = parseMorphology(trimMargin`
      inflections: {}
      targets:
        ipa:
          capPolicy: Lowercase
    `)
    expect(
      result,
      equals,
      failure(which(matches(/target "ipa": invalid capPolicy/))),
    )
  },

  "fails on unknown fallback policy"() {
    const result = parseMorphology(trimMargin`
      inflections: {}
      targets:
        ipa:
          fallback: silent
    `)
    expect(
      result,
      equals,
      failure(which(matches(/target "ipa": invalid fallback "silent"/))),
    )
  },

  "fails on self-referential convertFrom"() {
    const result = parseMorphology(trimMargin`
      inflections: {}
      targets:
        ipa:
          fallback:
            convertFrom: ipa
    `)
    expect(
      result,
      equals,
      failure(which(matches(/target "ipa": invalid fallback "ipa": invalid convertFrom/))),
    )
  },

  "accumulates multiple independent errors across inflections, compound, and targets in one pass"() {
    const result = parseMorphologyValidated(
      trimMargin`
        inflections:
          PL:
            - ["(bad1", "x"]
            - ["[bad2", "y"]
        compound:
          - ["(bad3", "[bad4", "a", "b"]
        targets:
          ipa:
            capPolicy: BadCap
            fallback: silent
            post:
              - ["[bad5", "z"]
          dinlih:
            column: ""
      `,
      {file: "morphology.yaml"},
    )
    expect(result.type, equals, "invalid")
    if (result.type === "invalid") {
      expect(result.errors.length, equals, 8)
      expect(
        result.errors.map((e) => e.type),
        equals,
        [
          "invalid_regex",
          "invalid_regex",
          "invalid_regex",
          "invalid_regex",
          "invalid_target_policy",
          "invalid_target_policy",
          "invalid_regex",
          "invalid_target_policy",
        ],
      )
      expect(
        formatDiagnostics(result.errors),
        which(
          matches(
            /morphology\.yaml: inflections\.PL\[0\]: invalid regex "\(bad1"[\s\S]*morphology\.yaml: inflections\.PL\[1\]: invalid regex "\[bad2"[\s\S]*morphology\.yaml: compound\[0\]\[0\]: invalid regex "\(bad3"[\s\S]*morphology\.yaml: compound\[0\]\[1\]: invalid regex "\[bad4"[\s\S]*morphology\.yaml: target "ipa": invalid fallback "silent": unknown fallback policy[\s\S]*morphology\.yaml: target "ipa": invalid capPolicy "BadCap": expected "ApplyCap" or "NoOp"[\s\S]*morphology\.yaml: target "ipa" post\[0\]: invalid regex "\[bad5"[\s\S]*morphology\.yaml: target "dinlih": invalid column "": column cannot be empty/,
          ),
        ),
      )
    }
  },
})

export function parseMorphology(
  yaml: string,
): Result<Morphology, string> {
  return _(
    parseMorphologyValidated(yaml),
    toResult,
    Result.mapFailure(formatDiagnostics),
  )
}

export function parseMorphologyValidated(
  yaml: string,
  options: {file?: string} = {},
): Validated<Diagnostic, Morphology> {
  const file = options.file
  const parsed = parseYamlValidated(yaml, file)
  if (parsed.type === "invalid") {
    return parsed
  }
  const cast = castAsMorphologyValidated(parsed.value, file)
  if (cast.type === "invalid") {
    return cast
  }
  return enliven(cast.value)

  function enliven(
    husk: MorphologyYaml,
  ): Validated<Diagnostic, Morphology> {
    const inflectionsV = enlivenInflections(husk.inflections, "inflections")
    const compoundV = enlivenCompound(husk.compound ?? [], "compound")
    const groupsV = enlivenRuleGroups(husk.rules ?? {})
    // If the groups are invalid their errors are reported once, by groupsV;
    // targets then see no group contents rather than duplicating the errors.
    const groups = groupsV.type === "valid" ? groupsV.value : {}
    const targetsV =
      husk.targets == null
        ? valid(undefined)
        : enlivenTargets(husk.targets, groups, new Set(Object.keys(husk.rules ?? {})))

    return map3(
      inflectionsV,
      compoundV,
      map2(groupsV, targetsV, (_groups, targets) => targets),
      (inflections, comp, targets): Morphology => {
        const base: Morphology = {
          inflections: {
            CAP: capitalize,
            ...inflections,
          },
          compound: comp,
        }
        if (targets == null) {
          return base
        }
        return {
          ...base,
          targets,
          targetOrder: Object.keys(husk.targets!),
        }
      },
    )
  }

  function enlivenInflections(
    raw: {[id: string]: Array<[string, string]>},
    contextPrefix: string,
  ): Validated<Diagnostic, {[id: string]: Inflector}> {
    const entries = traverse(
      Object.entries(raw),
      ([id, rules]): Validated<Diagnostic, [string, Inflector]> =>
        _(
          traverse(rules, ([pattern, replacement], i) =>
            _(
              compileRegexValidated(pattern, {
                context: `${contextPrefix}.${id}[${i}]`,
                ...(file !== undefined ? {file} : {}),
              }),
              mapValidated((re) => replace(re, replacement)),
            ),
          ),
          mapValidated(
            (inflectors): [string, Inflector] => [
              id,
              firstThatApplies(inflectors),
            ],
          ),
        ),
    )
    return _(entries, mapValidated(fromEntries))
  }

  function enlivenCompound(
    raw: Array<[string, string, string, string]>,
    contextPrefix: string,
  ): Validated<Diagnostic, CompoundFn> {
    const compiledRules = traverse(
      raw,
      ([a, b, c, d], i): Validated<Diagnostic, [RegExp, RegExp, string, string]> =>
        map2(
          compileRegexValidated(a, {
            context: `${contextPrefix}[${i}][0]`,
            ...(file !== undefined ? {file} : {}),
          }),
          compileRegexValidated(b, {
            context: `${contextPrefix}[${i}][1]`,
            ...(file !== undefined ? {file} : {}),
          }),
          (ra, rb) => [ra, rb, c, d],
        ),
    )
    return _(compiledRules, mapValidated(compound))
  }

  /**
   * Compiles the top-level `rules:` groups. A group is an ordered list of
   * post rules, each either a `[pattern, replacement]` pair or a string
   * `"@other"` that splices in another group. Reports cycles and references
   * to unknown groups once, at the group that contains them.
   */
  function enlivenRuleGroups(
    raw: {[name: string]: Array<PostRuleYaml>},
  ): Validated<Diagnostic, {[name: string]: Array<PostRule>}> {
    const resolved = new Map<string, Validated<Diagnostic, Array<PostRule>>>()

    function resolveGroup(
      name: string,
      stack: Array<string>,
    ): Validated<Diagnostic, Array<PostRule>> {
      const done = resolved.get(name)
      if (done != null) return done
      const inner = stack.concat(name)
      const result = _(
        traverse(raw[name], (entry, i) => {
          const context = `rules.${name}[${i}]`
          return expandRuleEntry(entry, context, {
            rule: (pattern, replacement) =>
              compilePostRuleValidated(pattern, replacement, {
                context,
                ...(file !== undefined ? {file} : {}),
              }),
            include: (ref) => resolveRef(ref, inner, context),
          })
        }),
        mapValidated((lists) => lists.flat()),
      )
      resolved.set(name, result)
      return result
    }

    function resolveRef(
      ref: string,
      stack: Array<string>,
      context: string,
    ): Validated<Diagnostic, Array<PostRule>> {
      if (!(ref in raw)) {
        return invalid({
          type: "invalid_rule_reference",
          reference: ref,
          reason: "no such rule group",
          context,
          ...(file !== undefined ? {file} : {}),
        })
      }
      if (stack.includes(ref)) {
        return invalid({
          type: "invalid_rule_reference",
          reference: ref,
          reason: `cyclic include: ${[...stack, ref].join(" -> ")}`,
          context,
          ...(file !== undefined ? {file} : {}),
        })
      }
      return resolveGroup(ref, stack)
    }

    return _(
      traverse(Object.keys(raw), (name): Validated<Diagnostic, [string, Array<PostRule>]> =>
        _(
          resolveGroup(name, []),
          mapValidated((rules): [string, Array<PostRule>] => [name, rules]),
        ),
      ),
      mapValidated(fromEntries),
      dedupeErrors,
    )
  }

  /** A shared rule group is resolved through several parents; report each problem once. */
  function dedupeErrors<A>(v: Validated<Diagnostic, A>): Validated<Diagnostic, A> {
    if (v.type === "valid") return v
    const seen = new Set<string>()
    const unique = v.errors.filter((e) => {
      const key = JSON.stringify(e)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    return {type: "invalid", errors: unique as typeof v.errors}
  }

  function expandRuleEntry(
    entry: PostRuleYaml,
    context: string,
    handlers: {
      rule: (pattern: string, replacement: string) => Validated<Diagnostic, PostRule>
      include: (ref: string) => Validated<Diagnostic, Array<PostRule>>
    },
  ): Validated<Diagnostic, Array<PostRule>> {
    if (typeof entry === "string") {
      if (!entry.startsWith("@")) {
        return invalid({
          type: "invalid_rule_reference",
          reference: entry,
          reason: 'a rule must be a [pattern, replacement] pair or a group reference like "@name"',
          context,
          ...(file !== undefined ? {file} : {}),
        })
      }
      return handlers.include(entry.slice(1))
    }
    return _(
      handlers.rule(entry[0], entry[1]),
      mapValidated((rule) => [rule]),
    )
  }

  function enlivenTargets(
    rawTargets: {[name: string]: TargetYaml},
    groups: {[name: string]: Array<PostRule>},
    groupNames: Set<string>,
  ): Validated<Diagnostic, {[name: string]: TargetConfig}> {
    const entries = traverse(
      Object.entries(rawTargets),
      ([name, raw]): Validated<Diagnostic, [string, TargetConfig]> =>
        _(
          enlivenTarget(name, raw, groups, groupNames),
          mapValidated((cfg): [string, TargetConfig] => [name, cfg]),
        ),
    )
    return _(entries, mapValidated(fromEntries))
  }

  function enlivenTarget(
    name: string,
    raw: TargetYaml,
    groups: {[name: string]: Array<PostRule>},
    groupNames: Set<string>,
  ): Validated<Diagnostic, TargetConfig> {
    const column = raw.column ?? name
    const columnV: Validated<Diagnostic, string> =
      column === ""
        ? invalid({
            type: "invalid_target_policy",
            target: name,
            field: "column",
            value: "",
            reason: "column cannot be empty",
            ...(file !== undefined ? {file} : {}),
          })
        : valid(column)

    const fallbackV = parseFallbackPolicy(name, raw.fallback)
    const capPolicyV = parseCapPolicy(name, raw.capPolicy)
    const postV = _(
      traverse(raw.post ?? [], (entry, i) =>
        expandRuleEntry(entry, `target "${name}" post[${i}]`, {
          rule: (pattern, replacement) =>
            compilePostRuleValidated(pattern, replacement, {
              target: name,
              ruleIndex: i,
              ...(file !== undefined ? {file} : {}),
            }),
          include: (ref) =>
            groupNames.has(ref)
              ? valid(groups[ref] ?? [])
              : invalid({
                  type: "invalid_rule_reference",
                  reference: ref,
                  reason: "no such rule group",
                  context: `target "${name}" post[${i}]`,
                  ...(file !== undefined ? {file} : {}),
                }),
        }),
      ),
      mapValidated((lists) => lists.flat()),
    )
    const normalizeV = parseNormalize(name, raw.normalize)
    const cellV = parseCellMode(name, raw.cell, column)
    const inflectionsV =
      raw.inflections == null
        ? valid(undefined)
        : enlivenInflections(
            raw.inflections,
            `target "${name}" inflections`,
          )
    const compoundV =
      raw.compound == null
        ? valid(undefined)
        : enlivenCompound(raw.compound, `target "${name}" compound`)

    const firstHalf = map3(
      columnV,
      fallbackV,
      capPolicyV,
      (col, fallbackPolicy, capPolicy) => ({
        col,
        fallbackPolicy,
        capPolicy,
      }),
    )
    const secondHalf = map3(
      postV,
      inflectionsV,
      map3(
        compoundV,
        normalizeV,
        cellV,
        (comp, normalize, cell) => ({comp, normalize, cell}),
      ),
      (post, inflections, {comp, normalize, cell}) => ({
        post,
        inflections,
        comp,
        normalize,
        cell,
      }),
    )

    return map2(
      firstHalf,
      secondHalf,
      (
        {col, fallbackPolicy, capPolicy},
        {post, inflections, comp, normalize, cell},
      ): TargetConfig => {
        const config: TargetConfig = {
          name,
          column: col,
          fallbackPolicy,
          capPolicy,
          post,
        }
        if (normalize != null) {
          config.normalize = normalize
        }
        if (cell != null) {
          config.cell = cell
        }
        if (inflections != null) {
          config.inflections = inflections
        }
        if (comp != null) {
          config.compound = comp
        }
        return config
      },
    )
  }

  function parseNormalize(
    targetName: string,
    raw: M<string>,
  ): Validated<Diagnostic, NormalizationForm | undefined> {
    if (raw == null) return valid(undefined)
    const form = NORMALIZATION_FORMS.find((f) => f === raw)
    if (form != null) return valid(form)
    return invalid({
      type: "invalid_target_policy",
      target: targetName,
      field: "normalize",
      value: raw,
      reason: `expected one of ${NORMALIZATION_FORMS.join(", ")}`,
      ...(file !== undefined ? {file} : {}),
    })
  }

  /** Returns `verbatim` when asked for, and undefined for the default `gloss`. */
  function parseCellMode(
    targetName: string,
    raw: M<string>,
    column: string,
  ): Validated<Diagnostic, CellMode | undefined> {
    if (raw == null) return valid(undefined)
    const mode = CELL_MODES.find((m) => m === raw)
    if (mode == null) {
      return invalid({
        type: "invalid_target_policy",
        target: targetName,
        field: "cell",
        value: raw,
        reason: `expected one of ${CELL_MODES.join(", ")}`,
        ...(file !== undefined ? {file} : {}),
      })
    }
    if (mode === "verbatim" && column === "translation") {
      return invalid({
        type: "invalid_target_policy",
        target: targetName,
        field: "cell",
        value: raw,
        reason: 'the "translation" column is always parsed as a gloss; use another column',
        ...(file !== undefined ? {file} : {}),
      })
    }
    return valid(mode === "gloss" ? undefined : mode)
  }

  function parseFallbackPolicy(
    targetName: string,
    raw: M<FallbackYaml>,
  ): Validated<Diagnostic, FallbackPolicy> {
    if (raw == null) {
      return valid(requireExplicit())
    }
    if (typeof raw === "string") {
      if (raw === "require-explicit" || raw === "RequireExplicit") {
        return valid(requireExplicit())
      }
      return invalid({
        type: "invalid_target_policy",
        target: targetName,
        field: "fallback",
        value: raw,
        reason: "unknown fallback policy",
        ...(file !== undefined ? {file} : {}),
      })
    }
    if ("convertFrom" in raw && "fallbackTo" in raw) {
      return invalid({
        type: "invalid_target_policy",
        target: targetName,
        field: "fallback",
        reason: "fallback cannot specify both convertFrom and fallbackTo",
        ...(file !== undefined ? {file} : {}),
      })
    }
    if ("convertFrom" in raw) {
      if (raw.convertFrom === "" || raw.convertFrom === targetName) {
        return invalid({
          type: "invalid_target_policy",
          target: targetName,
          field: "fallback",
          value: raw.convertFrom,
          reason: "invalid convertFrom target",
          ...(file !== undefined ? {file} : {}),
        })
      }
      return valid(convertFrom(raw.convertFrom))
    }
    if ("fallbackTo" in raw) {
      if (raw.fallbackTo === "" || raw.fallbackTo === targetName) {
        return invalid({
          type: "invalid_target_policy",
          target: targetName,
          field: "fallback",
          value: raw.fallbackTo,
          reason: "invalid fallbackTo target",
          ...(file !== undefined ? {file} : {}),
        })
      }
      return valid(fallbackTo(raw.fallbackTo))
    }
    return invalid({
      type: "invalid_target_policy",
      target: targetName,
      field: "fallback",
      reason: "invalid fallback policy",
      ...(file !== undefined ? {file} : {}),
    })
  }

  function parseCapPolicy(
    targetName: string,
    raw: M<string>,
  ): Validated<Diagnostic, CapPolicy> {
    if (raw == null || raw === "ApplyCap" || raw === "apply-cap") {
      return valid("ApplyCap")
    }
    if (raw === "NoOp" || raw === "no-op") {
      return valid("NoOp")
    }
    return invalid({
      type: "invalid_target_policy",
      target: targetName,
      field: "capPolicy",
      value: raw,
      reason: 'expected "ApplyCap" or "NoOp"',
      ...(file !== undefined ? {file} : {}),
    })
  }
}

test("compound", {
  "concatenates strings given no other guidance"() {
    const result = compound([], "foo", "bar")
    expect(result, equals, "foobar")
  },

  "applies a matching rule"() {
    const result = compound([[/$/, /^/, "z", "a"]], "foo", "bar")
    expect(result, equals, "foozabar")
  },

  "skips rules that don't match"() {
    const result = compound(
      [
        [/$/, /^n/, "z", "a"],
        [/$/, /^/, "g", "ri"],
      ],
      "foo",
      "bar",
    )
    expect(result, equals, "foogribar")
  },

  "concatenates if no rules match"() {
    const result = compound([[/$/, /^n/, "z", "a"]], "foo", "bar")
    expect(result, equals, "foobar")
  },
})

export const compound = curry(
  (
    rules: Array<[RegExp, RegExp, string, string]>,
    a: string,
    b: string,
  ): string => {
    for (const rule of rules) {
      const applies = rule[0].test(a) && rule[1].test(b)
      if (applies) {
        return (
          a.replace(rule[0], rule[2]) + b.replace(rule[1], rule[3])
        )
      }
    }
    return a + b
  },
  "compound",
)

function castAsMorphologyValidated(
  obj: unknown,
  file?: string,
): Validated<Diagnostic, MorphologyYaml> {
  const result = mold(obj, [])
  switch (result.type) {
    case "success":
      return valid(result.value)
    case "failure":
      return invalid({
        type: "morphology_schema_error",
        message: viewCastFailure(result.detail),
        ...(file !== undefined ? {file} : {}),
      })
  }
}

function mapObject<T, U>(
  fn: (value: T) => U,
): (obj: {[key: string]: T}) => {[key: string]: U} {
  return (obj) => {
    const ret: {[key: string]: U} = {}
    for (const [k, v] of Object.entries(obj)) {
      ret[k] = fn(v)
    }
    return ret
  }
}

function fromEntries<T>(
  pairs: Array<[string, T]>,
): {[key: string]: T} {
  const ret: {[key: string]: T} = {}
  for (const [k, v] of pairs) {
    ret[k] = v
  }
  return ret
}
