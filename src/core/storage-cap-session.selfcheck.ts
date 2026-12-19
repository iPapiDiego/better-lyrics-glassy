import assert from "node:assert/strict";

const local: Record<string, unknown> = {};
let fullGets = 0;
let removeCalls: string[][] = [];

const readKeys = (keys?: string | string[] | null): Record<string, unknown> => {
  if (keys === null || keys === undefined) {
    fullGets++;
    return { ...local };
  }
  const list = Array.isArray(keys) ? keys : [keys];
  const items: Record<string, unknown> = {};
  for (const key of list) {
    if (key in local) items[key] = local[key];
  }
  return items;
};

Object.assign(globalThis, {
  chrome: {
    storage: {
      local: {
        get: async (keys?: string | string[] | null, cb?: (items: Record<string, unknown>) => void) => {
          const items = readKeys(keys);
          cb?.(items);
          return items;
        },
        remove: async (keys: string[]) => {
          removeCalls.push([...keys]);
          for (const key of keys) delete local[key];
        },
        set: async (items: Record<string, unknown>) => {
          Object.assign(local, items);
        },
      },
    },
  },
});

const { setTransientStorage } = await import("@core/storage");
const { CACHE_INFO_SAVE_DELAY_MS, LYRICS_CACHE_MAX_SONGS } = await import("@constants");

const entry = (expiry: number, value = "x") => ({ type: "transient", value, expiry });
const seed = (items: Record<string, unknown>): void => {
  for (const key of Object.keys(local)) delete local[key];
  Object.assign(local, items);
};
const songId = (index: number): string => `song${String(index).padStart(7, "0")}`;
const countTransientSongs = (): number => {
  const songs = new Set<string>();
  for (const [key, item] of Object.entries(local)) {
    const match = /^blyrics_([a-z0-9]{11})_yt-lyrics$/.exec(key);
    if (!match) continue;
    const expiry = (item as { expiry?: number }).expiry;
    if (expiry && expiry > 0) songs.add(match[1]);
  }
  return songs.size;
};

// -- Session cap during grouped cache work --------------------------
{
  assert.equal(LYRICS_CACHE_MAX_SONGS, 150, "lyric cache cap is 150 songs");
  seed({});
  removeCalls = [];
  fullGets = 0;

  // Persistent entry on an evicted song and protected keys must survive the session purge.
  local[`blyrics_${songId(0)}_yt-captions`] = entry(0, "persistent");
  local.userIdentity = entry(0, "protected");
  local.blyrics_featured_themes = { themes: [] };

  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const scheduled: Array<{ fn: () => void; ms: number }> = [];
  Object.assign(globalThis, {
    setTimeout: (fn: () => void, ms: number) => {
      scheduled.push({ fn, ms });
      return scheduled.length;
    },
    clearTimeout: () => {},
  });
  try {
    for (let i = 0; i < 160; i++) {
      await setTransientStorage(`blyrics_${songId(i)}_yt-lyrics`, "verse", 60_000 + i * 1000);
    }

    assert.equal(scheduled.length, 1, "a burst of 160 saves schedules a single grouped cache job");
    assert.equal(scheduled[0].ms, CACHE_INFO_SAVE_DELAY_MS, "uses the configured 5 s delay");
    assert.equal(fullGets, 0, "the burst itself does not read all of local storage");
    assert.equal(removeCalls.length, 0, "the burst itself does not purge");
    assert.equal(countTransientSongs(), 160, "all 160 songs are stored before the delayed job runs");

    scheduled[0].fn();
    for (let i = 0; i < 200 && local.cacheInfo === undefined; i++) {
      await new Promise(resolve => realSetTimeout(resolve, 5));
    }

    assert.ok(local.cacheInfo, "the grouped job writes cacheInfo");
    assert.equal(removeCalls.length, 1, "one purge for the whole burst");
    assert.equal(removeCalls[0].length, 10, "the purge evicts the 10 oldest songs in one removal");
    assert.equal(fullGets, 1, "one full storage read for purge and cacheInfo in the whole burst");
  } finally {
    Object.assign(globalThis, { setTimeout: realSetTimeout, clearTimeout: realClearTimeout });
  }

  assert.equal(countTransientSongs(), 150, "after the delay the cache holds 150 songs");
  assert.equal(countTransientSongs(), LYRICS_CACHE_MAX_SONGS, "the session cache stays at the cap");
  for (let i = 0; i < 10; i++) {
    assert.equal(local[`blyrics_${songId(i)}_yt-lyrics`], undefined, "evicts the oldest expiry first");
  }
  assert.ok(local[`blyrics_${songId(10)}_yt-lyrics`], "keeps the newer songs");
  assert.ok(local[`blyrics_${songId(159)}_yt-lyrics`], "keeps the newest song");
  assert.deepEqual(
    local[`blyrics_${songId(0)}_yt-captions`],
    entry(0, "persistent"),
    "keeps persistent entries on an evicted song"
  );
  assert.deepEqual(local.userIdentity, entry(0, "protected"), "never deletes protected keys");
  assert.deepEqual(local.blyrics_featured_themes, { themes: [] }, "keeps non-lyric keys");
}

console.log("storage cap session self-check passed");
