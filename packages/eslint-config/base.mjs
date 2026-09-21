import eslint from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier/flat";
import eslintConfigTurbo from "eslint-config-turbo/flat";
import perfectionist from "eslint-plugin-perfectionist";
import tseslint from "typescript-eslint";

/**
 * A shared ESLint configuration for the repository.
 * @type {import("eslint").Linter.Config[]}
 * */
export default [
  ...tseslint.config(eslint.configs.recommended, tseslint.configs.recommended, tseslint.configs.stylistic, {
    plugins: {
      perfectionist,
    },
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { ignoreRestSiblings: true }],
      "@typescript-eslint/consistent-type-definitions": "off",
      "@typescript-eslint/no-empty-function": "off",

      // prefer use of generic array syntax, i.e. Array<T>, ReadonlyArray<T>,
      // instead of T[], readonly T[]
      "@typescript-eslint/array-type": ["warn", { default: "generic" }],

      "perfectionist/sort-exports": "error",
      "perfectionist/sort-imports": [
        "error",
        {
          internalPattern: ["^~/.+", "^(@2702rebels|@ui).+"],
          groups: [
            ["value-builtin", "value-external"],
            "value-internal",
            ["value-parent", "value-sibling", "value-index"],
            ["type-builtin", "type-external"],
            "type-internal",
            ["type-parent", "type-sibling", "type-index"],
            "style",
            "unknown",
          ],
        },
      ],
    },
    settings: {
      perfectionist: {
        type: "natural",
      },
    },
  }),
  ...eslintConfigTurbo,
  eslintConfigPrettier,
  {
    ignores: ["dist/**"],
  },
];
