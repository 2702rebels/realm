import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["./src/format.ts", "./src/glb.ts", "./src/loader.ts", "./src/react.ts", "./src/state.ts", "./src/three.ts"],
  format: ["esm", "cjs"],
  external: [/^three(\/.*)?$/, /^react(\/.*)?$/, /^@react-three\//],
  dts: {
    sourcemap: true,
  },
});
