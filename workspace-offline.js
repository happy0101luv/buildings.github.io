const requestedRelease = new URL(self.location.href).searchParams.get('release');
const local = self.location.hostname === '127.0.0.1' && self.location.port === '4322' && /^\d+\.\d+\.\d+$/.test(requestedRelease);
const base = new URL(local ? `/workspace/releases/${requestedRelease}/` : './', self.location.href);
const scope = new URL(local ? '/workspace/' : self.registration.scope, self.location.href);
const prefix = `shoufang-workspace:${scope.pathname}:`;
const build = '1.3.41';
const cacheName = `${prefix}${build}:${base.pathname}`;
const entries = ['index.html', 'buyer/index.html', 'mini%20program/index.html', 'mini%20program/workspace.html'];

async function warmWorkspace() {
  const documents = new Map();
  const dependencies = new Set(['manifest.json', 'buyer/records.js', 'buyer/workspace-records.js',
    'assets/brand/shoufang-180.png', 'assets/brand/shoufang-192.png', 'assets/brand/shoufang-512.png',
    'assets/brand/wanwu_mark.png', 'assets/brand/wanwu_full_logo_light.png'].map(path => new URL(path, base).href));
  for (const name of entries) {
    const url = new URL(name, base);
    const request = new URL(url);
    request.searchParams.set('workspace-build', build);
    const response = await fetch(request, { cache: 'reload' });
    if (!response.ok) throw Error(`Cannot prepare ${name}`);
    const html = await response.clone().text();
    if (name.startsWith('mini') && !html.includes(`name="wanwu-app-version" content="${build}"`)
      || name.startsWith('buyer') && !html.includes(`./app.js?v=${build}"`)) throw Error('Workspace release is incomplete');
    documents.set(url.href, response);
    for (const match of html.matchAll(/<(?:script|link)\b[^>]*\s(?:src|href)="([^"]+)"[^>]*>/gi)) {
      const asset = new URL(match[1], url);
      if (asset.origin === base.origin && asset.pathname.startsWith(base.pathname)) dependencies.add(asset.href);
    }
  }
  const cache = await caches.open(cacheName);
  await cache.addAll([...dependencies].map(url => new Request(url, { cache: 'reload' })));
  await Promise.all([...documents].map(([url, response]) => cache.put(url, response)));
}

self.addEventListener('install', event => event.waitUntil(warmWorkspace().then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const names = await caches.keys();
  await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName).map(name => caches.delete(name)));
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
  const relative = workspacePath(url);
  if (relative === null) return;
  const path = ({ '': 'index.html', buyer: 'buyer/index.html', 'buyer/': 'buyer/index.html', 'mini%20program/': 'mini%20program/index.html' })[relative] ?? relative;
  if (request.mode === 'navigate' && !entries.includes(path)) return;
  event.respondWith(fetch(request).catch(async error => {
    const key = new URL(path, base);
    key.search = url.search;
    const cache = await caches.open(cacheName);
    const cached = await cache.match(key.href, { ignoreSearch: true });
    if (!cached) throw error;
    return cached;
  }));
});
