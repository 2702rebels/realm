import { defineConfig } from "tsdown";

export default defineConfig({
  entry: [
    "./src/abstractions.ts",
    "./src/sink.ts",
    "./src/utils.ts",
    "./src/types/protobuf.ts",
    "./src/types/sendable.ts",
    "./src/types/struct.ts",
    "./src/formats/json.ts",
    "./src/formats/msgpack.ts",
    "./src/formats/protobuf.ts",
    "./src/formats/struct.ts",
    "./src/wpilog/format.ts",
    "./src/wpilog/loader.ts",
    "./src/wpilog/reader.ts",
    "./src/wpilog/values.ts",
    "./src/wpilog/writer.ts",
  ],
  format: ["esm", "cjs"],
  dts: {
    sourcemap: true,
  },
});
