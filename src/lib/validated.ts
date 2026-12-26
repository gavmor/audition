import {equals, expect, test} from "@benchristel/taste"
import {exhausted} from "./exhaust"
import {_} from "./functions"
import {failure, Result, success} from "./result"

export type NonEmptyArray<E> = [E, ...Array<E>]

export function concatNonEmpty<E>(
  a: NonEmptyArray<E>,
  b: NonEmptyArray<E>,
): NonEmptyArray<E> {
  return [a[0], ...a.slice(1), ...b]
}

export type Valid<A> = {type: "valid"; value: A}
export type Invalid<E> = {type: "invalid"; errors: NonEmptyArray<E>}
export type Validated<E, A> = Valid<A> | Invalid<E>

export function valid<A>(value: A): Valid<A> {
  return {type: "valid", value}
}

export function invalid<E>(error: E): Invalid<E> {
  return {type: "invalid", errors: [error]}
}

export function invalidAll<E>(errors: NonEmptyArray<E>): Invalid<E> {
  return {type: "invalid", errors}
}

export function map<E, A, B>(
  v: Validated<E, A>,
  f: (a: A) => B,
): Validated<E, B>
export function map<A, B>(
  f: (a: A) => B,
): <E>(v: Validated<E, A>) => Validated<E, B>
export function map<E, A, B>(
  vOrF: Validated<E, A> | ((a: A) => B),
  maybeF?: (a: A) => B,
): Validated<E, B> | ((v: Validated<E, A>) => Validated<E, B>) {
  if (typeof vOrF === "function") {
    const f = vOrF
    return (v) => mapImpl(v, f)
  }
  return mapImpl(vOrF, maybeF!)
}

function mapImpl<E, A, B>(
  v: Validated<E, A>,
  f: (a: A) => B,
): Validated<E, B> {
  switch (v.type) {
    case "valid":
      return valid(f(v.value))
    case "invalid":
      return v
    default:
      throw exhausted(v)
  }
}

export function mapErrors<E1, E2, A>(
  v: Validated<E1, A>,
  f: (e: E1) => E2,
): Validated<E2, A>
export function mapErrors<E1, E2>(
  f: (e: E1) => E2,
): <A>(v: Validated<E1, A>) => Validated<E2, A>
export function mapErrors<E1, E2, A>(
  vOrF: Validated<E1, A> | ((e: E1) => E2),
  maybeF?: (e: E1) => E2,
): Validated<E2, A> | ((v: Validated<E1, A>) => Validated<E2, A>) {
  if (typeof vOrF === "function") {
    const f = vOrF
    return (v) => mapErrorsImpl(v, f)
  }
  return mapErrorsImpl(vOrF, maybeF!)
}

function mapErrorsImpl<E1, E2, A>(
  v: Validated<E1, A>,
  f: (e: E1) => E2,
): Validated<E2, A> {
  switch (v.type) {
    case "valid":
      return v
    case "invalid": {
      const [first, ...rest] = v.errors
      return invalidAll([f(first), ...rest.map(f)])
    }
    default:
      throw exhausted(v)
  }
}

export function map2<E, A, B, C>(
  va: Validated<E, A>,
  vb: Validated<E, B>,
  f: (a: A, b: B) => C,
): Validated<E, C> {
  if (va.type === "valid" && vb.type === "valid") {
    return valid(f(va.value, vb.value))
  }
  if (va.type === "invalid" && vb.type === "invalid") {
    return invalidAll(concatNonEmpty(va.errors, vb.errors))
  }
  if (va.type === "invalid") {
    return va
  }
  return vb as Invalid<E>
}

export function map3<E, A, B, C, D>(
  va: Validated<E, A>,
  vb: Validated<E, B>,
  vc: Validated<E, C>,
  f: (a: A, b: B, c: C) => D,
): Validated<E, D> {
  return map2(
    map2(va, vb, (a, b) => [a, b] as const),
    vc,
    ([a, b], c) => f(a, b, c),
  )
}

