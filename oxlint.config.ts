import { styleConfig } from "@genji-ball-team/style/oxlint";

// `public/` holds the website's build (scripts/build-site.mjs) next to two static files, and
// `.wrangler/` is wrangler's state and the scripts' bundles.
export default styleConfig({ root: import.meta.dirname, ignores: ["public/", ".wrangler/"] });
