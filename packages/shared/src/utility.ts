/** Typescript utility types */

/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-unused-vars */

/** Produces flattened type definition with dot notation for nested properties */
export type Flatten<T extends object> = object extends T
  ? object
  : {
        [K in keyof T]-?: (
          x: NonNullable<T[K]> extends infer V
            ? V extends object
              ? V extends ReadonlyArray<any>
                ? Pick<T, K>
                : Flatten<V> extends infer FV
                  ? {
                      [P in keyof FV as `${Extract<K, string | number>}.${Extract<P, string | number>}`]: FV[P];
                    }
                  : never
              : Pick<T, K>
            : never
        ) => void;
      } extends Record<keyof T, (y: infer O) => void>
    ? O extends infer U
      ? { [K in keyof O]: O[K] }
      : never
    : never;

export type IterableSequence<T> = Iterable<T> & {
  readonly length: number;
};

export type Maybe<T> = T | null | undefined;

export type Optional<T, K extends keyof T> = Pick<Partial<T>, K> & Omit<T, K>;

export type RequiredProperty<T, K extends keyof T> = T & {
  [P in K]-?: T[P];
};

export type Writeable<T> = { -readonly [P in keyof T]: T[P] };
export type DeepWriteable<T> = { -readonly [P in keyof T]: DeepWriteable<T[P]> };

/** Extracts field type, supports recursion. */
export type FieldType<T, P> = P extends `${infer L}.${infer R}`
  ? L extends keyof T
    ? FieldType<Exclude<T[L], undefined>, R> | Extract<T[L], undefined>
    : undefined
  : P extends keyof T
    ? T[P]
    : undefined;

/** Extracts array element types.*/
export type ArrayElement<ArrayType extends ReadonlyArray<unknown>> =
  ArrayType extends ReadonlyArray<infer ElementType> ? ElementType : never;
