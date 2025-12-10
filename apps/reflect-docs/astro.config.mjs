// @ts-check
import starlight from "@astrojs/starlight";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

// https://astro.build/config
export default defineConfig({
  trailingSlash: "never",
  integrations: [
    starlight({
      title: "Reflect Documentation",
      logo: {
        alt: "Reflect",
        src: "./public/reflect.svg",
      },
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/2702rebels/realm/tree/main/apps/reflect" }],
      sidebar: [
        {
          label: "Overview",
          slug: "overview",
        },
        {
          label: "Getting Started",
          autogenerate: { directory: "getting-started" },
        },
        {
          label: "Reference",
          autogenerate: { directory: "reference" },
        },
        {
          label: "Contribute to Reflect",
          slug: "contribute",
        },
      ],
      customCss: ["./src/styles/global.css"],
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
