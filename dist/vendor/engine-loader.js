// Shared worker side of both engines: download with progress, keep the file on
// the device, then pass UCI lines back and forth.
const CACHE = 'pion-engine';

async function load(url, size) {
  const cache = await self.caches?.open(CACHE).catch(() => null);
  const saved = await cache?.match(url).catch(() => null);
  if (saved) {
    const bytes = await saved.arrayBuffer();
    if (bytes.byteLength === size) return bytes;
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = new Uint8Array(size), reader = response.body.getReader();
  let received = 0, shown = -1;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (received + value.length > size) throw new Error('Ukuran engine tidak sesuai.');
    bytes.set(value, received); received += value.length;
    const percent = Math.floor(received / size * 100);
    if (percent !== shown) { shown = percent; postMessage(`progress ${percent}`); }
  }
  if (received !== size) throw new Error('Unduhan engine terputus.');
  if (cache) {
    // Older builds of the same engine are no longer needed.
    const folder = url.slice(0, url.lastIndexOf('/') + 1);
    for (const old of await cache.keys()) if (old.url.startsWith(folder) && old.url !== url) await cache.delete(old);
    await cache.put(url, new Response(bytes, { headers: { 'Content-Type': 'application/wasm' } })).catch(() => {});
  }
  return bytes;
}

export function serve(url, size, create) {
  const waiting = [];
  let handle = line => waiting.push(line);
  onmessage = ({ data }) => handle(data);
  load(url, size).then(bytes => create(bytes, line => postMessage(line))).then(ready => {
    handle = ready;
    waiting.splice(0).forEach(ready);
  }).catch(error => postMessage(`failed ${error.message}`));
}
