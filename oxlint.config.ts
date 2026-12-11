import { styleConfig } from "@genji-ball-team/style/oxlint";

// `public/` holds the website's build (scripts/build-site.mjs) next to two static files, and
// `.wrangler/` is wrangler's state and the scripts' bundles.
const config = styleConfig({
  // tsc checks this file with Node's types (scripts/tsconfig.json), but the type-aware lint reads it
  // with the nearest tsconfig, the root one, whose Workers types have no `import.meta.dirname`.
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
  // The scripts and Node tests run in Node.
  { files: ["scripts/*.mjs", "test/*.node.mjs"], env: { node: true } },
);

export default config;
