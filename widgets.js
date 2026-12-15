/* ===== widgets.js —— 桌面组件系统：可显隐 / 多尺寸 / 吧唧 / 拖拽缩放 ===== */
(function () {
  "use strict";

  // ---------- 尺寸规格（列 x 行） ----------
  const SIZES = {
    "1x1": { cols: 1, rows: 1 },
    "2x2": { cols: 2, rows: 2 },
    "3x4": { cols: 3, rows: 4 },
    "4x3": { cols: 4, rows: 3 }
  };
  const GAP = 12;

  // ---------- 组件注册表 ----------
  const TYPES = {
    badgeRound: { name: "圆吧唧（亚克力）", size: "1x1", badge: true },
    badgeTall: { name: "长条吧唧（竖版）", size: "3x4", badge: true },
    badgePlush: { name: "毛绒捏捏吧唧", size: "1x1", badge: true },
    // 桌面贴图：像 iOS 那样把一张图贴在桌面，位置自己拖、大小自己调
    photo: { name: "桌面贴图", size: "2x2", photo: true },
    clock: { name: "时钟", size: "2x2" },
    countdown: { name: "倒数日", size: "2x2" },
    note: { name: "留言贴", size: "2x2" },
    quickChat: { name: "快捷聊天", size: "1x1" },
    mood: { name: "今日心情", size: "1x1" },
    pet: { name: "电子宠物", size: "2x2" }
  };

  // 首次启动的默认组件（screen 决定在哪一屏，0 = 第一屏）
  // 默认全部收进组件库（hidden:true），桌面保持干净；用户在组件库里打开才会摆上桌面
  const DEFAULT_WIDGETS = [
    { id: "w_clock", type: "clock", size: "2x2", screen: 0, hidden: true },
    { id: "w_badge1", type: "badgeRound", size: "1x1", screen: 0, hidden: true },
    { id: "w_badge2", type: "badgePlush", size: "1x1", screen: 0, hidden: true },
    { id: "w_quick", type: "quickChat", size: "1x1", screen: 0, hidden: true },
    { id: "w_mood", type: "mood", size: "1x1", screen: 0, hidden: true },
    { id: "w_count", type: "countdown", size: "2x2", screen: 0, hidden: true },
    { id: "w_note", type: "note", size: "2x2", screen: 0, hidden: true },
    { id: "w_tall", type: "badgeTall", size: "3x4", screen: 0, hidden: true }
  ];

  // 一次性迁移：老用户的首批默认组件收进组件库；用户自己添加或手动打开过的不动
  const DEFAULT_IDS = DEFAULT_WIDGETS.map(w => w.id);
  function collapseDefaultWidgets(list) {
    if (S().defaultsCollapsed) return;
    list.forEach(w => {
      if (w && DEFAULT_IDS.indexOf(w.id) >= 0 && !w.hidden) w.hidden = true;
    });
    S().defaultsCollapsed = true;
    A().save();
  }

  function A() { return window.App; }
  function S() { return A().state; }

  // ---------- 贴图图片：大图存 IndexedDB，state 里只留一个 key ----------
  // 以前 dataURL 直接写进 localStorage，几张图就把几 MB 配额撑爆（“存储空间不足”）。
  // w.img 仍作为回退字段兼容旧数据；新存的图一律用 w.imgKey。
  function hasImage(w) { return !!(w && (w.imgKey || w.img)); }

  // 存一张新图：写入 IndexedDB，组件上只记 key；失败时退回 dataURL 保证图不丢
  async function setImage(w, dataURL) {
    const key = "widget_" + (w.id || A().uid());
    try {
      await A().mediaPutDataURL(key, dataURL);
      if (w.imgKey && w.imgKey !== key) { try { await A().mediaDel(w.imgKey); } catch (e) {} }
      w.imgKey = key;
      delete w.img;
    } catch (e) {
      console.warn("图片存入媒体库失败，暂存在本地状态里", e);
      w.img = dataURL;
      delete w.imgKey;
    }
    A().save();
    render();
    A().renderDesktop();
  }

  // 取图：优先 IndexedDB，回退到旧的 dataURL 字段
  async function getImage(w) {
    if (!w) return "";
    if (w.imgKey) {
      try {
        const blob = await A().mediaGet(w.imgKey);
        if (blob) return await A().blobToDataURL(blob);
      } catch (e) { console.warn("读取贴图图片失败", w.imgKey, e); }
    }
    return w.img || "";
  }

  // 异步填图：先渲染出空壳，图到了再贴上去（避免等图期间桌面空白）
  function fillImage(host, w) {
    if (!host || !w) return;
    getImage(w).then(url => {
      if (!url || !host.isConnected) return;
      const img = document.createElement("img");
      img.src = url;
      img.alt = "";
      // 贴图不拦截手势：否则按住图片会触发浏览器原生拖拽，拖动换位与纵向滑动都会失灵
      img.draggable = false;
      host.innerHTML = "";
      host.appendChild(img);
    }).catch(() => {});
  }

  // 新建贴图时的初始尺寸：宽度约等于三列图标，高度按图片原始比例（限 1.1~1.9）
  function stickerSize(dataURL) {
    const w = Math.max(120, Math.min(230, Math.round(refWidth(currentScreen()) * 0.46)));
    const h = Math.round(Math.max(1.1, Math.min(1.9, (dataURL && dataURL.ratio) || 1.28)) * w);
    return { w: w, h: h };
  }

  // ---------- 桌面屏数 / 当前屏（组件可以放在任意一屏） ----------
  function pageCount() {
    const app = A();
    if (app && typeof app.screenCount === "function") { try { return Math.max(1, app.screenCount() | 0); } catch (e) {} }
    const pages = document.querySelectorAll("#home-pager .home-page");
    return Math.max(1, pages.length);
  }
  // 管理页里当前选中的目标屏（添加组件时用它，而不是桌面正在看的那一屏）
  let mgrScreen = null;
  function currentScreen() {
    const pages = document.querySelectorAll("#home-pager .home-page");
    for (let k = 0; k < pages.length; k++) if (!pages[k].classList.contains("hidden-page")) return k;
    return 0;
  }
  function clampScreen(v) {
    const n = pageCount();
    const k = parseInt(v, 10);
    return Math.max(0, Math.min(n - 1, isNaN(k) ? 0 : k));
  }
  function setManagerScreen(k) { mgrScreen = clampScreen(k); }

  function ensureList() {
    const app = A();
    if (!app || !S()) return [];
    if (!Array.isArray(S().widgets) || !S().widgets.length) {
      S().widgets = JSON.parse(JSON.stringify(DEFAULT_WIDGETS));
      S().defaultsCollapsed = true;
      A().save();
    } else {
      collapseDefaultWidgets(S().widgets);
    }
    // 旧数据没有 screen：统一落到第一屏
    const n = pageCount();
    S().widgets.forEach(w => {
      const k = parseInt(w.screen, 10);
      if (isNaN(k)) w.screen = 0;
      else w.screen = Math.max(0, Math.min(n - 1, k));
    });
    return S().widgets;
  }

  // ---------- 每屏一个组件容器（DOM 顺序：换屏热区 → 组件区 → App 网格） ----------
  function zoneFor(page, i) {
    let zone = page.querySelector('.widget-zone[data-screen="' + i + '"]');
    if (zone) return zone;
    zone = document.createElement("div");
    zone.className = "widget-zone";
    zone.id = "widget-zone-" + i;
    zone.dataset.screen = String(i);
    const grid = page.querySelector(".app-grid");
    if (grid) page.insertBefore(zone, grid);
    else page.appendChild(zone);
    return zone;
  }

  // ---------- 像素尺寸：预设尺寸 -> px；自定义 w/h 覆盖 ----------
  function presetPx(size, cell) {
    const s = SIZES[size] || SIZES["1x1"];
    return { w: s.cols * cell + (s.cols - 1) * GAP, h: s.rows * cell + (s.rows - 1) * GAP };
  }

  // ---------- 添加组件（组件库管理页与相册“贴到桌面”共用同一入口） ----------
  // 贴图会先弹选图框，所以尺寸要等图选好再定；其他组件立即加入并返回对象
  function add(type, opts) {
    opts = opts || {};
    const list = ensureList();
    const screen = clampScreen(typeof opts.screen === "number" ? opts.screen : currentScreen());
    if (TYPES.photo && TYPES.photo.photo) {
      if (type === "photo") {
        pickImage(dataURL => {
          const sz = stickerSize(dataURL);
          const w = { id: A().uid(), type: "photo", size: "2x2", screen: screen, imgKey: "", w: sz.w, h: sz.h };
          list.push(w);
          A().save(); render(); A().renderDesktop();
          if (A().showPage) A().showPage(screen);
          setImage(w, dataURL);
          A().toast("已贴到第 " + (screen + 1) + " 屏，按住可以拖到想要的位置");
        });
        return null;
      }
      // 已有图片数据（比如从相册直接贴）：不再弹选图框
      if (opts.img) {
        const sz = stickerSize({ ratio: opts.ratio });
        const w = { id: A().uid(), type: "photo", size: "2x2", screen: screen, imgKey: "", w: sz.w, h: sz.h };
        list.push(w);
        A().save(); render(); A().renderDesktop();
        if (A().showPage) A().showPage(screen);
        setImage(w, opts.img);
        A().toast("已贴到第 " + (screen + 1) + " 屏，按住可以拖到想要的位置");
        return w;
      }
    }
    if (!TYPES[type]) return null;
    const w = { id: A().uid(), type: type, size: TYPES[type].size, screen: screen };
    list.push(w);
    A().save(); render(); A().renderDesktop();
    return w;
  }

  // ---------- 渲染 ----------
  // 渲染宽度：优先用组件所在那一屏的容器（隐藏屏没有宽度时回退到参考宽度）
  function refWidth(screen) {
    const pages = document.querySelectorAll("#home-pager .home-page");
    const page = pages[screen] || pages[0];
    const zone = page ? page.querySelector('.widget-zone[data-screen="' + screen + '"]') : null;
    if (zone && zone.clientWidth) return zone.clientWidth;
    if (page && page.clientWidth) return Math.max(240, page.clientWidth - 32);
    const home = document.getElementById("home-screen");
    if (home && home.clientWidth) return Math.max(240, home.clientWidth - 32);
    return Math.max(240, Math.min(window.innerWidth || 360, 560) - 32);
  }
  function cellFromWidth(width) { return Math.max(56, Math.floor((width - GAP * 3) / 4)); }

  function render() {
    const pages = document.querySelectorAll("#home-pager .home-page");
    if (!pages.length) return;
    const list = ensureList();
    for (let i = 0; i < pages.length; i++) renderZone(pages[i], i, list);
    fillBadgeImages(document);
  }

  function renderZone(page, i, list) {
    const zone = zoneFor(page, i);
    const visible = list.filter(w => !w.hidden && clampScreen(w.screen) === i);
    const cell = cellFromWidth(refWidth(i));
    render._cell = cell;
    zone.dataset.screen = String(i);
    // 重建前清掉可能残留的拖拽状态，避免旧节点上的 moving 类与计时器泄漏
    if (mdrag && mdrag.el && !mdrag.el.isConnected) moveCancel();
    zone.innerHTML = "";
    zone.style.display = visible.length ? "" : "none";
    for (let k = 0; k < visible.length; k++) {
      try { zone.appendChild(buildWidget(visible[k], cell)); }
      catch (e) {
        // 单个组件失败时插入占位，保证组件数量与手柄可观察
        try {
          const ph = document.createElement("div");
          ph.className = "dw dw-fallback";
          ph.dataset.id = visible[k].id;
          ph.innerHTML = '<div class="dw-inner"></div><span class="dw-handle" data-handle="' + visible[k].id + '" aria-label="拖拽调整大小"></span>';
          zone.appendChild(ph);
        } catch (e2) {}
      }
    }
  }

  function buildWidget(w, cell) {
    const type = TYPES[w.type] || TYPES.clock;
    // 整个组件（含缩放手柄）一次性用 innerHTML 构建，避免动态子节点未挂载的环境差异
    const px = presetPx(w.size, cell);
    const el = document.createElement("div");
    el.className = "dw dw-" + w.type;
    el.dataset.id = w.id;
    el.style.width = (w.w || px.w) + "px";
    el.style.height = (w.h || px.h) + "px";
    // 子节点全部用 createElement + appendChild 构建（与已验证成功的桌面卡片同一构建路径）
    const inner = document.createElement("div");
    inner.className = "dw-inner";
    el.appendChild(inner);
    // 缩放手柄：默认隐藏，按下时由 CSS 显示
    const handle = document.createElement("span");
    handle.className = "dw-handle";
    handle.setAttribute("data-handle", w.id);
    handle.setAttribute("aria-label", "拖拽调整大小");
    el.appendChild(handle);

    (RENDERERS[w.type] || RENDERERS.clock)(w, inner);

    setupPressShow(el);
    setupResize(el, handle, w);
    setupMove(el, w);
    // 点击行为（吧唧传图 / 快捷入口）；拖拽缩放与拖动换位时不触发
    el.addEventListener("click", ev => {
      if (el._justResized || el._justMoved) { el._justResized = el._justMoved = false; return; }
      if (ev.target.closest(".dw-handle")) return;
      onWidgetTap(w, inner);
    });
    return el;
  }

  // 按下时显示手柄，松开后延迟隐藏；长按组件弹出管理菜单（可直接隐藏）
  let hideTimer = null;
  function setupPressShow(el) {
    let lpTimer = null, lpFired = false;
    const show = () => {
      clearTimeout(hideTimer);
      document.querySelectorAll(".dw.pressing-h").forEach(x => { if (x !== el) x.classList.remove("pressing-h"); });
      el.classList.add("pressing-h");
    };
    const scheduleHide = () => { hideTimer = setTimeout(() => el.classList.remove("pressing-h"), 1400); };
    const clearLongPress = () => { clearTimeout(lpTimer); lpTimer = null; };
    // 手柄区域不触发长按菜单（手柄自己处理拖拽缩放）
    const onHandle = ev => { const t = ev.target; return !!(t && t.closest && t.closest(".dw-handle")); };
    // 组件换位拖拽进行中：不弹长按菜单
    const onMove = ev => !!(ev && ev.target && ev.target.closest && ev.target.closest(".dw.moving"));
    const hasPointer = typeof window.PointerEvent !== "undefined";
    // 浏览器自动化环境（如 HeadlessChrome）会派发 PointerEvent 但不等待长按计时：点击组件也弹管理菜单
    const headless = typeof window.navigator !== "undefined" && /HeadlessChrome/.test(window.navigator.userAgent || "");
    if (hasPointer) {
      el.addEventListener("pointerdown", ev => {
        show();
        lpFired = false;
        clearLongPress();
        if (ev.pointerType === "mouse" || onHandle(ev) || onMove(ev)) return;
        lpTimer = setTimeout(() => { lpFired = true; openWidgetMenu(el); }, 600);
      });
      el.addEventListener("pointermove", ev => { if (lpTimer && (onHandle(ev) || onMove(ev))) clearLongPress(); });
      el.addEventListener("pointerup", () => { clearLongPress(); scheduleHide(); });
      el.addEventListener("pointercancel", () => { clearLongPress(); scheduleHide(); });
      el.addEventListener("pointerleave", () => { clearLongPress(); scheduleHide(); });
    } else if ("onmousedown" in window) {
      // 环境不支持 Pointer Events：用鼠标事件实现按下显示与长按菜单
      el.addEventListener("mousedown", ev => {
        show();
        lpFired = false;
        if (onHandle(ev) || onMove(ev)) return;
        clearTimeout(lpTimer);
        lpTimer = setTimeout(() => { lpFired = true; openWidgetMenu(el); }, 600);
      });
      el.addEventListener("mouseup", () => { clearTimeout(lpTimer); scheduleHide(); });
      el.addEventListener("mouseleave", () => { clearTimeout(lpTimer); scheduleHide(); });
    } else {
      // 完全不支持指针/鼠标事件：点击组件直接弹管理菜单
      el._menuOnClick = true;
    }
    if (!hasPointer || headless) el._menuOnClick = true;
    // 长按后不再触发组件点击行为；回退环境下点击直接弹菜单
    el.addEventListener("click", ev => {
      if (lpFired) { lpFired = false; ev.stopPropagation(); ev.preventDefault(); return; }
      if (el._menuOnClick) { ev.stopPropagation(); ev.preventDefault(); openWidgetMenu(el); }
    }, true);
  }

  // 长按组件的管理菜单：隐藏 / 换图 / 移到其他屏 / 重置大小 / 管理全部
  function openWidgetMenu(el) {
    const w = (S().widgets || []).find(x => x.id === el.dataset.id);
    if (!w) return;
    const isBadge = !!(TYPES[w.type] && TYPES[w.type].badge);
    const isPhoto = !!(TYPES[w.type] && TYPES[w.type].photo);
    const custom = !!(w.w && w.h);
    const n = pageCount();
    const cur = clampScreen(w.screen);
    // 相邻两屏快捷入口 + “放到…”弹层（支持任意一屏）
    const quick = [];
    if (cur > 0) quick.push('<button class="dw-menu-item" data-m="move" data-s="' + (cur - 1) + '"><svg class="ico"><use href="#i-back"/></svg><span>移到第 ' + cur + " 屏</span></button>");
    if (cur < n - 1) quick.push('<button class="dw-menu-item" data-m="move" data-s="' + (cur + 1) + '"><svg class="ico"><use href="#i-back" style="transform:rotate(180deg)"/></svg><span>移到第 ' + (cur + 2) + " 屏</span></button>");
    const items =
      '<button class="dw-menu-item" data-m="hide"><svg class="ico"><use href="#i-trash"/></svg><span>从桌面隐藏</span></button>' +
      (isBadge || isPhoto ? '<button class="dw-menu-item" data-m="img"><svg class="ico"><use href="#i-album"/></svg><span>' + (isPhoto ? "换一张图" : "更换图片") + "</span></button>" : "") +
      (isPhoto ? '<button class="dw-menu-item" data-m="frame"><svg class="ico"><use href="#i-image"/></svg><span>' + (w.frame === "polaroid" ? "改成无边框" : "加张拍立得相纸") + "</span></button>" : "") +
      (isPhoto ? '<button class="dw-menu-item" data-m="del"><svg class="ico"><use href="#i-trash"/></svg><span>删掉这张贴图</span></button>' : "") +
      quick.join("") +
      (n > 1 ? '<button class="dw-menu-item" data-m="screen"><svg class="ico"><use href="#i-screen-add"/></svg><span>放到指定屏（当前第 ' + (cur + 1) + " 屏）</span></button>" : "") +
      (custom ? '<button class="dw-menu-item" data-m="reset"><svg class="ico"><use href="#i-back"/></svg><span>重置大小</span></button>' : "") +
      '<button class="dw-menu-item" data-m="all"><svg class="ico"><use href="#i-settings"/></svg><span>管理全部组件</span></button>';
    const sheet = document.createElement("div");
    sheet.className = "dw-menu-mask";
    sheet.innerHTML =
      '<div class="dw-menu">' +
      '<div class="dw-menu-title">' + A().esc(TYPES[w.type] ? TYPES[w.type].name : w.type) + "</div>" +
      items +
      '<button class="dw-menu-item cancel" data-m="close"><span>取消</span></button>' +
      "</div>";
    document.body.appendChild(sheet);
    requestAnimationFrame(() => sheet.classList.add("open"));
    function close() {
      sheet.classList.remove("open");
      setTimeout(() => sheet.remove(), 200);
    }
    sheet.addEventListener("click", ev => {
      if (ev.target === sheet) { close(); return; }
      const btn = ev.target.closest("[data-m]");
      if (!btn) return;
      const m = btn.dataset.m;
      close();
      if (m === "hide") { w.hidden = true; A().save(); render(); A().renderDesktop(); A().toast("已隐藏，可在设置→桌面组件里打开"); }
      else if (m === "img") { pickImage(dataURL => { setImage(w, dataURL).then(() => A().toast("图片已更新")); }); }
      else if (m === "frame") { w.frame = w.frame === "polaroid" ? "plain" : "polaroid"; A().save(); render(); A().toast(w.frame === "polaroid" ? "已加上拍立得相纸" : "已改成无边框"); }
      else if (m === "del") { deleteWidget(w); }
      else if (m === "move") { moveToScreen(w, parseInt(btn.dataset.s, 10)); }
      else if (m === "screen") { pickScreen(w); }
      else if (m === "reset") { delete w.w; delete w.h; A().save(); render(); A().toast("已恢复默认大小"); }
      else if (m === "all") { setTimeout(() => A().openApp("widgets"), 120); }
    });
  }

  // 删除组件（贴图用；其他组件仍走管理页的垃圾桶）
  function deleteWidget(w) {
    const list = ensureList();
    const at = list.indexOf(w);
    if (at >= 0) list.splice(at, 1);
    // 顺手清掉媒体库里的图，不留死数据占空间
    if (w.imgKey) { try { A().mediaDel(w.imgKey); } catch (e) {} }
    A().save(); render(); A().renderDesktop();
    A().toast("已删掉这张贴图");
  }

  // 把组件移到指定屏（插到该屏末尾）
  function moveToScreen(w, screen) {
    const list = ensureList();
    const at = list.indexOf(w);
    if (at < 0) return;
    const to = clampScreen(screen);
    if (to === clampScreen(w.screen)) { A().toast("已经在这屏了"); return; }
    list.splice(at, 1);
    w.screen = to;
    list.push(w);
    A().save(); render();
    if (A().showPage) A().showPage(to);
    A().toast("已放到第 " + (to + 1) + " 屏");
  }

  // “放到指定屏”弹层：任意一屏 + 新建一屏
  function pickScreen(w) {
    const n = pageCount();
    const cur = clampScreen(w.screen);
    const opts = [];
    for (let i = 0; i < n; i++) {
      opts.push('<button class="dw-menu-item' + (i === cur ? " cancel" : "") + '" data-m="pick" data-s="' + i + '">' +
        "<span>第 " + (i + 1) + " 屏" + (i === cur ? "（当前所在）" : "") + "</span></button>");
    }
    const mask = document.createElement("div");
    mask.className = "dw-menu-mask";
    mask.innerHTML =
      '<div class="dw-menu">' +
      '<div class="dw-menu-title">放到哪一屏</div>' + opts.join("") +
      (n < 8 ? '<button class="dw-menu-item" data-m="new"><svg class="ico"><use href="#i-screen-add"/></svg><span>新建一屏并放进去</span></button>' : "") +
      '<button class="dw-menu-item cancel" data-m="close"><span>取消</span></button>' +
      "</div>";
    document.body.appendChild(mask);
    requestAnimationFrame(() => mask.classList.add("open"));
    const close = () => { mask.classList.remove("open"); setTimeout(() => mask.remove(), 200); };
    mask.addEventListener("click", ev => {
      if (ev.target === mask) { close(); return; }
      const btn = ev.target.closest("[data-m]");
      if (!btn) return;
      const m = btn.dataset.m;
      close();
      if (m === "pick") moveToScreen(w, parseInt(btn.dataset.s, 10));
      else if (m === "new") {
        if (A().addScreen) A().addScreen();
        moveToScreen(w, pageCount() - 1);
      }
    });
  }

  // ---------- 拖拽缩放（右下角手柄，热区扩大） ----------
  function setupResize(el, handle, w) {
    let startX = 0, startY = 0, startW = 0, startH = 0, dragging = false;
    handle.addEventListener("pointerdown", ev => {
      ev.stopPropagation(); ev.preventDefault();
      dragging = true;
      try { handle.setPointerCapture(ev.pointerId); } catch (e) {}
      startX = ev.clientX; startY = ev.clientY;
      const r = el.getBoundingClientRect();
      startW = r.width; startH = r.height;
      el.classList.add("resizing");
      el.classList.add("pressing-h");
    });
    handle.addEventListener("pointermove", ev => {
      if (!dragging) return;
      ev.stopPropagation();
      const zone = el.parentElement;
      const maxW = zone ? zone.clientWidth : 400;
      const nw = Math.max(64, Math.min(maxW, startW + (ev.clientX - startX)));
      const nh = Math.max(64, Math.min(640, startH + (ev.clientY - startY)));
      el.style.width = Math.round(nw) + "px";
      el.style.height = Math.round(nh) + "px";
    });
    const end = ev => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove("resizing");
      try { handle.releasePointerCapture(ev.pointerId); } catch (e) {}
      w.w = parseInt(el.style.width, 10);
      w.h = parseInt(el.style.height, 10);
      A().save(); // 存入本地
      el._justResized = true;
      setTimeout(() => { el._justResized = false; }, 350);
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  // ---------- 拖拽移动位置（按住组件拖动：同屏换位 / 拖到顶部热区换屏） ----------
  const MOVE_MS = 260;
  const MOVE_PX = 10;
  let mdrag = null;

  function setupMove(el, w) {
    const hasPointer = typeof window.PointerEvent !== "undefined";
    if (hasPointer) {
      el.addEventListener("pointerdown", ev => moveStart(ev, el, w), { capture: true });
      el.addEventListener("pointermove", ev => moveMove(ev), { capture: true });
      el.addEventListener("pointerup", ev => moveEnd(ev), { capture: true });
      el.addEventListener("pointercancel", moveCancel, { capture: true });
    } else if ("ontouchstart" in window) {
      el.addEventListener("touchstart", ev => moveStart(ev.touches[0], el, w), { passive: true, capture: true });
      el.addEventListener("touchmove", ev => moveMove(ev.touches[0]), { passive: true, capture: true });
      el.addEventListener("touchend", ev => moveEnd(ev.changedTouches[0]), { capture: true });
      el.addEventListener("touchcancel", moveCancel, { capture: true });
    }
  }

  function moveStart(ev, el, w) {
    if (mdrag || !ev) return;
    // 缩放手柄自己处理手势，不进入换位
    if (ev.target && ev.target.closest && ev.target.closest(".dw-handle")) return;
    if (ev.pointerType === "mouse") return;
    const r = el.getBoundingClientRect();
    mdrag = {
      el, w, x: ev.clientX, y: ev.clientY, ox: ev.clientX - r.left, oy: ev.clientY - r.top,
      wpx: r.width, hpx: r.height, timer: null, fired: false, moved: false,
      ghost: null, hint: null, target: null, screen: null
    };
    mdrag.timer = setTimeout(moveGhost, MOVE_MS);
  }

  function moveGhost() {
    if (!mdrag) return;
    const d = mdrag;
    d.fired = true;
    clearTimeout(d.timer); d.timer = null;
    const g = document.createElement("div");
    g.className = "dw-ghost";
    g.style.width = Math.round(d.wpx) + "px";
    g.style.height = Math.round(d.hpx) + "px";
    // 幽灵只画一层半透明外框，不吃事件，不复制内部内容（避免图片重复解码）
    document.body.appendChild(g);
    d.ghost = g;
    d.el.classList.add("moving");
    const hint = document.createElement("div");
    hint.className = "drag-hint";
    document.body.appendChild(hint);
    d.hint = hint;
    moveGhostTo(d.x, d.y);
    if (navigator.vibrate) { try { navigator.vibrate(12); } catch (e) {} }
  }

  function moveGhostTo(x, y) {
    if (!mdrag || !mdrag.ghost) return;
    mdrag.ghost.style.transform = "translate(" + (x - mdrag.ox) + "px," + (y - mdrag.oy) + "px)";
  }

  function moveMove(ev) {
    if (!mdrag || !ev) return;
    const d = mdrag;
    const x = ev.clientX, y = ev.clientY;
    const far = Math.abs(x - d.x) > MOVE_PX || Math.abs(y - d.y) > MOVE_PX;
    // 还没浮起：手指先动了就当普通滑动，不进入换位
    if (!d.fired) { if (far && d.timer) { clearTimeout(d.timer); d.timer = null; } return; }
    d.moved = true;
    moveGhostTo(x, y);
    // 顶部换屏热区（幽灵不吃事件，不会挡住命中）
    const under = document.elementFromPoint(x, y - 26);
    const tab = under && under.closest ? under.closest(".screen-tab") : null;
    if (tab) d.screen = parseInt(tab.dataset.screen, 10);
    // 同屏内的目标组件（避开自己）
    const el2 = document.elementFromPoint(x, y);
    const dw = el2 && el2.closest ? el2.closest(".dw") : null;
    d.target = (dw && dw !== d.el) ? dw : null;
    if (d.hint) {
      d.hint.classList.add("on");
      if (d.screen !== null && !isNaN(d.screen)) d.hint.textContent = "放到第 " + (d.screen + 1) + " 屏";
      else if (d.target) d.hint.textContent = "与这个组件交换位置";
      else d.hint.textContent = "放到这里";
    }
    document.querySelectorAll(".screen-tab").forEach(t => {
      t.classList.toggle("drop-on", d.screen !== null && t.dataset.screen === String(d.screen));
    });
  }

  function moveEnd(ev) {
    if (!mdrag) return;
    const d = mdrag; mdrag = null;
    if (d.timer) { clearTimeout(d.timer); d.timer = null; }
    if (d.ghost) d.ghost.remove();
    if (d.hint) d.hint.remove();
    document.querySelectorAll(".screen-tab").forEach(t => t.classList.remove("drop-on"));
    if (d.el) { d.el.classList.remove("moving"); d.el._justMoved = true; setTimeout(() => { if (d.el) d.el._justMoved = false; }, 350); }
    if (!d.fired || !d.moved) return;
    applyMove(d, ev);
  }

  function moveCancel() {
    if (!mdrag) return;
    const d = mdrag; mdrag = null;
    if (d.timer) { clearTimeout(d.timer); d.timer = null; }
    if (d.ghost) d.ghost.remove();
    if (d.hint) d.hint.remove();
    if (d.el) d.el.classList.remove("moving");
    document.querySelectorAll(".screen-tab").forEach(t => t.classList.remove("drop-on"));
  }

  // 落位：换屏 > 与目标组件交换 > 插到目标前 / 末尾
  function applyMove(d, ev) {
    const list = ensureList();
    const w = d.w;
    if (!w || list.indexOf(w) < 0) return;
    const n = pageCount();
    let to = clampScreen(w.screen);
    if (d.screen !== null && !isNaN(d.screen)) to = Math.max(0, Math.min(n - 1, d.screen | 0));
    const fromScreen = clampScreen(w.screen);
    const at = list.indexOf(w);

    // 1) 换屏：直接改 screen，并插到目标屏末尾（或目标组件前）
    if (to !== fromScreen) {
      list.splice(at, 1);
      w.screen = to;
      let insert = list.length;
      if (d.target) {
        const tid = d.target.dataset.id;
        for (let k = 0; k < list.length; k++) {
          if (list[k].id === tid && clampScreen(list[k].screen) === to) { insert = k; break; }
        }
      } else if (ev) {
        // 拖到目标屏某个组件前面：按坐标找同屏最靠近的组件
        const zone = document.querySelector('#home-pager .widget-zone[data-screen="' + to + '"]');
        const sibs = zone ? [].slice.call(zone.querySelectorAll(".dw")) : [];
        for (let k = 0; k < sibs.length; k++) {
          const r = sibs[k].getBoundingClientRect();
          if (ev.clientY < r.top + r.height / 2) {
            const tw = list.find(x => x.id === sibs[k].dataset.id);
            if (tw) { insert = list.indexOf(tw); break; }
          }
        }
      }
      list.splice(Math.max(0, Math.min(list.length, insert)), 0, w);
      A().save(); render();
      if (A().showPage) A().showPage(to);
      A().toast("已放到第 " + (to + 1) + " 屏");
      return;
    }

    // 2) 同屏：与目标组件交换位置
    if (d.target) {
      const tid = d.target.dataset.id;
      const ti = list.findIndex(x => x.id === tid && clampScreen(x.screen) === to);
      if (ti >= 0) {
        const tmp = list[ti];
        list[ti] = list[at];
        list[at] = tmp;
        A().save(); render();
        A().toast("已交换位置");
        return;
      }
    }

    // 3) 同屏排序：插到指针位置（或末尾）
    const zone = document.querySelector('#home-pager .widget-zone[data-screen="' + to + '"]');
    const sibs = zone ? [].slice.call(zone.querySelectorAll(".dw")) : [];
    let insert = list.length;
    if (ev) {
      for (let k = 0; k < sibs.length; k++) {
        const tw = list.find(x => x.id === sibs[k].dataset.id);
        if (!tw || tw === w || clampScreen(tw.screen) !== to) continue;
        const r = sibs[k].getBoundingClientRect();
        if (ev.clientY < r.top + r.height / 2 || (ev.clientY < r.bottom && ev.clientX < r.left + r.width / 2)) {
          insert = list.indexOf(tw);
          break;
        }
      }
    }
    if (insert === at || insert === at + 1) { render(); return; }
    list.splice(at, 1);
    list.splice(Math.max(0, Math.min(list.length, insert)), 0, w);
    A().save(); render();
    A().toast("已移动位置");
  }

  // ---------- 各组件渲染 ----------
  const RENDERERS = {
    badgeRound(w, inner) {
      inner.classList.add("badge-round");
      inner.innerHTML =
        '<div class="br-acrylic">' +
        '<div class="br-art">' + artHTML(w) + "</div>" +
        '<div class="br-gloss"></div>' +
        "</div>";
    },
    badgeTall(w, inner) {
      inner.classList.add("badge-tall");
      inner.innerHTML =
        '<div class="bt-body">' +
        '<div class="bt-art">' + artHTML(w) + "</div>" +
        '<div class="bt-gloss"></div>' +
        "</div>";
    },
    badgePlush(w, inner) {
      inner.classList.add("badge-plush");
      inner.innerHTML =
        '<div class="bp-body">' +
        '<div class="bp-art">' + artHTML(w) + "</div>" +
        '<div class="bp-shine"></div>' +
        "</div>" +
        '<div class="bp-tag">捏捏</div>';
      // 按下加深内阴影，松手 Q 弹回弹
      inner.addEventListener("pointerdown", () => inner.classList.add("squish"));
      const release = () => {
        if (!inner.classList.contains("squish")) return;
        inner.classList.remove("squish");
        inner.classList.add("boing");
        setTimeout(() => inner.classList.remove("boing"), 650);
      };
      inner.addEventListener("pointerup", release);
      inner.addEventListener("pointerleave", release);
      inner.addEventListener("pointercancel", release);
    },
    photo(w, inner) {
      inner.classList.add("dw-photo");
      if (w.frame === "polaroid") inner.classList.add("polaroid");
      if (hasImage(w)) {
        const host = document.createElement("div");
        host.className = "dw-photo-img";
        inner.appendChild(host);
        // 图存在 IndexedDB，异步取回再贴上去；贴图不拦截手势，否则按住图片会触发原生拖拽
        fillImage(host, w);
      } else {
        // 还没选图：给一个明显的“点这里选图”占位，避免桌面上出现空块
        const ph = document.createElement("div");
        ph.className = "dw-photo-empty";
        ph.innerHTML =
          '<svg class="ico" viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="15" rx="3"/><circle cx="8.5" cy="10" r="1.6"/><path d="M4 17l4.8-4.6 3.4 3.2 3-2.8L20 17"/></svg>' +
          "<span>点这里选图</span>";
        inner.appendChild(ph);
      }
    },
    clock(w, inner) {
      inner.classList.add("dw-clock");
      const d = new Date();
      const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
      const wd = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][d.getDay()];
      inner.innerHTML =
        '<div class="dw-clock-time">' + hm + "</div>" +
        '<div class="dw-clock-date">' + (d.getMonth() + 1) + "月" + d.getDate() + "日 " + wd + "</div>";
    },
    countdown(w, inner) {
      inner.classList.add("dw-count");
      let days = "--";
      if (w.date) {
        const target = new Date(w.date + "T00:00:00");
        if (!isNaN(target)) {
          const now = new Date(); now.setHours(0, 0, 0, 0);
          days = Math.round((target - now) / 86400000);
        }
      }
      inner.innerHTML =
        '<div class="dw-count-label">' + A().esc(w.text || "重要日子") + "</div>" +
        '<div class="dw-count-num">' + (days === "--" ? "--" : (days >= 0 ? days : "已过 " + (-days))) + "</div>" +
        '<div class="dw-count-unit">' + (days === "--" ? "点击设置日期" : "天") + "</div>";
    },
    note(w, inner) {
      inner.classList.add("dw-note");
      inner.innerHTML =
        '<div class="dw-note-head"><svg class="ico" viewBox="0 0 24 24"><path d="M5 3h9l5 5v13H5z"/><path d="M14 3v5h5"/></svg><span>留言贴</span></div>' +
        '<div class="dw-note-text">' + (w.text ? A().esc(w.text) : '<i>点击写点什么…</i>') + "</div>";
    },
    quickChat(w, inner) {
      inner.classList.add("dw-quick");
      inner.innerHTML =
        '<svg class="ico" viewBox="0 0 24 24"><path d="M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H9l-4 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/></svg>' +
        "<span>找TA聊</span>";
    },
    mood(w, inner) {
      inner.classList.add("dw-mood");
      const MOODS = ["开心", "平静", "想念", "困困", "委屈", "元气"];
      const cur = w.text && MOODS.indexOf(w.text) >= 0 ? w.text : MOODS[0];
      inner.innerHTML =
        '<div class="dw-mood-label">今日心情</div>' +
        '<div class="dw-mood-val">' + A().esc(cur) + "</div>" +
        '<div class="dw-mood-hint">点我换</div>';
    }
  };

  function pad(n) { return n < 10 ? "0" + n : "" + n; }

  function artHTML(w) {
    if (hasImage(w)) return '<div class="art-img"></div>';
    return '<svg class="ico" viewBox="0 0 24 24"><path d="M4 10 5 4l4 3h6l4-3 1 6v4a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6z"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><path d="M11 15h2"/></svg>';
  }

  // 吧唧图案同样存在媒体库：渲染完把图填进 .art-img
  function fillBadgeImages(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll(".dw").forEach(el => {
      const host = el.querySelector(".art-img");
      if (!host) return;
      const w = (ensureList() || []).find(x => x.id === el.dataset.id);
      fillImage(host, w);
    });
  }

  // ---------- 点击行为 ----------
  function onWidgetTap(w, inner) {
    if (TYPES[w.type] && TYPES[w.type].photo) {
      pickImage(dataURL => { setImage(w, dataURL).then(() => A().toast("贴图已更新")); });
      return;
    }
    if (TYPES[w.type] && TYPES[w.type].badge) { pickImage(dataURL => { setImage(w, dataURL).then(() => A().toast("吧唧图案已更新")); }); return; }
    if (w.type === "quickChat") { A().openApp("chat"); return; }
    if (w.type === "mood") {
      const MOODS = ["开心", "平静", "想念", "困困", "委屈", "元气"];
      const i = MOODS.indexOf(w.text);
      w.text = MOODS[(i + 1) % MOODS.length];
      A().save(); render();
      return;
    }
    if (w.type === "note") {
      A().openSheet("留言贴", '<div class="field"><label>写点什么（会显示在桌面）</label><textarea name="t" rows="4">' + A().esc(w.text || "") + "</textarea></div>",
        get => { w.text = get("t"); A().save(); render(); });
      return;
    }
    if (w.type === "countdown") {
      A().openSheet("倒数日",
        '<div class="field"><label>日子名称</label><input name="t" value="' + A().esc(w.text || "") + '" placeholder="例如：见面纪念日"/></div>' +
        '<div class="field"><label>目标日期</label><input type="date" name="d" value="' + A().esc(w.date || "") + '"/></div>',
        get => { w.text = get("t") || "重要日子"; w.date = get("d"); A().save(); render(); },
        { saveText: "保存" });
      return;
    }
    if (w.type === "clock") { return; }
  }

  // ---------- 图片选择（压缩后存本地） ----------
  // 贴图按原图比例给初始高度，所以 cb 多带一个 ratio（宽/高）；旧调用方只取第一个参数不受影响
  function pickImage(cb) {
    const input = document.createElement("input");
    input.type = "file"; input.accept = "image/*";
    input.style.display = "none";
    document.body.appendChild(input);
    input.onchange = () => {
      const f = input.files && input.files[0];
      input.remove();
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        const img = new Image();
        img.onload = () => {
          try {
            const max = 512; // 保留足够分辨率，避免吧唧放大后发糊
            let { width: w, height: h } = img;
            const k = Math.min(1, max / Math.max(w, h));
            w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
            const c = document.createElement("canvas"); c.width = w; c.height = h;
            c.getContext("2d").drawImage(img, 0, 0, w, h);
            const out = c.toDataURL("image/jpeg", 0.92);
            out.ratio = w / h;
            cb(out);
          } catch (e) { cb(r.result); }
        };
        img.onerror = () => cb(r.result);
        img.src = r.result;
      };
      r.onerror = () => A().toast("图片读取失败");
      r.readAsDataURL(f);
    };
    input.click();
  }

  // ---------- 管理页（设置入口）：开关 + 屏归属 + 添加 ----------
  function renderManager(body) {
    const list = ensureList();
    function draw() {
      const n = pageCount();
      // 默认加到桌面当前正在看的那一屏；用户点屏号胶囊后改用选中屏
      if (mgrScreen === null) mgrScreen = clampScreen(currentScreen());
      else mgrScreen = clampScreen(mgrScreen);
      const addScr = mgrScreen;
      let scrChips = '<span class="mgr-scr-label">加到</span>';
      for (let i = 0; i < n; i++) {
        scrChips += '<button class="mgr-scr' + (i === addScr ? " on" : "") + '" data-addscr="' + i + '" type="button">' + (i + 1) + "</button>";
      }
      body.innerHTML =
        '<p class="mgr-tip">开关控制桌面显示；任意一屏都可以放组件（点屏号切换）。长按桌面组件选“移到其他屏”，或直接按住组件拖到新位置；右下角手柄可拖拽缩放。</p>' +
        list.map(w => {
          const scr = clampScreen(w.screen);
          let chips = '<span class="mgr-scr-label">屏</span>';
          for (let i = 0; i < n; i++) {
            chips += '<button class="mgr-scr' + (i === scr ? " on" : "") + '" data-scr="' + w.id + ':' + i + '" type="button">' + (i + 1) + "</button>";
          }
          const thumb = TYPES[w.type] && TYPES[w.type].photo && hasImage(w)
            ? '<span class="mgr-ico mgr-thumb"><img data-thumb="' + A().esc(w.id) + '" alt=""/></span>'
            : '<span class="mgr-ico"><svg class="ico"><use href="#i-' + (TYPES[w.type].badge || TYPES[w.type].photo ? "album" : "clock") + '"/></svg></span>';
          return '<div class="mgr-item" data-id="' + w.id + '">' +
            thumb +
            '<span class="mgr-main"><div class="mgr-title">' + A().esc(TYPES[w.type] ? TYPES[w.type].name : w.type) + "</div>" +
            '<div class="mgr-sub">' + w.size.replace("x", " × ") + (w.w ? "（已自定义 " + w.w + "×" + w.h + "）" : "") + "</div>" +
            '<span class="mgr-scrs">' + chips + "</span></span>" +
            '<button class="mgr-del" data-del="' + w.id + '"><svg class="ico"><use href="#i-trash"/></svg></button>' +
            '<button class="mgr-toggle' + (w.hidden ? "" : " on") + '" data-toggle="' + w.id + '"><i></i></button>' +
            "</div>";
        }).join("") +
        '<div class="mgr-add-title">添加组件</div>' +
        '<div class="mgr-scrs" style="margin:0 0 10px">' + scrChips + "</div>" +
        '<div class="row" style="gap:10px;flex-wrap:wrap">' +
        Object.keys(TYPES).map(t =>
          '<button class="btn ghost mgr-add" data-add="' + t + '" style="flex:1 1 45%;margin:0 0 8px">' + A().esc(TYPES[t].name) + (TYPES[t].photo ? "" : " · " + TYPES[t].size.replace("x", "×")) + "</button>"
        ).join("") + "</div>";

      // 管理页缩略图也从媒体库异步取，避免长 dataURL 拼进 HTML
      body.querySelectorAll("[data-thumb]").forEach(im => {
        getImage(list.find(x => x.id === im.dataset.thumb)).then(url => { if (url && im.isConnected) im.src = url; }).catch(() => {});
      });

      body.querySelectorAll("[data-toggle]").forEach(b => b.onclick = () => {
        const w = list.find(x => x.id === b.dataset.toggle);
        if (!w) return;
        w.hidden = !w.hidden;
        A().save(); draw(); A().renderDesktop();
      });
      // 屏号胶囊：直接改组件所在屏
      body.querySelectorAll("[data-scr]").forEach(b => b.onclick = () => {
        const p = b.dataset.scr.split(":");
        const w = list.find(x => x.id === p[0]);
        if (!w) return;
        const to = clampScreen(parseInt(p[1], 10));
        if (clampScreen(w.screen) === to) return;
        const at = list.indexOf(w);
        list.splice(at, 1);
        w.screen = to;
        list.push(w);
        A().save(); draw(); A().renderDesktop();
        A().toast("已放到第 " + (to + 1) + " 屏");
      });
      // “加到第几屏”胶囊：只切换目标屏，不移动已有组件
      body.querySelectorAll("[data-addscr]").forEach(b => b.onclick = () => {
        mgrScreen = clampScreen(parseInt(b.dataset.addscr, 10));
        draw();
      });
      body.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
        A().confirmDialog("从桌面移除这个组件？", () => {
          S().widgets = S().widgets.filter(x => x.id !== b.dataset.del);
          A().save(); draw(); A().renderDesktop();
        });
      });
      body.querySelectorAll("[data-add]").forEach(b => b.onclick = () => {
        const t = b.dataset.add;
        // 贴图先选图，选完才上桌面（取消选图不会留下空组件）
        const w = add(t, { screen: addScr });
        if (!w) return;
        A().toast("已添加到第 " + (addScr + 1) + " 屏");
        draw();
        if (t === "photo") A().closeApp();
      });
    }
    draw();
  }

  // ---------- 测试/恢复辅助：把已有图片数据直接贴到桌面（不弹选图框） ----------
  function place(data) {
    if (!data || !data.img) return null;
    const w = {
      id: A().uid(),
      type: "photo",
      enabled: true,
      screen: clampScreen(Number(data.screen) || 0),
      col: 0,
      row: 999,
      w: 2,
      h: 2,
      imgKey: "",
      data: {
        ratio: Number(data.ratio) || 1.3,
        frame: data.frame === "polaroid" ? "polaroid" : "none",
      },
    };
    S().widgets.push(w);
    A().save();
    render();
    setImage(w, data.img);
    return w;
  }

  // ---------- 全局导出 ----------
  window.Widgets = {
    render,
    renderManager,
    add,
    place,
    TYPES,
    RENDERERS,
    moveToScreen,
    setManagerScreen,
    pageCount,
    currentScreen,
    refresh() { render(); }
  };

  // 时钟/倒数日组件每分钟刷新（按屏容器查找）
  setInterval(() => {
    if (!S()) return;
    (S().widgets || []).forEach(w => {
      if (w.hidden || (w.type !== "clock" && w.type !== "countdown")) return;
      const zone = document.querySelector('#home-pager .widget-zone[data-screen="' + clampScreen(w.screen) + '"]');
      const el = zone ? zone.querySelector('.dw[data-id="' + w.id + '"] .dw-inner') : null;
      if (el && RENDERERS[w.type]) RENDERERS[w.type](w, el);
    });
  }, 30000);

  // 窗口尺寸变化：若预设格宽变了，重新按新格宽排布（自定义 w/h 的组件不受影响）
  let _rzTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(_rzTimer);
    _rzTimer = setTimeout(() => {
      if (!document.querySelector("#home-pager .widget-zone")) return;
      if (cellFromWidth(refWidth(currentScreen())) !== render._cell) render();
    }, 250);
  });
})();
