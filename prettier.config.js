import style from "@genji-ball-team/style/prettier";

// The team's config, with one change: Prettier formats the HTML inside the site's html`...`
// templates as HTML, which adds line breaks and spaces to the markup the pages render (a space can
// show between inline elements). Those templates are the pages' output, so they stay as written.
export default { ...style, embeddedLanguageFormatting: "off" };
