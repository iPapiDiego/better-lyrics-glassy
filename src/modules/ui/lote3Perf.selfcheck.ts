import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const publicFile = (name: string): string => fileURLToPath(new URL(`../../../public/${name}`, import.meta.url));

const stubMatchMedia = () => ({
  matches: false,
  media: "",
  onchange: null,
  addListener() {},
  removeListener() {},
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent: () => false,
});

const installAppStateGlobals = (): JSDOM => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
  const { window } = dom;
  Object.defineProperty(window.document, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
  Object.defineProperty(window.Element.prototype, "animate", {
    configurable: true,
    writable: true,
    value: () => ({
      cancel() {},
      pause() {},
      play() {},
      finish() {},
      currentTime: 0,
      startTime: 0,
      playbackRate: 1,
      playState: "running",
      effect: { getTiming: () => ({ duration: 1000, delay: 0 }) },
    }),
  });
  class NoopResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  class NoopIntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }
  Object.defineProperty(window, "matchMedia", { configurable: true, value: stubMatchMedia });
  Object.assign(window, {
    ResizeObserver: NoopResizeObserver,
    IntersectionObserver: NoopIntersectionObserver,
  });
  Object.assign(globalThis, {
    window,
    document: window.document,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    DOMRect: window.DOMRect,
    DocumentFragment: window.DocumentFragment,
    DOMParser: window.DOMParser,
    MutationObserver: window.MutationObserver,
    ResizeObserver: NoopResizeObserver,
    IntersectionObserver: NoopIntersectionObserver,
    Event: window.Event,
    CustomEvent: window.CustomEvent,
    getComputedStyle: window.getComputedStyle.bind(window),
    matchMedia: stubMatchMedia,
    chrome: {
      runtime: { getURL: (path: string) => path, getManifest: () => ({ version: "3.0.0.0" }) },
      storage: {
        local: {
          get: (_keys: unknown, cb?: (items: Record<string, unknown>) => void) => {
            cb?.({});
            return Promise.resolve({});
          },
          set: () => Promise.resolve(),
        },
        onChanged: { addListener: () => {}, removeListener: () => {} },
      },
      i18n: { getMessage: (key: string) => key, getUILanguage: () => "en" },
    },
  });
  return dom;
};

// T1: the idle tick suspension flag ships enabled by default.
{
  const dom = installAppStateGlobals();
  const { AppState } = await import("@core/appState");
  assert.equal(AppState.isIdleTickSuspensionEnabled, true, "idle tick suspension defaults to true");
  dom.window.close();
}

// T2: mergetheme uses one shared observer and its node relevance helper is selector-aware.
{
  const dom = new JSDOM(
    "<!doctype html><html><head></head><body><ytmusic-popup-container></ytmusic-popup-container></body></html>",
    {
      pretendToBeVisual: true,
      runScripts: "outside-only",
    }
  );
  const { window } = dom;
  window.console.info = () => {};
  window.console.debug = () => {};
  const observed: Array<{ target: EventTarget | null; options: MutationObserverInit }> = [];
  const originalObserve = window.MutationObserver.prototype.observe;
  window.MutationObserver.prototype.observe = function (target, options) {
    observed.push({ target, options: { ...options } });
    return originalObserve.call(this, target, options);
  };
  window.eval(
    `${readFileSync(publicFile("mergetheme.js"), "utf8")}\n;window.__lote3Merge = { nankillNodeContainsSelector, nankillMutationTouchesSelector, NANKILL_SHARED_DOM_ATTR_FILTER };`
  );
  const hooks = (window as unknown as { __lote3Merge: Record<string, any> }).__lote3Merge;
  const doc = window.document;
  const container = doc.createElement("div");
  container.className = "blyrics-container";
  const wrapper = doc.createElement("div");
  wrapper.appendChild(container);
  const word = doc.createElement("span");
  assert.equal(hooks.nankillNodeContainsSelector(container, ".blyrics-container"), true);
  assert.equal(hooks.nankillNodeContainsSelector(wrapper, ".blyrics-container"), true);
  assert.equal(hooks.nankillNodeContainsSelector(word, ".blyrics-container"), false);
  assert.equal(
    hooks.nankillMutationTouchesSelector({ addedNodes: [word], removedNodes: [] }, ".blyrics-container"),
    false
  );
  assert.equal(
    hooks.nankillMutationTouchesSelector({ addedNodes: [wrapper], removedNodes: [] }, ".blyrics-container"),
    true
  );

  const sharedObservers = observed.filter(
    ({ target, options }) => target === doc.documentElement && options.childList === true && options.subtree === true
  );
  assert.equal(sharedObservers.length, 1, "documentElement has one shared childList/subtree observer");
  assert.equal(sharedObservers[0].options.attributes, true);
  assert.deepEqual(
    [...(sharedObservers[0].options.attributeFilter ?? [])].sort(),
    [...hooks.NANKILL_SHARED_DOM_ATTR_FILTER].sort()
  );
  assert.equal(
    observed.some(({ target, options }) => target === doc.body && options.attributes === true),
    false,
    "no body-wide attribute observer remains"
  );
  window.close();
}

