import { dirname } from "node:path";

import eslintPluginBetterTailwindcss from "eslint-plugin-better-tailwindcss";
import { getDefaultSelectors } from "eslint-plugin-better-tailwindcss/defaults";

/**
 * Builds a shared ESLint configuration for packages that use Tailwind CSS.
 *
 * Only correctness rules are enabled: class ordering, wrapping and whitespace are already
 * handled by `prettier-plugin-tailwindcss`.
 *
 * @param {string} entryPoint absolute path to the stylesheet that imports `tailwindcss` and extends the theme,
 *   e.g. `fileURLToPath(new URL("./src/global.css", import.meta.url))`. `tailwindcss` itself is resolved next to the
 *   stylesheet rather than from the linted package, so packages sharing this config need not depend on it directly.
 * @param {{ ignore?: Array<string> }} [options] `ignore`: class names (or regular expressions) that are not Tailwind
 *   utilities but are intentionally present, e.g. hooks for third-party libraries.
 * @returns {import("eslint").Linter.Config[]}
 * */
export function tailwind(entryPoint, { ignore = [] } = {}) {
  return [
    eslintPluginBetterTailwindcss.configs.correctness,
    {
      rules: {
        "better-tailwindcss/no-deprecated-classes": "warn",
        "better-tailwindcss/no-duplicate-classes": "warn",
        "better-tailwindcss/no-unknown-classes": ["error", { ignore }],
      },
      settings: {
        "better-tailwindcss": {
          entryPoint,
          cwd: dirname(entryPoint),
          selectors: [
            ...getDefaultSelectors(),
            // props like `contentClassName`, `modalClassName`, ...
            {
              kind: "attribute",
              name: "^.*ClassName$",
              match: [{ type: "strings" }, { type: "objectValues" }],
            },
            // tw`...` tagged template literal
            { kind: "tag", name: "^tw$" },
          ],
        },
      },
    },
  ];
}
