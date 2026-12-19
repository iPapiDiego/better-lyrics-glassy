import assert from "node:assert/strict";

const local: Record<string, unknown> = {};
let fullGets = 0;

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
          for (const key of keys) delete local[key];
        },
        set: async (items: Record<string, unknown>) => {
          Object.assign(local, items);
        },
      },
    },
  },
});

const { clearLyricCache, hasCachedLyrics, purgeExpiredKeys, refreshCacheInfo, setTransientStorage } = await import(
  "@core/storage"
);
const { compressString } = await import("@core/compression");
const { CACHE_INFO_SAVE_DELAY_MS, LYRICS_CACHE_MAX_SONGS, LYRICS_CACHE_TTL_MS } = await import("@constants");

const entry = (expiry: number, value = "x") => ({ type: "transient", value, expiry });
const seed = (items: Record<string, unknown>): void => {
  for (const key of Object.keys(local)) delete local[key];
  Object.assign(local, items);
};
const songId = (index: number): string => `song${String(index).padStart(7, "0")}`;

// -- Lyric cache cap --------------------------
{
  assert.equal(LYRICS_CACHE_MAX_SONGS, 150);
  const now = Date.now();
  const base = now + 60_000;
  seed({});
  for (let i = 0; i < 153; i++) {
    local[`blyrics_${songId(i)}_yt-lyrics`] = entry(base + i * 1000);
  }
  // Extra transient keys for the oldest song must be evicted with it.
  local[`blyrics_${songId(0)}_metadata`] = entry(base);
  local[`blyrics_${songId(0)}_unison`] = entry(base);
  // Newest song has two keys but counts as one song.
  local[`blyrics_${songId(152)}_metadata`] = entry(base + 152_000);
  // Persistent entry (expiry 0) on an evicted song must survive the cap.
  local[`blyrics_${songId(0)}_yt-captions`] = entry(0, "persistent");
  // Expired entry is purged but does not count toward the cap.
  local["blyrics_oldoldoldold_yt-lyrics"] = entry(now - 1);
  // Non-lyric, offset, protected and theme keys are never touched.
  local[`blyricsOffset_${songId(0)}_yt-lyrics`] = entry(1);
  local.userIdentity = entry(1);
  local.blyrics_featured_themes = { themes: [] };

  await purgeExpiredKeys();

  const remainingSongs = new Set<string>();
  for (const [key, item] of Object.entries(local)) {
    const match = /^blyrics_([a-z0-9]{11})_[a-z-]+$/.exec(key);
    if (!match) continue;
    if ((item as { expiry?: number }).expiry && (item as { expiry: number }).expiry > 0) {
      remainingSongs.add(match[1]);
    }
  }
  assert.equal(remainingSongs.size, LYRICS_CACHE_MAX_SONGS, "caps the cache at 150 unique transient songs");
  for (const evicted of [0, 1, 2]) {
    assert.equal(local[`blyrics_${songId(evicted)}_yt-lyrics`], undefined, "evicts the oldest expiry first");
  }
  assert.equal(local[`blyrics_${songId(0)}_metadata`], undefined, "evicts every transient key of an evicted song");
  assert.equal(local[`blyrics_${songId(0)}_unison`], undefined, "evicts every transient key of an evicted song");
  assert.ok(local[`blyrics_${songId(3)}_yt-lyrics`], "keeps the newer songs");
  assert.ok(local[`blyrics_${songId(152)}_yt-lyrics`], "keeps the newest song");
  assert.ok(local[`blyrics_${songId(152)}_metadata`], "keeps all keys of a kept song");
  assert.deepEqual(
    local[`blyrics_${songId(0)}_yt-captions`],
    entry(0, "persistent"),
    "never deletes persistent entries"
  );
  assert.equal(local["blyrics_oldoldoldold_yt-lyrics"], undefined, "still drops expired entries");
  assert.ok(local[`blyricsOffset_${songId(0)}_yt-lyrics`], "keeps offsets");
  assert.ok(local.userIdentity, "never deletes protected keys");
  assert.ok(local.blyrics_featured_themes, "keeps non-lyric keys");

  const keysAfterFirstPurge = Object.keys(local).sort();
  await purgeExpiredKeys();
  assert.deepEqual(Object.keys(local).sort(), keysAfterFirstPurge, "purge is idempotent once under the cap");
}

