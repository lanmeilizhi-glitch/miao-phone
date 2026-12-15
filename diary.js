/* ===== diary.js —— 情侣空间 · 共享日记（page-diary）
   · 路由：情侣空间“日记”功能格 → window.CpDiary.open(body) 打开全屏子页；返回箭头回到空间页
   · UI：极简毛玻璃；左侧一条竖线的时间轴 + 右侧毛玻璃卡片；右下角悬浮“+”
   · 存储：localStorage 键 cp_diary_v1，数组元素 { id, date, text, note }
   · AI 联动：保存后发一次请求（提示词按需求原文），拿到批注写回数组并渲染在卡片下方；
     接口不可用或返回为空时使用 DEFAULT_NOTE 兜底，页面不会卡在“等待中”
   · 红线：无 emoji，图标全部内联 SVG；不触碰底部 Dock 与主导航 */
(function () {
  "use strict";

  const LS_KEY = "cp_diary_v1";
  const MAX_TEXT = 500;      // 单篇正文上限
  const MAX_ITEMS = 200;     // 数组条数上限，超出丢最旧的
  const DEFAULT_NOTE = "你的心情我都收到啦，谢谢你愿意写下来。";

  function A() { return window.App; }
  function esc(s) { return A() && A().esc ? A().esc(s) : String(s == null ? "" : s); }
  function toast(msg) { if (A() && A().toast) A().toast(msg); }

  const SVG = {
    back: '<svg class="ico" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    plus: '<svg class="ico" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    close: '<svg class="ico" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    trash: '<svg class="ico" viewBox="0 0 24 24"><path d="M4 7h16M10 4h4M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>',
    book: '<svg class="ico" viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M8 8h7M8 12h5"/></svg>'
  };

  /* ---------- 本地存储：localStorage 数组 ---------- */
  function loadList() {
    try {
      const arr = JSON.parse(localStorage.getItem(LS_KEY) || "[]");
      if (!Array.isArray(arr)) return [];
      return arr.filter(d => d && d.id && String(d.text || "").trim())
        .map(d => ({
          id: String(d.id),
          date: typeof d.date === "number" ? d.date : Date.now(),
          text: String(d.text).slice(0, MAX_TEXT),
          note: typeof d.note === "string" ? d.note : ""
        }));
    } catch (e) { return []; }
  }
  function saveList(list) {
    const arr = list.slice(0, MAX_ITEMS);
    try { localStorage.setItem(LS_KEY, JSON.stringify(arr)); return true; }
    catch (e) { toast("本地空间不足，先删几篇日记吧"); return false; }
  }
  function findItem(id) {
    const list = loadList();
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  /* ---------- 日期标签 ---------- */
  const WEEK = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function dateLabel(ts) {
    const d = new Date(ts);
    return { day: (d.getMonth() + 1) + "月" + d.getDate() + "日", week: WEEK[d.getDay()], time: pad(d.getHours()) + ":" + pad(d.getMinutes()) };
  }

  /* ---------- AI 批注：提示词按需求原文，失败/为空时兜底 ---------- */
  function requestNote(text) {
    const s = A() && A().state;
    // 接口没配好就别白跑一次请求，直接走兜底文案
    if (window.AI && window.AI.apiReady && !window.AI.apiReady(s)) return Promise.resolve(DEFAULT_NOTE);
    if (!window.AI || typeof window.AI.generateNoteReply !== "function") return Promise.resolve(DEFAULT_NOTE);
    const prompt = "用户写了日记：" + text + "。请以你的人设写一句不超过 30 字的批注。";
    const msgs = [
      { role: "system", content: prompt },
      { role: "user", content: text }
    ];
    return Promise.resolve(window.AI.generateNoteReply(prompt, msgs))
      .then(raw => {
        const clean = String(raw || "").replace(/^\s*["“」]+|["”「]+\s*$/g, "").replace(/\s+/g, " ").trim();
        if (!clean) return DEFAULT_NOTE;
        return clean.length > 40 ? clean.slice(0, 30) + "…" : clean;
      })
      .catch(() => DEFAULT_NOTE);
  }

  /* ---------- 页面与渲染 ---------- */
  let root = null;    // 全屏子页节点
  let host = null;    // 挂载容器（情侣空间的 body）
  let sheet = null;   // 写日记弹层
  let busy = false;   // 防连点锁

  /* 返回按钮：作为顶栏 flex 子项参与布局，不再绝对定位，避免与标题重叠 */
  function backBtnHTML() {
    return '<button class="pd-back" id="pdBack" type="button" aria-label="返回">'
      + '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>'
      + '</button>';
  }

  function pageHTML() {
    return '<div class="pd-bar">' +
      backBtnHTML() +
      '<b class="pd-title">共享日记</b>' +
      '<i class="pd-count" id="pdCount"></i>' +
      "</div>" +
      '<div class="pd-list" id="pdList"></div>' +
      '<button class="pd-fab" id="pdFab" type="button" aria-label="写日记">' + SVG.plus + "</button>";
  }

  function noteHTML(note) {
    return '<span class="pd-note-avatar">TA</span>' +
      '<span class="pd-note-body"' + (note ? ' data-note-text="1"' : ' data-note-tip="1"') + ">" +
      esc(note || "TA 正在读你的日记…") + "</span>";
  }

  function cardHTML(d) {
    const t = dateLabel(d.date);
    return '<article class="pd-item" data-id="' + esc(d.id) + '">' +
      '<span class="pd-dot"></span>' +
      '<div class="pd-card">' +
      '<div class="pd-card-head"><b>' + esc(t.day) + "</b>" +
      '<span>' + esc(t.week + " " + t.time) + "</span>" +
      '<button class="pd-del" type="button" data-del="' + esc(d.id) + '" aria-label="删除这篇日记">' + SVG.trash + "</button></div>" +
      '<div class="pd-text"></div>' +
      '<div class="pd-note" data-note-for="' + esc(d.id) + '">' + noteHTML(d.note) + "</div>" +
      "</div></article>";
  }

  // 渲染逻辑：遍历数组把卡片画出来（正文用 textContent 注入，避免引号截断）
  function renderDiary() {
    if (!root) return;
    const list = root.querySelector("#pdList");
    const count = root.querySelector("#pdCount");
    if (!list) return;
    const items = loadList();
    if (count) count.textContent = items.length ? items.length + " 篇" : "";
    if (!items.length) {
      list.innerHTML = '<div class="pd-empty">' + SVG.book +
        "<div>还没有日记</div><i>点右下角的 +，写下今天想说的话</i></div>";
      return;
    }
    list.innerHTML = items.map(cardHTML).join("");
    // 正文走 textContent：换行与引号都按原样显示
    items.forEach(d => {
      const box = list.querySelector('[data-id="' + cssEscape(d.id) + '"] .pd-text');
      if (box) box.textContent = d.text;
    });
    list.querySelectorAll(".pd-del").forEach(btn => {
      btn.onclick = () => askDelete(btn.getAttribute("data-del"));
    });
  }
  function cssEscape(v) {
    if (window.CSS && typeof CSS.escape === "function") return CSS.escape(v);
    return String(v).replace(/[^A-Za-z0-9_-]/g, "\\$&");
  }

  // 只更新某一篇的批注区，不整页重绘
  function patchNote(id, note) {
    if (!root) return;
    const box = root.querySelector('[data-note-for="' + cssEscape(id) + '"]');
    if (!box) return;
    box.innerHTML = noteHTML(note);
  }

  function askDelete(id) {
    const app = A();
    const doDel = () => {
      saveList(loadList().filter(d => d.id !== id));
      renderDiary();
      toast("已删除这篇日记");
    };
    if (app && app.confirmDialog) app.confirmDialog("删除这篇日记？删除后无法恢复。", doDel);
    else doDel();
  }

  /* ---------- 写日记弹层 ---------- */
  function openEditor() {
    if (sheet || busy) return;
    const mask = document.createElement("div");
    mask.className = "pd-sheet-mask";
    mask.innerHTML = '<div class="pd-sheet">' +
      '<div class="pd-sheet-head"><b>写今天的日记</b>' +
      '<button class="pd-sheet-close" id="pdClose" type="button" aria-label="关闭">' + SVG.close + "</button></div>" +
      '<textarea id="pdInput" maxlength="' + MAX_TEXT + '" placeholder="今天发生了什么？写下来，TA 会来批注…"></textarea>' +
      '<div class="pd-sheet-tip">保存后 TA 会自动读一遍，并在卡片下面留一句批注</div>' +
      '<button class="pd-save" id="pdSave" type="button">保存</button>' +
      "</div>";
    document.body.appendChild(mask);
    sheet = mask;

    const ta = mask.querySelector("#pdInput");
    const saveBtn = mask.querySelector("#pdSave");
    const close = () => {
      if (busy) return;
      mask.remove();
      sheet = null;
    };
    mask.querySelector("#pdClose").onclick = close;
    mask.addEventListener("click", ev => { if (ev.target === mask) close(); });
    saveBtn.onclick = () => {
      const text = (ta.value || "").trim();
      if (!text) { toast("先写点什么吧"); return; }
      submitEntry(text, close);
    };
    setTimeout(() => { try { ta.focus(); } catch (e) {} }, 80);
  }

  /* ---------- 保存 → 入库 → 渲染 → 请求批注并写回数组 ---------- */
  async function submitEntry(text, close) {
    if (busy) return;
    busy = true;
    const item = { id: "d" + Date.now(), date: Date.now(), text: String(text).slice(0, MAX_TEXT), note: "" };
    const list = loadList();
    list.unshift(item);            // 最新在最上面
    const wrote = saveList(list);
    if (sheet) { try { sheet.remove(); } catch (e) {} sheet = null; }
    if (close) close();
    renderDiary();
    if (!wrote) { busy = false; return; }

    const card = root && root.querySelector('[data-id="' + cssEscape(item.id) + '"]');
    if (card) { try { card.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) {} }

    try {
      const note = await requestNote(item.text);
      const fresh = loadList();
      const hit = fresh.find(d => d.id === item.id);
      if (hit) { hit.note = note || DEFAULT_NOTE; saveList(fresh); }
      patchNote(item.id, note || DEFAULT_NOTE);
    } catch (e) {
      const fresh = loadList();
      const hit = fresh.find(d => d.id === item.id);
      if (hit) { hit.note = DEFAULT_NOTE; saveList(fresh); }
      patchNote(item.id, DEFAULT_NOTE);
    } finally {
      busy = false;
    }
    try {
      window.__diaryState = { key: LS_KEY, count: loadList().length, busy: busy, last: item.id };
    } catch (e) {}
  }

  /* ---------- 全屏子页：打开 / 关闭 ---------- */
  function open(body) {
    const container = body || host;
    if (!container) { toast("情侣空间还没就绪"); return; }
    host = container;
    close();
    const page = document.createElement("div");
    page.className = "pd-page";
    page.id = "page-diary";
    page.innerHTML = pageHTML();
    container.appendChild(page);
    root = page;
    page.querySelector("#pdBack").onclick = close;
    page.querySelector("#pdFab").onclick = openEditor;
    renderDiary();
    try { window.__diaryState = { key: LS_KEY, count: loadList().length, busy: false }; } catch (e) {}
  }

  function close() {
    if (sheet) { try { sheet.remove(); } catch (e) {} sheet = null; }
    if (root) { try { root.remove(); } catch (e) {} }
    root = null;
    busy = false;
  }

  /* ---------- 桌面 App 入口（同一套渲染，独立于主聊天） ---------- */
  function register() {
    if (!window.AppViews) return;
    window.AppViews.diary = {
      title: "共享日记",
      render(body) {
        body.className = "app-body dj-body";
        body.style.padding = "0";
        body.innerHTML = '<div class="dj-standalone" id="page-diary"></div>';
        const holder = body.querySelector("#page-diary");
        holder.className = "pd-page pd-standalone";
        holder.innerHTML = pageHTML();
        host = body;
        root = holder;
        holder.querySelector("#pdBack").onclick = () => { try { history.length > 1 ? history.back() : close(); } catch (e) { close(); } };
        holder.querySelector("#pdFab").onclick = openEditor;
        renderDiary();
      }
    };
  }

  function boot() {
    register();
    if (window.App && window.App.renderDesktop) { try { window.App.renderDesktop(); } catch (e) {} }
  }

  window.CpDiary = {
    LS_KEY, MAX_TEXT, MAX_ITEMS, DEFAULT_NOTE,
    open, close, renderDiary, loadList, saveList, requestNote, submitEntry,
    get busy() { return busy; }
  };
  // 兼容旧调试别名
  window.Diary = window.CpDiary;

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
/* 旧版手账实现（IndexedDB + 图片粘贴）已移除，日记统一使用上方 cp_diary_v1 时间轴版本。
   · 兜底存储：已废弃
   · 图片压缩：onload 之后用 Canvas 缩到最大宽度 800px，再 toDataURL('image/jpeg', 0.7)
   · AI 批注：只发这一篇日记正文（绝不携带历史日记），复用 ai.js 的独立请求入口 generateNoteReply
   · 防连点锁：已废弃 */
/* 旧版手账实现已停用，仅保留作为参考，永不执行 */
if (false) {
(function () {
  "use strict";

  const DB_NAME = "diaryBook_v1", DB_STORE = "entries";
  const LS_KEY = "diaryBook_ls_v1";
  const MAX_ENTRIES = 50;        // 总条数上限，超出自动删最旧
  const MAX_IMG_W = 800;         // Canvas 压缩最大宽度
  const IMG_QUALITY = 0.7;       // JPEG 质量
  const MAX_TEXT = 800;          // 单篇正文上限，防止 Token 溢出

  function A() { return window.App; }
  function esc(s) { return A().esc(s); }
  function toast(msg) { if (A() && A().toast) A().toast(msg); }

  /* ---------- 定时器登记：离开页面统一清理 ---------- */
  const timers = new Set();
  function later(fn, ms) {
    const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
    return id;
  }
  function clearTimers() { timers.forEach(id => clearTimeout(id)); timers.clear(); }

  /* ---------- IndexedDB 层（失败时退回 localStorage） ---------- */
  let useLS = false;
  let _dbPromise = null;
  function openDB() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") { reject(new Error("no indexedDB")); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("indexedDB open failed"));
      req.onblocked = () => reject(new Error("indexedDB blocked"));
    });
    return _dbPromise;
  }
  function idbRun(mode, fn) {
    return openDB().then(db => new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, mode);
      let out;
      try { out = fn(tx.objectStore(DB_STORE)); } catch (e) { reject(e); return; }
      tx.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("tx aborted"));
    }));
  }
  function idbAll() { return idbRun("readonly", st => st.getAll()); }
  function idbPut(entry) { return idbRun("readwrite", st => st.put(entry)); }
  function idbDel(id) { return idbRun("readwrite", st => st.delete(id)); }

  // localStorage 兜底（整包数组）
  function lsRead() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function lsWrite(arr) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(arr.slice(-MAX_ENTRIES))); return true; }
    catch (e) { return false; }
  }

  /* ---------- 数据层：{ id, date, userText, userImage, aiReply } ---------- */
  let entries = [];      // 内存副本，按 date 升序

  function normalize(e) {
    const src = e || {};
    return {
      id: String(src.id || A().uid()),
      date: typeof src.date === "number" ? src.date : Date.now(),
      userText: String(src.userText || "").slice(0, MAX_TEXT),
      userImage: typeof src.userImage === "string" ? src.userImage : "",
      aiReply: typeof src.aiReply === "string" ? src.aiReply : null
    };
  }

  function sortAsc() { entries.sort((a, b) => a.date - b.date); }

  async function loadEntries() {
    try {
      const all = await idbAll();
      useLS = false;
      entries = (Array.isArray(all) ? all : []).map(normalize);
    } catch (e) {
      useLS = true;
      entries = lsRead().map(normalize);
    }
    sortAsc();
    return entries;
  }

  async function persist(entry) {
    if (useLS) {
      if (!lsWrite(entries.slice(-MAX_ENTRIES))) { toast("本地空间不足，先删几篇日记吧"); return false; }
      return true;
    }
    try { await idbPut(entry); return true; }
    catch (e) {
      // IndexedDB 写入失败：当场切到 localStorage 兜底，保证日记不丢
      useLS = true;
      toast("数据库写入失败，已改用轻量存储");
      return lsWrite(entries.slice(-MAX_ENTRIES));
    }
  }

  // 超出上限时删除最旧的（图片 Base64 很占空间）
  async function trimOld() {
    let removed = false;
    while (entries.length > MAX_ENTRIES) {
      const old = entries.shift();
      removed = true;
      if (!old) break;
      if (!useLS) { try { await idbDel(old.id); } catch (e) {} }
    }
    if (useLS && removed) lsWrite(entries);
  }

  function findEntry(id) {
    for (let i = 0; i < entries.length; i++) if (entries[i].id === id) return entries[i];
    return null;
  }

  /* ---------- Canvas 图片压缩（务必 onload 之后再 toDataURL） ---------- */
  function compressImage(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type || "")) { reject(new Error("请选择图片文件")); return; }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("图片读取失败"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("图片解码失败"));
        img.onload = () => {
          try {
            let w = img.naturalWidth || img.width;
            let h = img.naturalHeight || img.height;
            if (!w || !h) { reject(new Error("图片尺寸异常")); return; }
            // 只按最大宽度 800px 等比缩小，不放大原图
            if (w > MAX_IMG_W) {
              const k = MAX_IMG_W / w;
              w = MAX_IMG_W;
              h = Math.max(1, Math.round(h * k));
            }
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            // JPEG 没有透明通道，先铺白底，避免透明 PNG 变黑
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            const out = canvas.toDataURL("image/jpeg", IMG_QUALITY);
            canvas.width = canvas.height = 0;   // 及时释放画布内存
            if (!out || out.length < 64) { reject(new Error("图片压缩失败")); return; }
            resolve(out);
          } catch (err) { reject(new Error("压缩失败：" + (err && err.message))); }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ---------- AI 批注：人设卡 + 世界书 + 这一篇正文，绝不带历史日记 ---------- */
  function charName() {
    const s = A() && A().state;
    return (s && s.persona && s.persona.name) || localStorage.getItem("char_name") || "Ta";
  }
  // 复用 ai.js 的 buildSystem：人设卡 / 世界书 / 长期记忆 / 已学书本；不可用时退回最小人设
  function personaContext(userText) {
    const s = A() && A().state;
    if (s && window.AI && typeof window.AI.buildSystem === "function") {
      try {
        const sys = window.AI.buildSystem(s, userText);
        if (sys && String(sys).trim()) return String(sys).trim();
      } catch (e) { /* 组装失败就用最小人设，不阻塞批注 */ void 0; }
    }
    const p = (s && s.persona) || {};
    let mini = "你是虚拟伴侣「" + (p.name || "Ta") + "」。";
    if (p.callUser) mini += "你对用户的称呼是「" + p.callUser + "」。";
    if (p.personality) mini += "性格：" + p.personality + "。";
    if (p.style) mini += "说话方式：" + p.style + "。";
    return mini;
  }
  function diaryPrompt(userText) {
    const p = (A() && A().state && A().state.persona) || {};
    const call = p.callUser ? "你平时称呼对方「" + p.callUser + "」。" : "";
    // 先给出人设卡与世界书设定，再下达批注要求；语气完全仍给人设，避免 OOC
    return "【你的设定（人设卡与世界书，请严格遵守）】\n" + personaContext(userText) +
      "\n\n【此刻的任务】\n你现在是【" + charName() + "】。用户刚刚在你们的共享日记里写下了这段话：'" + userText + "'。" +
      call +
      "请像在自己的日记本上写批注一样，给 Ta 留一段话。\n" +
      "1. 语气、用词、口癖、标点习慣、对 Ta 的态度，全部沿用上面人设卡里的设定，像平常跟 Ta 说话一样自然。\n" +
      "2. 人设是什么性子就怎么写：冷淡就简短克制，傲娇就嘴硬心软，活泼就轻快，毒舌就带刺。\n" +
      "3. 绝对不要为了迎合任务而变得温柔、文艺或煽情，也不要使用人设里不会用的词；不要解释设定、不要自称 AI。\n" +
      "4. 先读完这篇日记再写，回应里面真实提到的具体事情，字数控制在 50 字以内。\n" +
      "5. 绝对不要有任何动作描写，直接写你想说的话。";
  }
  // 兜底清洗：去掉括号里的动作/神态描写，限 60 字
  function sanitizeReply(raw) {
    let t = String(raw || "")
      .replace(/（[^）]*）?/g, "")
      .replace(/\([^)]*\)?/g, "")
      .replace(/【[^】]*】/g, "")
      .replace(/\*+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (t.length > 60) t = t.slice(0, 50) + "…";
    return t;
  }
  // 离线兜底：接口没通也要有批注；中性口吻，不预设温柔人设
  async function requestReply(userText) {
    const sys = diaryPrompt(userText);
    // 只读调试快照：真机控制台可核对本次请求内容
    try { window.__diaryLastPrompt = sys; } catch (e) {}
    const s = A() && A().state;
    // 所有 AI 能力都必须走接口：未设置时不生成内容
    if (window.AI && window.AI.apiReady && !window.AI.apiReady(s)) {
      return { text: "", source: "none", reason: window.AI.apiBlockReason(s) + "设置接口后才能回复" };
    }
    try {
      // 只发这一篇：system + 当前这一条 user，不拼任何历史日记
      const msgs = [{ role: "system", content: sys }, { role: "user", content: userText }];
      const text = await window.AI.generateNoteReply(sys, msgs);
      const clean = sanitizeReply(text);
      if (!clean) return { text: "", source: "error", reason: "接口返回内容为空" };
      return { text: clean, source: "api" };
    } catch (e) {
      return { text: "", source: "error", reason: (e && e.message) || "接口调用失败" };
    }
  }

  /* ---------- 日期与天气（手账风格：12月6日 晴） ---------- */
  function dateLabel(ts) {
    const d = new Date(ts);
    return (d.getMonth() + 1) + "月" + d.getDate() + "日";
  }
  function weekLabel(ts) {
    return ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][new Date(ts).getDay()];
  }
  function timeLabel(ts) {
    const d = new Date(ts);
    const p = n => (n < 10 ? "0" + n : "" + n);
    return p(d.getHours()) + ":" + p(d.getMinutes());
  }
  // 本地推断的手账天气标签（不联网，纯装饰）
  function weatherLabel(ts) {
    const m = new Date(ts).getMonth() + 1;
    if (m === 12 || m === 1 || m === 2) return "晴";
    if (m >= 3 && m <= 5) return "暖";
    if (m >= 6 && m <= 8) return "晴";
    return "凉";
  }

  /* ---------- 页面状态 ---------- */
  let root = null;
  let editor = null;
  let pickedImage = "";
  let busy = false;        // 防连点锁：保存 + 批注生成期间为 true

  function shellHTML() {
    return '<div class="dj-root">' +
      '<div class="dj-cover">' +
      '<div class="dj-cover-title">我们的共享日记</div>' +
      '<div class="dj-cover-sub" id="dj-count">共 0 篇 · 最新在最上面</div>' +
      "</div>" +
      '<div class="dj-timeline" id="dj-timeline"></div>' +
      '<button class="dj-fab" id="dj-fab" type="button" aria-label="写一篇日记">' +
      '<svg class="ico" viewBox="0 0 24 24"><use href="#i-quill"/></svg></button>' +
      "</div>";
  }

  function cardHTML(e) {
    const pending = !e.aiReply;
    return '<article class="dj-card" data-id="' + esc(e.id) + '">' +
      '<div class="dj-card-head">' +
      '<span class="dj-date">' + esc(dateLabel(e.date)) + " " + esc(weatherLabel(e.date)) + "</span>" +
      '<span class="dj-week">' + esc(weekLabel(e.date)) + " " + esc(timeLabel(e.date)) + "</span>" +
      '<button class="dj-del" type="button" data-del="' + esc(e.id) + '" aria-label="删除这篇日记">' +
      '<svg class="ico"><use href="#i-trash"/></svg></button>' +
      "</div>" +
      '<div class="dj-text">' + esc(e.userText) + "</div>" +
      (e.userImage ? '<img class="dj-img" src="' + e.userImage + '" alt="日记图片"/>' : "") +
      '<div class="dj-reply' + (pending ? " pending" : "") + '" data-reply-for="' + esc(e.id) + '"' +
      ' data-ai-state="' + (pending ? "pending" : "done") + '">' +
      '<span class="dj-reply-avatar">' + esc(charName().slice(0, 1)) + "</span>" +
      '<span class="dj-reply-body">' +
      (pending
        ? '<span class="dj-reply-tip" data-reply-tip="1">Ta 正在翻开日记本…</span>'
        : e.aiReply
          ? '<span class="dj-reply-text" data-reply-text="1">' + esc(e.aiReply) + "</span>"
          : '<span class="dj-reply-tip" data-reply-tip="1" data-reply-missing="1">' + esc(e.replyError || "没收到批注") + "</span>") +
      "</span></div>" +
      "</article>";
  }

  function draw() {
    if (!root) return;
    const list = root.querySelector("#dj-timeline");
    if (!list) return;
    const count = root.querySelector("#dj-count");
    if (count) count.textContent = "共 " + entries.length + " 篇 · 最新在最上面";
    if (!entries.length) {
      list.innerHTML = '<div class="dj-empty">' +
        '<svg class="ico" viewBox="0 0 24 24"><use href="#i-diary"/></svg>' +
        "<div>日记本还是空白的，写下第一篇吧</div>" +
        "<i>右下角羽毛笔，写完可以贴一张照片</i></div>";
      return;
    }
    // 按日期倒序（最新在上）
    list.innerHTML = entries.slice().reverse().map(cardHTML).join("");
    list.querySelectorAll(".dj-del").forEach(btn => {
      btn.onclick = () => askDelete(btn.getAttribute("data-del"));
    });
  }

  // 只更新某一篇的批注区，不整页重绘（避免图片重复解码）
  function patchReply(id) {
    if (!root) return;
    const box = root.querySelector('[data-reply-for="' + id + '"]');
    const e = findEntry(id);
    if (!box || !e) return;
    box.classList.remove("pending");
    box.setAttribute("data-ai-state", e.aiReply ? "done" : "none");
    box.innerHTML = '<span class="dj-reply-avatar">' + esc(charName().slice(0, 1)) + "</span>" +
      '<span class="dj-reply-body">' + (e.aiReply
        ? '<span class="dj-reply-text" data-reply-text="1">' + esc(e.aiReply) + "</span>"
        : '<span class="dj-reply-tip" data-reply-tip="1" data-reply-missing="1">' + esc(e.replyError || "没收到批注") + "</span>") + "</span>";
  }

  function askDelete(id) {
    A().confirmDialog("撕掉这一页日记？撕掉就找不回来了。", () => {
      const e = findEntry(id);
      if (!e) return;
      entries = entries.filter(x => x.id !== id);
      if (useLS) { lsWrite(entries); draw(); toast("已撕掉这一页"); return; }
      idbDel(id).then(
        () => { draw(); toast("已撕掉这一页"); },
        () => { draw(); toast("已撕掉这一页"); }
      );
    });
  }

  /* ---------- 编辑器（半屏弹层） ---------- */
  function openEditor() {
    if (editor || busy) return;
    pickedImage = "";
    const mask = document.createElement("div");
    mask.className = "dj-sheet-mask";
    mask.innerHTML = '<div class="dj-sheet">' +
      '<div class="dj-sheet-head"><h3>写一页手账</h3>' +
      '<button class="dj-sheet-close" id="dj-close" type="button" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></button></div>' +
      '<textarea id="dj-input" maxlength="' + MAX_TEXT + '" placeholder="今天发生了什么？写下来，Ta 会来批注…"></textarea>' +
      '<div class="dj-sheet-tools">' +
      '<button class="dj-tool" id="dj-pick" type="button"><svg class="ico"><use href="#i-album"/></svg><span>添加图片</span></button>' +
      '<span class="dj-tool-hint" id="dj-img-hint">最长 ' + MAX_IMG_W + "px · 自动压缩</span>" +
      "</div>" +
      '<div class="dj-preview hidden" id="dj-preview"><img alt="预览"/><button class="dj-preview-del" id="dj-preview-del" type="button" aria-label="移除图片"><svg class="ico"><use href="#i-close"/></svg></button></div>' +
      '<input type="file" id="dj-file" accept="image/*" class="hidden"/>' +
      '<button class="dj-save" id="dj-save" type="button">保存</button>' +
      "</div>";
    document.body.appendChild(mask);
    editor = mask;

    const ta = mask.querySelector("#dj-input");
    const file = mask.querySelector("#dj-file");
    const preview = mask.querySelector("#dj-preview");
    const previewImg = preview.querySelector("img");
    const hint = mask.querySelector("#dj-img-hint");
    const saveBtn = mask.querySelector("#dj-save");

    const close = () => {
      if (busy) return;
      mask.remove();
      editor = null;
      pickedImage = "";
    };
    mask.querySelector("#dj-close").onclick = close;
    mask.addEventListener("click", e => { if (e.target === mask) close(); });

    mask.querySelector("#dj-pick").onclick = () => { if (!busy) file.click(); };
    file.onchange = async () => {
      const f = file.files && file.files[0];
      file.value = "";
      if (!f) return;
      hint.textContent = "正在压缩图片…";
      try {
        pickedImage = await compressImage(f);
        previewImg.src = pickedImage;
        preview.classList.remove("hidden");
        const kb = Math.round(pickedImage.length * 0.75 / 1024);
        hint.textContent = "已压缩到约 " + kb + " KB";
      } catch (err) {
        pickedImage = "";
        preview.classList.add("hidden");
        previewImg.removeAttribute("src");
        hint.textContent = (err && err.message) || "图片处理失败";
      }
    };
    mask.querySelector("#dj-preview-del").onclick = () => {
      pickedImage = "";
      preview.classList.add("hidden");
      previewImg.removeAttribute("src");
      hint.textContent = "最长 " + MAX_IMG_W + "px · 自动压缩";
    };

    saveBtn.onclick = () => {
      const text = (ta.value || "").trim();
      if (!text && !pickedImage) { toast("先写点什么吧"); return; }
      submitEntry(text, pickedImage, close);
    };
    later(() => { try { ta.focus(); } catch (e) {} }, 80);
  }

  /* ---------- 保存 → 立刻入库 → 静默请求批注 ---------- */
  async function submitEntry(text, image, close) {
    if (busy) return;              // 防连点锁
    busy = true;
    const saveBtn = editor && editor.querySelector("#dj-save");
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "保存中…"; }

    const entry = {
      id: A().uid(),
      date: Date.now(),
      userText: String(text || "").slice(0, MAX_TEXT),
      userImage: image || "",
      aiReply: null
    };
    entries.push(entry);
    sortAsc();
    await persist(entry);
    await trimOld();
    draw();
    if (editor) { editor.remove(); editor = null; }
    pickedImage = "";
    if (close) close();

    // 请求批注：只有设好接口才会调用；未设置/失败时不伪造批注，只提示
    try {
      const res = await requestReply(entry.userText || "（今天只贴了一张照片）");
      if (res.text) {
        entry.aiReply = res.text;
      } else {
        entry.aiReply = null;
        entry.replyError = res.reason || "接口不可用";
        toast(entry.replyError);
        if (/设置接口|未填写/.test(String(entry.replyError))) {
          setTimeout(() => { try { A().openApp("api"); } catch (_) { /* 忽略 */ void 0; } }, 400);
        }
      }
      await persist(entry);
      patchReply(entry.id);
    } catch (e) {
      entry.aiReply = null;
      entry.replyError = (e && e.message) || "接口调用失败";
      await persist(entry);
      patchReply(entry.id);
      toast(entry.replyError);
    } finally {
      busy = false;
    }
    try {
      window.__diaryState = { count: entries.length, busy: busy, last: entry.id, reply: entry.aiReply, storage: useLS ? "localStorage" : "indexedDB" };
    } catch (e) {}
  }

  /* ---------- 生命周期 ---------- */
  function teardown() {
    clearTimers();
    if (editor) { try { editor.remove(); } catch (e) {} editor = null; }
    pickedImage = "";
    busy = false;
    root = null;
  }

  async function mount(body) {
    root = document.createElement("div");
    root.className = "dj-wrap";
    root.innerHTML = '<div class="dj-loading">翻开日记本…</div>';
    body.innerHTML = "";
    body.appendChild(root);

    await loadEntries();
    if (!root) return;
    root.innerHTML = shellHTML();
    root.querySelector("#dj-fab").onclick = openEditor;
    draw();
    try {
      window.__diaryState = { count: entries.length, busy: busy, storage: useLS ? "localStorage" : "indexedDB" };
    } catch (e) {}
  }

  /* ---------- 注册 App 入口（独立模块，不共用主聊天） ---------- */
  function register() {
    if (!window.AppViews) return;
    window.AppViews.diary = {
      title: "共享日记",
      render(body) {
        body.className = "app-body dj-body";
        body.style.padding = "0";
        teardown();
        mount(body);
      }
    };
  }

  function boot() {
    register();
    // 桌面图标可能早于本模块注册：补一次重绘，保证入口立即可用
    if (window.App && window.App.renderDesktop) { try { window.App.renderDesktop(); } catch (e) {} }
    const layer = document.getElementById("app-layer");
    if (layer && typeof MutationObserver !== "undefined") {
      const obs = new MutationObserver(() => {
        if (!layer.querySelector(".dj-wrap")) { teardown(); obs.disconnect(); }
      });
      obs.observe(layer, { childList: true, subtree: true });
    }
    window.addEventListener("pagehide", teardown);
  }
  boot();

  /* ---------- 导出（供调试与自动化观察） ---------- */
  function persistAll() {
    if (useLS) return Promise.resolve(lsWrite(entries.slice(-MAX_ENTRIES)));
    return Promise.all(entries.map(e => idbPut(e).catch(() => false))).then(() => true);
  }

  window.Diary = {
    LS_KEY, DB_NAME, DB_STORE, MAX_ENTRIES, MAX_IMG_W, IMG_QUALITY, MAX_TEXT,
    get entries() { return entries; },
    get busy() { return busy; },
    get storage() { return useLS ? "localStorage" : "indexedDB"; },
    compressImage, diaryPrompt, sanitizeReply, requestReply, loadEntries, draw, teardown,
    // 自动化：跳过文件选择直接保存一篇（image 可传已压缩的 dataURL）
    save(text, image) { return submitEntry(String(text || "").trim(), image || "", null); },
    seed(arr) {
      entries = (Array.isArray(arr) ? arr : []).map(normalize);
      sortAsc();
      return persistAll();
    },
    clear() {
      entries = [];
      if (useLS) { try { localStorage.removeItem(LS_KEY); } catch (e) {} return Promise.resolve(true); }
      return idbRun("readwrite", st => st.clear()).then(() => true, () => false);
    }
  };
})();
}
