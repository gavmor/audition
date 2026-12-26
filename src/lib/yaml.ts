import {parse as _parse} from "yaml"
import {Diagnostic} from "./diagnostic"
import {failure, Result, success} from "./result"
import {invalid, valid, Validated} from "./validated"

export function parse(yaml: string): Result<unknown, string> {
  try {
    return success(_parse(yaml))
  } catch (e: any) {
    return failure(e.message)
  }
}

export function parseYamlValidated(
  yaml: string,
  file?: string,
): Validated<Diagnostic, unknown> {
  try {
    return valid(_parse(yaml))
  } catch (e: any) {
    const linePos = e?.linePos?.[0]
    return invalid({
      type: "yaml_parse_error",
      message: e.message,
      ...(file !== undefined ? {file} : {}),
      ...(typeof linePos?.line === "number" ? {line: linePos.line} : {}),
      ...(typeof linePos?.col === "number" ? {column: linePos.col} : {}),
    })
  }
}