// -- hasCachedLyrics --------------------------
{
  const now = Date.now();
  const body = { version: "2.2.0", lyrics: [{ startTimeMs: 0, words: "hi", durationMs: 1 }], source: "x" };
  seed({
    [`blyrics_aaaaaaaaaaa_yt-lyrics`]: entry(now + LYRICS_CACHE_TTL_MS, compressString(JSON.stringify(body))),
  });
  assert.equal(await hasCachedLyrics("aaaaaaaaaaa"), true, "finds a cached positive lyric");

  seed({
    [`blyrics_aaaaaaaaaaa_yt-lyrics`]: entry(
      now + 60_000,
      compressString(JSON.stringify({ version: "2.2.0", missing: true }))
    ),
  });
  assert.equal(await hasCachedLyrics("aaaaaaaaaaa"), false, "negative cache entries are not cached lyrics");

  seed({
    [`blyrics_aaaaaaaaaaa_yt-lyrics`]: entry(now - 1, compressString(JSON.stringify(body))),
  });
  assert.equal(await hasCachedLyrics("aaaaaaaaaaa"), false, "expired entries are not cached lyrics");

  seed({
    [`blyrics_aaaaaaaaaaa_metadata`]: entry(now + LYRICS_CACHE_TTL_MS, compressString(JSON.stringify({ song: "x" }))),
  });
  assert.equal(await hasCachedLyrics("aaaaaaaaaaa"), false, "metadata alone is not cached lyrics");
}

// -- Grouped cacheInfo save --------------------------
{
  seed({});
  fullGets = 0;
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
    await setTransientStorage("blyrics_aaaaaaaaaaa_yt-lyrics", "hello", 60_000);
    await setTransientStorage("blyrics_bbbbbbbbbbb_yt-lyrics", "world", 60_000);

    assert.equal(scheduled.length, 1, "a burst of saves schedules a single trailing cacheInfo refresh");
    assert.equal(scheduled[0].ms, CACHE_INFO_SAVE_DELAY_MS, "uses the configured delay");
    assert.equal(fullGets, 0, "saving does not read all of local storage");
    assert.equal(local.cacheInfo, undefined, "cacheInfo is not written on every save");

    scheduled[0].fn();
    for (let i = 0; i < 100 && local.cacheInfo === undefined; i++) {
      await new Promise(resolve => realSetTimeout(resolve, 5));
    }
    const expectedSize = Object.keys(local)
      .filter(key => key.startsWith("blyrics_") && key.includes("_yt-lyrics"))
      .reduce((sum, key) => sum + JSON.stringify(local[key]).length, 0);
    assert.deepEqual(local.cacheInfo, { count: 2, size: expectedSize }, "the delayed refresh computes the final stats");
    assert.equal(fullGets, 1, "one full storage read for the whole burst");

    await setTransientStorage("blyrics_ccccccccccc_yt-lyrics", "third", 60_000);
    assert.equal(scheduled.length, 2, "saves after the refresh schedule another one");
    scheduled[1].fn();
    for (let i = 0; i < 100 && (local.cacheInfo as { count?: number } | undefined)?.count !== 3; i++) {
      await new Promise(resolve => realSetTimeout(resolve, 5));
    }
    assert.equal((local.cacheInfo as { count?: number }).count, 3, "second refresh includes the new song");
  } finally {
    Object.assign(globalThis, { setTimeout: realSetTimeout, clearTimeout: realClearTimeout });
  }

  const refreshed = await refreshCacheInfo();
  assert.equal(local.cacheInfo as object, refreshed, "refreshCacheInfo still writes immediately");
  const cleared = await clearLyricCache();
  assert.deepEqual(cleared, { count: 0, size: 0 }, "clearLyricCache still clears immediately");
  assert.deepEqual(local.cacheInfo, { count: 0, size: 0 }, "cacheInfo is zeroed immediately after clearing");
}

console.log("storage cap self-check passed");
