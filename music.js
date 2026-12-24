/* ===== music.js —— 网易云音乐：登录 / 歌单 / 搜索 / 播放 =====
   自包含模块，只依赖 window.App 的 toast/esc。
   配置与 Cookie 全部存 localStorage（只有短字符串，不存大对象）。 */
(function () {
  "use strict";

  const A = () => window.App;
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

  /* ---------- 配置：默认中转地址，可在页内改，存 localStorage ---------- */
  const DEFAULT_BASE = "https://netease-music-api-umber.vercel.app";
  const LS_BASE = "netease_api_base";
  const LS_COOKIE = "netease_cookie";
  const LS_UID = "netease_uid";
  const LS_NAME = "netease_name";
  const LS_AVATAR = "netease_avatar";

  function apiBase() {
    let v = "";
    try { v = localStorage.getItem(LS_BASE) || ""; } catch (e) { v = ""; }
    v = String(v).trim().replace(/\/+$/, "");
    return v || DEFAULT_BASE;
  }
  function setBase(v) {
    try { localStorage.setItem(LS_BASE, String(v || "").trim().replace(/\/+$/, "")); } catch (e) { /* 存不了就用默认 */ }
  }
  function cookie() { try { return localStorage.getItem(LS_COOKIE) || ""; } catch (e) { return ""; } }
  function setCookie(v) { try { if (v) localStorage.setItem(LS_COOKIE, v); else localStorage.removeItem(LS_COOKIE); } catch (e) { } }

  /* ---------- 请求：统一带 cookie，全部 try-catch，错误抛给页面显示 ---------- */
  async function req(path, opts) {
    opts = opts || {};
    const base = apiBase();
    if (!base) throw new Error("中转地址为空，请先在下方设置里填写");
    const url = base + path;
    const ctl = ("AbortController" in window) ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch (e) { } }, opts.timeout || 15000) : null;
    let res;
    try {
      res = await fetch(url, {
        method: opts.method || "GET",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        signal: ctl ? ctl.signal : undefined,
      });
    } catch (e) {
      const aborted = e && (e.name === "AbortError" || /abort/i.test(String(e.message || "")));
      throw new Error(aborted ? "请求超时：中转地址 15 秒内没有响应（地址不可达或被跨域拦截）"
        : "连不上中转地址：" + (e && e.message ? e.message : "网络错误") + "。可在下方修改中转地址或用手动 Cookie 登录");
    } finally { if (timer) clearTimeout(timer); }

    const text = await res.text().catch(() => "");
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) {
      const msg = (data && (data.message || data.msg || data.error)) || (text ? text.slice(0, 80) : "HTTP " + res.status);
      throw new Error("接口 " + res.status + "：" + msg);
    }
    if (data && typeof data === "object" && data.code != null && data.code !== 200 && data.code !== 201 && data.code >= 400 && data.code < 800) {
      throw new Error("接口返回 code=" + data.code + (data.message ? "：" + data.message : ""));
    }
    return data || {};
  }

  // 中转的 cookie 参数：统一走 query，避免依赖服务端读 header
  function withCookie(path) {
    const ck = cookie();
    if (!ck) return path;
    return path + (path.indexOf("?") >= 0 ? "&" : "?") + "cookie=" + encodeURIComponent(ck);
  }

  /* ---------- 播放：单例 Audio，设 no-referrer 绕开防盗链 ---------- */
  let audio = null;
  let cur = null;          // 当前歌曲 { id, name, artists, album, pic }
  let playlist = [];       // 可切歌的队列
  let playIndex = -1;
  const listeners = new Set();

  function emit() { listeners.forEach(fn => { try { fn(); } catch (e) { } }); }

  function ensureAudio() {
    if (audio) return audio;
    audio = new Audio();
    // 关键：网易云直链校验 Referer，不设这个会 403 播不出声
    try { audio.referrerPolicy = "no-referrer"; } catch (e) { }
    audio.addEventListener("ended", () => next(true));
    audio.addEventListener("error", () => { emit(); });
    audio.addEventListener("play", emit);
    audio.addEventListener("pause", emit);
    audio.addEventListener("timeupdate", emit);
    return audio;
  }

  async function playSong(song, list, index) {
    if (!song || !song.id) return;
    if (list) { playlist = list.slice(); playIndex = (index == null ? 0 : index); }
    else { const i = playlist.findIndex(s => String(s.id) === String(song.id)); playIndex = i >= 0 ? i : 0; if (i < 0) { playlist = [song]; playIndex = 0; } }
    cur = song;
    emit();
    const a = ensureAudio();
    try {
      const r = await req(withCookie("/song/url/v1?id=" + encodeURIComponent(song.id) + "&level=standard"));
      const item = (r && Array.isArray(r.data) && r.data[0]) || null;
      const url = item && item.url;
      if (!url) {
        setErr("《" + (song.name || "这首歌") + "》暂时无法播放（需要 VIP / 版权受限 / 地区限制）");
        emit();
        return;
      }
      a.src = url;
      try { a.referrerPolicy = "no-referrer"; } catch (e) { }
      await a.play();
      clearErr();
    } catch (e) {
      setErr("播放失败：" + (e && e.message ? e.message : "未知错误"));
      emit();
    }
  }

  function toggle() {
    if (!audio || !audio.src) { if (cur) playSong(cur); return; }
    if (audio.paused) { audio.play().catch(() => setErr("浏览器拦住了自动播放，再点一次播放键")); }
    else audio.pause();
    emit();
  }
  function next(auto) {
    if (!playlist.length) return;
    playIndex = (playIndex + 1) % playlist.length;
    playSong(playlist[playIndex], null, playIndex);
    if (auto) A() && A().toast && A().toast("下一首");
  }
  function prev() {
    if (!playlist.length) return;
    playIndex = (playIndex - 1 + playlist.length) % playlist.length;
    playSong(playlist[playIndex], null, playIndex);
  }
  function seek(ratio) {
    if (!audio || !audio.duration) return;
    try { audio.currentTime = audio.duration * Math.max(0, Math.min(1, ratio)); } catch (e) { }
  }
  function stopAll() {
    if (audio) { try { audio.pause(); audio.removeAttribute("src"); } catch (e) { } }
  }

  function fmtTime(s) {
    s = Math.max(0, Math.floor(s || 0));
    return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
  }

  /* ---------- 页面渲染 ---------- */
  let root = null;         // 当前页面容器
  let view = "home";       // home = 歌单/搜索，login = 登录
  let pollTimer = null;
  let offTick = null;
  let currentList = [];    // 页面上正在展示的歌曲列表

  function setErr(msg) {
    if (!root) return;
    const box = root.querySelector("#nm-err");
    if (!box) return;
    box.textContent = msg || "";
    box.style.display = msg ? "block" : "none";
  }
  function clearErr() { setErr(""); }

  function destroyTimers() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (offTick) { try { offTick(); } catch (e) { } offTick = null; }
  }

  function render(body) {
    destroyTimers();
    root = body;
    body.innerHTML =
      '<div class="nm-page">' +
      '<div id="nm-err" class="nm-err" style="display:none"></div>' +
      '<div id="nm-body"></div>' +
      playerHTML() +
      "</div>";
    // 播放条按钮：每次进页面重新绑（App 层会整体 innerHTML 清空）
    body.querySelector("#nm-toggle").onclick = toggle;
    body.querySelector("#nm-next").onclick = () => next(false);
    body.querySelector("#nm-prev").onclick = prev;
    const bar = body.querySelector("#nm-bar");
    bar.onclick = e => {
      const r = bar.getBoundingClientRect();
      if (r.width > 0) seek((e.clientX - r.left) / r.width);
    };
    if (cookie()) renderHome(); else renderLogin();
    offTick = () => { listeners.delete(syncPlayer); destroyTimers(); };
    listeners.add(syncPlayer);
    syncPlayer();
  }

  /* ---------- 登录页 ---------- */
  function renderLogin() {
    destroyTimers();
    view = "login";
    const box = root.querySelector("#nm-body");
    box.innerHTML =
      '<section class="nm-card">' +
      '<h3 class="nm-h">网易云登录</h3>' +
      '<p class="nm-sub">用手机网易云音乐 App 扫下面的二维码，二维码每 150 秒左右会过期，过期后点“刷新二维码”。</p>' +
      '<div class="nm-qr"><img id="nm-qr-img" alt="登录二维码"/><div class="nm-qr-mask" id="nm-qr-mask" style="display:none"><span id="nm-qr-mask-tx"></span></div></div>' +
      '<div class="nm-status" id="nm-status">正在获取二维码…</div>' +
      '<div class="nm-row"><button class="btn" id="nm-refresh" style="flex:1" type="button">刷新二维码</button>' +
      '<button class="btn ghost" id="nm-manual" style="flex:1" type="button">手动 Cookie 登录</button></div>' +
      "</section>" +
      apiCardHTML();
    root.querySelector("#nm-refresh").onclick = startQR;
    root.querySelector("#nm-manual").onclick = openManual;
    root.querySelector("#nm-api-save").onclick = saveApi;
    const rst = root.querySelector("#nm-api-reset");
    if (rst) rst.onclick = () => { setBase(""); const el = root.querySelector("#nm-api"); if (el) el.value = apiBase(); clearErr(); };
    startQR();
  }

  function status(tx, tone) {
    const el = root && root.querySelector("#nm-status");
    if (!el) return;
    el.textContent = tx || "";
    el.className = "nm-status" + (tone ? " " + tone : "");
  }

  async function startQR() {
    destroyTimers();
    clearErr();
    const img = root.querySelector("#nm-qr-img");
    const mask = root.querySelector("#nm-qr-mask");
    if (img) img.style.display = "none";
    if (mask) mask.style.display = "none";
    status("正在获取二维码…");
    let unikey = "";
    try {
      const r = await req("/login/qr/key?timestamp=" + Date.now());
      unikey = (r && r.data && (r.data.unikey || r.data.key)) || (r && r.unikey) || (r && r.code && typeof r.code === "string" ? r.code : "") || "";
    } catch (e) {
      setErr("获取二维码失败：" + e.message);
      status("获取二维码失败，点“刷新二维码”重试", "bad");
      return;
    }
    if (!unikey) { setErr("中转没有返回 unikey，可能这个地址不是网易云 API 中转"); status("二维码获取失败", "bad"); return; }
    // 二维码图片：接口直接返回图片 URL（qrimg=true）
    let imgURL = "";
    try {
      const q = await req("/login/qr/create?key=" + encodeURIComponent(unikey) + "&qrimg=true&timestamp=" + Date.now());
      imgURL = (q && q.data && (q.data.qrimgUrl || q.data.url)) || q.qrimgUrl || q.qrimg || "";
    } catch (e) {
      setErr("生成二维码图片失败：" + e.message);
      status("二维码图片获取失败", "bad");
      return;
    }
    if (img) {
      img.onerror = () => { setErr("二维码图片加载失败，可能中转地址不支持返回图片；可用“手动 Cookie 登录”"); status("二维码图片加载失败", "bad"); };
      img.src = imgURL;
      img.style.display = imgURL ? "block" : "none";
    }
    if (!imgURL) { setErr("中转未返回二维码图片地址，可用“手动 Cookie 登录”兜底"); status("请改用手动 Cookie 登录", "bad"); return; }
    status("等待扫码…", "");
    pollQR(unikey);
  }

  function pollQR(unikey) {
    destroyTimers();
    const mask = root.querySelector("#nm-qr-mask");
    const maskTx = root.querySelector("#nm-qr-mask-tx");
    pollTimer = setInterval(async () => {
      let r = null;
      try { r = await req("/login/qr/check?key=" + encodeURIComponent(unikey) + "&timestamp=" + Date.now()); }
      catch (e) { status("轮询失败：" + e.message, "bad"); return; }
      const code = Number(r && r.code);
      if (code === 803) {
        destroyTimers();
        const ck = (r && (r.cookie || (r.data && r.data.cookie))) || "";
        if (!ck) { setErr("登录成功但中转没返回 cookie，请改用手动 Cookie 登录"); status("登录成功，缺少 cookie", "bad"); return; }
        setCookie(ck);
        status("登录成功，正在加载…", "ok");
        await afterLogin();
        return;
      }
      if (code === 800) {
        destroyTimers();
        if (mask) { mask.style.display = "flex"; if (maskTx) maskTx.textContent = "二维码已过期"; }
        status("二维码已过期，点“刷新二维码”", "bad");
        return;
      }
      if (code === 802) { if (mask) { mask.style.display = "flex"; if (maskTx) maskTx.textContent = "已扫码，请在手机上确认"; } status("已扫码，等待确认…", "ok"); return; }
      if (code === 801) { if (mask) mask.style.display = "none"; status("等待扫码…", ""); return; }
      status("状态码 " + code + "，继续等待…", "");
    }, 2500);
  }

  function openManual() {
    const A2 = A();
    if (!A2 || !A2.openSheet) { setErr("弹层组件未加载，请刷新页面"); return; }
    A2.openSheet("手动 Cookie 登录",
      '<div class="field"><label>网易云 Cookie</label><textarea name="ck" style="min-height:120px" placeholder="从浏览器登录后复制，至少要包含 MUSIC_U=...">' + esc(cookie()) + "</textarea></div>" +
      '<p class="nm-tip">在电脑浏览器打开 music.163.com 登录 → F12 → Network → 任意请求的 Request Headers → 复制整串 Cookie。</p>',
      get => {
        const ck = get("ck").trim();
        if (!ck) { setErr("Cookie 是空的"); return false; }
        setCookie(ck);
        afterLogin();
      }, { saveText: "登录" });
  }

  async function afterLogin() {
    try {
      const r = await req(withCookie("/user/account"));
      const u = (r && r.profile) || (r && r.data && r.data.profile) || null;
      const name = (u && (u.nickname || u.accountId)) || "已登录";
      const avatar = (u && u.avatarUrl) || "";
      const uid = u && u.userId ? String(u.userId) : "";
      try { localStorage.setItem(LS_NAME, name); localStorage.setItem(LS_AVATAR, avatar); localStorage.setItem(LS_UID, uid); } catch (e) { }
      clearErr();
      A() && A().toast && A().toast("欢迎，" + name);
      renderHome();
    } catch (e) {
      // 账号接口失败不清 cookie，可能只是中转暂时不通
      setErr("已保存 Cookie，但获取账号失败：" + e.message);
      renderHome();
    }
  }

  /* ---------- 主页：账号 + 搜索 + 歌单 ---------- */
  function renderHome() {
    destroyTimers();
    view = "home";
    let name = "", avatar = "";
    try { name = localStorage.getItem(LS_NAME) || "已登录"; avatar = localStorage.getItem(LS_AVATAR) || ""; } catch (e) { name = "已登录"; }
    const box = root.querySelector("#nm-body");
    box.innerHTML =
      '<section class="nm-card nm-acct">' +
      (avatar ? '<img class="nm-avatar" src="' + esc(avatar) + '" alt=""/>' : '<span class="nm-avatar ph"><svg class="ico"><use href="#i-pc-music"/></svg></span>') +
      '<div class="nm-acct-main"><div class="nm-name">' + esc(name) + "</div>" +
      '<div class="nm-sub" id="nm-now">还没播放</div></div>' +
      '<button class="btn ghost sm" id="nm-logout" type="button">退出</button>' +
      "</section>" +
      '<section class="nm-card">' +
      '<div class="nm-search"><input id="nm-q" type="search" placeholder="搜歌名 / 歌手，回车搜索"/><button class="btn sm" id="nm-go" type="button">搜索</button></div>' +
      "</section>" +
      '<section class="nm-card"><div class="nm-tabs">' +
      '<button class="nm-tab on" data-pane="pl" type="button">我的歌单</button>' +
      '<button class="nm-tab" data-pane="sr" type="button">搜索结果</button>' +
      "</div>" +
      '<div class="nm-pane" id="nm-pl"><div class="nm-loading">正在加载歌单…</div></div>' +
      '<div class="nm-pane" id="nm-sr" style="display:none"></div>' +
      "</section>" +
      apiCardHTML();
    root.querySelector("#nm-logout").onclick = () => {
      A().confirmDialog("退出网易云登录？Cookie 会被清掉，需要重新扫码。", () => {
        setCookie(""); stopAll();
        try { [LS_UID, LS_NAME, LS_AVATAR].forEach(k => localStorage.removeItem(k)); } catch (e) { }
        renderLogin();
      });
    };
    root.querySelector("#nm-go").onclick = doSearch;
    root.querySelector("#nm-q").addEventListener("keydown", e => { if (e.key === "Enter") doSearch(); });
    root.querySelectorAll(".nm-tab").forEach(b => b.onclick = () => {
      root.querySelectorAll(".nm-tab").forEach(x => x.classList.toggle("on", x === b));
      root.querySelector("#nm-pl").style.display = b.dataset.pane === "pl" ? "" : "none";
      root.querySelector("#nm-sr").style.display = b.dataset.pane === "sr" ? "" : "none";
    });
    root.querySelector("#nm-api-save").onclick = saveApi;
    const rst2 = root.querySelector("#nm-api-reset");
    if (rst2) rst2.onclick = () => { setBase(""); const el = root.querySelector("#nm-api"); if (el) el.value = apiBase(); clearErr(); };
    loadPlaylists();
  }

  function apiCardHTML() {
    return '<section class="nm-card nm-api">' +
      '<div class="nm-api-title">中转地址</div>' +
      '<div class="field"><input id="nm-api" value="' + esc(apiBase()) + '" placeholder="' + esc(DEFAULT_BASE) + '"/></div>' +
      '<div class="nm-row"><button class="btn ghost sm" id="nm-api-save" type="button">保存地址</button>' +
      '<button class="btn ghost sm" id="nm-api-reset" type="button">恢复默认</button></div>' +
      '<p class="nm-tip">默认 ' + esc(DEFAULT_BASE) + "。换成中转后改这里即可，只存在这台手机。</p>" +
      "</section>";
  }

  function saveApi() {
    const el = root.querySelector("#nm-api");
    if (!el) return;
    const v = el.value.trim().replace(/\/+$/, "");
    if (v && !/^https?:\/\//i.test(v)) { setErr("中转地址要以 http:// 或 https:// 开头"); return; }
    setBase(v);
    el.value = apiBase();
    clearErr();
    A() && A().toast && A().toast(v ? "已保存中转地址" : "已恢复默认地址");
    if (cookie()) renderHome(); else renderLogin();
  }

  async function loadPlaylists() {
    const pane = root.querySelector("#nm-pl");
    if (!pane) return;
    pane.innerHTML = '<div class="nm-loading">正在加载歌单…</div>';
    let uid = "";
    try { uid = localStorage.getItem(LS_UID) || ""; } catch (e) { }
    if (!uid) {
      try {
        const r = await req(withCookie("/user/account"));
        const u = (r && r.profile) || null;
        uid = u && u.userId ? String(u.userId) : "";
        if (uid) localStorage.setItem(LS_UID, uid);
      } catch (e) { /* 下面按无 uid 处理 */ }
    }
    if (!uid) { pane.innerHTML = '<div class="nm-empty">没拿到账号 uid，可能 Cookie 已失效。<button class="btn ghost sm" id="nm-relogin" type="button">重新登录</button></div>'; const b = pane.querySelector("#nm-relogin"); if (b) b.onclick = renderLogin; return; }
    try {
      const r = await req(withCookie("/user/playlist?uid=" + encodeURIComponent(uid) + "&limit=50"));
      const list = (r && r.playlist) || (r && r.data && r.data.playlist) || [];
      if (!list.length) { pane.innerHTML = '<div class="nm-empty">这个账号还没有歌单</div>'; return; }
      pane.innerHTML = list.map(p =>
        '<button class="nm-item nm-pl-item" type="button" data-id="' + esc(p.id) + '">' +
        '<span class="nm-item-main"><span class="nm-item-title">' + esc(p.name) + "</span>" +
        '<span class="nm-item-sub">' + (p.trackCount || 0) + " 首 · " + esc(p.creator && p.creator.nickname ? p.creator.nickname : "") + "</span></span>" +
        '<span class="nm-chev"><svg class="ico"><use href="#i-back"/></svg></span></button>'
      ).join("");      pane.querySelectorAll(".nm-pl-item").forEach(b => b.onclick = () => openPlaylist(b.dataset.id, b.querySelector(".nm-item-title").textContent));
    } catch (e) {
      pane.innerHTML = '<div class="nm-empty">歌单加载失败：' + esc(e.message) + '</div>';
    }
  }

  async function openPlaylist(id, title) {
    const pane = root.querySelector("#nm-sr");
    root.querySelectorAll(".nm-tab").forEach(x => x.classList.toggle("on", x.dataset.pane === "sr"));
    root.querySelector("#nm-pl").style.display = "none";
    pane.style.display = "";
    pane.innerHTML = '<div class="nm-loading">正在读取《' + esc(title) + "》…</div>";
    try {
      const r = await req(withCookie("/playlist/track/all?id=" + encodeURIComponent(id) + "&limit=200&timestamp=" + Date.now()));
      const songs = (r && r.songs) || (r && r.tracks) || (r && r.data && (r.data.songs || r.data.tracks)) || [];
      if (!songs.length) { pane.innerHTML = '<div class="nm-empty">这个歌单里没有能读到的歌</div>'; return; }
      showSongs(songs.map(normSong), "《" + title + "》 " + songs.length + " 首");
    } catch (e) {
      pane.innerHTML = '<div class="nm-empty">歌单歌曲加载失败：' + esc(e.message) + "</div>";
    }
  }

  async function doSearch() {
    const q = (root.querySelector("#nm-q").value || "").trim();
    if (!q) { setErr("先输入要搜的歌名或歌手"); return; }
    clearErr();
    const pane = root.querySelector("#nm-sr");
    root.querySelectorAll(".nm-tab").forEach(x => x.classList.toggle("on", x.dataset.pane === "sr"));
    root.querySelector("#nm-pl").style.display = "none";
    pane.style.display = "";
    pane.innerHTML = '<div class="nm-loading">搜索中…</div>';
    try {
      const r = await req(withCookie("/cloudsearch?keywords=" + encodeURIComponent(q) + "&limit=30"));
      const songs = (r && r.result && r.result.songs) || (r && r.data && r.data.songs) || [];
      if (!songs.length) { pane.innerHTML = '<div class="nm-empty">没搜到「' + esc(q) + "」</div>"; return; }
      showSongs(songs.map(normSong), "「" + q + "」" + songs.length + " 首");
    } catch (e) {
      pane.innerHTML = '<div class="nm-empty">搜索失败：' + esc(e.message) + "</div>";
    }
  }

  // 统一歌曲字段：id / name / artists / album / pic / dur
  function normSong(s) {
    const ar = Array.isArray(s.ar) ? s.ar : (Array.isArray(s.artists) ? s.artists : []);
    const al = s.al || s.album || {};
    return {
      id: s.id,
      name: s.name || "未知歌曲",
      artists: ar.map(x => x.name).join(" / "),
      album: al.name || "",
      pic: al.picUrl || al.pic || "",
      dur: s.dt || s.duration || 0,
    };
  }

  function showSongs(list, label) {
    currentList = list;
    const pane = root.querySelector("#nm-sr");
    if (!pane) return;
    pane.innerHTML =
      '<div class="nm-list-head">' + esc(label) + "</div>" +
      list.map((s, i) =>
        '<button class="nm-item nm-song" type="button" data-i="' + i + '">' +
        (s.pic ? '<img class="nm-cover" src="' + esc(s.pic) + '?param=80y80" alt=""/>' : '<span class="nm-cover ph"><svg class="ico"><use href="#i-pc-music"/></svg></span>') +
        '<span class="nm-item-main"><span class="nm-item-title">' + esc(s.name) + "</span>" +
        '<span class="nm-item-sub">' + esc(s.artists || "未知歌手") + (s.album ? " · " + esc(s.album) : "") + "</span></span>" +
        '<span class="nm-dur">' + fmtTime(s.dur / 1000) + "</span></button>"
      ).join("");
    pane.querySelectorAll(".nm-song").forEach(b => b.onclick = () => {
      const i = Number(b.dataset.i);
      setErr("");
      playSong(currentList[i], currentList, i);
    });
  }

  /* ---------- 底部播放条 ---------- */
  function playerHTML() {
    return '<div class="nm-player" id="nm-player" data-playing="0">' +
      '<div class="nm-pg-info"><span class="nm-pg-name">暂无播放</span>' +
      '<span class="nm-pg-sub">点歌单里的歌开始</span></div>' +
      '<div class="nm-pg-btns">' +
      '<button class="nm-pg-btn" id="nm-prev" type="button" aria-label="上一首"><svg class="ico"><use href="#i-back"/></svg></button>' +
      '<button class="nm-pg-btn main" id="nm-toggle" type="button" aria-label="播放/暂停"><span class="nm-ico-play"></span></button>' +
      '<button class="nm-pg-btn" id="nm-next" type="button" aria-label="下一首"><svg class="ico" style="transform:rotate(180deg)"><use href="#i-back"/></svg></button>' +
      "</div>" +
      '<div class="nm-pg-bar" id="nm-bar"><i id="nm-bar-i"></i></div>' +
      '<div class="nm-pg-time"><span id="nm-t-cur">00:00</span><span id="nm-t-all">00:00</span></div>' +
      "</div>";
  }

  function syncPlayer() {
    if (!root) return;
    const p = root.querySelector("#nm-player");
    if (!p) return;
    const playing = !!(audio && audio.src && !audio.paused);
    p.dataset.playing = playing ? "1" : "0";
    const name = p.querySelector(".nm-pg-name"), sub = p.querySelector(".nm-pg-sub");
    if (cur) { name.textContent = cur.name; sub.textContent = cur.artists || ""; }
    const now = root.querySelector("#nm-now");
    if (now) now.textContent = cur ? ("正在播放 · " + cur.name) : "还没播放";
    const dur = (audio && audio.duration) ? audio.duration : 0;
    const ct = (audio && audio.currentTime) ? audio.currentTime : 0;
    p.querySelector("#nm-bar-i").style.width = (dur ? Math.max(0, Math.min(100, ct / dur * 100)) : 0) + "%";
    p.querySelector("#nm-t-cur").textContent = fmtTime(ct);
    p.querySelector("#nm-t-all").textContent = fmtTime(dur);
    const err = audio && audio.error;
    if (err && cur) setErr("播放出错：音频格式或链接不可用（可能需要 VIP 或链接已过期）");
  }

  /* ---------- 生命周期 ---------- */
  function teardown() {
    destroyTimers();
    listeners.delete(syncPlayer);
    root = null;
    currentList = [];
  }

  window.Music = {
    render,
    teardown,
    // 播放状态探针：给自动化检查用，不依赖 toast
    state() { return { playing: !!(audio && audio.src && !audio.paused), id: cur ? cur.id : null, base: apiBase(), logged: !!cookie() }; },
    apiBase,
  };

  // 注册到桌面 App 页面表（features.js 的 AppViews 已经导出）
  function register() {
    if (!window.AppViews) return false;
    window.AppViews.music = { title: "音乐", render(body) { window.Music.render(body); } };
    return true;
  }
  if (!register()) {
    // AppViews 还没就绪时等一帧再注册，避免入口点了没反应
    setTimeout(register, 0);
  }
})();
