/* 清源精舍 PWA · service worker
   —— 本文件由 Hugo 在构建时生成（layouts/index.sw.js → /sw.js），不要改 public/sw.js。

   缓存策略（2026-12-09 重定）：
     · 页面导航      network-first，失败回退已缓存副本 → /offline.html，不出白屏
     · 数据          /appdata.json、/index.json 一律 network-first，内容永远最新
     · 应用代码      /app/*、/install/* 是**无指纹**文件，改 network-first，
                     否则改一次 app.js 就要手工升版本，漏了就永久锁死旧代码
     · 指纹资源      /assets/*（Hugo 打包后带 hash）cache-first，命中即不联网
     · 图片          /images/* stale-while-revalidate，先给旧图、后台换新
     · 其余          不接管，直接走网络，避免把不该缓存的响应留在本地

   版本号在构建时写入，每次部署自动换一代缓存，不依赖手工维护。
   激活时保留当前 + 上一代，正在看旧页面的用户不会因为资源被清掉而破图。 */
const VERSION = '{{ now.UTC.Format "20060102150405" }}';
const SHELL_CACHE = 'qyjs-shell-' + VERSION;
const RUNTIME_CACHE = 'qyjs-runtime-' + VERSION;
const MAX_RUNTIME = 80;

const SHELL = [
  '/',
  '/offline.html',
  '/manifest.webmanifest',
  '/appdata.json',
  '/app/',
  '/app/app.css',
  '/app/app.js',
  '/install/',
  '/install/install.css',
  '/install/install.js',
  '/images/pwa/icon-192.png',
  '/images/pwa/icon-512.png',
  '/images/pwa/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const mine = keys.filter((k) => k.startsWith('qyjs-'));
    // 只保留当前与上一代（版本是 14 位时间戳，可直接按字符串排序）
    const gens = [...new Set(
      mine
        .filter((k) => /^qyjs-(shell|runtime)-\d{14}$/.test(k))
        .map((k) => k.split('-').pop())
    )].sort().reverse().slice(0, 2);

    const keep = new Set([SHELL_CACHE, RUNTIME_CACHE]);
    gens.forEach((v) => { keep.add('qyjs-shell-' + v); keep.add('qyjs-runtime-' + v); });

    await Promise.all(mine.filter((k) => !keep.has(k)).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

function isData(url) {
  return url.pathname === '/appdata.json' || url.pathname === '/index.json';
}

/* 无指纹、会随发布变化的资源：必须走网络优先 */
function isAppCode(url) {
  return url.pathname === '/app' || url.pathname.indexOf('/app/') === 0 ||
         url.pathname === '/install' || url.pathname.indexOf('/install/') === 0;
}

/* 带内容指纹的资源：内容一变文件名就变，可以放心 cache-first */
function isHashed(url) {
  return url.pathname.indexOf('/assets/') === 0;
}

function isImage(url) {
  return url.pathname.indexOf('/images/') === 0;
}

function putRuntime(req, res) {
  if (!res || !res.ok) return res;
  const copy = res.clone();
  caches.open(RUNTIME_CACHE).then(async (cache) => {
    await cache.put(req, copy);
    const keys = await cache.keys();
    if (keys.length > MAX_RUNTIME) {
      await Promise.all(keys.slice(0, keys.length - MAX_RUNTIME).map((k) => cache.delete(k)));
    }
  }).catch(() => null);
  return res;
}

function offlineFallback(url) {
  if (url.pathname.indexOf('/app/') === 0) return caches.match('/app/');
  if (url.pathname.indexOf('/install/') === 0) return caches.match('/install/');
  return caches.match('/offline.html');
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 页面导航：网络优先，断网回退缓存与离线页
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => putRuntime(req, res))
        .catch(() => caches.match(req).then((hit) => hit || offlineFallback(url)))
    );
    return;
  }

  // 数据：网络优先，断网用旧数据
  if (isData(url)) {
    event.respondWith(
      fetch(req)
        .then((res) => putRuntime(req, res))
        .catch(() => caches.match(req).then((hit) => hit || new Response('{}', {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        })))
    );
    return;
  }

  // 应用代码：网络优先，断网用缓存
  if (isAppCode(url)) {
    event.respondWith(
      fetch(req)
        .then((res) => putRuntime(req, res))
        .catch(() => caches.match(req))
    );
    return;
  }

  // 指纹资源：缓存优先
  if (isHashed(url)) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => putRuntime(req, res)))
    );
    return;
  }

  // 图片：先给缓存、后台更新
  if (isImage(url)) {
    event.respondWith(
      caches.match(req).then((hit) => {
        const network = fetch(req).then((res) => putRuntime(req, res)).catch(() => null);
        return hit || network.then((res) => res || Response.error());
      })
    );
  }

  // 其余请求不接管
});
