type StreamQuality = 'max' | 'saver';

// Filters v.redd.it HLS/DASH master manifests in MAIN world so Reddit's player selects max or data-saver variants.
export const streamManifestUrl = (value: string | URL, base = location.href) => {
  try {
    const url = new URL(String(value), base);
    return url.protocol === 'https:' &&
      url.hostname === 'v.redd.it' &&
      /\/(?:HLSPlaylist\.m3u8|DASHPlaylist\.mpd)$/i.test(url.pathname)
      ? url.pathname
      : '';
  } catch {
    return '';
  }
};
function filterHlsManifest(text: string, mode: StreamQuality) {
  if (typeof text !== 'string' || !text.includes('#EXT-X-STREAM-INF')) return text;
  const lines = text.split(/\r?\n/),
    variants = [],
    headers = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const uri = lines[i + 1] || '';
      const res = /RESOLUTION=\d+x(\d+)/i.exec(line),
        bw = /BANDWIDTH=(\d+)/i.exec(line);
      variants.push({
        index: headers.length,
        inf: line,
        uri,
        height: res ? Number(res[1]) : 0,
        bandwidth: bw ? Number(bw[1]) : 0
      });
      headers.push(null);
      i++;
    } else headers.push(line);
  }
  if (variants.length < 2) return text;
  const sorted = [...variants].sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
  let keep;
  if (mode === 'max') keep = new Set([sorted[0]]);
  else {
    const low = variants.filter((v) => v.height > 0 && v.height <= 480);
    keep = new Set(low.length ? low : [sorted[sorted.length - 1]]);
  }
  const out = [];
  for (let i = 0; i < headers.length; i++) {
    if (headers[i] !== null) {
      out.push(headers[i]);
      continue;
    }
    const v = variants.find((item) => item.index === i);
    if (v && keep.has(v)) out.push(v.inf, v.uri);
  }
  return out.join('\n');
}
function filterDashManifest(text: string, mode: StreamQuality) {
  if (typeof text !== 'string' || !text.includes('<Representation')) return text;
  return text.replace(/<AdaptationSet\b[^>]*>[\s\S]*?<\/AdaptationSet>/gi, (block) => {
    if (/contentType=["']audio["']|mimeType=["']audio\//i.test(block)) return block;
    const reps = [...block.matchAll(/<Representation\b([^>]*)>[\s\S]*?<\/Representation>/gi)].map((match) => {
      const attrs = match[1],
        h = /\bheight=["'](\d+)["']/i.exec(attrs),
        bw = /\bbandwidth=["'](\d+)["']/i.exec(attrs);
      return { raw: match[0], height: h ? Number(h[1]) : 0, bandwidth: bw ? Number(bw[1]) : 0 };
    });
    if (reps.length < 2) return block;
    const sorted = [...reps].sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
    const keep =
      mode === 'max'
        ? new Set([sorted[0].raw])
        : new Set(
            (() => {
              const low = reps.filter((r) => r.height > 0 && r.height <= 480);
              return (low.length ? low : [sorted[sorted.length - 1]]).map((r) => r.raw);
            })()
          );
    return block.replace(/<Representation\b[^>]*>[\s\S]*?<\/Representation>/gi, (raw) =>
      keep.has(raw) ? raw : ''
    );
  });
}
export function filterStreamManifest(path: string, text: string, mode: StreamQuality) {
  return /\.m3u8$/i.test(path) ? filterHlsManifest(text, mode) : filterDashManifest(text, mode);
}
