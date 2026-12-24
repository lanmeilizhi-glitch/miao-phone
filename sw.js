const CACHE_NAME = 'miao-phone-v35';
// 核心资源预缓存清单：与 index.html 底部 <script src> 保持一致，新增脚本时同步这里
// 关键：路径必须带与 index.html 完全一致的 ?v= 参数。缓存 key 包含查询串，
// 之前这里是不带参数的裸文件名，而页面请求的是带 ?v= 的 URL，两者是不同 key，
// 导致预缓存白写、断网时取不到缓存（表现为“接口脚本未加载”）。
const VER = '?v=20261217e';
const PRECACHE = [
  'index.html',
  'manifest.json',
  'style.css',
  'splash.css',
  'app.js' + VER,
  'splash.js' + VER,
  'widgets.js' + VER,
  'ai.js' + VER,
  'tts.js' + VER,
  'features.js' + VER,
  'pdfsticker.js' + VER,
  'chat.js' + VER,
  'pet.js' + VER,
  'heartnotes.js' + VER,
  'catscratch.js' + VER,
  'diary.js' + VER,
  'express.js' + VER,
  'health.js' + VER,
  'vault.js' + VER,
  'guide.js' + VER,
  'secretbase.js' + VER,
  'coupleSpace.js' + VER,
  'wish.js' + VER,
  'phonecheck.js' + VER,
  'perfume.js' + VER,
  'gamecenter.js' + VER,
  'music.js' + VER,
  'newCardcase.js' + VER,
  'profilecard.js' + VER,
  'newBagApp.js' + VER,
  'homeApp.js' + VER,
  'imagegen.js' + VER,
  'auth.js' + VER,
  // 页面当前引用的是 auth.js?v=20261217e，缓存 key 含查询串，两种写法都预存一份防 miss
  'auth.js?v=20261217e'
];
self.addEventListener('install', (e) => {
  self.skipWaiting(); // 强制立即激活
});
self.addEventListener('activate', (e) => {
  // 升级时先把旧版本缓存（如 miao-phone-v1）清掉，确保刷新后拿到最新 imagegen.js 等资源
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      // 关键：清完旧缓存后，把核心资源重新拉一遍写进新缓存。
      // 之前只有 fetch 失败才写缓存，导致断网时拿到的是空缓存，
      // 表现为“接口脚本未加载（AI 功能已锁定）”。
      .then(() => caches.open(CACHE_NAME))
      // 单个文件缺失不应让整次激活失败，故逐个缓存
      .then((cache) => Promise.all(PRECACHE.map((url) => cache.add(url).catch(() => {}))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // 网络优先，成功时顺手写回缓存；失败时走缓存（保证更新能看到，断网也能打开）
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
