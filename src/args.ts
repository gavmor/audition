import {equals, expect, test} from "@benchristel/taste"
import {Args} from "./lib/args"
import {_} from "./lib/functions"
import {empty} from "./lib/indexables"
import {failure, Result, success} from "./lib/result"

type GlobalFlags = {workingDirectory: string; targets?: Array<string>}

export type AuArgs =
  | ({subcommand: ""; includeSources: boolean} & GlobalFlags)
  | ({
      subcommand: "tr"
      glossesToTranslate: Array<string>
    } & GlobalFlags)
  | ({subcommand: "gen"; generator: string | undefined} & GlobalFlags)

const blank: Args = {positionalArgs: [], options: {}}

const baseArgs = Object.freeze({
  subcommand: "",
  workingDirectory: ".",
})

test("parseAuArgs", {
  "defaults workingDirectory to ."() {
    const result = parseAuArgs(blank)
    expect(
      result,
      equals,
      success({...baseArgs, includeSources: false}),
    )
  },

  "takes workingDirectory from the -C argument"() {
    const result = parseAuArgs({...blank, options: {C: "foo"}})
    expect(
      result,
      equals,
      success({
        ...baseArgs,
        workingDirectory: "foo",
        includeSources: false,
      } as AuArgs),
    )
  },

  "defaults workingDirectory if -C is passed with no argument"() {
    const result = parseAuArgs({...blank, options: {C: true}})
    expect(
      result,
      equals,
      success({...baseArgs, includeSources: false}),
    )
  },

  "parses the default subcommand with the -s argument"() {
    const result = parseAuArgs({...blank, options: {s: true}})
    expect(
      result,
      equals,
      success({
        subcommand: "",
        workingDirectory: ".",
        includeSources: true,
      }),
    )
  },

  "parses the `tr` subcommand"() {
    const result = parseAuArgs({
      ...blank,
      positionalArgs: ["tr", "gloss", "another-gloss"],
    })
    expect(
      result,
      equals,
      success({
        ...baseArgs,
        subcommand: "tr",
        glossesToTranslate: ["gloss", "another-gloss"],
      }),
    )
  },

  "parses the `gen` subcommand"() {
    const result = parseAuArgs({
      options: {C: "workdir"},
      positionalArgs: ["gen"],
    })
    expect(
      result,
      equals,
      success({
        subcommand: "gen",
        workingDirectory: "workdir",
        generator: undefined,
      }),
    )
  },

  "parses the `gen` subcommand, when the user specifies a generator"() {
    const result = parseAuArgs({
      options: {C: "workdir"},
      positionalArgs: ["gen", "my-generator"],
    })
    expect(
      result,
      equals,
      success({
        subcommand: "gen",
        workingDirectory: "workdir",
        generator: "my-generator",
      }),
    )
  },

  "fails to parse an unrecognized subcommand"() {
    const result = parseAuArgs({
      ...blank,
      positionalArgs: ["fsdfsaf"],
    })
    expect(result, equals, failure("Unrecognized subcommand fsdfsaf"))
  },

  "parses --targets with a single target"() {
    const result = parseAuArgs({
      ...blank,
      options: {"-targets": "transliteration"},
    })
    expect(
      result,
      equals,
      success({
        ...baseArgs,
        includeSources: false,
        targets: ["transliteration"],
      }),
    )
  },

  "parses --targets with multiple ordered targets"() {
    const result = parseAuArgs({
      ...blank,
      options: {"-targets": "dinlih, ipa, transliteration"},
    })
    expect(
      result,
      equals,
      success({
        ...baseArgs,
        includeSources: false,
        targets: ["dinlih", "ipa", "transliteration"],
      }),
    )
  },

  "parses --targets on the tr subcommand"() {
    const result = parseAuArgs({
      positionalArgs: ["tr", "bear#PL"],
      options: {"-targets": "transliteration,ipa"},
    })
    expect(
      result,
      equals,
      success({
        ...baseArgs,
        subcommand: "tr",
        glossesToTranslate: ["bear#PL"],
        targets: ["transliteration", "ipa"],
      }),
    )
  },

  "fails when --targets has no argument"() {
    const result = parseAuArgs({
      ...blank,
      options: {"-targets": true},
    })
    expect(
      result,
      equals,
      failure("--targets requires a comma-separated list of target names"),
    )
  },

  "fails when --targets is empty or has empty segments"() {
    expect(
      parseAuArgs({...blank, options: {"-targets": ""}}),
      equals,
      failure(
        "--targets requires a non-empty comma-separated list of target names",
      ),
    )
    expect(
      parseAuArgs({...blank, options: {"-targets": "ipa,,dinlih"}}),
      equals,
      failure(
        "--targets requires a non-empty comma-separated list of target names",
      ),
    )
  },
})

export function parseAuArgs(raw: Args): Result<AuArgs, string> {
  const workingDirectory =
    typeof raw.options.C === "string" ? raw.options.C : "."

  return _(
    parseTargetsOption(raw),
    Result.flatMap((targets): Result<AuArgs, string> => {
      const targetFlag = targets !== undefined ? {targets} : {}
      switch (raw.positionalArgs[0]) {
        case undefined:
          return success({
            subcommand: "",
            workingDirectory,
            includeSources: Boolean(raw.options.s),
            ...targetFlag,
          })
        case "tr":
          return _(
            parseTrSubcommand(raw),
            Result.map((args) => ({...args, workingDirectory, ...targetFlag})),
          )
        case "gen":
          return success({
            subcommand: "gen",
            workingDirectory,
            generator: raw.positionalArgs[1],
            ...targetFlag,
          })
        default:
          return failure(
            "Unrecognized subcommand " + raw.positionalArgs[0],
          )
      }
    }),
  )
}

function parseTargetsOption(
  raw: Args,
): Result<Array<string> | undefined, string> {
  const opt = raw.options["-targets"]
  if (opt === undefined) {
    return success(undefined)
  }
  if (opt === true) {
    return failure(
      "--targets requires a comma-separated list of target names",
    )
  }
  const targets = opt.split(",").map((t) => t.trim())
  if (targets.length === 0 || targets.some((t) => t.length === 0)) {
    return failure(
      "--targets requires a non-empty comma-separated list of target names",
    )
  }
  return success(targets)
}

function parseTrSubcommand(
  raw: Args,
): Result<
  {subcommand: "tr"; glossesToTranslate: Array<string>},
  string
> {
  const [_, ...glossesToTranslate] = raw.positionalArgs
  return success({subcommand: "tr", glossesToTranslate})
}
