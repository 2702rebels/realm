import eslintConfigTurbo from "eslint-config-turbo/flat";

import baseConfig from "./base.mjs";

/**
 * A shared ESLint configuration for monorepo packages.
 * @type {import("eslint").Linter.Config[]}
 * */
export default [
  ...baseConfig,
  ...eslintConfigTurbo,
];
