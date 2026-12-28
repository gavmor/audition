import {equals, expect, is, test, which} from "@benchristel/taste"
import {Diagnostic, formatDiagnostics} from "./lib/diagnostic"
import {_} from "./lib/functions"
import {failure, Result, success} from "./lib/result"
import {matches} from "./lib/strings"
import {invalid, toResult, valid, Validated, map as mapValidated} from "./lib/validated"

export type Inflector = (
  s: string,
) => [string, "applied" | "does-not-match"]

export type CompoundFn = (a: string, b: string) => string

export type CapPolicy = "ApplyCap" | "NoOp"

export type FallbackPolicy =
  | {type: "require-explicit"}
  | {type: "convert-from"; sourceTarget: string}
  | {type: "fallback-to"; sourceTarget: string}

export const requireExplicit = (): FallbackPolicy => ({
  type: "require-explicit",
})

export const convertFrom = (sourceTarget: string): FallbackPolicy => ({
  type: "convert-from",
  sourceTarget,
})

export const fallbackTo = (sourceTarget: string): FallbackPolicy => ({
  type: "fallback-to",
  sourceTarget,
})

export type NonEmptyTargets = [string, ...Array<string>]

export type OutputMode =
  | {type: "single"; target: string}
  | {type: "multi"; targets: NonEmptyTargets}

export const singleTarget = (target: string): OutputMode => ({
  type: "single",
  target,
})

export function multiTarget(
  targets: Array<string>,
): Result<OutputMode, string> {
  if (targets.length === 0) {
    return failure("multi-target output requires at least one target")
  }
  const [first, ...rest] = targets
  return success({type: "multi", targets: [first, ...rest]})
}

export type PostRule = {
  pattern: RegExp
  replacement: string
}

export type NormalizationForm = "NFC" | "NFD" | "NFKC" | "NFKD"

export const NORMALIZATION_FORMS: ReadonlyArray<NormalizationForm> = [
  "NFC",
  "NFD",
  "NFKC",
  "NFKD",
]

/**
 * How the cells of a target's lexicon column are read. `gloss` (the default)
 * parses each cell with the gloss grammar, so `*x` is a pointer and characters
 * such as `( ) / . ~ ?` are errors. `verbatim` takes each cell as a literal
 * string, which lets a column hold notation (reconstruction asterisks,
 * uncertainty marks, alternations) exactly as a source prints it.
 */
export type CellMode = "gloss" | "verbatim"

export const CELL_MODES: ReadonlyArray<CellMode> = ["gloss", "verbatim"]

export type TargetConfig = {
  name: string
  column: string
  fallbackPolicy: FallbackPolicy
  capPolicy: CapPolicy
  /** Set only when not the default (`gloss`). */
  cell?: CellMode
  /**
   * Unicode normalization applied to the evaluated string just before the
   * `post` rules run. Lets rules address base letters and combining marks
   * separately (e.g. Vietnamese tone marks as U+0300/U+0301/...).
   */
  normalize?: NormalizationForm
  inflections?: {[id: string]: Inflector}
  compound?: CompoundFn
  post: Array<PostRule>
}

/** Normalizes `input` (if a form is given) and then applies the target's post rules. */
export function applyTargetPost(
  config: Pick<TargetConfig, "normalize" | "post">,
  input: string,
): string {
  const normalized =
    config.normalize === undefined ? input : input.normalize(config.normalize)
  return applyPostRules(config.post, normalized)
}

export type TargetResult<T = string> = {
  target: string
  result: T
}

export type TargetResults<T = string> = Array<TargetResult<T>>

test("multiTarget", {
  "rejects an empty list of targets"() {
    expect(
      multiTarget([]),
      equals,
      failure("multi-target output requires at least one target"),
    )
  },

  "constructs MultiTarget from a non-empty list"() {
    expect(
      multiTarget(["transliteration", "ipa"]),
      equals,
      success({
        type: "multi",
        targets: ["transliteration", "ipa"],
      }),
    )
  },
})

