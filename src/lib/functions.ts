import {expect, is, test} from "@benchristel/taste"

import {pipe} from "remeda"

export const _: (<T>(a: T) => T) & typeof pipe = pipe as any

test("_ (a.k.a. pass)", {
  "passes a value through several functions"() {},

  "acts as the identity function given a single argument"() {
    expect(_(123), is, 123)
  },

  "passes its first argument through a function"() {
    const inc = (n: number) => n + 1
    expect(_(1, inc), is, 2)
  },

  "passes its argument through two functions"() {
    const inc = (n: number) => n + 1
    expect(_(1, inc, inc), is, 3)
  },

  "is typesafe"() {
    const toString = (x: number) => String(x)
    // @ts-expect-error
    ;() => _(123) as string
    // @ts-expect-error
    ;() => _(123, toString) as number
  },
})
