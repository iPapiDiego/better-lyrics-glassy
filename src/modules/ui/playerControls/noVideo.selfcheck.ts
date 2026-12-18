import assert from "node:assert/strict";
import { isVideoModeShown, NO_VIDEO_ATTR } from "@modules/ui/playerControls/playerBarControls";

interface FakeEl {
  hasAttribute(name: string): boolean;
}

const el = (attrs: string[]): FakeEl => ({ hasAttribute: name => attrs.includes(name) });

function fakeDoc(playerPageAttrs: string[] | null, rootAttrs: string[]): Document {
  return {
    documentElement: el(rootAttrs),
    querySelector: (sel: string) =>
      sel.includes("ytmusic-player-page") && playerPageAttrs ? el(playerPageAttrs) : null,
  } as unknown as Document;
}

assert.equal(isVideoModeShown(fakeDoc(["video-mode"], [])), true, "video mode is shown without the host flag");
assert.equal(
  isVideoModeShown(fakeDoc(["video-mode"], [NO_VIDEO_ATTR])),
  false,
  "the host no-video flag keeps PiP and the lyrics window on artwork"
);
assert.equal(isVideoModeShown(fakeDoc([], [NO_VIDEO_ATTR])), false, "song mode stays song mode");
assert.equal(isVideoModeShown(fakeDoc(null, [])), false, "no player page is song mode");

console.log("noVideo selfcheck passed");
