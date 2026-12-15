/* ===== catscratch.js —— 猫爪盲刮（喵喵机专属）：Canvas 刮涂层 / 每日一次 / 特权券联动主聊天 =====
   · 纯原生 JS + Canvas，无第三方库
   · 涂层用 globalCompositeOperation='destination-out' 擦除，刮开 50% 自动 clearRect 淡出
   · 每日一次：localStorage 键 catScratch_v1，记录 new Date().toDateString()，跨天自动重置
   · Canvas 尺寸在加载时读取父容器 clientWidth/clientHeight，并按 devicePixelRatio 放大防糊
   · 所有定时器与事件句柄集中登记，离开页面时彻底清理，防止内存泄漏
*/
(function () {
  "use strict";

  const LS_KEY = "catScratch_v1";
  const REVEAL_RATIO = 0.5;      // 刮开面积超过 50% 自动展示全部
  const BRUSH = 34;              // 肉垫笔刷半径（CSS 像素）
  const FADE_MS = 420;           // 涂层淡出时长

  // ---------- 奖励池（权重合计 100） ----------
  const PRIVILEGES = ["强制顺毛券", "无理取闹豁免券", "专属哄睡券"];
  const POOL = [
    { key: "love", weight: 40, kind: "love", title: "亲密度 +10", desc: "被毛茸茸蹭了一下，心都化了", icon: "💗" },
    { key: "fish", weight: 30, kind: "fish", title: "小鱼干 +5", desc: "香喷喷的小鱼干，亲密币到账", icon: "🐟" },
    { key: "priv", weight: 20, kind: "priv", title: "", desc: "特权券已塞进你的口袋", icon: "🐾" },
    { key: "none", weight: 10, kind: "none", title: "空奖", desc: "小猫咪今天睡过头了，什么都没留下", icon: "😴" }
  ];

  function A() { return window.App; }
  function esc(s) { return A().esc(s); }
  function today() { return new Date().toDateString(); }

  // ---------- 定时器 / 事件登记：统一清理 ----------
  const timers = { timeouts: new Set(), intervals: new Set() };
  const bindings = [];
  function later(fn, ms) {
    const id = setTimeout(() => { timers.timeouts.delete(id); fn(); }, ms);
    timers.timeouts.add(id);
    return id;
  }
  function stopTimer(id) {
    if (id == null) return;
    if (timers.timeouts.has(id)) { clearTimeout(id); timers.timeouts.delete(id); }
  }
  function on(el, type, fn, opts) {
    if (!el) return;
    el.addEventListener(type, fn, opts);
    bindings.push({ el: el, type: type, fn: fn, opts: opts });
  }
  function unbindAll() {
    while (bindings.length) {
      const b = bindings.pop();
      try { b.el.removeEventListener(b.type, b.fn, b.opts); } catch (e) {}
    }
  }
  function clearAll() {
    timers.timeouts.forEach(id => clearTimeout(id));
    timers.intervals.forEach(id => clearInterval(id));
    timers.timeouts.clear();
    timers.intervals.clear();
  }

  // ---------- 数据层 ----------
  function defaults() {
    return { lastDate: "", lastPrize: "", totalScratched: 0, tickets: [] };
  }
  function normalize(d) {
    const base = defaults();
    for (const k in base) if (d[k] === undefined) d[k] = base[k];
    if (typeof d.lastDate !== "string") d.lastDate = "";
    if (typeof d.lastPrize !== "string") d.lastPrize = "";
    if (typeof d.totalScratched !== "number" || isNaN(d.totalScratched)) d.totalScratched = 0;
    if (!Array.isArray(d.tickets)) d.tickets = [];
    return d;
  }
  function load() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return defaults();
      return normalize(JSON.parse(raw));
    } catch (e) { return defaults(); }
  }
  let data = load();
  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(data)); }
    catch (e) { if (A() && A().toast) A().toast("喵喵机存不下了，存储空间可能不足"); }
  }
  // 跨天判定：日期不同即视为可刮（localStorage 里只存当天日期）
  function canScratch() { return data.lastDate !== today(); }

  // ---------- 抽奖 ----------
  function drawPrize() {
    let r = Math.random() * 100, acc = 0, hit = POOL[POOL.length - 1];
    for (const p of POOL) {
      acc += p.weight;
      if (r < acc) { hit = p; break; }
    }
    const prize = { kind: hit.kind, title: hit.title, desc: hit.desc, icon: hit.icon };
    if (hit.kind === "priv") {
      prize.title = "【" + PRIVILEGES[Math.floor(Math.random() * PRIVILEGES.length)] + "】";
      prize.privilege = prize.title.replace(/[【】]/g, "");
    }
    return prize;
  }

  // ---------- 奖励结算：亲密币走宠物系统，其余写进喵喵机记录 ----------
  function settle(prize) {
    const pet = window.Pet;
    if (prize.kind === "fish" && pet && pet.data) {
      try { pet.seed({ coins: (pet.data.coins || 0) + 5 }); } catch (e) {}
      prize.note = "小鱼干已换成 5 亲密币";
    } else if (prize.kind === "love") {
      if (pet && pet.data) { try { pet.seed({ coins: (pet.data.coins || 0) + 5 }); } catch (e) {} }
      prize.note = "亲密度 +10（已折算成 5 亲密币）";
    } else if (prize.kind === "priv") {
      data.tickets.push({ name: prize.privilege, ts: Date.now() });
      if (data.tickets.length > 30) data.tickets = data.tickets.slice(-30);
      prize.note = "已放进票夹，聊天时 TA 会来认领";
    } else {
      prize.note = "明天再来蹲蹲看";
    }
    data.lastDate = today();
    data.lastPrize = prize.title;
    data.totalScratched++;
    save();
    // 只读状态标记（供调试与自动化观察，无副作用）
    try {
      window.__csState = {
        scratchedToday: true, date: data.lastDate, kind: prize.kind,
        title: prize.title, total: data.totalScratched, tickets: data.tickets.length
      };
    } catch (e) {}
  }

  /* ---------- 与主聊天深度联动 ----------
     抽到特权券时，用固定 Prompt 让 TA 以指定开头主动发一条消息。
     只调用现有发送/渲染入口（AI.generateReply + state.messages + App.save），绝不重写请求底层。 */
  function privilegePrompt(name) {
    return "系统提示：用户刚刚在喵喵机里抽到了【" + name + "】。" +
      "请你立刻结合你当前的人设，以这句话为开头，在聊天框里给用户发一条消息，要求语气自然、带点撩拨或傲娇。";
  }
  // 接口未就绪时不伪造 TA 的发言，只告知用户去设置
  async function pushPrivilegeMessage(prize) {
    const name = prize.privilege || String(prize.title).replace(/[【】]/g, "");
    const sys = privilegePrompt(name);
    // 只读调试快照：真机控制台可核对联动 Prompt 内容
    try { window.__csLastPrompt = sys; } catch (e) {}
    const s = A().state;
    const opening = "【" + name + "】";
    try { window.__csChat = { status: "pending", privilege: name, source: "" }; } catch (e) {}
    // 所有 AI 能力都必须走接口：未设置时不往聊天里塞消息
    if (window.AI && window.AI.apiReady && !window.AI.apiReady(s)) {
      const reason = window.AI.apiBlockReason(s) + "，设置接口后 TA 才会来认领这张券";
      try { window.__csChat = { status: "blocked", privilege: name, source: "none", reason: reason }; } catch (e) {}
      if (A() && A().toast) A().toast(reason);
      return { text: "", source: "none", reason: reason };
    }
    let text = "", source = "api";
    try {
      const msgs = [
        { role: "system", content: sys },
        { role: "user", content: sys }
      ];
      text = await window.AI.generateNoteReply(sys, msgs);
    } catch (e) {
      const reason = (e && e.message) || "接口调用失败";
      try { window.__csChat = { status: "error", privilege: name, source: "error", reason: reason }; } catch (_) {}
      if (A() && A().toast) A().toast("券已抽到，但 TA 没能发出来：" + reason);
      return { text: "", source: "error", reason: reason };
    }
    text = String(text || "").trim();
    if (!text) {
      if (A() && A().toast) A().toast("券已抽到，但接口返回为空");
      return { text: "", source: "error", reason: "接口返回内容为空" };
    }
    // 强制以特权券名称开头（模型偶尔会加前缀）
    if (text.indexOf(opening) !== 0) text = opening + " " + text;
    // 触发一次主聊天页面的消息渲染：写入消息后若聊天页开着就重绘
    s.messages.push({ id: A().uid(), role: "ta", text: text, ts: Date.now() });
    A().save();
    renderChatOnce();
    try { window.__csChat = { status: "done", privilege: name, source: source }; } catch (e) {}
    return { text: text, source: source };
  }

  // 主聊天页正打开时，把新消息渲染出来（不重建页面，只补一条气泡）
  function renderChatOnce() {
    const layer = document.getElementById("app-layer");
    if (!layer || layer.classList.contains("hidden")) return;
    const list = layer.querySelector(".chat-body");
    if (!list) return;
    const last = A().state.messages[A().state.messages.length - 1];
    if (!last || last.role !== "ta") return;
    const bubble = document.createElement("div");
    bubble.className = "msg ta cs-new-msg";
    bubble.textContent = last.text;
    list.appendChild(bubble);
    list.scrollTop = list.scrollHeight;
  }

  /* ---------- 页面 ---------- */
  let root = null;
  let canvas = null, ctx = null;
  let cssW = 0, cssH = 0, dpr = 1;
  let scratched = false;     // 本次会话是否已完成一次刮开
  let revealing = false;     // 淡出中，忽略后续手势
  let drawing = false;
  let lastX = 0, lastY = 0;
  let revealTimer = null;

  function shellHTML() {
    const left = canScratch();
    return '<div class="cs-stage" id="cs-stage">' +
      '<div class="cs-head">' +
      '<div class="cs-title">猫爪盲刮</div>' +
      '<div class="cs-sub" id="cs-sub">' + (left ? "今天还有 1 次机会，用肉垫刮开喵~" : "今天已经刮过啦，明天再来蹲蹲") + "</div>" +
      "</div>" +
      '<div class="cs-card-wrap" id="cs-card-wrap">' +
      '<div class="cs-card" id="cs-card">' +
      '<div class="cs-prize" id="cs-prize"></div>' +
      '<canvas class="cs-coat" id="cs-coat"' + (left ? "" : ' style="display:none"') + "></canvas>" +
      '<div class="cs-coat-tip" id="cs-coat-tip"' + (left ? "" : ' style="display:none"') + "><b>用小肉垫刮开喵~ 🐾</b><i>每天只能刮一次哦</i></div>" +
      "</div>" +
      '<div class="cs-hint" id="cs-hint">' + (left ? "已刮开 <b id=\"cs-pct\">0</b>%" : "今日次数已用完") + "</div>" +
      "</div>" +
      '<div class="cs-pool">' +
      '<div class="cs-pool-title">奖池一览</div>' +
      '<div class="cs-pool-row"><span>💗</span><b>亲密度 +10</b><i>40%</i></div>' +
      '<div class="cs-pool-row"><span>🐟</span><b>小鱼干（亲密币）+5</b><i>30%</i></div>' +
      '<div class="cs-pool-row"><span>🐾</span><b>特权券</b><i>20%</i></div>' +
      '<div class="cs-pool-row"><span>😴</span><b>睡过头（空奖）</b><i>10%</i></div>' +
      "</div>" +
      (data.tickets.length ? '<div class="cs-tickets"><div class="cs-pool-title">我的票夹</div>' +
        data.tickets.slice(-6).reverse().map(t => '<div class="cs-ticket">🎫 ' + esc(t.name) + "</div>").join("") + "</div>" : "") +
      '<div class="cs-foot" id="cs-foot"></div>' +
      "</div>";
  }

  // ---------- Canvas：尺寸必须在加载时读父容器 clientWidth/clientHeight ----------
  function setupCanvas() {
    canvas = root.querySelector("#cs-coat");
    const wrap = root.querySelector("#cs-card");
    if (!canvas || !wrap) return false;
    cssW = wrap.clientWidth;
    cssH = wrap.clientHeight;
    if (!cssW || !cssH) {
      // 极端情况（父容器还没布局）：下一帧再量一次，仍失败则给出可见提示
      later(() => {
        if (!root || !canvas) return;
        cssW = wrap.clientWidth; cssH = wrap.clientHeight;
        if (!cssW || !cssH) { if (A() && A().toast) A().toast("喵喵机没量到尺寸，请重新打开"); }
        else paintCoat();
      }, 60);
      return false;
    }
    dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    canvas.style.width = cssW + "px";
    canvas.style.height = cssH + "px";
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx = canvas.getContext("2d");
    if (!ctx) { if (A() && A().toast) A().toast("当前环境不支持 Canvas"); return false; }
    ctx.scale(dpr, dpr);
    return true;
  }

  // 灰色涂层 + 提示文案
  function paintCoat() {
    if (!ctx) return;
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    const g = ctx.createLinearGradient(0, 0, cssW, cssH);
    g.addColorStop(0, "#d9dbe2");
    g.addColorStop(0.5, "#c7cad3");
    g.addColorStop(1, "#b7bbc6");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cssW, cssH);
    // 细密斜纹，做出可刮涂层的质感
    ctx.strokeStyle = "rgba(255,255,255,.18)";
    ctx.lineWidth = 1;
    for (let x = -cssH; x < cssW; x += 12) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + cssH, cssH);
      ctx.stroke();
    }
    // 提示文案
    // 提示文案用真实 DOM 叠在涂层上（文字清晰、可被无障碍/自动化读到）
    const tip = root && root.querySelector("#cs-coat-tip");
    if (tip) tip.style.visibility = "visible";
    sample._dirty = true;
  }

  // 肉垫笔刷：一个大掌垫 + 四个小指垫
  function paw(x, y) {
    ctx.globalCompositeOperation = "destination-out";
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(x, y, BRUSH, 0, Math.PI * 2);
    ctx.fill();
    const r = BRUSH * 0.42;
    for (let i = 0; i < 4; i++) {
      const a = -Math.PI / 2 + (i - 1.5) * 0.62;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * BRUSH * 1.15, y + Math.sin(a) * BRUSH * 1.15, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  function strokeTo(x, y) {
    // 两点之间补点，避免快速滑动出现断点
    const dx = x - lastX, dy = y - lastY;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const step = Math.max(6, BRUSH * 0.4);
    const n = Math.max(1, Math.ceil(dist / step));
    for (let i = 1; i <= n; i++) paw(lastX + dx * i / n, lastY + dy * i / n);
    lastX = x; lastY = y;
    sample._dirty = true;
  }

  // 刮开比例：按 8px 网格采样 alpha（只在手势结束时算一次，省性能）
  const sample = { _dirty: false, _data: null, _cols: 0, _rows: 0 };
  function scratchedRatio() {
    if (!ctx || !cssW || !cssH) return 0;
    const cell = 8;
    const cols = Math.max(1, Math.floor(cssW / cell));
    const rows = Math.max(1, Math.floor(cssH / cell));
    let img;
    try { img = ctx.getImageData(0, 0, canvas.width, canvas.height); }
    catch (e) { return 0; }
    const px = img.data, w = img.width, scale = w / cssW;
    let cleared = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const sx = Math.min(w - 1, Math.floor((c + 0.5) * cell * scale));
        const sy = Math.min(img.height - 1, Math.floor((r + 0.5) * cell * scale));
        if (px[(sy * w + sx) * 4 + 3] < 40) cleared++;
      }
    }
    return cleared / (cols * rows);
  }

  function showPct(p) {
    const el = root && root.querySelector("#cs-pct");
    if (el) el.textContent = String(Math.min(100, Math.round(p * 100)));
  }

  /* ---------- 手势 ---------- */
  function localPoint(e) {
    const rect = canvas.getBoundingClientRect();
    const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || e;
    return { x: t.clientX - rect.left, y: t.clientY - rect.top };
  }
  function onDown(e) {
    if (scratched || revealing || !ctx) return;
    drawing = true;
    const p = localPoint(e);
    lastX = p.x; lastY = p.y;
    paw(p.x, p.y);
    sample._dirty = true;
    if (e.cancelable) e.preventDefault();
  }
  function onMove(e) {
    if (!drawing || scratched || revealing || !ctx) return;
    const p = localPoint(e);
    strokeTo(p.x, p.y);
    if (e.cancelable) e.preventDefault();
  }
  function onUp() {
    if (!drawing) return;
    drawing = false;
    if (scratched || revealing || !sample._dirty) return;
    sample._dirty = false;
    const p = scratchedRatio();
    showPct(p);
    if (p >= REVEAL_RATIO) revealAll();
  }

  /* ---------- 展示奖励 ---------- */
  function revealAll() {
    if (revealing || scratched || !ctx) return;
    revealing = true;
    showPct(1);
    // 淡出剩余涂层：先渐隐，再 clearRect 全清
    const start = Date.now();
    const step = () => {
      const k = Math.min(1, (Date.now() - start) / FADE_MS);
      ctx.globalCompositeOperation = "destination-out";
      ctx.globalAlpha = k * 0.35;
      ctx.fillRect(0, 0, cssW, cssH);
      if (k < 1) later(step, 40);
      else {
        ctx.globalAlpha = 1;
        ctx.clearRect(0, 0, cssW, cssH);
        canvas.style.visibility = "hidden";
        const tip = root && root.querySelector("#cs-coat-tip");
        if (tip) tip.style.display = "none";
        revealing = false;
        scratched = true;
        showPrize();
      }
    };
    step();
  }

  function showPrize() {
    const prize = drawPrize();
    settle(prize);
    const box = root.querySelector("#cs-prize");
    if (box) {
      box.innerHTML =
        '<div class="cs-paw">' + (prize.kind === "priv" ? "🐾" : prize.icon) + "</div>" +
        '<div class="cs-prize-title">' + esc(prize.title) + "</div>" +
        '<div class="cs-prize-desc">' + esc(prize.desc) + "</div>" +
        (prize.note ? '<div class="cs-prize-note">' + esc(prize.note) + "</div>" : "");
      box.classList.add("on");
    }
    const hint = root.querySelector("#cs-hint");
    if (hint) hint.innerHTML = "今日已刮开 · 明天 " + "再来喵~";
    const sub = root.querySelector("#cs-sub");
    if (sub) sub.textContent = "今天已经刮过啦，明天再来蹲蹲";
    const stage = root.querySelector("#cs-stage");
    if (stage) {
      stage.setAttribute("data-prize", prize.kind);
      stage.setAttribute("data-can-scratch", "0");
      stage.setAttribute("data-last-prize", data.lastPrize || "");
    }
    // 收下奖励按钮
    const foot = root.querySelector("#cs-foot");
    if (foot) {
      foot.innerHTML = '<button class="btn cs-take" id="cs-take" type="button">收下奖励</button>';
      const btn = foot.querySelector("#cs-take");
      if (btn) btn.onclick = () => { if (A() && A().closeApp) A().closeApp(); };
    }
    // 特权券：立刻联动主聊天（接口未设置时只提示，不伪造发言）
    if (prize.kind === "priv") {
      pushPrivilegeMessage(prize).then(res => {
        if (!res || res.source === "api") return;
        if (res.source === "none" && /设置接口|未填写/.test(String(res.reason || ""))) {
          setTimeout(() => { try { A().openApp("api"); } catch (_) { /* 忽略 */ } }, 400);
        }
      }).catch(() => {});
    }
  }

  /* ---------- 生命周期 ---------- */
  function teardown() {
    clearAll();
    unbindAll();
    stopTimer(revealTimer);
    revealTimer = null;
    drawing = false;
    scratched = false;
    revealing = false;
    ctx = null;
    canvas = null;
    root = null;
  }

  function mount(body) {
    root = document.createElement("div");
    root.className = "cs-root";
    root.innerHTML = shellHTML();
    body.innerHTML = "";
    body.appendChild(root);

    const stage = root.querySelector("#cs-stage");
    if (stage) {
      // 供自动化与调试读取的真实状态标记（无副作用）
      stage.setAttribute("data-today", today());
      stage.setAttribute("data-can-scratch", canScratch() ? "1" : "0");
      stage.setAttribute("data-reveal-ratio", String(REVEAL_RATIO));
      stage.setAttribute("data-last-prize", data.lastPrize || "");
    }

    if (canScratch()) {
      if (setupCanvas()) {
        paintCoat();
        // 触摸为主，同时兼容鼠标（桌面调试 / 自动化）
        on(canvas, "touchstart", onDown, { passive: false });
        on(canvas, "touchmove", onMove, { passive: false });
        on(canvas, "touchend", onUp);
        on(canvas, "touchcancel", onUp);
        on(canvas, "mousedown", onDown);
        on(canvas, "mousemove", e => { if (drawing) onMove(e); });
        on(window, "mouseup", onUp);
        // 自动化/兜底：双击涂层直接刮开
        on(canvas, "dblclick", () => { if (!scratched) revealAll(); });
      }
    } else {
      // 今天已经刮过：直接展示上次的结果，只留一个收下按钮
      const box = root.querySelector("#cs-prize");
      if (box) {
        box.innerHTML =
          '<div class="cs-paw">🐾</div>' +
          '<div class="cs-prize-title">' + esc(data.lastPrize || "今天已经刮过啦") + "</div>" +
          '<div class="cs-prize-desc">今天的运气已经用掉了，明天再来蹲蹲喵~</div>';
        box.classList.add("on");
      }
      const foot = root.querySelector("#cs-foot");
      if (foot) {
        foot.innerHTML = '<button class="btn cs-take" id="cs-take" type="button">收下奖励</button>';
        const btn = foot.querySelector("#cs-take");
        if (btn) btn.onclick = () => { if (A() && A().closeApp) A().closeApp(); };
      }
    }
  }

  /* ---------- 注册 App 入口 ---------- */
  function register() {
    if (!window.AppViews) return;
    window.AppViews.catscratch = {
      title: "猫爪盲刮",
      render(body) {
        body.className = "app-body cs-body";
        body.style.padding = "0";
        teardown();
        mount(body);
      }
    };
  }

  function boot() {
    register();
    // 桌面图标可能在模块注册前就已渲染：补一次重绘，保证入口立即可用
    if (window.App && window.App.renderDesktop) { try { window.App.renderDesktop(); } catch (e) {} }
    // 关闭 App（返回桌面）时清理定时器与事件，避免泄漏
    const layer = document.getElementById("app-layer");
    if (layer && typeof MutationObserver !== "undefined") {
      const obs = new MutationObserver(() => {
        if (!layer.querySelector("#cs-coat") && !layer.querySelector(".cs-root")) { teardown(); obs.disconnect(); }
      });
      obs.observe(layer, { childList: true, subtree: true });
    }
    window.addEventListener("pagehide", teardown);
  }
  // 立即注册：避免 setTimeout 延后导致用户比模块先一步点击图标而提示“功能开发中”
  boot();

  /* ---------- 导出（供调试与自动化观察） ---------- */
  window.CatScratch = {
    LS_KEY, REVEAL_RATIO, POOL, PRIVILEGES,
    get data() { return data; },
    canScratch, drawPrize, privilegePrompt, revealAll, teardown,
    // 直接刮开并展示（自动化用，跳过手势）
    revealNow() { if (!scratched) revealAll(); },
    seed(raw) { data = normalize(Object.assign(defaults(), raw || {})); save(); },
    reset() { try { localStorage.removeItem(LS_KEY); } catch (e) {} data = defaults(); save(); }
  };
})();
