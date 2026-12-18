import assert from "node:assert/strict";
import { artworkFallbacks, loadFirstArtwork } from "./artworkFallback";

const url = "https://i.ytimg.com/vi/example/hqdefault.jpg?sig=x";
assert.deepEqual(artworkFallbacks(url, "player"), [
  "https://i.ytimg.com/vi/example/maxresdefault.jpg",
  "https://i.ytimg.com/vi/example/sddefault.jpg",
  "https://i.ytimg.com/vi/example/hqdefault.jpg", url, "player",
]);
assert.equal(artworkFallbacks("https://i.ytimg.com/vi/example/hq720.jpg?x=1")[0], "https://i.ytimg.com/vi/example/maxresdefault.jpg");
const attempted: string[] = [];
const factory = (): HTMLImageElement => {
  const img = { onload: null as (() => void) | null, onerror: null as (() => void) | null, naturalWidth: 0,
    set src(value: string) { attempted.push(value); queueMicrotask(() => { img.naturalWidth = value === "placeholder" ? 120 : 640; value === "error" ? img.onerror?.() : img.onload?.(); }); },
  };
  return img as unknown as HTMLImageElement;
};
assert.equal(await loadFirstArtwork(["error", "placeholder", "good"], new AbortController().signal, factory), "good");
assert.deepEqual(attempted, ["error", "placeholder", "good"]);
assert.equal(await loadFirstArtwork(["error", "placeholder"], new AbortController().signal, factory), null);
