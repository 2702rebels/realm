import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["./src/format.ts", "./src/state.ts", "./src/three.ts"],
  format: ["esm", "cjs"],
  external: [/^three(\/.*)?$/],
  dts: {
    sourcemap: true,
  },
});
