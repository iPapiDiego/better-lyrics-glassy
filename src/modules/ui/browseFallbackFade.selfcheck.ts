import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const publicFile = (name: string): string => fileURLToPath(new URL(`../../../public/${name}`, import.meta.url));
const css = readFileSync(publicFile("mergetheme.js"), "utf8");
const cssBlock = (selector: string): string => {
  const index = css.indexOf(selector);
  assert.notEqual(index, -1, `missing CSS selector: ${selector}`);
  const open = css.indexOf("{", index);
  const close = css.indexOf("}", open);
  assert.ok(open !== -1 && close !== -1, `unterminated CSS rule: ${selector}`);
  return css.slice(open + 1, close);
};

// Returning to Inicio/Search must not kill the blurred ::before fallback at the
// start of the 0.5 s canvas fade-in (that exposed the black page behind).
assert.equal(
  css.includes('html:not([data-bls-browse-kawarp~="homepage"]) #browse-page::before'),
  false,
  "the homepage fallback must not disappear as soon as the browse token is added"
);
assert.equal(
  css.includes('html:not([data-bls-browse-kawarp~="search"]) #search-page::before'),
  false,
  "the search fallback must not disappear as soon as the browse token is added"
);
const base = cssBlock("#browse-page::before,\n#search-page::before");
assert.match(base, /content:\s*"";/, "the base fallback rule stays unconditional");
const hidden = cssBlock(
  'html[data-bls-browse-kawarp~="homepage"] #browse-page::before,\nhtml[data-bls-browse-kawarp~="search"] #search-page::before'
);
assert.match(hidden, /opacity:\s*0;/, "the token hides the fallback through opacity");
assert.match(
  hidden,
  /transition:\s*opacity\s+0s\s+linear\s+0\.5s/,
  "the fallback stays visible for the 0.5 s opacity fade before hiding"
);

// The black backdrop must not darken the fallback before the canvas covers it;
// same 0.5 s duration, delayed curve so the composed brightness stays monotonic.
const backdrop = cssBlock(
  "#better-lyrics-kawarp-backdrop-homepage,\n#better-lyrics-kawarp-backdrop-search"
);
assert.match(
  backdrop,
  /transition:\s*opacity\s+0\.5s\s+ease-in\s*!important;/,
  "browse backdrops use a 0.5 s ease-in opacity fade"
);

console.log("browseFallbackFade selfcheck OK");
