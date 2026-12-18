/** YouTube can return a successful 120x90 placeholder for unavailable artwork. */
export function artworkFallbacks(url: string, playerUrl?: string | null): string[] {
  const match = url.match(/^(https?:\/\/[^/]*ytimg\.com\/vi\/[^/]+\/)(?:maxresdefault|sddefault|hqdefault|mqdefault|default|hq720)\.jpg/);
  const choices = match
    ? ["maxresdefault", "sddefault", "hqdefault"].map(size => `${match[1]}${size}.jpg`)
    : [url];
  return [...new Set([...choices, url, ...(playerUrl ? [playerUrl] : [])])];
}

export function loadFirstArtwork(urls: readonly string[], signal: AbortSignal, createImage: () => HTMLImageElement = () => new Image()): Promise<string | null> {
  return new Promise(resolve => {
    const next = (index: number): void => {
      if (signal.aborted || index >= urls.length) { resolve(null); return; }
      const img = createImage();
      img.onload = () => img.naturalWidth > 120 ? resolve(urls[index]) : next(index + 1);
      img.onerror = () => next(index + 1);
      img.src = urls[index];
    };
    next(0);
  });
}
