import {expect, is, test} from "@benchristel/taste"
import {pipe} from "remeda"

export function _<T>(value: T): T
export function _<T, A>(value: T, op1: (input: T) => A): A
export function _<T, A, B>(
  value: T,
  op1: (input: T) => A,
  op2: (input: A) => B,
): B
export function _<T, A, B, C>(
  value: T,
  op1: (input: T) => A,
  op2: (input: A) => B,
  op3: (input: B) => C,
): C
export function _<T, A, B, C, D>(
  value: T,
  op1: (input: T) => A,
  op2: (input: A) => B,
  op3: (input: B) => C,
  op4: (input: C) => D,
): D
export function _<T, A, B, C, D, E>(
  value: T,
  op1: (input: T) => A,
  op2: (input: A) => B,
  op3: (input: B) => C,
  op4: (input: C) => D,
  op5: (input: D) => E,
): E
export function _<T, A, B, C, D, E, F>(
  value: T,
  op1: (input: T) => A,
  op2: (input: A) => B,
  op3: (input: B) => C,
  op4: (input: C) => D,
  op5: (input: D) => E,
  op6: (input: E) => F,
): F
export function _(
  value: unknown,
  ...fns: ReadonlyArray<(input: unknown) => unknown>
): unknown {
  return fns.length === 0 ? value : Reflect.apply(pipe, undefined, [value, ...fns])
}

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
