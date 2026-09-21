import eslintReact from "@eslint-react/eslint-plugin";
import eslintPluginQuery from "@tanstack/eslint-plugin-query";

import baseConfig from "./base.mjs";

/**
 * A shared ESLint configuration for library packages that use React.
 * @type {import("eslint").Linter.Config[]}
 * */
export default [
  ...baseConfig,
  ...eslintPluginQuery.configs["flat/recommended"],
  eslintReact.configs["recommended-typescript"],
  {
    settings: {
      react: {
        version: "19.1",
      },
    },
  },
];