// T2+T4: fix.js scopes dialog observation to popup roots and defers writes by two paint frames.
{
  const dom = new JSDOM(
    "<!doctype html><html><head></head><body><ytmusic-popup-container></ytmusic-popup-container></body></html>",
    { pretendToBeVisual: true, runScripts: "outside-only" }
  );
  const { window } = dom;
  window.console.info = () => {};
  window.console.debug = () => {};
  const observed: Array<{ target: EventTarget | null; options: MutationObserverInit }> = [];
  const originalObserve = window.MutationObserver.prototype.observe;
  window.MutationObserver.prototype.observe = function (target, options) {
    observed.push({ target, options: { ...options } });
    return originalObserve.call(this, target, options);
  };
  const source = readFileSync(publicFile("fix.js"), "utf8");
  const hooked = source.replace(
    /\n  init\(\);\n\}\)\(\);\s*$/,
    "\n  window.__lote3Fix = { scheduleAfterNextPaint };\n  init();\n})();\n"
  );
  window.eval(hooked);
  const hooks = (window as unknown as { __lote3Fix: Record<string, any> }).__lote3Fix;
  const doc = window.document;
  const popup = doc.querySelector("ytmusic-popup-container");
  const popupObserver = observed.find(
    ({ target, options }) =>
      target === popup &&
      options.attributes === true &&
      Array.isArray(options.attributeFilter) &&
      options.attributeFilter.includes("opened")
  );
  assert.ok(popupObserver, "popup container gets the opened/aria-hidden attribute observer");
  assert.deepEqual([...(popupObserver.options.attributeFilter ?? [])], ["opened", "aria-hidden"]);
  assert.equal(popupObserver.options.subtree, true);
  assert.equal(
    observed.some(
      ({ target, options }) => target === doc.body && options.attributes === true && options.subtree === true
    ),
    false,
    "dialog fade does not observe document.body"
  );

  const frames: Array<() => void> = [];
  window.requestAnimationFrame = (callback: FrameRequestCallback) => {
    frames.push(() => callback(0));
    return frames.length;
  };
  let ran = false;
  hooks.scheduleAfterNextPaint(() => {
    ran = true;
  });
  assert.equal(frames.length, 1);
  frames.shift()!();
  assert.equal(ran, false, "styled state is not changed on the first frame");
  assert.equal(frames.length, 1);
  frames.shift()!();
  assert.equal(ran, true, "next paint schedules the deferred write");
  window.close();
}

// T3: GlassyFlow only invalidates its line cache for line/footer/credits node changes.
{
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    pretendToBeVisual: true,
    runScripts: "outside-only",
  });
  const { window } = dom;
  window.console.info = () => {};
  window.console.debug = () => {};
  const source = readFileSync(publicFile("glassyflow-super.js"), "utf8");
  const hooked = source.replace(
    /\}\)\(\);\s*$/,
    "\n    window.__lote3Glassy = { _nodeTouchesLines, _isRelevantLinesMutation };\n})();\n"
  );
  window.eval(hooked);
  const hooks = (window as unknown as { __lote3Glassy: Record<string, any> }).__lote3Glassy;
  const doc = window.document;
  const line = doc.createElement("div");
  line.className = "blyrics--line";
  const wrapper = doc.createElement("div");
  wrapper.appendChild(line);
  const word = doc.createElement("span");
  const record = (added: Node[], removed: Node[] = []) => ({
    type: "childList",
    addedNodes: added,
    removedNodes: removed,
  });
  assert.equal(hooks._isRelevantLinesMutation(record([word])), false, "word spans do not invalidate lines");
  assert.equal(hooks._isRelevantLinesMutation(record([word], [word])), false);
  assert.equal(hooks._isRelevantLinesMutation(record([line])), true);
  assert.equal(hooks._isRelevantLinesMutation(record([wrapper])), true);
  assert.equal(hooks._isRelevantLinesMutation(record([], [line])), true);
  window.close();
}

console.log("lote3Perf self-check passed");