export function sequence<E, A>(
  validations: ReadonlyArray<Validated<E, A>>,
): Validated<E, Array<A>> {
  const values: Array<A> = []
  let errors: NonEmptyArray<E> | undefined = undefined

  for (const v of validations) {
    switch (v.type) {
      case "valid":
        if (errors === undefined) {
          values.push(v.value)
        }
        break
      case "invalid":
        errors =
          errors === undefined
            ? v.errors
            : concatNonEmpty(errors, v.errors)
        break
      default:
        throw exhausted(v)
    }
  }

  return errors === undefined ? valid(values) : invalidAll(errors)
}

export function traverse<A, E, B>(
  items: ReadonlyArray<A>,
  f: (a: A, index: number) => Validated<E, B>,
): Validated<E, Array<B>>
export function traverse<A, E, B>(
  f: (a: A, index: number) => Validated<E, B>,
): (items: ReadonlyArray<A>) => Validated<E, Array<B>>
export function traverse<A, E, B>(
  itemsOrF:
    | ReadonlyArray<A>
    | ((a: A, index: number) => Validated<E, B>),
  maybeF?: (a: A, index: number) => Validated<E, B>,
):
  | Validated<E, Array<B>>
  | ((items: ReadonlyArray<A>) => Validated<E, Array<B>>) {
  if (typeof itemsOrF === "function") {
    const f = itemsOrF
    return (items) => sequence(items.map(f))
  }
  return sequence(itemsOrF.map(maybeF!))
}

export function fromResult<A, E>(
  result: Result<A, E>,
): Validated<E, A> {
  switch (result.type) {
    case "success":
      return valid(result.value)
    case "failure":
      return invalid(result.detail)
    default:
      throw exhausted(result)
  }
}

export function toResult<E, A>(
  validated: Validated<E, A>,
): Result<A, NonEmptyArray<E>> {
  switch (validated.type) {
    case "valid":
      return success(validated.value)
    case "invalid":
      return failure(validated.errors)
    default:
      throw exhausted(validated)
  }
}

export const Validated = {
  valid,
  invalid,
  invalidAll,
  concatNonEmpty,
  map,
  mapErrors,
  map2,
  map3,
  sequence,
  traverse,
  fromResult,
  toResult,
} as const

test("NonEmptyArray concatNonEmpty", {
  "concatenates two non-empty arrays in order"() {
    expect(
      concatNonEmpty(["e1", "e2"], ["e3", "e4"]),
      equals(["e1", "e2", "e3", "e4"]),
    )
  },

  "concatenates single-element arrays"() {
    expect(concatNonEmpty(["a"], ["b"]), equals(["a", "b"]))
  },
})

test("Validated constructors", {
  "valid wraps a value"() {
    expect(valid(42), equals({type: "valid", value: 42}))
  },

  "invalid wraps a single error in a NonEmptyArray"() {
    expect(invalid("bad"), equals({type: "invalid", errors: ["bad"]}))
  },

  "invalidAll wraps a NonEmptyArray of errors"() {
    expect(
      invalidAll(["e1", "e2"]),
      equals({type: "invalid", errors: ["e1", "e2"]}),
    )
  },
})

test("Validated.map", {
  "transforms a valid value (data-first)"() {
    expect(
      map(valid(3), (n) => n + 1),
      equals(valid(4)),
    )
  },

  "transforms a valid value (data-last)"() {
    expect(
      _(
        valid(3),
        map((n: number) => n * 2),
      ),
      equals(valid(6)),
    )
  },

  "passes invalid errors through unchanged"() {
    const err = invalidAll(["e1", "e2"])
    expect(
      map(err, (n: number) => n + 1),
      equals(invalidAll(["e1", "e2"])),
    )
  },
})

test("Validated.mapErrors", {
  "transforms all errors in an invalid value (data-first)"() {
    expect(
      mapErrors(invalidAll(["a", "b"]), (s) => s.toUpperCase()),
      equals(invalidAll(["A", "B"])),
    )
  },

  "transforms all errors in an invalid value (data-last)"() {
    expect(
      _(
        invalidAll([1, 2]),
        mapErrors((n: number) => `err:${n}`),
      ),
      equals(invalidAll(["err:1", "err:2"])),
    )
  },

  "passes a valid value through unchanged"() {
    expect(
      mapErrors(valid("ok"), (e: string) => e.toUpperCase()),
      equals(valid("ok")),
    )
  },
})

