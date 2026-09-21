import { existsSync } from "node:fs";
import { resolve } from "node:path";

import baseConfig from "./react-library.mjs";
import { tailwind } from "./tailwind.mjs";

/**
 * Tailwind CSS entry stylesheet of the linted application, resolved from the working directory
 * (ESLint runs per package). Tailwind rules are skipped when the application has no `src/global.css`.
 */
const entryPoint = resolve(process.cwd(), "src/global.css");

/**
 * A shared ESLint configuration for Vite-based applications.
 *
 * Applications that need to allow non-Tailwind class names (e.g. hooks for third-party libraries) should compose
 * `react-library` with `tailwind(entryPoint, { ignore })` themselves instead.
 *
 * @type {import("eslint").Linter.Config[]}
 * */
export default [...baseConfig, ...(existsSync(entryPoint) ? tailwind(entryPoint) : [])];
