import {expect, is, test} from "@benchristel/taste"
import {prop} from "remeda"
import type {M} from "./maybe"

export {prop}

export const get =
  (key: string) =>
  <V>(obj: Readonly<Record<string, V>>): M<V> =>
    Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined

test("objects", {
  "get returns the value when key is an own property"() {
    expect(get("a")({a: 1, b: 2}), is, 1)
  },

  "get returns undefined when key is absent"() {
    expect(get("missing")({a: 1} as Record<string, number>), is, undefined)
  },

  "get does not return inherited prototype properties"() {
    expect(get("toString")({} as Record<string, unknown>), is, undefined)
  },

  "prop reads a statically known property"() {
    expect(prop<{a: number}, "a">("a")({a: 42}), is, 42)
  },
})
