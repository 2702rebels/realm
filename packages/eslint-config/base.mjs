/* eslint-disable import-x/no-named-as-default-member */
import eslint from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier/flat";
import eslintConfigTurbo from "eslint-config-turbo/flat";
import * as tsResolver from "eslint-import-resolver-typescript";
import eslintPluginImportX from "eslint-plugin-import-x";
import tseslint from "typescript-eslint";

/**
 * A shared ESLint configuration for the repository.
 * @type {import("eslint").Linter.Config[]}
 * */
export default [
  ...tseslint.config(
    eslint.configs.recommended,
    tseslint.configs.recommended,
    tseslint.configs.stylistic,
    eslintPluginImportX.flatConfigs.recommended,
    eslintPluginImportX.flatConfigs.typescript,
    {
      rules: {
        "@typescript-eslint/no-unused-vars": ["warn", { ignoreRestSiblings: true }],
        "@typescript-eslint/consistent-type-definitions": "off",
        "@typescript-eslint/no-empty-function": "off",

        // prefer use of generic array syntax, i.e. Array<T>, ReadonlyArray<T>,
        // instead of T[], readonly T[]
        "@typescript-eslint/array-type": ["warn", { default: "generic" }],

        "import-x/consistent-type-specifier-style": ["error", "prefer-top-level"],
        "import-x/extensions": ["error", "never", { json: "always", svg: "always" }],
        "import-x/prefer-default-export": "off",
        "import-x/order": [
          "error",
          {
            groups: ["builtin", "external", "internal", ["parent", "sibling"], "index", "object", "type"],
          },
        ],
      },
    }
  ),
  ...eslintConfigTurbo,
  eslintConfigPrettier,
  {
    ignores: ["dist/**"],
    settings: {
      "import-x/internal-regex": "^@2702rebels/",
      "import-x/resolver": {
        name: "tsResolver",
        resolver: tsResolver,
        typescript: {
          alwaysTryTypes: true,
          project: ["packages/*/tsconfig.json", "apps/*/tsconfig.json"],
        },
      },
    },
  },
];