test("Validated.map2", {
  "combines two valid values"() {
    expect(
      map2(valid(2), valid(3), (a, b) => a + b),
      equals(valid(5)),
    )
  },

  "returns the first invalid when only the first fails"() {
    expect(
      map2(invalid("e1"), valid(3), (a: number, b) => a + b),
      equals(invalid("e1")),
    )
  },

  "returns the second invalid when only the second fails"() {
    expect(
      map2(valid(2), invalid("e2"), (a, b: number) => a + b),
      equals(invalid("e2")),
    )
  },

  "accumulates errors from both inputs in left-to-right order"() {
    expect(
      map2(
        invalidAll(["e1", "e2"]),
        invalid("e3"),
        (a: number, b: number) => a + b,
      ),
      equals(invalidAll(["e1", "e2", "e3"])),
    )
  },
})

test("Validated.map3", {
  "combines three valid values"() {
    expect(
      map3(valid(1), valid(2), valid(3), (a, b, c) => a + b + c),
      equals(valid(6)),
    )
  },

  "accumulates errors when first and third fail"() {
    expect(
      map3(
        invalid("e1"),
        valid(2),
        invalid("e3"),
        (a: number, b, c: number) => a + b + c,
      ),
      equals(invalidAll(["e1", "e3"])),
    )
  },

  "accumulates errors from all three inputs in order"() {
    expect(
      map3(
        invalid("e1"),
        invalidAll(["e2a", "e2b"]),
        invalid("e3"),
        (a: number, b: number, c: number) => a + b + c,
      ),
      equals(invalidAll(["e1", "e2a", "e2b", "e3"])),
    )
  },
})

test("Validated.sequence", {
  "returns valid empty array for empty input"() {
    expect(sequence([]), equals(valid([])))
  },

  "collects all valid values in order"() {
    expect(
      sequence([valid(1), valid(2), valid(3)]),
      equals(valid([1, 2, 3])),
    )
  },

  "accumulates all errors across failing elements in order"() {
    expect(
      sequence([
        valid(1),
        invalid("e1"),
        valid(2),
        invalidAll(["e2", "e3"]),
      ]),
      equals(invalidAll(["e1", "e2", "e3"])),
    )
  },
})

test("Validated.traverse", {
  "maps and collects valid values (data-first)"() {
    const parsePositive = (n: number): Validated<string, number> =>
      n > 0 ? valid(n) : invalid(`non-positive:${n}`)
    expect(traverse([1, 2, 3], parsePositive), equals(valid([1, 2, 3])))
  },

  "accumulates all errors with index in order (data-last)"() {
    const parsePositive = (
      n: number,
      i: number,
    ): Validated<string, number> =>
      n > 0 ? valid(n) : invalid(`idx ${i}: ${n}`)
    expect(
      _([-1, 2, -3], traverse(parsePositive)),
      equals(invalidAll(["idx 0: -1", "idx 2: -3"])),
    )
  },
})

test("Validated Result interop", {
  "fromResult converts success to valid"() {
    expect(fromResult(success(123)), equals(valid(123)))
  },

  "fromResult converts failure to invalid"() {
    expect(fromResult(failure("boom")), equals(invalid("boom")))
  },

  "toResult converts valid to success"() {
    expect(toResult(valid(123)), equals(success(123)))
  },

  "toResult converts invalid to failure with NonEmptyArray"() {
    expect(
      toResult(invalidAll(["e1", "e2"])),
      equals(failure(["e1", "e2"])),
    )
  },

  "round-trips success through fromResult and toResult"() {
    const original = success({ok: true})
    expect(_(original, fromResult, toResult), equals(original))
  },

  "round-trips failure through fromResult and toResult"() {
    const original = failure("err")
    expect(
      _(original, fromResult, toResult),
      equals(failure(["err"])),
    )
  },
})
