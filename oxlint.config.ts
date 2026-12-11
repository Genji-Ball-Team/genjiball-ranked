import { styleConfig } from "@genji-ball-team/style/oxlint";

// `public/` holds the website's build (scripts/build-site.mjs) next to two static files, and
// `.wrangler/` is wrangler's state and the scripts' bundles.
const config = styleConfig({
  // The type-aware lint reads this file with the root tsconfig, whose Workers types have no
  // `import.meta.dirname`; tsc checks it with Node's (scripts/tsconfig.json).
  // oxlint-disable-next-line typescript/no-unsafe-assignment
  root: import.meta.dirname,
  ignores: ["public/", ".wrangler/"],
});

config.overrides.push(
  // The Worker's entry point: Workers find its handlers on the module's default export.
  { files: ["src/index.ts"], rules: { "import/no-default-export": "off" } },
  // Vitest types its asymmetric matchers (`expect.any`, `expect.objectContaining`) as `any`, and
  // a matcher stands in for a value inside the expected object.
  { files: ["test/**"], rules: { "typescript/no-unsafe-assignment": "off" } },
);

export default config;
