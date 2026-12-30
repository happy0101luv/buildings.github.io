const requestedRelease = new URL(self.location.href).searchParams.get('release');
const local = self.location.hostname === '127.0.0.1' && self.location.port === '4322' && /^\d+\.\d+\.\d+$/.test(requestedRelease);
const base = new URL(local ? `/workspace/releases/${requestedRelease}/` : './', self.location.href);
const scope = new URL(local ? '/workspace/' : self.registration.scope, self.location.href);
const prefix = `shoufang-workspace:${scope.pathname}:`;
const build = '1.4.31';
const cacheName = `${prefix}${build}:${base.pathname}`;
const entries = ['index.html', 'buyer/index.html', 'view/index.html', 'mini%20program/index.html', 'mini%20program/workspace.html'];

async function warmWorkspace() {
  const documents = new Map();
  const dependencies = new Set(['manifest.json', 'buyer/records.js?v=1.4.31', 'buyer/workspace-records.js?v=1.4.31',
    'assets/brand/shoufang-180.png', 'assets/brand/shoufang-192.png', 'assets/brand/shoufang-512.png',
    'assets/brand/wanwu-entry.webp', 'assets/brand/wanwu_mark.png', 'assets/brand/wanwu_full_logo_light.png'].map(path => new URL(path, base).href));
  for (const name of entries) {
    const url = new URL(name, base);
    const request = new URL(url);
    request.searchParams.set('workspace-build', build);
    const response = await fetch(request, { cache: 'reload' });
    if (!response.ok) throw Error(`Cannot prepare ${name}`);
    const html = await response.clone().text();
    if (name === 'index.html' && !html.includes(`name="workspace-version" content="${build}"`)
      || (name.startsWith('mini') || name.startsWith('view/')) && !html.includes(`name="wanwu-app-version" content="${build}"`)
      || name.startsWith('buyer') && (!html.includes(`./app.js?v=${build}"`)
        || !html.includes(`./start.js?v=${build}"`))) throw Error('Workspace release is incomplete');
    documents.set(url.href, response);
    for (const match of html.matchAll(/<(?:script|link)\b[^>]*\s(?:src|href)="([^"]+)"[^>]*>/gi)) {
      const asset = new URL(match[1], url);
      if (asset.origin === base.origin && asset.pathname.startsWith(base.pathname)) dependencies.add(asset.href);
    }
  }
  const cache = await caches.open(cacheName);
  await cache.addAll([...dependencies].map(url => new Request(url, { cache: 'reload' })));
  const homepage = new URL('index.html', base).href;
  const entry = documents.get(homepage);
  documents.delete(homepage);
  await Promise.all([...documents].map(([url, response]) => cache.put(url, response)));
  await cache.put(homepage, entry);
}

self.addEventListener('install', event => event.waitUntil(warmWorkspace().then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const names = await caches.keys();
  const previous = names.filter(name => name.startsWith(prefix) && name !== cacheName);
  await Promise.all(previous.slice(0, -1).map(name => caches.delete(name)));
  await self.clients.claim();
})()));

function workspacePath(url) {
  if (url.pathname.startsWith(base.pathname)) return url.pathname.slice(base.pathname.length);
  if (!url.pathname.startsWith(scope.pathname)) return null;
  const relative = url.pathname.slice(scope.pathname.length);
  return relative.startsWith('releases/') ? null : relative;
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== base.origin) return;
  if (['workspace-build', 'workspace-build-check', 'wanwu-version-check'].some(key => url.searchParams.has(key))) return;
  const relative = workspacePath(url);
  if (relative === null) return;
  const path = ({ '': 'index.html', buyer: 'buyer/index.html', 'buyer/': 'buyer/index.html', 'mini%20program/': 'mini%20program/index.html' })[relative] ?? relative;
  if (request.mode === 'navigate' && !entries.includes(path)) return;
  if (request.mode !== 'navigate' && !/^(?:assets|buyer|mini%20program|view)\/|^manifest\.json$/.test(relative)) return;
  event.respondWith((async () => {
    if (request.mode === 'navigate') {
      const expected = url.searchParams.get('workspace-version');
      // Keep a module on the same release as the shell that mounted it.
      const name = expected && /^\d+\.\d+\.\d+$/.test(expected)
        ? `${prefix}${expected}:${base.pathname}` : cacheName;
      const key = new URL(path, base);
      if ((await caches.has(name)) && (await caches.match(new URL('index.html', base), { cacheName: name }))) {
        const cached = await caches.match(key, { cacheName: name });
        if (cached) {
          // A local launch URL must keep relative links inside the immutable release.
          if (local && !url.pathname.startsWith(base.pathname)) {
            key.search = url.search;
            return Response.redirect(key.href, 302);
          }
          return cached;
        }
      }
    } else {
      const cached = await caches.match(request, { cacheName });
      if (cached) return cached;
      if (url.searchParams.has('v')) {
        const old = (await caches.keys()).find(name => name.startsWith(prefix) && name !== cacheName);
        const previous = old && await caches.match(request, { cacheName: old });
        if (previous) return previous;
      }
    }
    return fetch(request);
  })());
});
