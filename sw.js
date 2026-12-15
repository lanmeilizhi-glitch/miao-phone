const CACHE_NAME = 'miao-phone-v4';
self.addEventListener('install', (e) => {
  self.skipWaiting(); // 强制立即激活
});
self.addEventListener('activate', (e) => {
  // 升级时先把旧版本缓存（如 miao-phone-v1）清掉，确保刷新后拿到最新 imagegen.js 等资源
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  // 网络优先，失败时走缓存（保证更新能看到，断网也能打开）
  e.respondWith(
    fetch(e.request).catch(() => caches.match(e.request))
  );
});
