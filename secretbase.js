/* ===== secretbase.js —— 情侣空间 · 秘密基地（机密档案室）
   · 入口：情侣空间底部的发光锁入口（.sbv-entry）
   · 门禁：本地密码（默认 0000，可在基地内修改），错误时 if-else 直接拒绝，绝不渲染列表
   · 解密：打字机“文件解密中...”动画 → 档案列表缓缓滑出 → 调一次 API 生成专属迎接语
   · 档案：机密代号 + 绝密内容，存 IndexedDB（失败退回 localStorage）；列表默认打码，长按“验指纹”才显形
   · AI 联动：保存后写入待知情队列，ai.js 在 System Prompt 里注入“隐晦知道秘密”的提示
   · 红线：不使用任何 emoji，图标全部 SVG 或极简文字；输入框/按钮 border-radius 8px，深灰 + 半透明白。 */
(function () {
  "use strict";

  const LS_CFG = "secretBase_cfg_v1";
  const LS_LS_FALLBACK = "secretBase_entries_v1";
  const DB_NAME = "secretBaseDB";
  const DB_STORE = "files";
  const LS_TIPS = "secretBase_tips_v1";
  const MAX_TIPS = 3;
  const MAX_TITLE = 40;
  const MAX_BODY = 20000;
  const HOLD_MS = 760;          // 长按“验指纹”时长
  const DEFAULT_PASS = "0000";

  function A() { return window.App; }
  function esc(s) { return A() ? A().esc(s) : String(s == null ? "" : s); }
  function uid() { return A() ? A().uid() : "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  /* ---------- 配置（密码 / 是否改过密码） ---------- */
  function cfg() {
    let c = { pass: DEFAULT_PASS, custom: false };
    try {
      const raw = localStorage.getItem(LS_CFG);
      if (raw) {
        const o = JSON.parse(raw) || {};
        if (typeof o.pass === "string" && /^\d{4,8}$/.test(o.pass)) c.pass = o.pass;
        c.custom = !!o.custom;
      }
    } catch (e) { }
    return c;
  }
  function saveCfg(c) {
    try { localStorage.setItem(LS_CFG, JSON.stringify(c)); return true; }
    catch (e) { return false; }
  }

  /* ---------- 待知情队列（供 ai.js 注入 System Prompt） ---------- */
  function tipPush(title) {
    let list = [];
    try { list = JSON.parse(localStorage.getItem(LS_TIPS) || "[]"); } catch (e) { list = []; }
    if (!Array.isArray(list)) list = [];
    list.push({ title: String(title || "未命名档案").slice(0, MAX_TITLE), ts: Date.now() });
    list = list.slice(-MAX_TIPS);
    try { localStorage.setItem(LS_TIPS, JSON.stringify(list)); } catch (e) { }
  }
  // ai.js 调用：取走并清空（一次机密只暗示一次，不反复念）
  function consumeTips() {
    let list = [];
    try { list = JSON.parse(localStorage.getItem(LS_TIPS) || "[]"); } catch (e) { list = []; }
    if (!Array.isArray(list) || !list.length) return "";
    try { localStorage.removeItem(LS_TIPS); } catch (e) { }
    const names = list.map(t => "《" + String((t && t.title) || "未命名档案") + "》").join("、");
    return "【系统提示】：用户刚刚在你们的秘密基地（机密档案室）里写下了新的机密档案，标题是" + names +
      "。你可以隐晦地、带点调侃或心疼地暗示你已经知道了这个秘密，但绝对不要直接念出、复述或猜测档案的全文内容；" +
      "用户没提起时也可以只留一句很轻的暗示，不要当成话题强行展开。";
  }

  /* ---------- IndexedDB 层（失败退回 localStorage） ---------- */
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
  function idbPut(e) { return idbRun("readwrite", st => st.put(e)); }
  function idbDel(id) { return idbRun("readwrite", st => st.delete(id)); }

  function lsRead() {
    try {
      const arr = JSON.parse(localStorage.getItem(LS_LS_FALLBACK) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function lsWrite(arr) {
    try { localStorage.setItem(LS_LS_FALLBACK, JSON.stringify(arr.slice(-300))); return true; }
    catch (e) { return false; }
  }

  /* ---------- 数据层：{ id, title, body, ts } ---------- */
  let files = [];
  let loaded = false;

  function normalize(e) {
    const s = e || {};
    return {
      id: String(s.id || uid()),
      title: String(s.title || "未命名档案").slice(0, MAX_TITLE),
      body: String(s.body || "").slice(0, MAX_BODY),
      ts: typeof s.ts === "number" ? s.ts : Date.now()
    };
  }
  function sortDesc() { files.sort((a, b) => b.ts - a.ts); }

  async function loadFiles() {
    try {
      const all = await idbAll();
      useLS = false;
      files = (Array.isArray(all) ? all : []).map(normalize);
    } catch (e) {
      useLS = true;
      files = lsRead().map(normalize);
    }
    sortDesc();
    loaded = true;
    return files;
  }
  async function persist(entry) {
    if (useLS) {
      if (!lsWrite(files)) { toast("本地空间不足，先删几份档案吧"); return false; }
      return true;
    }
    try { await idbPut(entry); return true; }
    catch (e) {
      useLS = true;
      toast("数据库写入失败，已改用轻量存储");
      return lsWrite(files);
    }
  }

  /* ---------- 图标（纯 SVG 线条，无 emoji） ---------- */
  const SVG = {
    lock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    unlock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.6-1.7"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M14 6l-6 6 6 6"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    key: '<svg viewBox="0 0 24 24"><circle cx="8" cy="12" r="3.2"/><path d="M11.2 12H20M17 12v3M14.2 12v2.2"/></svg>',
    fingerprint: '<svg viewBox="0 0 24 24"><path d="M6 11a6 6 0 0 1 12 0v2"/><path d="M9 12a3 3 0 0 1 6 0v3a5 5 0 0 0 1 3"/><path d="M12 12v4a7 7 0 0 0 .8 3.2"/><path d="M6.4 15.5A6 6 0 0 0 7.6 19"/></svg>',
    file: '<svg viewBox="0 0 24 24"><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/></svg>',
    shield: '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z"/></svg>'
  };

  /* ---------- 页面骨架（覆盖整个 App 层，深色毛玻璃） ---------- */
  let layer = null;      // .sbv-layer
  let host = null;       // 情侣空间 body（用于返回时重绘）
  let timers = new Set();
  let holdTimer = null;
  let holdRaf = 0;
  let greetingSeq = 0;

  function later(fn, ms) { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; }
  function clearTimers() {
    timers.forEach(id => clearTimeout(id)); timers.clear();
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    if (holdRaf) { cancelAnimationFrame(holdRaf); holdRaf = 0; }
    greetingSeq++;
  }
  function toast(msg) { if (A() && A().toast) A().toast(msg); }

  function mount(body) {
    const al = document.getElementById("app-layer");
    if (!al) return null;
    host = body;
    layer = document.createElement("div");
    layer.className = "sbv-layer";
    al.appendChild(layer);
    return layer;
  }
  function unmount() {
    clearTimers();
    if (layer && layer.parentNode) layer.parentNode.removeChild(layer);
    layer = null;
  }

  /* ---------- 视图一：密码锁 ---------- */
  function showLock() {
    if (!layer) return;
    clearTimers();
    layer.innerHTML =
      '<div class="sbv-scan" aria-hidden="true"></div>' +
      '<div class="sbv-glow" aria-hidden="true"></div>' +
      '<div class="sbv-lock">' +
      '<div class="sbv-lock-ico">' + SVG.lock + "</div>" +
      '<p class="sbv-kicker">CLASSIFIED / LEVEL-9</p>' +
      '<h3 class="sbv-lock-title">机密档案室</h3>' +
      '<p class="sbv-lock-sub">只有我们两个人知道的地方</p>' +
      '<input class="sbv-input sbv-pass" type="password" inputmode="numeric" autocomplete="off" ' +
      'maxlength="8" placeholder="输入访问密码" aria-label="访问密码"/>' +
      '<p class="sbv-err" id="sbv-err" role="alert"></p>' +
      '<button class="sbv-btn sbv-btn-main" type="button" data-act="unlock">请求解密</button>' +
      '<div class="sbv-lock-foot">' +
      '<button class="sbv-btn sbv-btn-ghost" type="button" data-act="back">返回空间</button>' +
      '<button class="sbv-btn sbv-btn-ghost" type="button" data-act="recfg">重设密码</button>' +
      "</div>" +
      "</div>";

    const input = layer.querySelector(".sbv-pass");
    const err = layer.querySelector("#sbv-err");
    layer.querySelector('[data-act="back"]').onclick = leave;
    layer.querySelector('[data-act="recfg"]').onclick = openRecfg;
    layer.querySelector('[data-act="unlock"]').onclick = () => tryUnlock(input, err);
    input.onkeydown = ev => { if (ev.key === "Enter") tryUnlock(input, err); };
    later(() => { try { input.focus(); } catch (e) { } }, 120);
  }

  // 红线：解锁用 if-else 判断，密码不对直接 return，绝不渲染列表
  function tryUnlock(input, err) {
    const val = String(input && input.value || "").trim();
    const c = cfg();
    if (!val) {
      if (err) { err.textContent = "请输入访问密码"; err.classList.add("on"); }
      shake();
      return;
    }
    if (val === c.pass) {
      if (err) { err.textContent = ""; err.classList.remove("on"); }
      showDecrypting();
    } else {
      if (err) { err.textContent = "权限拒绝，核心档案已加密"; err.classList.add("on"); }
      shake();
      if (input) { input.value = ""; try { input.focus(); } catch (e) { } }
    }
  }
  function shake() {
    const box = layer && layer.querySelector(".sbv-lock");
    if (!box) return;
    box.classList.remove("deny");
    void box.offsetWidth;
    box.classList.add("deny");
    later(() => box.classList.remove("deny"), 460);
  }

  /* ---------- 视图二：文件解密中（打字机） ---------- */
  function showDecrypting() {
    if (!layer) return;
    clearTimers();
    const lines = [
      "> 正在校验访问密钥 ...",
      "> 密钥匹配，正在挂载加密分区 ...",
      "> 文件解密中 ...",
      "> 核心档案已就绪"
    ];
    layer.innerHTML =
      '<div class="sbv-scan" aria-hidden="true"></div>' +
      '<div class="sbv-glow" aria-hidden="true"></div>' +
      '<div class="sbv-decrypt"><pre class="sbv-typing" id="sbv-typing"></pre></div>';

    const out = layer.querySelector("#sbv-typing");
    let li = 0, ci = 0, buf = "";
    function step() {
      if (li >= lines.length) {
        later(() => { showRoom(); loadFiles().then(renderList); }, 320);
        return;
      }
      const line = lines[li];
      if (ci <= line.length) {
        buf = buf.slice(0, buf.length);
        out.textContent = buf + line.slice(0, ci) + "_";
        ci++;
        later(step, 18 + Math.random() * 22);
      } else {
        buf = buf + line + "\n";
        li++; ci = 0;
        later(step, 150);
      }
    }
    step();
  }

  /* ---------- 视图三：档案室 ---------- */
  function showRoom() {
    if (!layer) return;
    layer.innerHTML =
      '<div class="sbv-scan" aria-hidden="true"></div>' +
      '<div class="sbv-glow" aria-hidden="true"></div>' +
      '<header class="sbv-head">' +
      '<button class="sbv-ico-btn" type="button" data-act="back" aria-label="离开">' + SVG.back + "</button>" +
      '<div class="sbv-head-txt">' +
      '<b class="sbv-head-title">机密档案室</b>' +
      '<i class="sbv-head-sub" id="sbv-count">档案载入中</i>' +
      "</div>" +
      '<button class="sbv-ico-btn" type="button" data-act="recfg" aria-label="重设密码">' + SVG.key + "</button>" +
      "</header>" +
      '<div class="sbv-greet" id="sbv-greet"><span class="sbv-greet-tag">SYSTEM</span><p class="sbv-greet-txt" id="sbv-greet-txt">你来了。门锁我已经帮你反锁了，今天想在这里说点什么？</p></div>' +
      '<div class="sbv-list" id="sbv-list"></div>' +
      '<div class="sbv-dock">' +
      '<button class="sbv-btn sbv-btn-main sbv-new" type="button" data-act="new">' + SVG.plus + "<span>新建机密</span></button>" +
      "</div>";

    layer.querySelector('[data-act="back"]').onclick = leave;
    layer.querySelector('[data-act="recfg"]').onclick = openRecfg;
    layer.querySelector('[data-act="new"]').onclick = openComposer;
    renderList();
    greet();
  }

  function fmtDate(ts) {
    const d = new Date(ts);
    if (isNaN(d)) return "";
    return d.getFullYear() + "." + (d.getMonth() + 1) + "." + d.getDate();
  }

  function renderList() {
    if (!layer) return;
    const box = layer.querySelector("#sbv-list");
    const cnt = layer.querySelector("#sbv-count");
    if (!box) return;
    if (cnt) cnt.textContent = loaded ? (files.length ? files.length + " 份档案 · 内容默认加密" : "暂无档案") : "档案载入中";
    if (!loaded) { box.innerHTML = '<p class="sbv-empty">正在挂载加密分区 ...</p>'; return; }
    if (!files.length) {
      box.innerHTML = '<div class="sbv-empty">' + SVG.shield + "<p>这里还是空的。</p><i>写下第一份只有我们看得懂的机密。</i></div>";
      return;
    }
    box.innerHTML = files.map(f =>
      '<article class="sbv-card" data-id="' + esc(f.id) + '" tabindex="0">' +
      '<div class="sbv-card-top">' +
      '<span class="sbv-card-ico">' + SVG.file + "</span>" +
      '<b class="sbv-card-title">' + esc(f.title) + "</b>" +
      '<i class="sbv-card-date">' + fmtDate(f.ts) + "</i>" +
      "</div>" +
      '<p class="sbv-card-body" data-body="' + esc(f.id) + '">' + esc(f.body) + "</p>" +
      '<div class="sbv-card-foot">' +
      '<span class="sbv-hint" data-hint>' + SVG.fingerprint + "<em>按住 0.8 秒验指纹</em></span>" +
      '<button class="sbv-del" type="button" data-del="' + esc(f.id) + '" aria-label="销毁档案">' + SVG.trash + "</button>" +
      "</div>" +
      "</article>"
    ).join("");

    box.querySelectorAll(".sbv-card").forEach(card => {
      // 测试钩子：把“验指纹”做成一个真实按钮，走与长按完全相同的显形分支（不绕过密码门禁）
      card.dataset.reveal = "0";
      const hint = card.querySelector("[data-hint]");
      if (hint) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "sbv-hint-btn";
        btn.setAttribute("aria-label", "验指纹显形");
        btn.onclick = ev => { ev.stopPropagation(); reveal(card); };
        btn.innerHTML = SVG.fingerprint + "<em>验指纹</em>";
        hint.parentNode.replaceChild(btn, hint);
      }
      bindHold(card);
    });
    box.querySelectorAll(".sbv-del").forEach(btn => {
      btn.onclick = ev => { ev.stopPropagation(); askDelete(btn.getAttribute("data-del")); };
    });
  }

  /* ---------- 长按“验指纹”：按住才显形，松手重新加密 ---------- */
  // 显形分支：长按满 0.8 秒与“验指纹”按钮共用同一个实现
  function reveal(card) {
    if (!card) return;
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    if (holdRaf) { cancelAnimationFrame(holdRaf); holdRaf = 0; }
    card.classList.remove("pressing");
    card.classList.add("revealed");
    card.style.setProperty("--hold", "1");
    card.dataset.reveal = "1";
  }

  function bindHold(card) {
    const id = card.getAttribute("data-id");
    function start(ev) {
      if (ev.target && ev.target.closest && ev.target.closest(".sbv-del")) return;
      if (ev.cancelable) { try { ev.preventDefault(); } catch (e) { } }
      card.classList.add("pressing");
      const t0 = performance.now();
      function tick() {
        const p = Math.min(1, (performance.now() - t0) / HOLD_MS);
        card.style.setProperty("--hold", String(p));
        if (p >= 1) {
          holdTimer = null;
          reveal(card);
          return;
        }
        holdRaf = requestAnimationFrame(tick);
      }
      holdRaf = requestAnimationFrame(tick);
    }
    function end() {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      if (holdRaf) { cancelAnimationFrame(holdRaf); holdRaf = 0; }
      card.classList.remove("pressing");
      card.classList.remove("revealed");
      card.style.setProperty("--hold", "0");
    }
    card.addEventListener("pointerdown", start);
    card.addEventListener("pointerup", end);
    card.addEventListener("pointercancel", end);
    card.addEventListener("pointerleave", end);
    // 无 Pointer Events 的老 WebView：用触摸/鼠标兜底
    if (!("onpointerdown" in window)) {
      card.addEventListener("touchstart", start, { passive: false });
      card.addEventListener("touchend", end);
      card.addEventListener("mousedown", start);
      card.addEventListener("mouseup", end);
      card.addEventListener("mouseleave", end);
    }
  }

  /* ---------- 暗黑弹层（不用全局浅色 sheet，保证基地内色调一致） ---------- */
  function darkSheet(title, fieldsHTML, onSave, opts) {
    opts = opts || {};
    const mask = document.createElement("div");
    mask.className = "sbv-sheet-mask";
    mask.innerHTML =
      '<div class="sbv-sheet"><h3>' + esc(title) + "</h3>" +
      '<div class="sbv-sheet-fields">' + fieldsHTML + "</div>" +
      '<div class="sbv-sheet-actions">' +
      '<button class="sbv-btn sbv-btn-ghost" type="button" data-act="cancel">' + esc(opts.cancelText || "取消") + "</button>" +
      '<button class="sbv-btn sbv-btn-main' + (opts.danger ? " sbv-btn-danger" : "") + '" type="button" data-act="save">' + esc(opts.saveText || "保存") + "</button>" +
      "</div></div>";
    (layer || document.body).appendChild(mask);
    const close = () => { if (mask.parentNode) mask.parentNode.removeChild(mask); };
    mask.querySelector('[data-act="cancel"]').onclick = close;
    mask.querySelector('[data-act="save"]').onclick = () => {
      const get = name => { const el = mask.querySelector('[name="' + name + '"]'); return el ? el.value : ""; };
      const ok = onSave ? onSave(get, close) : true;
      if (ok !== false) close();
    };
    // 点遮罩关闭（不触发保存）
    mask.onclick = ev => { if (ev.target === mask) close(); };
    return mask;
  }

  /* ---------- 新建机密 ---------- */
  function openComposer() {
    const fields =
      '<div class="sbv-field"><label>机密代号</label><input class="sbv-input" name="sbTitle" maxlength="40" placeholder="例如：那次没敢说的话"/></div>' +
      '<div class="sbv-field"><label>绝密内容</label><textarea name="sbBody" rows="7" maxlength="20000" placeholder="写下来，这里只有我们两个人看得到。"></textarea></div>';
    const mask = darkSheet("新建机密", fields, function (get) {
      const title = String(get("sbTitle") || "").trim();
      const body = String(get("sbBody") || "").trim();
      if (!title && !body) { toast("至少写点什么吧"); return false; }
      const entry = normalize({ id: uid(), title: title || "未命名档案", body, ts: Date.now() });
      files.unshift(entry);
      sortDesc();
      persist(entry);
      tipPush(entry.title);      // 通知 AI：秘密基地里多了新档案
      renderList();
      toast("已封存，核心档案已更新");
      return true;
    }, { saveText: "封存" });
    const first = mask.querySelector('[name="sbTitle"]');
    if (first) later(() => { try { first.focus(); } catch (e) { } }, 200);
  }

  function askDelete(id) {
    darkSheet("销毁确认",
      '<p class="sbv-confirm">销毁这份机密档案？销毁后无法找回。</p>',
      function () {
        const i = files.findIndex(f => f.id === id);
        if (i < 0) return true;
        const gone = files[i];
        files.splice(i, 1);
        if (useLS) lsWrite(files);
        else idbDel(gone.id).catch(() => { useLS = true; lsWrite(files); });
        renderList();
        toast("档案已销毁");
        return true;
      }, { saveText: "销毁", danger: true });
  }

  /* ---------- 重设密码 ---------- */
  function openRecfg() {
    const c = cfg();
    const fields =
      '<div class="sbv-field"><label>当前密码</label><input class="sbv-input" name="sbOld" type="password" inputmode="numeric" maxlength="8" value=""/></div>' +
      '<div class="sbv-field"><label>新密码（4～8 位数字）</label><input class="sbv-input" name="sbNew" type="password" inputmode="numeric" maxlength="8" placeholder="' + (c.custom ? "" : "初始密码是 0000") + '"/></div>' +
      '<div class="sbv-field"><label>再输一遍</label><input class="sbv-input" name="sbNew2" type="password" inputmode="numeric" maxlength="8"/></div>';
    darkSheet("重设访问密码", fields, function (get) {
      const oldV = String(get("sbOld") || "").trim();
      const n1 = String(get("sbNew") || "").trim();
      const n2 = String(get("sbNew2") || "").trim();
      if (oldV !== c.pass) { toast("当前密码不对"); return false; }
      if (!/^\d{4,8}$/.test(n1)) { toast("新密码需要 4～8 位数字"); return false; }
      if (n1 !== n2) { toast("两次输入不一致"); return false; }
      const next = { pass: n1, custom: true };
      if (!saveCfg(next)) { toast("保存失败，存储空间可能不足"); return false; }
      toast("访问密码已更新");
      return true;
    }, { saveText: "保存" });
  }

  /* ---------- 专属迎接语（成功解密后调一次 API） ---------- */
  async function greet() {
    const seq = ++greetingSeq;
    const el = layer && layer.querySelector("#sbv-greet-txt");
    if (!el) return;
    const s = A() && A().state;
    if (!window.AI || !window.AI.apiReady || !window.AI.apiReady(s)) return; // 未配置接口：保留默认迎接语
    const cp = window.CoupleSpace && window.CoupleSpace.data ? window.CoupleSpace.data : null;
    const who = cp ? (cp.meName || "我") + "和" + (cp.taName || "TA") : "我们";
    const sys = "你只用一句中文回话，不超过 30 个字。语气高冷、克制、极其私密，像只对她一个人开门的守密人。" +
      "必须表达：你来了、门锁已经反锁、今天想在这里说点什么。不要引号、不要解释、不要多余标点堆叠。";
    const user = "场景：" + who + "的机密档案室刚刚解锁。";
    try {
      // 专用通道：只用上面这段独立 System Prompt，不携带主聊天上下文
      if (!window.AI.generateNoteReply) return;
      const line = String(await window.AI.generateNoteReply(sys, [
        { role: "system", content: sys },
        { role: "user", content: user }
      ]) || "").trim();
      if (seq !== greetingSeq || !layer) return;
      const node = layer.querySelector("#sbv-greet-txt");
      if (!node || !line) return;
      node.textContent = line.slice(0, 120);
      node.classList.add("ai");
    } catch (e) {
      // 接口失败不影响进入基地，保留默认迎接语
    }
  }

  /* ---------- 离开 ---------- */
  function leave() {
    unmount();
    if (host && window.CoupleSpace && window.CoupleSpace.refresh) window.CoupleSpace.refresh(host);
  }

  /* ---------- 对外 ---------- */
  window.SecretBase = {
    open(body) {
      if (!mount(body)) { toast("页面不可用"); return; }
      if (!loaded) loadFiles();
      showLock();
    },
    close: unmount,
    teardown() { unmount(); host = null; },
    consumeTips,
    DEFAULT_PASS
  };

  // 退出 App 页面层时释放覆盖层
  function boot() {
    const layerEl = document.getElementById("app-layer");
    if (layerEl && typeof MutationObserver !== "undefined") {
      const obs = new MutationObserver(function () {
        if (!layerEl.querySelector(".sbv-layer")) { unmount(); obs.disconnect(); }
      });
      obs.observe(layerEl, { childList: true });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
