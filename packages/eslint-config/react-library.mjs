/* eslint-disable import-x/default */
import eslintPluginQuery from "@tanstack/eslint-plugin-query";
import eslintPluginJsxA11y from "eslint-plugin-jsx-a11y";
import eslintPluginReact from "eslint-plugin-react";
import eslintPluginReactHooks from "eslint-plugin-react-hooks";

import baseConfig from "./base.mjs";

/**
 * A shared ESLint configuration for library packages that use React.
 * @type {import("eslint").Linter.Config[]}
 * */
export default [
  ...baseConfig,
  {
    ...eslintPluginReact.configs.flat.recommended,
    ...eslintPluginReact.configs.flat["jsx-runtime"],
    rules: {
      "react/function-component-definition": [
        "error",
        {
          namedComponents: "arrow-function",
          unnamedComponents: "arrow-function",
        },
      ],
      "react/jsx-filename-extension": ["warn", { extensions: [".tsx", ".jsx"] }],
      "react/jsx-no-useless-fragment": ["error", { allowExpressions: true }],
      "react/jsx-props-no-spreading": "off",
      "react/no-unused-prop-types": "off",
    },
    settings: {
      react: {
        version: "19.1",
      },
    },
  },
  {
    ...eslintPluginJsxA11y.flatConfigs.recommended,
    rules: {
      "jsx-a11y/control-has-associated-label": "off",
      "jsx-a11y/label-has-associated-control": "off",
    },
  },
  eslintPluginReactHooks.configs["recommended-latest"],
  ...eslintPluginQuery.configs["flat/recommended"],
];
