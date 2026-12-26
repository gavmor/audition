import {equals, expect, is, test} from "@benchristel/taste"
import {difference as setDiff, first, isEmpty, last} from "remeda"

export {setDiff}

export function empty(x: string | readonly unknown[]): boolean {
  return typeof x === "string" ? x.length === 0 : isEmpty(x)
}

export function firstOf(x: string): string
export function firstOf<T>(x: readonly T[]): T | undefined
export function firstOf<T>(x: string | readonly T[]): string | T | undefined {
  return typeof x === "string" ? x[0] : first(x)
}

export function lastOf(x: string): string
export function lastOf<T>(x: readonly T[]): T | undefined
export function lastOf<T>(x: string | readonly T[]): string | T | undefined {
  return typeof x === "string" ? x[x.length - 1] : last(x)
}

test("indexables", {
  "empty handles strings and arrays"() {
    expect(empty(""), is, true)
    expect(empty("a"), is, false)
    expect(empty([]), is, true)
    expect(empty([1]), is, false)
  },

  "firstOf and lastOf handle strings and arrays"() {
    expect(firstOf("abc"), is, "a")
    expect(lastOf("abc"), is, "c")
    expect(firstOf([1, 2, 3]), is, 1)
    expect(lastOf([1, 2, 3]), is, 3)
    expect(firstOf([]), is, undefined)
    expect(lastOf([]), is, undefined)
  },

  "setDiff removes elements present in the second array"() {
    expect(setDiff([1, 2, 2, 3], [2]), equals, [1, 3])
  },
})