test("compileRegex", {
  "compiles a valid regex without global or sticky flags"() {
    const result = compileRegex("[aeiou]+", "test")
    expect(result.type, is, "success")
    if (result.type === "success") {
      expect(result.value.source, is, "[aeiou]+")
      expect(result.value.global, is, false)
      expect(result.value.sticky, is, false)
    }
  },

  "returns a structured Failure on invalid regex"() {
    const result = compileRegex("[unclosed", "target ipa post[0]")
    expect(
      result,
      equals,
      failure(which(matches(/target ipa post\[0\]: invalid regex/))),
    )
  },
})

export type CompileRegexContext = {
  context?: string
  target?: string
  ruleIndex?: number
  file?: string
}

export function compileRegexValidated(
  pattern: string,
  ctx: CompileRegexContext = {},
): Validated<Diagnostic, RegExp> {
  try {
    return valid(new RegExp(pattern))
  } catch (e: any) {
    return invalid({
      type: "invalid_regex",
      pattern,
      reason: e.message,
      ...(ctx.context !== undefined ? {context: ctx.context} : {}),
      ...(ctx.target !== undefined ? {target: ctx.target} : {}),
      ...(ctx.ruleIndex !== undefined ? {ruleIndex: ctx.ruleIndex} : {}),
      ...(ctx.file !== undefined ? {file: ctx.file} : {}),
    })
  }
}

export function compileRegex(
  pattern: string,
  context?: string,
): Result<RegExp, string> {
  return _(
    compileRegexValidated(pattern, context !== undefined ? {context} : {}),
    toResult,
    Result.mapFailure(formatDiagnostics),
  )
}

test("compilePostRule and applyPostRule", {
  "compiles a valid post rule with non-stateful pattern"() {
    const rule = compilePostRule("th", "θ", "ipa post[0]")
    expect(rule.type, is, "success")
    if (rule.type === "success") {
      expect(rule.value.pattern.global, is, false)
      expect(rule.value.pattern.sticky, is, false)
      expect(rule.value.replacement, is, "θ")
    }
  },

  "returns Failure for an invalid post rule regex"() {
    const rule = compilePostRule("(unclosed", "x", "ipa post[0]")
    expect(
      rule,
      equals,
      failure(which(matches(/ipa post\[0\]: invalid regex/))),
    )
  },

  "applies replacements globally and statelessly across repeated calls"() {
    const rule = Result.assert(compilePostRule(" ", " \u00A0 "))
    expect(applyPostRule(rule, "a b c"), is, "a \u00A0 b \u00A0 c")
    expect(applyPostRule(rule, "a b c"), is, "a \u00A0 b \u00A0 c")
    expect(applyPostRule(rule, "x y"), is, "x \u00A0 y")
  },

  "applies a sequence of post rules in order"() {
    const rules = Result.assert(
      Result.all([
        compilePostRule("th", "θ"),
        compilePostRule("a", "ɑ"),
      ]),
    )
    expect(applyPostRules(rules, "thatha"), is, "θɑθɑ")
    expect(applyPostRules(rules, "thatha"), is, "θɑθɑ")
  },
})

export function compilePostRuleValidated(
  pattern: string,
  replacement: string,
  ctx: CompileRegexContext = {},
): Validated<Diagnostic, PostRule> {
  return _(
    compileRegexValidated(pattern, ctx),
    mapValidated((compiled: RegExp) => ({
      pattern: compiled,
      replacement,
    })),
  )
}

export function compilePostRule(
  pattern: string,
  replacement: string,
  context?: string,
): Result<PostRule, string> {
  return _(
    compilePostRuleValidated(
      pattern,
      replacement,
      context !== undefined ? {context} : {},
    ),
    toResult,
    Result.mapFailure(formatDiagnostics),
  )
}

export function applyPostRule(rule: PostRule, input: string): string {
  const flags = rule.pattern.flags.includes("g")
    ? rule.pattern.flags
    : rule.pattern.flags + "g"
  const re = new RegExp(rule.pattern.source, flags)
  return input.replace(re, rule.replacement)
}

export function applyPostRules(
  rules: ReadonlyArray<PostRule>,
  input: string,
): string {
  return rules.reduce((acc, rule) => applyPostRule(rule, acc), input)
}
