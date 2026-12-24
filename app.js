/* ===== app.js —— 状态 / 持久化 / 导航 / 工具 ===== */
(function () {
  "use strict";

  // ---------- 默认状态 ----------
  const DEFAULT_STATE = {
    version: 1,
    // 人设（只保留名字与称呼，其余由人设卡书本提供）
    persona: {
 	 name: "TA",
 	 callUser: "Miao"
    },
    // 人设卡书架：{id, title, content, keywords:[], progress:0-100, learned:bool, ts}
    personaCards: [],
    // 用户（我）的人设：让 TA 更了解你。profile 是结构化字段，cards 是“关于我”的长文卡
    userProfile: {
      name: "", nickname: "", gender: "", age: "", birthday: "", occupation: "", location: "",
      personality: "", likes: "", dislikes: "", taboos: "", note: "",
      // 补充设定：设置 → 关于我 里自由写的一段话，和结构化字段一起进 user_persona
      extra: "", avatarKey: ""
    },
    userCards: [],
    // 人设卡页当前停在哪个抽屉："char" = 他（默认）/ "user" = 关于你
    personaTab: "char",
    // 微信风联系人（人设）：{id, name, remark, role, avatarKey, worldbookIds:[], cardIds:[],
    //   pending:bool 等待响应, lastTs, messages:[{id, role, text, ts, kind, secs, name, key, dur}]}
    contacts: [],
    // 表情包：{id, name, key, mime, ext, ts}（图片 blob 存于 IndexedDB）
    stickers: [],
    // 桌面
    desktop: { tagline: "讓愛像樹枝一樣蔓延天際", theme: "light", themeVariant: "default", screens: 3, wallpaper: { key: "none", accent: "" }, wallShade: 26 },
    // 自行导入的自定义 CSS：theme = 全局主题 CSS；bubble = 气泡 CSS（同时作用于双方气泡）
    customCss: { theme: "", bubble: "" },
    // 桌面布局：每屏一个数组，元素是 App id 或文件夹对象 {id:'f_x', name, items:[appId,...]}
    // 不限制 App 出现在哪一屏，用户可以自由安排；文件夹用于收纳
    desktopLayout: null,
    // 自由摆放：{ appId: {x, y, page} }，x/y 是图标中心占桌面宽/高的百分比（任意位置放置）
    freeIcons: {},
    // 收纳盒：从桌面收起、但没卸载的 App id（不在任何屏上，需要时再放回桌面）
    appTray: [],
    // 桌面组件：{id, type, size:'1x1'|'2x2'|'3x4'|'4x3', hidden, w, h, img, text, date}
    widgets: [],
    // 首批默认组件已收进组件库的一次性迁移标记（widgets.js 里使用）
    defaultsCollapsed: false,
    // 桌面布局版本：1 = 旧两屏默认；2 = 首屏只留 6 个 + 第三屏承接其余 App（只迁移一次）
    layoutVersion: 2,
    // 头像（IndexedDB key）
    avatarKey: "",
    // 接口设置
    api: { mode: "api", endpoint: "", model: "", key: "", temperature: 0.7 },
    // 记忆设置
    memoryCfg: { contextCount: 8, compress: false, maxMemories: 200 },
    // 数据
    messages: [],   // {id, role:'me'|'ta'|'sys', text, ts}
    memories: [],   // {id, text, ts}
    worldbook: [],  // 旧逐条 {id,title,keywords,content,always}；新整本额外带 book:true/progress/learned/ts
    moments: [],    // {id, text, img, ts, liked}
    notes: [],      // {id, text, ts}
    calls: [],      // {id, dir:'out', ts, secs}
    photos: [],     // {id, key, ts} 图片blob存于IndexedDB
    chatSummary: "", // 压缩后的旧聊天摘要
    // 亲密度与成长阶段：按角色 id 独立存档 { [charId]: { intimacy, level, stage, ts,
    //   day:{date,gained}, milestones:[], pendingLevels:[], seenLevels:[] } }
    // 只存这几个数字，头像/图片等大对象一律走 IndexedDB。
    intimacy: {},
    // 旧版单线聊天迁移标记：迁移完成后生成第一个联系人
    chatMigrated: false
  };

  const LS_KEY = "xiaoshouji_state_v1";

  // ---------- 状态加载 / 保存 ----------
  let state = loadState();

  function loadState() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return structuredClone(DEFAULT_STATE);
      const saved = JSON.parse(raw);
      const merged = mergeDefaults(structuredClone(DEFAULT_STATE), saved);
      // 旧存档里没有 layoutVersion 这个键，mergeDefaults 会保留默认值 2 而跳过迁移；
      // 这里按原始存档判定，缺键就是旧版本，强制回到 1 让桌面布局迁移只跑一次。
      if (!saved || typeof saved !== "object" || !("layoutVersion" in saved)) merged.layoutVersion = 1;
      return merged;
    } catch (e) {
      console.warn("状态读取失败，使用默认", e);
      return structuredClone(DEFAULT_STATE);
    }
  }

  function mergeDefaults(base, saved) {
    for (const k in base) {
      if (!(k in saved)) continue;
      if (base[k] && typeof base[k] === "object" && !Array.isArray(base[k]) && saved[k] && typeof saved[k] === "object" && !Array.isArray(saved[k])) {
        base[k] = mergeDefaults(base[k], saved[k]);
      } else {
        base[k] = saved[k];
      }
    }
    return base;
  }

  let saveTimer = null;
  // 媒体层迁移：旧版本把图片 dataURL 直接塞在 localStorage 的 state 里，很容易超出浏览器配额。
  // 首次加载时把还留在 state 里的大图（桌面贴图/吧唧图案）搬进 IndexedDB，state 只留一个 key，
  // 桌面容量就不再受 localStorage 那几 MB 限制了。
  let mediaMigrated = false;
  async function migrateStateMedia() {
    if (mediaMigrated) return false;
    mediaMigrated = true;
    let moved = 0;
    const list = Array.isArray(state.widgets) ? state.widgets : [];
    for (const w of list) {
      if (!w || typeof w.img !== "string" || w.img.indexOf("data:") !== 0) continue;
      try {
        const key = "widget_" + (w.id || uid());
        await mediaPut(key, dataURLToBlob(w.img));
        w.imgKey = key;
        delete w.img;
        moved++;
      } catch (e) { console.warn("贴图图片迁移失败，暂时保留原数据", w && w.id, e); }
    }
    if (moved) { try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) {} }
    return moved > 0;
  }

  // 立即落盘：退出 App / 页面卸载时调用，绕开 save() 的 120ms 防抖。
  // 用户发完消息就退回桌面再杀掉应用时，防抖定时器还没跑，亲密度和聊天
  // 分段就只留在内存里，重进咪嗷机表现为“亲密度和参考图元数据丢了”。
  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); return true; }
    catch (e) { return false; }
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      migrateStateMedia().catch(() => {});
      try { localStorage.setItem(LS_KEY, JSON.stringify(state)); }
      catch (e) { toast("存储空间不足，请清理相册或备份后删除"); }
    }, 120);
  }

  // ---------- IndexedDB 媒体层（照片/名片背景等大图） ----------
  const DB_NAME = "xiaoshouji_media", DB_STORE = "media";
  let _dbPromise = null;
  function openDB() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(DB_STORE)) req.result.createObjectStore(DB_STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return _dbPromise;
  }
  // 写入媒体：abort 也要捕获（配额不足等错误只会冒泡到事务），并带上可读原因
  // 写入前再压一道：超过这个尺寸的图（比如从相册直接贴的大图）缩到合理分辨率，
  // 桌面贴图/吧唧实际显示不超过几百像素，存原图纯属浪费空间
  const MEDIA_MAX = 1024;
  async function shrinkImageBlob(blob, max) {
    const limit = max || MEDIA_MAX;
    if (!blob || typeof blob.type !== "string" || blob.type.indexOf("image/") !== 0) return blob;
    // GIF 是动图，重编码会只剩一帧，原样存
    if (/gif/i.test(blob.type)) return blob;
    let url = "";
    try {
      const img = await new Promise((res, rej) => {
        const im = new Image();
        url = URL.createObjectURL(blob);
        im.onload = () => res(im);
        im.onerror = () => rej(new Error("图片解码失败"));
        im.src = url;
      });
      const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
      if (!w0 || !h0 || Math.max(w0, h0) <= limit) return blob;
      const k = limit / Math.max(w0, h0);
      const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      c.getContext("2d").drawImage(img, 0, 0, w, h);
      const out = await new Promise(res => c.toBlob(b => res(b), "image/jpeg", 0.88));
      return out || blob;
    } catch (e) {
      return blob;
    } finally {
      if (url) { try { URL.revokeObjectURL(url); } catch (e) {} }
    }
  }

  async function mediaPut(key, blob) {
    const db = await openDB();
    const data = await shrinkImageBlob(blob);
    return new Promise((res, rej) => {
      let tx;
      try { tx = db.transaction(DB_STORE, "readwrite"); } catch (e) { rej(e); return; }
      try { tx.objectStore(DB_STORE).put(data, key); }
      catch (e) { rej(e); return; }
      tx.oncomplete = () => res(key);
      tx.onerror = () => rej(tx.error || new Error("媒体写入失败"));
      tx.onabort = () => rej(tx.error || new Error("媒体写入被中断（存储空间可能不足）"));
    });
  }
  async function mediaGet(key) { const db = await openDB(); return new Promise((res, rej) => { const r = db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).get(key); r.onsuccess = () => res(r.result || null); r.onerror = () => rej(r.error); }); }
  async function mediaDel(key) { const db = await openDB(); return new Promise((res) => { const tx = db.transaction(DB_STORE, "readwrite"); tx.objectStore(DB_STORE).delete(key); tx.oncomplete = () => res(); tx.onerror = () => res(); }); }
  // blob -> dataURL
  function blobToDataURL(blob) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); }); }
  // dataURL -> blob
  // dataURL -> blob（兼容非 base64 的 dataURL，避免 atob 直接抛错）
  function dataURLToBlob(dataURL) {
    const url = String(dataURL || "");
    const comma = url.indexOf(",");
    if (comma < 0) throw new Error("图片数据格式不正确");
    const head = url.slice(0, comma);
    const body = url.slice(comma + 1);
    const mime = (head.match(/:(.*?);/) || [])[1] || "image/jpeg";
    if (/;base64/i.test(head)) {
      const bin = atob(body.replace(/\s+/g, ""));
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: mime });
    }
    return new Blob([decodeURIComponent(body)], { type: mime });
  }

  // ---------- 亲密度与成长阶段 ----------
  // 每个角色一份数据，存 state.intimacy[charId]；只存数字与短标记，不放大对象。
  // 升级：每 100 亲密度升 1 级，上限 520 级；阶段称号按等级区间映射。
  const INTIMITY_PER_LEVEL = 100;
  const INTIMITY_MAX_LEVEL = 520;
  const INTIMITY_DAILY_CAP = 200;
  const INTIMITY_STAGES = [
    { min: 1, max: 4, name: "初见" },
    { min: 5, max: 9, name: "熟识" },
    { min: 10, max: 19, name: "默契" },
    { min: 20, max: 49, name: "相知" },
    { min: 50, max: 99, name: "依恋" },
    { min: 100, max: 519, name: "笃定" },
    { min: 520, max: 520, name: "永恒" }
  ];
  // 特殊节点：达到该亲密度时一次性触发纪念（不是等级，是累计值）
  const INTIMITY_MILESTONES = [520, 1314, 5200];

  function intimacyStage(level) {
    const lv = Math.max(1, Math.min(INTIMITY_MAX_LEVEL, Math.floor(level) || 1));
    for (const s of INTIMITY_STAGES) if (lv >= s.min && lv <= s.max) return s.name;
    return "初见";
  }

  function intimacyDate() {
    const d = new Date();
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  }

  // 取（并惰性初始化）某个角色的亲密度数据；不覆盖已有字段。
  function intimacyOf(charId) {
    const id = String(charId || "");
    if (!id) return null;
    if (!state.intimacy || typeof state.intimacy !== "object") state.intimacy = {};
    let d = state.intimacy[id];
    if (!d || typeof d !== "object") {
      d = { intimacy: 0, level: 1, stage: "初见", ts: 0, day: { date: intimacyDate(), gained: 0 }, milestones: [], pendingLevels: [], seenLevels: [] };
      state.intimacy[id] = d;
    }
    if (typeof d.intimacy !== "number" || !isFinite(d.intimacy) || d.intimacy < 0) d.intimacy = 0;
    if (!Array.isArray(d.milestones)) d.milestones = [];
    if (!Array.isArray(d.pendingLevels)) d.pendingLevels = [];
    if (!Array.isArray(d.seenLevels)) d.seenLevels = [];
    if (!d.day || typeof d.day !== "object") d.day = { date: intimacyDate(), gained: 0 };
    if (d.day.date !== intimacyDate()) d.day = { date: intimacyDate(), gained: 0 };
    if (typeof d.day.gained !== "number" || !isFinite(d.day.gained)) d.day.gained = 0;
    return d;
  }

  // 统一读取入口：给聊天页/情侣空间/名片展示用，返回可直接渲染的字段。
  function getIntimity(charId) {
    const d = intimacyOf(charId);
    if (!d) return { intimacy: 0, level: 1, stage: "初见", intoLevel: 0, needNext: INTIMITY_PER_LEVEL, percent: 0, maxLevel: false, todayGained: 0 };
    const level = Math.max(1, Math.min(INTIMITY_MAX_LEVEL, Math.floor(d.intimacy / INTIMITY_PER_LEVEL) + 1));
    const maxLevel = level >= INTIMITY_MAX_LEVEL;
    const intoLevel = maxLevel ? INTIMITY_PER_LEVEL : d.intimacy - (level - 1) * INTIMITY_PER_LEVEL;
    const needNext = maxLevel ? 0 : INTIMITY_PER_LEVEL - intoLevel;
    return {
      intimacy: d.intimacy,
      level,
      stage: intimacyStage(level),
      intoLevel,
      needNext,
      percent: Math.max(0, Math.min(100, Math.round(intoLevel / INTIMITY_PER_LEVEL * 100))),
      maxLevel,
      todayGained: d.day.gained,
      canGain: d.day.gained < INTIMITY_DAILY_CAP
    };
  }

  // 唯一累计入口：返回本次是否升级、待弹的等级、以及刚越过的特殊节点。
  // amount 允许 1 / 3；每日上限 200，超出部分直接丢弃（不写库、不升级）。
  function addIntimacy(charId, amount) {
    const d = intimacyOf(charId);
    if (!d) return null;
    const gain = Math.max(0, Math.min(10, Math.floor(amount) || 0));
    if (!gain) return null;
    const room = INTIMITY_DAILY_CAP - d.day.gained;
    const real = Math.min(gain, Math.max(0, room));
    if (real <= 0) return { gained: 0, leveled: false, capped: true, levels: [], milestones: [] };
    const before = Math.max(1, Math.min(INTIMITY_MAX_LEVEL, Math.floor(d.intimacy / INTIMITY_PER_LEVEL) + 1));
    d.intimacy += real;
    d.day.gained += real;
    d.ts = Date.now();
    const after = Math.max(1, Math.min(INTIMITY_MAX_LEVEL, Math.floor(d.intimacy / INTIMITY_PER_LEVEL) + 1));
    d.level = after;
    d.stage = intimacyStage(after);
    const levels = [];
    if (after > before) {
      for (let lv = before + 1; lv <= after; lv++) levels.push(lv);
      // 连续升级合并成一次提示：只挂最高那一级，旧的待弹记录一并被覆盖
      d.pendingLevels = [after];
    }
    const milestones = [];
    for (const m of INTIMITY_MILESTONES) {
      if (d.intimacy >= m && d.milestones.indexOf(m) < 0) { d.milestones.push(m); milestones.push(m); }
    }
    save();
    return { gained: real, leveled: levels.length > 0, capped: false, levels, milestones };
  }

  // 升级卡片消费一次：合并弹一次后清空待弹队列，并记下已看过的等级。
  function takePendingLevels(charId) {
    const d = intimacyOf(charId);
    if (!d || !d.pendingLevels.length) return null;
    const lv = d.pendingLevels[d.pendingLevels.length - 1];
    d.pendingLevels = [];
    if (d.seenLevels.indexOf(lv) < 0) { d.seenLevels.push(lv); if (d.seenLevels.length > 40) d.seenLevels.shift(); }
    save();
    return { level: lv, stage: intimacyStage(lv) };
  }

  // 情侣空间沿用 coupleSpace_v1 的亲密度：首次读取时把老数据并进角色档案，之后以角色档案为准。
  function mergeCoupleIntimacy(charId, legacyAmount) {
    const d = intimacyOf(charId);
    if (!d) return 0;
    const legacy = Math.max(0, Math.floor(Number(legacyAmount) || 0));
    if (legacy > d.intimacy) { d.intimacy = legacy; d.level = Math.max(1, Math.min(INTIMITY_MAX_LEVEL, Math.floor(legacy / INTIMITY_PER_LEVEL) + 1)); d.stage = intimacyStage(d.level); d.ts = Date.now(); save(); }
    return d.intimacy;
  }

  // ---------- 全局主题（液态玻璃 / 莫兰迪 / 马卡龙） ----------
  // 主题只切换 body[data-theme]，具体颜色与图标质感全部在 style.css 的令牌层里。
  // 新增主题时：在 THEMES 登记一项 + 在 style.css 加一个 body[data-theme="xxx"] 块。
  const THEMES = {
    glass: {
      name: "液态玻璃", sub: "雾化通透 · 图标冷光",
      variants: [
        { key: "default", name: "冷蓝", dot: ["#dfe6ff", "#6c7bff"] },
        { key: "aurora", name: "极光青", dot: ["#dcf7f2", "#3fc9c0"] },
        { key: "rose", name: "玫瑰金", dot: ["#ffe6f0", "#f07fae"] },
        { key: "lavender", name: "薰衣草", dot: ["#ece6ff", "#9d7bf0"] },
        { key: "night", name: "夜曜", dot: ["#2b3147", "#8fa2ff"] },
        { key: "mono", name: "白灰", dot: ["#ffffff", "#5c636e"] },
        { key: "champagne", name: "香槟", dot: ["#f8efd9", "#d8a94e"] }
      ]
    },
    morandi: {
      name: "莫兰迪", sub: "低饱和灰 · 哑光纸感",
      variants: [
        { key: "default", name: "燕麦", dot: ["#eae6e1", "#9a8f86"] },
        { key: "mist", name: "雾蓝", dot: ["#e6eaed", "#8a9ba6"] },
        { key: "rose", name: "灰粉", dot: ["#ece4e3", "#b0928e"] },
        { key: "sage", name: "豆绿", dot: ["#e8ece5", "#8fa08a"] },
        { key: "lilac", name: "雾紫", dot: ["#eae7ef", "#9b90ad"] }
      ]
    },
    macaron: {
      name: "马卡龙", sub: "糖果亮色 · 糖霜描边",
      variants: [
        { key: "default", name: "粉桃", dot: ["#fff6f8", "#ff8fb6"] },
        { key: "mint", name: "薄荷", dot: ["#f2fcf8", "#58c9a4"] },
        { key: "taro", name: "香芋", dot: ["#f8f5ff", "#a98bf0"] },
        { key: "lemon", name: "柠檬", dot: ["#fffbf1", "#f5c445"] },
        { key: "blueberry", name: "蓝莓", dot: ["#f4f8ff", "#6f9bef"] }
      ]
    },
    ins: {
      name: "Ins 极简", sub: "雾感通透 · 冷灰细线",
      variants: [
        { key: "default", name: "燕麦白", dot: ["#F5F5F7", "#8E8E93"] },
        { key: "mist", name: "雾灰", dot: ["#EDEDF0", "#63636A"] },
        { key: "sand", name: "燕麦砂", dot: ["#F2F0ED", "#A39F99"] },
        { key: "slate", name: "石板灰", dot: ["#E9EAEE", "#4B4B50"] }
      ]
    }
  };
  // 旧存档可能是 light 等历史值，统一归到现有系列
  function normalizeTheme(t) { return THEMES[t] ? t : "glass"; }
  function themeName(t) { return THEMES[normalizeTheme(t)].name; }
  // 子配色：不在表里的归到 default（default 靠 data-theme 皮肤本身，不写 data-variant）
  function normalizeVariant(theme, v) {
    const list = THEMES[normalizeTheme(theme)].variants;
    return list.some(x => x.key === v && v !== "default") ? v : "default";
  }

  function applyTheme(t) {
    const key = normalizeTheme(t);
    document.body.setAttribute("data-theme", key);
    // 变体跟随系列：换系列时保留不适用的子配色会错乱，所以在这里同步修正
    const v = normalizeVariant(key, state.desktop.themeVariant);
    state.desktop.themeVariant = v;
    if (v === "default") document.body.removeAttribute("data-variant");
    else document.body.setAttribute("data-variant", v);
    // 图标线条变色只允许玻瑞主题：其他系列即使设了壁纸也不参与
    document.body.classList.toggle("wall-tint", key === "glass" && !!wallAccent);
    // 系统状态栏颜色跟着主题走，避免与页面脱节
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      const bg = getComputedStyle(document.body).getPropertyValue("--bg").trim();
      if (bg) meta.setAttribute("content", bg);
    }
    return key;
  }

  function setTheme(t) {
    const key = applyTheme(t);
    state.desktop.theme = key;
    save();
    return key;
  }

  function setVariant(v) {
    const key = normalizeTheme(state.desktop.theme);
    state.desktop.themeVariant = normalizeVariant(key, v);
    applyTheme(key);
    save();
    return state.desktop.themeVariant;
  }

  // ---------- 自定义 CSS（主题 CSS / 气泡 CSS） ----------
  // 两个 <style> 追加在 style.css 之后，用户 CSS 天然覆盖内置规则。
  // 气泡 CSS 会做作用域改写：每条规则的选择器同时挂到 .msg.me 与 .msg.ta 上，
  // 所以写一次就能让两方气泡一起变化；用户自己写 .msg.ta/.msg.me 时不重复加前缀。
  const BUBBLE_SCOPE = [".msg.me", ".msg.ta"];
  const CSS_BUDGET = 60000;   // 单条 CSS 字符上限，防止把 localStorage 撑爆

  function customCssOf(which) {
    const c = (state.customCss && typeof state.customCss === "object") ? state.customCss : {};
    const v = which === "bubble" ? c.bubble : c.theme;
    return typeof v === "string" ? v : "";
  }

  // 给单条规则的选择器加气泡前缀。用 :is() 包住原选择器，所以 .a .b 这类后代选择器不会被拆开；
  // 同时多挂一层 .msg，保证优先级不低于内置的 .wx-row .msg.ta 这类规则，否则导入了也看不出来。
  // 聊天窗口里气泡及其内部元素的真实类名（来自 chat.js / style.css）。
  // 气泡本身就是 .msg.me / .msg.ta，里面并没有 .bubble 这个节点；
  // 用户凭直觉写 .bubble 时，必须同时当成“气泡本身”和“气泡内部”两种展开，
  // 否则拼成 .bubble.msg.me 这种永不匹配的组合，就是“点了应用但聊天页面没变化”的直接原因。
  const BUBBLE_ALIAS = [
    "bubble", "msg-text", "msg-time", "msg-status", "msg-quote", "msg-reply",
    "msg-image", "msg-audio", "msg-video", "msg-card", "msg-system", "msg-recall",
    "msg-fail", "msg-extra", "msg-loc", "msg-loc-map", "msg-loc-info", "msg-loc-name",
    "msg-loc-tip", "msg-loc-dist", "msg-loc-nav", "msg-loc-coord", "msg-loc-coord-text",
    "msg-loc-coord-copy",
  ];

  function scopeBubbleSelector(sel) {
    const s = sel.trim();
    if (!s || s.indexOf("@") === 0) return s;
    if (s.indexOf(":is(") >= 0) return s;
    // 已经自己指定了某一侧，尊重原意，不重复加前缀
    if (s.indexOf(".msg") >= 0) return s;
    // 首段（第一个空格前的复合选择器），用来判断用户写的是不是气泡本身
    const head = s.split(/\s+/)[0] || s;
    const firstClass = (/^\.([A-Za-z][\w-]*)/.exec(head) || [])[1] || "";
    if (BUBBLE_ALIAS.indexOf(firstClass) >= 0) {
      // 当成气泡本身：.bubble -> .msg.me:is(.bubble), .msg.ta:is(.bubble)
      return BUBBLE_SCOPE.map(p => p + ":is(" + s + ")").join(", ");
    }
    // 其他选择器：既支持写在气泡上，也支持写在气泡内部
    return BUBBLE_SCOPE.map(p => p + " :is(" + s + "), " + p + ":is(.msg)" + s).join(", ");
  }

  // 逐字符扫描：只改写规则的选择器部分，声明块原样搬运。
  // 注释与字符串整段复制，所以 content: "}" 这种不会把扫描带偏；
  // @media/@supports 里的规则同样改写，@keyframes/@font-face 整块原样保留，@import 不动。
  function scopeBubbleCss(css) {
    if (!css || !css.trim()) return "";
    let out = "", i = 0, selStart = 0;
    const stack = [];   // 每一层是不是 @media 这类嵌套块；声明层只负责吃掉分号
    const n = css.length;
    while (i < n) {
      const c = css[i];
      // 注释原样输出
      if (c === "/" && css[i + 1] === "*") {
        const e = css.indexOf("*/", i + 2);
        const stop = e < 0 ? n : e + 2;
        out += css.slice(i, stop); i = stop; continue;
      }
      // 字符串原样输出
      if (c === '"' || c === "'") {
        let j = i + 1;
        while (j < n && css[j] !== c) { if (css[j] === "\\") j++; j++; }
        j = Math.min(j + 1, n);
        out += css.slice(i, j); i = j; continue;
      }
      // @import / @charset 这类以分号结尾的语句整句复制
      if (c === "@") {
        const br = css.indexOf("{", i), sc = css.indexOf(";", i);
        if (br >= 0 && sc >= 0 && sc < br) { out += css.slice(i, sc + 1); i = sc + 1; selStart = out.length; continue; }
      }
      // @keyframes / @font-face 整块原样复制（含嵌套层）
      if (c === "@" && /@keyframes|@font-face/i.test(css.slice(i, css.indexOf("{", i) < 0 ? n : css.indexOf("{", i)))) {
        const br = css.indexOf("{", i);
        if (br < 0) { out += css.slice(i); break; }
        let d = 0, j = br;
        for (; j < n; j++) {
          if (css[j] === "{") d++;
          else if (css[j] === "}") { d--; if (!d) { j++; break; } }
        }
        out += css.slice(i, j); i = j; selStart = out.length; continue;
      }
      if (c === "{") {
        const sel = out.slice(selStart);
        if (sel.trim().charAt(0) === "@") {
          // 嵌套块（@media/@supports 等）：条件原样保留，块内规则继续改写
          stack.push(true);
          out += "{"; i++; selStart = out.length; continue;
        }
        const insideAt = stack.indexOf(true) >= 0;
        if (stack.length === 0 || insideAt) {
          out = out.slice(0, selStart) + sel.split(",").map(scopeBubbleSelector).join(",");
        }
        // 声明块里的分号不是规则分隔符，出块后必须重新定位选择器起点
        stack.push(false);
        out += "{"; i++; selStart = out.length; continue;
      }
      if (c === "}") {
        stack.pop();
        out += "}"; i++; selStart = out.length; continue;
      }
      out += c; i++;
    }
    return out;
  }

  function ensureStyleTag(id) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement("style");
      el.id = id;
    }
    // 每次写入都重新追加到 head 末尾：自定义气泡 CSS 必须排在 style.css 与主题层之后，
    // 否则同优先级的内置规则（比如壁纸态的半透明白气泡）会盖住预设底色，气泡就透壁纸了。
    document.head.appendChild(el);
    return el;
  }

  function applyCustomCss() {
    ensureStyleTag("custom-theme-css").textContent = customCssOf("theme");
    ensureStyleTag("custom-bubble-css").textContent = scopeBubbleCss(customCssOf("bubble"));
  }

  // 自定义 CSS 的 style 必须排在 style.css 之后，否则优先级不够，用户写了也看不出来。
  // 启动时 style.css 的 link 可能还在文档 head 里，而 App 层会接管 head，所以两边都补一次。
  function ensureCustomCssTags() {
    applyCustomCss();
    ["custom-theme-css", "custom-bubble-css"].forEach(id => {
      const el = document.getElementById(id);
      if (el && el.parentNode !== document.head) document.head.appendChild(el);
    });
  }

  // 气泡 CSS 能不能真的盖住内置样式：拿一个临时节点实测，比只检查字符串靠得住。
  // 聊天窗口是另一个 App 的 DOM，不能假设它里有 .msg，所以用临时节点验证。
  // 同时测气泡本体和气泡内部：用户写 .msg 还是写 .bubble / .msg-text 都能得到真实反馈。
  function probeBubbleCss() {
    const css = scopeBubbleCss(customCssOf("bubble"));
    if (!css.trim()) return { ok: false, reason: "empty" };
    const host = document.createElement("div");
    host.style.cssText = "position:absolute;left:-9999px;top:0";
    const msg = document.createElement("div");
    msg.className = "msg ta";
    const inner = document.createElement("span");
    inner.className = "bubble";
    inner.textContent = "probe";
    msg.appendChild(inner);
    host.appendChild(msg);
    document.body.appendChild(host);
    const nodes = [msg, inner];
    // 基准值用内置样式不会用的奇怪值：只有“用户规则真的盖住了基准”才会被识别成生效。
    // 不能带内联高优先级样式，否则会把注入规则盖住，探测永远“没生效”。
    const read = () => nodes.map(n => {
      const cs = getComputedStyle(n);
      return cs.borderBottomLeftRadius + "|" + cs.backgroundColor + "|" + cs.color;
    }).join("||");
    const base = document.createElement("style");
    base.textContent = ".msg{border-bottom-left-radius:1.37px;background-color:rgb(1,2,3);color:rgb(4,5,6)}"
      + ".bubble{border-bottom-left-radius:1.37px;background-color:rgb(1,2,3);color:rgb(4,5,6)}";
    document.head.appendChild(base);
    const before = read();
    const user = document.createElement("style");
    user.textContent = css;
    document.head.appendChild(user);
    const after = read();
    user.remove();
    base.remove();
    host.remove();
    return { ok: before !== after, reason: before + " -> " + after };
  }

  function setCustomCss(which, css) {
    const key = which === "bubble" ? "bubble" : "theme";
    const text = typeof css === "string" ? css.trim() : "";
    if (text.length > CSS_BUDGET) return { ok: false, msg: "CSS 太长了（上限 " + CSS_BUDGET + " 字符），精简后再导入" };
    if (text && !/\{[^{}]*:/.test(text)) return { ok: false, msg: "没识别出有效规则，检查是不是漏了 { 或 :" };
    if (!state.customCss || typeof state.customCss !== "object") state.customCss = { theme: "", bubble: "" };
    state.customCss[key] = text;
    applyCustomCss();
    try { save(); } catch (e) {}
    // 写了内容却一条规则都没解析出来，等于“点了应用但什么都没发生”，直接告知而不是静默
    const sheet = document.getElementById(key === "bubble" ? "custom-bubble-css" : "custom-theme-css");
    const effective = sheet ? sheet.textContent.trim().length : 0;
    if (text && !effective) return { ok: true, msg: "没识别出有效规则，检查是否漏了 { 或 }" };
    return { ok: true, msg: text ? "已应用自定义 CSS" : "已清除自定义 CSS" };
  }

  function customCssStatus(which) {
    const t = customCssOf(which);
    return { len: t.length, lines: t ? t.split("\n").length : 0 };
  }

  // 编辑时的实时预览用：只改写不入库，取消就丢弃
  function previewBubbleCss(css) { return scopeBubbleCss(typeof css === "string" ? css : ""); }

  // ---------- 壁纸 ----------
  // 壁纸存在 IndexedDB（复用 mediaPut/mediaGet），state 里只存 key，避免 localStorage 撞容量上限
  let wallAccent = "";   // 从壁纸取到的主色，仅玻璃主题会用它给图标线条上色

  // 壁纸背景值：相册图是 url(...)，内置壁纸直接就是一段 CSS 渐变
  function wallBgValue(w) {
    if (!w || w.key === "none") return "";
    // 相册图：dataURL 可能因为 IndexedDB 迁移/清理而暂时为空，
    // 这时不能直接当成“没壁纸”，否则主页会退回纯色底
    if (w.dataURL) return 'url("' + w.dataURL + '")';
    if (w.css) return w.css;
    return "";
  }

  function applyWallpaper(url, accent) {
    const b = document.body;
    // 不能只依赖 url 参数：内置渐变壁纸走的是 state 里的 css 字段，
    // 之前这里被调用成 applyWallpaper("") 又把 has-wall 删了，
    // 紧接着外部才补 has-wall，结果背景图被清成空，用户看到的就是“图标变色了但壁纸没变”
    const bg = url ? 'url("' + url + '")' : wallBgValue(state.desktop.wallpaper);
    if (bg) {
      b.style.setProperty("--wall-img", bg);
      b.classList.add("has-wall");
    } else {
      b.style.removeProperty("--wall-img");
      b.classList.remove("has-wall");
    }
    wallAccent = bg ? (accent || "") : "";
    if (wallAccent) {
      b.style.setProperty("--ico-tint", wallAccent);
      // 壁纸取色不再覆写 --accent：气泡底色由当前选中的猫气泡预设 / 用户气泡 CSS 决定，
      // 跟着壁纸跑就会把双方气泡染成壁纸主色。
      b.style.setProperty("--dock-ico-on", wallAccent);
      b.style.setProperty("--dock-dot", wallAccent);
      // 猫耳/猫尾巴的填充色：主色提亮后的浅调，描边直接用主色（见 --cat-deco-soft）
      b.style.setProperty("--cat-deco-soft", lightenRGB(wallAccent, .68));
    } else {
      ["--ico-tint", "--dock-ico-on", "--dock-dot", "--cat-deco-soft"].forEach(k => b.style.removeProperty(k));
    }
    // 壁纸取色不得回写气泡相关令牌，气泡底色完全由气泡预设 / 自定义 CSS 控制
    b.style.removeProperty("--accent");
    ["--msg-ta-bg", "--msg-ta-ink", "--msg-me-bg", "--msg-me-ink"].forEach(k => b.style.removeProperty(k));
    // 壁纸取色只影响图标线条，且仅玻璃主题生效；其他系列靠 CSS 选择器不命中，这里同步 class
    b.classList.toggle("wall-tint", normalizeTheme(state.desktop.theme) === "glass" && !!wallAccent);
    // 壁纸只作用于桌面：内页（.app-layer）保持自己的主题底，
    // 不再同步 has-wall，否则设置页会把背后的桌面与壁纸透出来，看起来像“设置坏了”
  }

  // 把取到的主色往白里提亮 amount（0~1），用于装饰图形的浅填充（猫耳内耳/外耳底色）
  function lightenRGB(color, amount) {
    const m = String(color || "").match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (!m) return "";
    const p = amount < 0 ? 0 : (amount > 1 ? 1 : amount);
    const v = [1, 2, 3].map(i => Math.round(Number(m[i]) + (255 - Number(m[i])) * p));
    return "rgb(" + v[0] + ", " + v[1] + ", " + v[2] + ")";
  }

  // 从壁纸取主色：彩色壁纸挑最突出的饱和色；黑白/灰阶壁纸（雪景、黑白照片）
  // 不能回退成默认蓝紫，否则灰白壁纸配蓝紫线条非常违和，改为取与壁纸明度匹配的中性色
  function pickAccentFromImage(url, cb) {
    const img = new Image();
    img.onload = () => {
      try {
        const n = 48, c = document.createElement("canvas");
        c.width = n; c.height = n;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0, n, n);
        const d = ctx.getImageData(0, 0, n, n).data;
        // 1) 统计彩色像素：按色相分桶，同时记录平均明度，供后面拉开对比度用
        const bins = new Array(12).fill(0);
        let colored = 0, satSum = 0, chromaSum = 0, colorLum = 0;
        let lumSum = 0, lumN = 0;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
          if (a < 32) continue;
          const max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min;
          const lum = (r * 299 + g * 587 + b * 114) / 1000;
          lumSum += lum; lumN++;
          const sat = max ? chroma / max : 0;
          // 彩色像素门槛放低到 .16：淡彩壁纸也能吸到色，不再误判成灰阶
          if (sat >= .16 && chroma >= 14 && max >= 60 && max <= 252) {
            let h = 0;
            if (max === r) h = 60 * (((g - b) / chroma) % 6);
            else if (max === g) h = 60 * ((b - r) / chroma + 2);
            else h = 60 * ((r - g) / chroma + 4);
            if (h < 0) h += 360;
            const bi = Math.min(11, Math.floor(h / 30));
            // 黄色/亮青在白卡片上看不清，降权但不丢弃
            bins[bi] += sat * ((h >= 45 && h <= 200) ? .55 : 1);
            colored++; satSum += sat; chromaSum += chroma; colorLum += lum;
          }
        }
        const avgLum = lumN ? lumSum / lumN : 128;
        // 3) 彩色像素占比够 → 用主色相；否则视为灰阶壁纸，选中/浅中性色
        if (colored >= d.length / 4 * 0.05 && satSum / colored >= 0.18) {
          let bi = 0;
          for (let i = 1; i < 12; i++) if (bins[i] > bins[bi]) bi = i;
          // 桶内平均色相 + 全图平均饱和度重建颜色，避免多色相平均发灰
          const h = (bi * 30 + 15) / 360;
          const s = Math.min(.9, Math.max(.45, 1.6 * (chromaSum / colored) / 255));
          const l = Math.min(.72, Math.max(.34, 0.5 + (colorLum / colored - 128) / 510));
          const rgb = hslToRgb(h, s, l);
          cb("rgb(" + rgb[0] + ", " + rgb[1] + ", " + rgb[2] + ")");
          return;
        }
        // 4) 灰阶壁纸：壁纸偏亮用深灰线条、偏暗用浅灰线条，并避开纯黑纯白
        const dark = avgLum < 145;
        const v = dark ? Math.min(235, Math.round(avgLum + 105)) : Math.max(38, Math.round(avgLum - 105));
        // 带一点点壁纸自身的冷暖倾向（灰图也常有蓝调/暖调），比纯灰更贴合
        let br = 0, bg2 = 0, bb = 0, bn = 0;
        for (let i = 0; i < d.length; i += 4) { br += d[i]; bg2 += d[i + 1]; bb += d[i + 2]; bn++; }
        const tr = br / bn, tg = bg2 / bn, tb = bb / bn, tm = (tr + tg + tb) / 3 || 1;
        const k = 0.18;
        const mix = v * (1 - k);
        cb("rgb(" + Math.round(mix + v * k * (tr / tm)) + ", " + Math.round(mix + v * k * (tg / tm)) + ", " + Math.round(mix + v * k * (tb / tm)) + ")");
      } catch (e) { cb(""); }
    };
    img.onerror = () => cb("");
    img.src = url;
  }

  // HSL → RGB，供吸色重建主色用
  function hslToRgb(h, s, l) {
    if (!s) { const v = Math.round(l * 255); return [v, v, v]; }
    const q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = t => {
      if (t < 0) t += 1; if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
  }

  // 启动或进入时恢复壁纸：dataURL 直接可用，IndexedDB 里的 key 需要异步取
  function restoreWallpaper() {
    const w = state.desktop.wallpaper;
    if (!w || w.key === "none") { applyWallpaper(""); return Promise.resolve(""); }
    // 内置渐变：css 字段就是背景图，取色结果为空（线条回到主题默认色）
    if (!w.dataURL && w.css) {
      applyWallpaper("", "");
      return Promise.resolve(w.css);
    }
    if (w.dataURL) { applyWallpaper(w.dataURL, w.accent); return Promise.resolve(w.dataURL); }
    return mediaGet(w.key).then(blob => {
      // 取不到图（清缓存/换设备）时只能退回渐变底，不能留旧变量值
      if (!blob) { applyWallpaper(""); return ""; }
      return new Promise(res => {
        const r = new FileReader();
        r.onload = () => {
          const url = r.result;
          if (w.accent) { applyWallpaper(url, w.accent); res(url); return; }
          pickAccentFromImage(url, acc => { applyWallpaper(url, acc); state.desktop.wallpaper.accent = acc; save(); res(url); });
        };
        r.onerror = () => { applyWallpaper(""); res(""); };
        r.readAsDataURL(blob);
      });
    }).catch(() => { applyWallpaper(""); return ""; });
  }

  // 设置/清除壁纸：key 为 "none" 时恢复渐变底
  function setWallpaper(w) {
    state.desktop.wallpaper = w || { key: "none", accent: "" };
    // 先存 state 再应用，applyWallpaper 才能从 css 字段拿到内置渐变
    applyWallpaper(w && w.dataURL ? w.dataURL : "", w ? w.accent : "");
    save();
    return state.desktop.wallpaper;
  }

  // 壁纸遮罩强度：控制壁纸上那层主题色的浓度，保证可读性
  // 注意：这里只能改 --wall-shade-a（透明度），不能覆盖 --wall-shade。
  // 之前直接写成 rgba(0,0,0,x)，把主题自带的浅色遮罩盖成了黑纱；
  // 默认 26% 黑纱 + 手机相册那种大图，看起来就像“壁纸根本没显示”。
  function setWallShade(pct) {
    const p = Math.max(0, Math.min(85, Math.round(pct)));
    state.desktop.wallShade = p;
    document.body.style.setProperty("--wall-shade-a", (p / 100).toFixed(2));
    save();
    return p;
  }

  // ---------- 工具 ----------
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function esc(s) { return String(s == null ? "" : s).replace(/[\x26\x3c\x3e\x22\x27]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\x22": "&quot;", "\x27": "&#39;" }[c])); }
  function fmtTime(ts) { const d = new Date(ts); return d.getMonth() + 1 + "月" + d.getDate() + "日 " + pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function greeting() { const h = new Date().getHours(); if (h < 5) return "夜深了"; if (h < 11) return "早上好"; if (h < 13) return "中午好"; if (h < 18) return "下午好"; return "晚上好"; }
  function dateLine() { const d = new Date(); const w = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][d.getDay()]; return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + w; }

  let toastTimer = null;
  function toast(msg) {
    let el = document.querySelector(".toast");
    if (!el) { el = document.createElement("div"); el.className = "toast"; document.body.appendChild(el); }
    el.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), 2200);
  }

  // 头像 HTML（有图用图，无图用小猫占位）；异步从 IndexedDB 加载
  let _avatarURL = "";
  function avatarHTML(cls) {
    if (_avatarURL) return '<img src="' + _avatarURL + '" alt="头像"/>';
    return '<svg class="ico" viewBox="0 0 24 24" style="width:60%;height:60%"><use href="#i-cat"/></svg>';
  }
  async function loadAvatar() {
    if (!state.avatarKey) { _avatarURL = ""; return; }
    try { const blob = await mediaGet(state.avatarKey); _avatarURL = blob ? await blobToDataURL(blob) : ""; }
    catch (e) { _avatarURL = ""; }
  }
  async function setAvatarFromDataURL(dataURL) {
    if (state.avatarKey) await mediaDel(state.avatarKey);
    const key = "avatar_" + uid();
    await mediaPut(key, dataURLToBlob(dataURL));
    state.avatarKey = key; _avatarURL = dataURL; save();
  }

  // ---------- “我”的头像（设置 → 关于我） ----------
  // 与 TA 的头像分开存：key 记在 userProfile.avatarKey，图片本体进 IndexedDB。
  // 缓存一份 dataURL，朋友圈 / 通话 / 情侣空间这些同步渲染的地方可以直接取用。
  let _userAvatarURL = "";
  async function loadUserAvatar() {
    const key = (state.userProfile && state.userProfile.avatarKey) || "";
    if (!key) { _userAvatarURL = ""; return ""; }
    try { const blob = await mediaGet(key); _userAvatarURL = blob ? await blobToDataURL(blob) : ""; }
    catch (e) { _userAvatarURL = ""; }
    return _userAvatarURL;
  }
  // 换上“我”的头像：新图存好之后再删旧图，失败时旧头像仍然可用
  async function setUserAvatarFromDataURL(dataURL) {
    const key = "uavatar_" + uid();
    await mediaPut(key, dataURLToBlob(dataURL));
    const old = (state.userProfile && state.userProfile.avatarKey) || "";
    if (!state.userProfile) state.userProfile = {};
    state.userProfile.avatarKey = key;
    _userAvatarURL = dataURL;
    save();
    if (old && old !== key) { try { await mediaDel(old); } catch (e) { /* 旧图删除失败不影响新头像 */ } }
    return dataURL;
  }
  async function clearUserAvatar() {
    const old = (state.userProfile && state.userProfile.avatarKey) || "";
    if (state.userProfile) state.userProfile.avatarKey = "";
    _userAvatarURL = "";
    save();
    if (old) { try { await mediaDel(old); } catch (e) { /* 删不掉也不影响界面 */ } }
  }
  // 有图用图，没图用名字首字（跟聊天里 TA 的首字头像一个路子）
  // 头像形状：设置里可切换圆角方形 / 圆形，存 localStorage(chat_avatar_shape)
  let _avatarShape = "rounded";
  try {
    const sh = localStorage.getItem("chat_avatar_shape");
    _avatarShape = sh === "circle" ? "circle" : "rounded";
  } catch (e) { /* 读不到就用默认圆角方形 */ }
  function avatarShape() { return _avatarShape; }
  function setAvatarShape(v) {
    _avatarShape = v === "circle" ? "circle" : "rounded";
    try { localStorage.setItem("chat_avatar_shape", _avatarShape); } catch (e) { /* 存不上不阻塞界面 */ }
    // 回到聊天页即时生效：给聊天容器挂上形状 class，CSS 统一控制双方头像
    try {
      const layer = document.getElementById("screen-chat");
      if (layer) layer.classList.toggle("avatar-circle", _avatarShape === "circle");
    } catch (e) { /* 聊天页没打开时下次渲染自然生效 */ }
    return _avatarShape;
  }
  function userAvatarHTML(cls) {
    const box = '<div class="me-avatar' + (_avatarShape === "circle" ? " avatar-round" : "") + (cls ? " " + cls : "") + '">';
    if (_userAvatarURL) return box + '<img src="' + _userAvatarURL + '" alt="我的头像"/></div>';
    const u = state.userProfile || {};
    const ch = String(u.nickname || u.name || "我").trim().charAt(0) || "我";
    return box + '<span class="ma-txt">' + esc(ch) + "</span></div>";
  }

  // ---------- 灵动岛 ----------
  // 常态：只显示一个小黑胶囊（无文字）；进入软件时显示软件名并放大，退出后恢复
  function island(text, expand) {
    const di = document.getElementById("dynamic-island");
    const t = document.getElementById("di-text");
    if (!di) return;
    if (!text) {
      t.textContent = "";
      di.classList.remove("expanded", "named");
      return;
    }
    t.textContent = text;
    di.classList.add("named");
    di.classList.toggle("expanded", !!expand);
  }

  // ---------- 状态栏时钟 / 电量 / 网络 ----------
  function tickClock() {
    const d = new Date();
    const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
    const sc = document.getElementById("status-clock"); if (sc) sc.textContent = hm;
    const lt = document.getElementById("lock-time"); if (lt) lt.textContent = hm;
    const ld = document.getElementById("lock-date"); if (ld) ld.textContent = dateLine();
    const wc = document.getElementById("widget-clock");
    if (wc) {
      const ct = wc.querySelector(".ck-time"); if (ct) ct.textContent = hm;
      const cd = wc.querySelector(".ck-date");
      if (cd) cd.textContent = (d.getMonth() + 1) + "月" + d.getDate() + "日 " + ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][d.getDay()];
    }
  }

  // iOS 风信号：四格，根据网络状态点亮
  function tickNetwork() {
    const bars = document.querySelectorAll("#sb-signal .sb-bar");
    const on = navigator.onLine === false ? 1 : 4;
    bars.forEach((r, i) => r.style.opacity = i < on ? "1" : "0.25");
    const wifi = document.getElementById("sb-wifi");
    if (wifi) wifi.style.opacity = navigator.onLine === false ? "0.3" : "1";
  }

  function tickBattery() {
    if (navigator.getBattery) {
      navigator.getBattery().then(b => {
        const fill = document.getElementById("sb-battery-fill");
        const num = document.getElementById("sb-battery-num");
        const pct = Math.round(b.level * 100);
        if (fill) fill.style.setProperty("--bat", pct + "%");
        if (num) num.textContent = pct;
      }).catch(() => setBatteryFallback());
    } else { setBatteryFallback(); }
  }
  function setBatteryFallback() {
    const fill = document.getElementById("sb-battery-fill");
    const num = document.getElementById("sb-battery-num");
    if (fill) fill.style.setProperty("--bat", "84%");
    if (num) num.textContent = "84";
  }

  // ---------- 锁屏 / 桌面 ----------
  // 锁屏状态单一入口：同时切换 DOM 与 body[data-locked]，
  // 避免开屏动画直接增删 .hidden 时状态标记与画面不一致。
  function setLocked(locked) {
    document.body.dataset.locked = locked ? "1" : "0";
    const lock = document.getElementById("lock-screen");
    // 开屏期间锁屏被 splash 用行内 display 接管，解锁/回锁屏时先清掉行内样式，
    // 再交回 .hidden 机制，避免行内 flex 把 .hidden 顶掉导致锁屏关不掉。
    if (lock) {
      lock.classList.remove("boot-hidden");
      lock.style.removeProperty("display");
      lock.classList.toggle("hidden", !locked);
    }
    document.getElementById("home-screen").classList.toggle("hidden", locked);
    document.getElementById("dock").classList.toggle("hidden", locked);
  }
  function enterHome() {
    setLocked(false);
    renderDesktop();
  }
  function lockNow() {
    closeApp();
    // 锁屏时顺便退出桌面编辑模式，避免解锁后图标还在抖动
    if (editMode) exitEditMode();
    setLocked(true);
  }

  // ---------- 桌面渲染 ----------
  // 全部可用 App（不再限制出现在哪一屏，位置由 state.desktopLayout 决定）
  const ALL_APPS = [
    // 《家》：户型导航图 + 房间切换（页面由 homeApp.js 自包含渲染）
    // 图标与情侣空间区分：家用“房子+爱心”，情侣空间继续用纯房子
    { id: "app-home", name: "家", icon: "i-house-heart" },
    { id: "couple", name: "情侣空间", icon: "i-home" },
    { id: "guide", name: "嗷嗷向导", icon: "i-guide" },
    { id: "pet", name: "电子宠物", icon: "i-pet" },
    { id: "moments", name: "朋友圈", icon: "i-moments" },
    { id: "album", name: "相册", icon: "i-album" },
    // 生图：多生图 API 管理与出图（页面与面板由 imagegen.js 自包含渲染）
    { id: "imagegen", name: "生图", icon: "i-imagegen" },
    { id: "call", name: "通话", icon: "i-call" },
    { id: "heartnotes", name: "心纸条", icon: "i-heartnote" },
    { id: "notes", name: "备忘", icon: "i-note" },
    { id: "memory", name: "记忆", icon: "i-memory" },
    { id: "diary", name: "共享日记", icon: "i-diary" },
    { id: "express", name: "咪嗷物流", icon: "i-express" },
    { id: "health", name: "咪嗷健康", icon: "i-health" },
    { id: "vault", name: "咪嗷金库", icon: "i-vault" },
    // 专属卡包：极简磨砂静态 UI（第一步不接 API）
    { id: "card-case", name: "专属卡包", icon: "i-cardcase" },
    // 翻TA的包：纯 CSS 托特包 + 开包动画（第一步只写死 4 个假物品）
    { id: "ta-bag", name: "翻TA的包", icon: "i-cardcase" },
    { id: "catscratch", name: "猫爪盲刮", icon: "i-scratch" },
    // 咪嗷游戏厅：游戏集合大厅（塔罗占卜 / 卡牌 / 五子棋 / 默契问答）
    { id: "game-center", name: "游戏厅", icon: "i-gamecenter" },
    // 音乐：网易云登录 / 歌单 / 搜索 / 播放（页面由 music.js 自包含渲染）
    { id: "music", name: "音乐", icon: "i-music" },
    { id: "perfume", name: "雾隐调香室", icon: "i-cup" },
    // 查手机：图标颜色沿用桌面统一线条色（.app-icon .ai-box 的 color），不单独写死
    { id: "phone-check", name: "查手机", icon: "i-phonecheck" },
    { id: "persona", name: "人设卡", icon: "i-persona" },
    { id: "worldbook", name: "世界书", icon: "i-worldbook" },
    { id: "api", name: "接口", icon: "i-api" },
    { id: "backup", name: "备份", icon: "i-backup" },
    { id: "settings", name: "设置", icon: "i-settings" },
    { id: "lock", name: "锁屏", icon: "i-lock" }
  ];
  const APP_MAP = {};
  ALL_APPS.forEach(a => { APP_MAP[a.id] = a; });
  // 默认桌面布局：第 1 屏只留 6 个常用 App（《家》排首位），第 2 屏是设置类，其余 App 均匀分散到第 3 屏
  const DEFAULT_PAGE1 = ["app-home", "couple", "guide", "pet", "moments", "album"];
  const DEFAULT_PAGE2 = ["persona", "worldbook", "api", "backup", "settings", "lock"];
  // 第 3 屏：剩下的 App 均匀分成 3 行（每行最多 3 个，行与行数量尽量相等）
  const DEFAULT_PAGE3 = (function () {
    const rest = ALL_APPS.map(a => a.id).filter(function (id) {
      return DEFAULT_PAGE1.indexOf(id) < 0 && DEFAULT_PAGE2.indexOf(id) < 0 && id !== "imagegen";
    });
    const rows = Math.ceil(rest.length / 3);
    const per = Math.ceil(rest.length / rows);
    const out = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < per; c++) {
        const id = rest[r * per + c];
        if (id) out.push(id);
      }
    }
    return out;
  })();
  // 旧版两屏默认布局（仅用于旧存档识别，新默认见上面三屏）
  const LEGACY_PAGE1 = ["couple", "guide", "pet", "moments", "album", "call", "heartnotes", "notes", "memory", "diary", "express", "health", "catscratch"];
  const LEGACY_PAGE2 = ["persona", "worldbook", "api", "backup", "settings", "lock"];

  // 一次性迁移：旧存档（两屏默认 / 首屏图标过多）重置为三屏默认布局；
  // 只按 layoutVersion 执行一次，之后用户自己怎么移动都不再被覆盖。
  function migrateLayoutVersion() {
    if ((state.layoutVersion | 0) >= 2) return false;
    const lay = Array.isArray(state.desktopLayout) ? state.desktopLayout : [];
    const idsOf = function (arr) { return (Array.isArray(arr) ? arr : []).map(n => (isFolder(n) ? "f" : n)).join(","); };
    const isLegacyDefault = idsOf(lay[0]) === LEGACY_PAGE1.join(",") && idsOf(lay[1]) === LEGACY_PAGE2.join(",");
    // 首屏超过 6 个（含文件夹）说明还是旧的首屏堆满状态，一并回到新默认
    const tooCrowded = (Array.isArray(lay[0]) ? lay[0].length : 0) > 6;
    if (isLegacyDefault || tooCrowded) {
      state.desktopLayout = [DEFAULT_PAGE1.slice(), DEFAULT_PAGE2.slice(), DEFAULT_PAGE3.slice()];
      state.desktop.screens = 3;
      state.appTray = [];
    } else if ((state.desktop.screens | 0) < 3) {
      // 用户自己整理过布局：只补出第 3 屏，不动已有内容
      state.desktop.screens = 3;
    }
    state.layoutVersion = 2;
    save();
    return true;
  }

  function isFolder(node) { return node && typeof node === "object" && Array.isArray(node.items); }

  // 一次性迁移：仍停在旧默认第一屏（couple 打头）且用户没动过布局的存档，
  // 把《家》提到第一屏第一位；用户自己拖过的布局由 getLayout 负责补位，这里只升级版本号。
  function migrateHomeToFirstScreen() {
    if ((state.layoutVersion | 0) >= 3) return false;
    state.layoutVersion = 3;
    save();
    return true;
  }

  // 读取（必要时初始化）桌面布局：每屏一个数组，元素为 App id 或文件夹对象
  function getLayout() {
    let lay = state.desktopLayout;
    if (!Array.isArray(lay) || !lay.length) {
      lay = [DEFAULT_PAGE1.slice(), DEFAULT_PAGE2.slice(), DEFAULT_PAGE3.slice()];
      state.desktopLayout = lay;
      save();
    }
    // 已经存在但《家》不在第一屏的旧存档：只把它提到第一屏首位，不动其他 App 的相对方位
    else if (lay[0] && Array.isArray(lay[0]) && lay[0].indexOf("app-home") !== 0) {
      let at = -1;
      for (let i = 0; i < lay.length; i++) {
        if (!Array.isArray(lay[i])) continue;
        const p = lay[i].indexOf("app-home");
        if (p >= 0) { at = i; break; }
      }
      // 桌面上找不到时：在收纳盒里就尊重用户的选择，否则视为旧存档遗漏，补到首屏
      if (at < 0 && getTray().indexOf("app-home") >= 0) at = -2;
      if (at === -2) { /* 用户主动收起了《家》，不强行插队 */ }
      else {
        if (at >= 0) lay[at].splice(lay[at].indexOf("app-home"), 1);
        lay[0].unshift("app-home");
        state.desktopLayout = lay;
        save();
      }
    }
    return lay;
  }

  // 清理布局：删掉不存在的 App、空文件夹，保证每屏都存在；新上架的 App 自动补到末尾
  function normalizeLayout() {
    const lay = getLayout();
    const n = screenCount();
    const tray = getTray();
    while (lay.length < n) lay.push([]);
    const seen = {};
    for (let i = 0; i < lay.length; i++) {
      const arr = Array.isArray(lay[i]) ? lay[i] : [];
      const out = [];
      arr.forEach(node => {
        if (isFolder(node)) {
          const items = [];
          node.items.forEach(id => {
            // 收进收纳盒的 App 不再占桌面位，重复出现的也只留第一个
            if (APP_MAP[id] && !seen[id] && tray.indexOf(id) < 0) { seen[id] = 1; items.push(id); }
          });
          // 少于 2 个就不算文件夹，直接摊平
          if (items.length >= 2) out.push({ id: node.id || ("f_" + uid()), name: node.name || "文件夹", items });
          else items.forEach(id => { if (!seen[id]) { seen[id] = 1; out.push(id); } });
        } else if (typeof node === "string" && APP_MAP[node] && !seen[node] && tray.indexOf(node) < 0) {
          seen[node] = 1;
          out.push(node);
        }
      });
      lay[i] = out;
    }
    lay.length = n;
    // 新加入 ALL_APPS 的 App（旧存档里没有）自动补到最后一屏末尾，避免用户找不到入口
    ALL_APPS.forEach(function (a) {
      if (seen[a.id] || tray.indexOf(a.id) >= 0) return;
      seen[a.id] = 1;
      let target = null;
      for (let i = lay.length - 1; i >= 0; i--) {
        if (Array.isArray(lay[i]) && lay[i].length < 24) { target = lay[i]; break; }
      }
      if (!target) { lay.push([]); target = lay[lay.length - 1]; }
      target.push(a.id);
    });
    state.desktopLayout = lay;
    return lay;
  }

  // ---------- 收纳盒：把不用的 App 从桌面收起，需要时再放回 ----------
  // 收纳盒是布局的唯一真相之外的名单：在盒里的 App 不会出现在任何屏（包括文件夹）
  function getTray() {
    if (!Array.isArray(state.appTray)) state.appTray = [];
    // 只保留存在的、且不重复的 App
    const out = [];
    state.appTray.forEach(function (id) {
      if (APP_MAP[id] && out.indexOf(id) < 0) out.push(id);
    });
    state.appTray = out;
    return out;
  }

  // 收起：从所在屏（或文件夹）摘掉，放进收纳盒；文件夹被抽干时会自动摊平
  function packToTray(id) {
    if (!APP_MAP[id]) return false;
    if (getTray().indexOf(id) >= 0) return false;
    if (!findApp(id)) return false;
    detachApp(id);
    getTray().push(id);
    save();
    renderDesktop();
    return true;
  }

  // 放回：从收纳盒取出，放到某屏指定位置（默认当前屏末尾）
  function unpackFromTray(id, screen, index) {
    if (!APP_MAP[id]) return false;
    const tray = getTray();
    const k = tray.indexOf(id);
    if (k < 0) return false;
    tray.splice(k, 1);
    const lay = normalizeLayout();
    const scr = Math.max(0, Math.min(lay.length - 1, (typeof screen === "number" ? screen : visibleScreen()) | 0));
    const arr = lay[scr];
    const idx = Math.max(0, Math.min(arr.length, (typeof index === "number" ? index : arr.length) | 0));
    if (arr.indexOf(id) < 0) arr.splice(idx, 0, id);
    state.desktopLayout = lay;
    save();
    renderDesktop();
    return true;
  }

  // 收纳盒面板：点图标放回桌面，拖到盒外也能放回
  function openTraySheet() {
    const tray = getTray().slice();
    const mask = document.createElement("div");
    mask.className = "folder-mask";
    mask.innerHTML =
      '<div class="folder-panel">' +
      '<div class="folder-head"><b>收纳盒（' + tray.length + '）</b>' +
      '<button class="folder-close" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></button></div>' +
      (tray.length
        ? '<div class="folder-grid tray-grid">' + tray.map(function (id) {
            const cfg = APP_MAP[id];
            return '<button class="app-icon tray-item" data-app="' + id + '">' +
              '<span class="ai-box"><svg class="ico"><use href="#' + cfg.icon + '"/></svg></span>' +
              "<span>" + esc(cfg.name) + "</span></button>";
          }).join("") + '</div><p class="folder-tip">点一下图标就放回当前屏末尾；也可以直接把它拖到桌面上的图标位置</p>'
        : '<p class="page-tip">收纳盒是空的。长按桌面图标进入编辑模式（图标抖动），点图标右上角的 × 就能收进来。</p>') +
      '</div>';
    document.body.appendChild(mask);
    requestAnimationFrame(() => mask.classList.add("open"));
    const close = () => { mask.classList.remove("open"); setTimeout(() => mask.remove(), 220); };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    const closeBtn = mask.querySelector(".folder-close");
    if (closeBtn) closeBtn.onclick = close;

    // 放回桌面：点一下 = 当前屏末尾；拖到盒外某个图标上 = 插到那个位置（文件夹则收进去）
    mask.querySelectorAll(".tray-item").forEach(function (item) {
      const id = item.dataset.app;
      let moved = false;
      item.addEventListener("pointerdown", function () { moved = false; });
      item.addEventListener("pointermove", function (e) {
        if (Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0) > 3) moved = true;
      });
      item.addEventListener("pointerup", function (e) {
        const under = document.elementFromPoint(e.clientX, e.clientY);
        const drop = under ? under.closest(".app-icon:not(.tray-item)") : null;
        if (drop && drop.dataset.app) {
          // 拖到文件夹上：收进那个文件夹
          if (drop.dataset.folder) {
            const f = findFolder(drop.dataset.folder);
            if (f) { placeApp(id, f.screen, f.index, f.node); toast("已放进「" + f.node.name + "」"); }
          } else {
            const at = findApp(drop.dataset.app);
            if (at) { placeApp(id, at.screen, at.index, null); toast("已放回桌面"); }
          }
          close();
          return;
        }
        // 拖出面板但没碰到图标：也算放回，放到当前屏末尾
        if (moved) { unpackFromTray(id); close(); toast("已放回桌面"); }
      });
      item.addEventListener("click", function () {
        if (moved) { moved = false; return; }
        if (unpackFromTray(id)) { toast("已放回桌面"); close(); }
      });
    });
  }

  // ---------- 拖拽落位：数组交换法 ----------
  // 桌面顺序的唯一真相是 state.desktopLayout（每屏一个数组）。拖动结束只做两件事：
  // 1) 落在另一个图标上 → 交换两个数组下标（swapNodes）；
  // 2) 落在网格空白里 → 源节点摘出后插到目标下标（moveNodeTo）。
  // 图标位置完全由数组顺序 + 网格流式布局决定，不写坐标、不用绝对定位。
  //
  // 旧版“自由摆放”用绝对定位把图标钉在屏上（state.freeIcons 存 x/y 百分比），
  // 这里一次性收回：按旧坐标从上到下、从左到右插回对应屏的网格末尾。
  function migrateFreeIcons() {
    const raw = state.freeIcons;
    if (!raw || typeof raw !== "object") { state.freeIcons = {}; return false; }
    const ids = Object.keys(raw);
    if (!ids.length) return false;
    const n = screenCount();
    const list = [];
    ids.forEach(function (id) {
      const p = raw[id];
      if (!APP_MAP[id] || !p || typeof p.x !== "number" || typeof p.y !== "number") return;
      list.push({ id: id, x: p.x, y: p.y, page: Math.max(0, Math.min(n - 1, p.page | 0)) });
    });
    state.freeIcons = {};
    if (!list.length) return true;
    list.sort(function (a, b) { return a.page !== b.page ? a.page - b.page : (a.y !== b.y ? a.y - b.y : a.x - b.x); });
    const lay = normalizeLayout();
    list.forEach(function (it) {
      if (getTray().indexOf(it.id) >= 0) return;
      if (findApp(it.id)) return;
      const arr = Array.isArray(lay[it.page]) ? lay[it.page] : (lay[it.page] = []);
      arr.push(it.id);
    });
    state.desktopLayout = lay;
    return true;
  }

  // 当前屏网格的空位预览格：拖动时高亮“松手会插到哪个格子”。
  // 只改已有节点的 class 与格子序号，不新建绝对定位元素。
  function updateGridSlotPreview(x, y) {
    if (!drag) return;
    const page = (drag.btn && drag.btn.closest ? drag.btn.closest(".home-page") : null) ||
      document.querySelector("#home-pager .home-page:not(.hidden-page)");
    const grid = page ? page.querySelector(".app-grid") : null;
    if (!grid) { clearGridSlotPreview(); return; }
    grid.classList.remove("slot-tail");
    const idx = dropIndexFromPoint(grid, x, y);
    const key = (page.dataset.screen || "0") + ":" + idx;
    if (drag.slotKey === key) return;
    drag.slotKey = key;
    grid.querySelectorAll(".app-icon.slot-on").forEach(function (el) { el.classList.remove("slot-on"); });
    const cells = gridCells(grid);
    const at = Math.max(0, Math.min(cells.length, idx));
    if (at < cells.length) cells[at].classList.add("slot-on");
    else grid.classList.add("slot-tail");
  }

  function clearGridSlotPreview() {
    if (drag) drag.slotKey = "";
    document.querySelectorAll("#home-pager .app-icon.slot-on").forEach(function (el) { el.classList.remove("slot-on"); });
    document.querySelectorAll("#home-pager .app-grid.slot-tail").forEach(function (el) { el.classList.remove("slot-tail"); });
  }

  // 当前屏网格内的图标节点（排除正在拖的那个）
  function gridCells(grid) {
    const src = drag && drag.btn;
    return [].slice.call(grid.querySelectorAll(".app-icon")).filter(function (el) { return el !== src; });
  }

  // 手指坐标 → 该屏数组里的插入下标：按网格阅读顺序（先上后下、先左后右）
  // 找第一个还没越过的格子，就插在它前面；全部越过就插到末尾。
  function dropIndexFromPoint(grid, x, y) {
    const cells = gridCells(grid);
    for (let k = 0; k < cells.length; k++) {
      const r = cells[k].getBoundingClientRect();
      if (y < r.top + r.height / 2 || (y < r.bottom && x < r.left + r.width / 2)) return k;
    }
    return cells.length;
  }

  // 收纳盒按钮上的角标数量
  function renderTrayBadge() {
    const btn = document.getElementById("dot-app-tray");
    if (!btn) return;
    const n = getTray().length;
    btn.dataset.count = String(n);
    let b = btn.querySelector(".dot-count");
    if (!n) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement("i"); b.className = "dot-count"; btn.appendChild(b); }
    b.textContent = String(n);
  }

  // 找到某个 App 在布局中的位置
  function findApp(id) {
    const lay = getLayout();
    for (let i = 0; i < lay.length; i++) {
      const arr = lay[i] || [];
      for (let j = 0; j < arr.length; j++) {
        const node = arr[j];
        if (node === id) return { screen: i, index: j, folder: null };
        if (isFolder(node)) {
          const k = node.items.indexOf(id);
          if (k >= 0) return { screen: i, index: j, folder: node, folderIndex: k };
        }
      }
    }
    return null;
  }

  // 从布局中摘掉某个 App（返回是否找到）
  function detachApp(id) {
    const at = findApp(id);
    if (!at) return false;
    const arr = getLayout()[at.screen];
    if (at.folder) {
      at.folder.items.splice(at.folderIndex, 1);
      if (at.folder.items.length < 2) {
        const rest = at.folder.items.slice();
        arr.splice(at.index, 1);
        rest.forEach(function (rid, k) { arr.splice(at.index + k, 0, rid); });
      }
    } else {
      arr.splice(at.index, 1);
    }
    return true;
  }

  // 把 App 放到某屏某个位置（可放进文件夹）
  function placeApp(id, screen, index, folder) {
    if (!APP_MAP[id]) return;
    // 拖回桌面就等于“不再收起”：先从收纳盒除名，否则 normalizeLayout 会把它过滤掉
    const tray = getTray();
    const tk = tray.indexOf(id);
    if (tk >= 0) tray.splice(tk, 1);
    const lay = normalizeLayout();
    screen = Math.max(0, Math.min(lay.length - 1, screen | 0));
    detachApp(id);
    const arr = lay[screen];
    if (folder && isFolder(folder)) {
      if (folder.items.indexOf(id) < 0) folder.items.push(id);
    } else {
      index = Math.max(0, Math.min(arr.length, index | 0));
      arr.splice(index, 0, id);
    }
    state.desktopLayout = lay;
    save();
  }

  // 把两个节点合并成文件夹（收纳）
  function mergeIntoFolder(a, b, name) {
    const lay = normalizeLayout();
    const at = findApp(a);
    const bt = findApp(b);
    const items = [];
    [at, bt].forEach(function (t) {
      if (!t) return;
      if (t.folder) t.folder.items.forEach(function (x) { if (items.indexOf(x) < 0) items.push(x); });
    });
    [a, b].forEach(function (x) { if (items.indexOf(x) < 0) items.push(x); });
    [a, b].forEach(detachApp);
    const folder = { id: "f_" + uid(), name: name || "文件夹", items: items };
    const screen = Math.max(0, Math.min(lay.length - 1, (bt ? bt.screen : at ? at.screen : 0)));
    const arr = lay[screen];
    arr.splice(Math.max(0, Math.min(arr.length, bt ? bt.index : 0)), 0, folder);
    state.desktopLayout = lay;
    save();
    return folder;
  }

  // ---------- 桌面图标自定义（编辑模式右上角小画笔） ----------
  // 图片本体一律存 IndexedDB 的 app_icons 表（键名 app_icon_<App id>），
  // 内存只缓存一份 objectURL 用于回显；绝不把 Base64 写进 localStorage。
  const ICON_STORE = "app_icons", ICON_SIZE = 128;
  const _iconURL = Object.create(null);
  function iconKey(id) { return "app_icon_" + id; }

  // 独立开库：不改原有媒体库的版本号，避免老用户升级时事务版本倒退报错
  function openIconDB() {
    if (openIconDB._p) return openIconDB._p;
    openIconDB._p = new Promise((resolve, reject) => {
      const req = indexedDB.open("xiaoshouji_icons", 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(ICON_STORE)) req.result.createObjectStore(ICON_STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return openIconDB._p;
  }

  // 居中裁剪 + 压缩：Canvas 画到 128x128（短边铺满、长边居中裁掉），再转成 Blob
  async function cropIconBlob(blob, size) {
    const S = size || ICON_SIZE;
    let url = "";
    try {
      const img = await new Promise((res, rej) => {
        const im = new Image();
        url = URL.createObjectURL(blob);
        im.onload = () => res(im);
        im.onerror = () => rej(new Error("图片解码失败"));
        im.src = url;
      });
      const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
      if (!w0 || !h0) throw new Error("图片尺寸不可用");
      const side = Math.min(w0, h0);
      const sx = (w0 - side) / 2, sy = (h0 - side) / 2;
      const c = document.createElement("canvas");
      c.width = S; c.height = S;
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, sx, sy, side, side, 0, 0, S, S);
      }
      const out = await new Promise(res => c.toBlob(b => res(b), "image/png"));
      if (!out) throw new Error("图片压缩失败");
      return out;
    } finally {
      if (url) { try { URL.revokeObjectURL(url); } catch (e) {} }
    }
  }

  async function iconDBPut(key, blob) {
    const db = await openIconDB();
    return new Promise((res, rej) => {
      let tx;
      try { tx = db.transaction(ICON_STORE, "readwrite"); } catch (e) { rej(e); return; }
      try { tx.objectStore(ICON_STORE).put(blob, key); }
      catch (e) { rej(e); return; }
      tx.oncomplete = () => res(key);
      tx.onerror = () => rej(tx.error || new Error("图标写入失败"));
      tx.onabort = () => rej(tx.error || new Error("图标写入被中断（存储空间可能不足）"));
    });
  }
  async function iconDBGet(key) {
    const db = await openIconDB();
    return new Promise((res, rej) => {
      const r = db.transaction(ICON_STORE, "readonly").objectStore(ICON_STORE).get(key);
      r.onsuccess = () => res(r.result || null);
      r.onerror = () => rej(r.error);
    });
  }
  async function iconDBDel(key) {
    const db = await openIconDB();
    return new Promise(res => {
      const tx = db.transaction(ICON_STORE, "readwrite");
      tx.objectStore(ICON_STORE).delete(key);
      tx.oncomplete = () => res();
      tx.onerror = () => res();
      tx.onabort = () => res();
    });
  }

  // 换图标：先压成 128x128 的 Blob 存库，成功后才替换内存里的 objectURL
  async function setCustomIcon(id, blob) {
    const sq = await cropIconBlob(blob);
    await iconDBPut(iconKey(id), sq);
    const old = _iconURL[id];
    const next = URL.createObjectURL(sq);
    _iconURL[id] = next;
    if (old) { try { URL.revokeObjectURL(old); } catch (e) {} }
    return next;
  }
  // 恢复默认：删库里的 Blob + 释放 objectURL，下次渲染回到原来的 SVG
  async function clearCustomIcon(id) {
    await iconDBDel(iconKey(id));
    const old = _iconURL[id];
    delete _iconURL[id];
    if (old) { try { URL.revokeObjectURL(old); } catch (e) {} }
  }
  // 首屏前把已有自定义图标读进内存，渲染时同步取用，不会先闪一下默认图标
  async function loadCustomIcons() {
    const ids = Object.keys(APP_MAP);
    for (let i = 0; i < ids.length; i++) {
      try {
        const b = await iconDBGet(iconKey(ids[i]));
        if (b) _iconURL[ids[i]] = URL.createObjectURL(b);
      } catch (e) { /* 单个图标读不到就退回默认 SVG */ }
    }
  }

  // 编辑模式下图标右上角的小画笔：点它选图 / 恢复默认，不会打开 App
  function iconPenHTML(id) {
    return '<span class="icon-pen" role="button" aria-label="更换图标" data-icon-app="' + esc(id) + '"><svg class="ico"><use href="#i-pen"/></svg></span>';
  }

  // 极简菜单：已有自定义图时给“更换图片 / 恢复默认”，否则直接选图
  function openIconImageMenu(id, name) {
    const has = !!_iconURL[id];
    const mask = document.createElement("div");
    mask.className = "dw-menu-mask";
    mask.innerHTML = '<div class="dw-menu"><div class="dw-menu-title">' + esc(name || "图标") + "</div>" +
      '<button class="dw-menu-item" data-act="pick"><svg class="ico"><use href="#i-pen"/></svg>更换图片</button>' +
      (has ? '<button class="dw-menu-item" data-act="reset"><svg class="ico"><use href="#i-back"/></svg>恢复默认</button>' : "") +
      '<button class="dw-menu-item cancel" data-act="cancel">取消</button></div>';
    document.body.appendChild(mask);
    requestAnimationFrame(() => mask.classList.add("open"));
    const close = () => { mask.classList.remove("open"); setTimeout(() => mask.remove(), 200); };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll(".dw-menu-item").forEach(b => {
      b.onclick = () => {
        const act = b.dataset.act;
        close();
        if (act === "pick") pickCustomIcon(id);
        else if (act === "reset") resetCustomIcon(id);
      };
    });
  }

  // 触发隐藏的 file input；同一 App 连选两次同一张图也要能再次触发 change
  function pickCustomIcon(id) {
    const input = document.getElementById("icon-file-input");
    if (!input) { toast("缺少图片选择控件"); return; }
    input.value = "";
    input.dataset.app = id;
    input.click();
  }

  async function resetCustomIcon(id) {
    try { await clearCustomIcon(id); } catch (e) { toast("恢复默认失败"); return; }
    renderDesktop();
    toast("已恢复默认图标");
  }

  // file input 的 change：压缩入库 → 重画桌面
  function bindIconFileInput() {
    const input = document.getElementById("icon-file-input");
    if (!input || input._iconBound) return;
    input._iconBound = true;
    input.addEventListener("change", async function () {
      const id = input.dataset.app || "";
      const file = input.files && input.files[0];
      input.value = "";
      if (!id || !file) return;
      try {
        await setCustomIcon(id, file);
        renderDesktop();
        toast("图标已更新");
      } catch (e) {
        console.warn("自定义图标失败", e);
        toast("这张图处理失败，换一张试试");
      }
    });
  }

  function iconBtnHTML(a) {
    // 右上角叉号只在抖动（编辑）模式下显示：点叉号 = 收进收纳盒
    // 自定义过图标时用 objectURL 的图替换默认 SVG，没自定义则保持原样
    const custom = _iconURL[a.id];
    const box = custom ? '<span class="ai-box has-custom"><img class="ai-custom" src="' + custom + '" alt=""/></span>' : '<span class="ai-box"><svg class="ico"><use href="#' + a.icon + '"/></svg></span>';
    return '<button class="app-icon" data-app="' + a.id + '" data-name="' + esc(a.name) + '">' + box + trayBadgeHTML() + iconPenHTML(a.id) + '<span class="app-name">' + a.name + "</span></button>";
  }

  // 抖动模式下每个桌面图标右上角的删除叉号（文件夹不用，文件夹用“解散”）
  function trayBadgeHTML() {
    return '<span class="icon-x" role="button" aria-label="收进收纳盒"><svg class="ico"><use href="#i-close"/></svg></span>';
  }

  // 文件夹图标：里面小图标预览 + 名称
  function folderBtnHTML(f) {
    const mini = f.items.slice(0, 4).map(function (id) {
      const a = APP_MAP[id];
      return a ? '<svg class="ico"><use href="#' + a.icon + '"/></svg>' : "";
    }).join("");
    return '<button class="app-icon folder" data-folder="' + f.id + '" data-name="' + esc(f.name) + '"><span class="ai-box folder-box"><svg class="ico folder-ico"><use href="#i-folder"/></svg><span class="folder-mini">' + mini + "</span></span><span class=\"app-name\">" + esc(f.name) + "</span></button>";
  }

  // 打开“查手机”：优先走模块入口（内部会重置密码点、启动时钟并显示锁屏）；
  // 模块没加载时退回直接显示页面，保证桌面图标不会点了没反应
  function openPhoneCheck() {
    if (window.PhoneCheck && typeof window.PhoneCheck.open === "function") {
      try { window.PhoneCheck.open(); return; } catch (e) { console.warn("查手机启动失败", e); }
    }
    const page = document.getElementById("page-phone-check");
    if (!page) { toast("查手机页面缺失"); return; }
    page.style.display = "flex";
    page.removeAttribute("aria-hidden");
  }

  function bindGrid(grid) {
    if (!grid) return;
    grid.querySelectorAll(".app-icon").forEach(btn => {
      btn.onclick = function (e) {
        // 小画笔：只在抖动（编辑）模式下生效，点一下选自定义图标（不打开 App）
        const pen = e.target && e.target.closest ? e.target.closest(".icon-pen") : null;
        if (pen) {
          if (!editMode) return;
          const pid = pen.dataset.iconApp || btn.dataset.app;
          const nm = APP_MAP[pid] ? APP_MAP[pid].name : btn.dataset.name;
          openIconImageMenu(pid, nm);
          return;
        }
        // 叉号：只在抖动（编辑）模式下生效，点一下收进收纳盒
        const x = e.target && e.target.closest ? e.target.closest(".icon-x") : null;
        if (x) {
          if (!editMode) return;
          const rid = btn.dataset.app;
          if (rid && packToTray(rid)) toast("已收进收纳盒，可在收纳盒里放回桌面");
          return;
        }
        if (btn.dataset.dragged === "1") { btn.dataset.dragged = ""; return; }
        // 编辑模式下点图标不打开 App（iOS 同款），再长按一下或点“完成”退出
        if (editMode) return;
        if (btn.dataset.folder) { openFolder(btn.dataset.folder); return; }
        const id = btn.dataset.app;
        if (id === "lock") { lockNow(); return; }
        // 查手机：不走 App 层，直接打开自己的全屏锁屏页（z-index 压过桌面）
        if (id === "phone-check") { openPhoneCheck(); return; }
        openApp(id);
      };
    });
    bindDrag(grid);
  }

  // 旧存档迁移时可能改过屏数：先把 DOM 里的屏数对齐，再按当前屏重新打标记
  function syncScreensWithLayout() {
    const pager = document.getElementById("home-pager");
    if (!pager) return;
    const n = screenCount();
    const cur = visibleScreen();
    let pages = pager.querySelectorAll(".home-page");
    while (pages.length < n) {
      const page = document.createElement("div");
      page.className = "home-page hidden-page";
      const grid = document.createElement("div");
      grid.className = "app-grid";
      page.appendChild(grid);
      pager.appendChild(page);
      pages = pager.querySelectorAll(".home-page");
    }
    for (let k = pages.length - 1; k >= n; k--) {
      pages[k].parentNode.removeChild(pages[k]);
      pages = pager.querySelectorAll(".home-page");
    }
    const on = Math.min(cur, n - 1);
    pages.forEach((p, k) => p.classList.toggle("hidden-page", k !== on));
    syncInactivePage();
  }

  function renderDesktop() {
    // 时间组件
    renderClockWidget();

    // 旧存档的绝对定位图标一次性收回网格数组（只在 freeIcons 非空时干活）
    if (migrateFreeIcons()) syncScreensWithLayout();

    // 多屏图标网格（按桌面屏数动态生成，每屏内容自由安排）
    // 旧存档在这里一次性升级到三屏默认布局，之后完全交给用户自己摆放
    if (migrateLayoutVersion()) syncScreensWithLayout();
    // 《家》提到第一屏首位（只动《家》自己，不重排用户摆好的其他图标）
    if (migrateHomeToFirstScreen()) syncScreensWithLayout();
    renderScreens();
    // 桌面组件系统（可显隐/可缩放/任意一屏/可拖拽换位）：必须在建屏之后，容器要插进每一屏
    if (window.Widgets) { try { window.Widgets.render(); } catch (e) { console.warn("组件渲染失败", e); } }
    renderTrayBadge();
  }

  // ---------- 桌面拖拽 / 换位 / 收纳 / 跨屏移动 ----------
  // 交互顺序（和 iOS 一致）：长按图标 → 进入抖动（编辑）模式，整屏图标抖动并出现右上角 ×；
  // 只有进入编辑模式后才能按住图标拖动换位置，或点 × 收进收纳盒；
  // 点“完成”、点桌面空白处退出编辑模式。编辑模式内拖到另一个图标上→交换两个数组下标；
  // 在文件夹上停留满 FOLDER_DWELL_MS→才收进去；拖到顶部热区→换屏；
  // 拖到网格空白处→按插入下标重排该屏数组（位置完全由数组顺序决定，无绝对定位）
  const DRAG_MS = 380;
  const FOLDER_DWELL_MS = 700;
  let drag = null;
  // 抖动（编辑）模式：长按进入，此时图标右上角出现叉号可收进收纳盒，且只有此时才能拖动
  let editMode = false;
  // 编辑模式属于哪一屏（退出时只重建那一屏）
  let editScreen = -1;

  function bindDrag(grid) {
    if (!grid || grid._dragBound) return;
    grid._dragBound = true;
    if (typeof window.PointerEvent !== "undefined") {
      grid.addEventListener("pointerdown", onDragStart);
      // 拖动期间 move/up/cancel 改绑到 window（见 startGhost）：手指移出网格不丢帧，
      // 网格自身只留 pointerdown，避免重复派发
      grid.addEventListener("pointerup", onDragEnd);
      grid.addEventListener("pointercancel", onDragCancel);
    } else {
      grid.addEventListener("touchstart", e => onDragStart(e.touches[0], e.target), { passive: true });
      grid.addEventListener("touchmove", e => onDragMove(e.touches[0]), { passive: true });
      grid.addEventListener("touchend", e => onDragEnd(e.changedTouches[0]));
      grid.addEventListener("touchcancel", onDragCancel);
      grid.addEventListener("mousedown", onDragStart);
      grid.addEventListener("mouseup", onDragEnd);
    }
  }

  function onDragStart(e) {
    if (drag) return;
    // 点在叉号上：不进入拖拽，交给 click 收进收纳盒
    if (e.target && e.target.closest && e.target.closest(".icon-x")) return;
    // 点在小画笔上：不进入拖拽，交给 click 弹图标菜单
    if (e.target && e.target.closest && e.target.closest(".icon-pen")) return;
    const btn = e.target && e.target.closest ? e.target.closest(".app-icon") : null;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    drag = {
      btn, id: btn.dataset.folder ? "" : btn.dataset.app, folderId: btn.dataset.folder || "",
      name: btn.dataset.name || "", x: e.clientX, y: e.clientY,
      ox: e.clientX - r.left, oy: e.clientY - r.top, w: r.width, h: r.height,
      moved: false, long: false, fired: false, editOnly: false,
      ghost: null, hint: null, slotKey: "", slotPend: false, slotAt: null, target: null, screen: null,
      px: e.clientX, py: e.clientY, raf: 0, tabHi: undefined, hintText: "",
      dwell: null, dwellTimer: null, dwellRing: null, dwellDone: false
    };
    // 滑动保护：非编辑模式下手指在图标上滑动时，浏览器可能直接吞掉后续 pointermove
    // （图标被识别为可拖元素 / 手势被系统接管），导致 drag 一直挂着，
    // 从而卡住翻页和下一次 onDragStart。这里双重兜底：
    // 1) 计时器：长按窗口内没收到任何 move 就当作“手指已滑走”，直接释放 drag；
    // 2) 窗口 touchmove：只要检测到明显位移就立即释放，不等计时器到期。
    const start = drag;
    start.swipeGuard = setTimeout(function () {
      if (drag !== start || start.fired) return;
      if (start.timer) { clearTimeout(start.timer); start.timer = null; }
      window.removeEventListener("touchmove", onSwipeAbort, { capture: true });
      drag = null;
    }, DRAG_MS + 60);
    window.addEventListener("touchmove", onSwipeAbort, { passive: true, capture: true });
    // 还没进入编辑模式：长按只负责进入抖动模式，不直接开始拖动
    if (!editMode) { drag.timer = setTimeout(enterEditMode, DRAG_MS); return; }
    // 已在编辑模式：网格图标短按即开始拖动（保留极短防误触窗口）
    drag.timer = setTimeout(startGhost, 90);
  }

  // 手指在图标上滑动时释放 drag 状态：不阻止浏览器默认滚动，只撤销长按计时。
  // 用 capture + passive，保证翻页手势照常交给浏览器。
  function onSwipeAbort(e) {
    if (!drag || drag.fired) return;
    const t = e.touches && e.touches[0];
    if (!t) return;
    if (Math.abs(t.clientX - drag.x) <= 10 && Math.abs(t.clientY - drag.y) <= 10) return;
    releaseDragForSwipe();
  }

  function releaseDragForSwipe() {
    const d = drag;
    if (!d) return;
    if (d.timer) { clearTimeout(d.timer); d.timer = null; }
    if (d.swipeGuard) { clearTimeout(d.swipeGuard); d.swipeGuard = null; }
    if (d.raf) cancelAnimationFrame(d.raf);
    window.removeEventListener("touchmove", onSwipeAbort, { capture: true });
    drag = null;
  }

  // 长按进入抖动（编辑）模式：整屏抖动 + 右上角 ×，之后才能拖动或收纳
  function enterEditMode() {
    if (!drag) return;
    const d = drag;
    d.fired = true;
    d.long = true;
    d.editOnly = true;
    const page = d.btn && d.btn.closest ? d.btn.closest(".home-page") : null;
    if (!page) { drag = null; return; }
    setJiggle(page || document.querySelector("#home-pager .home-page:not(.hidden-page)"), true);
    markEditBadges(page);
    if (navigator.vibrate) { try { navigator.vibrate(14); } catch (e) { } }
    toast("编辑模式：点 × 收进收纳盒，按住图标可拖动；点“完成”退出");
  }

  function startGhost() {
    if (!drag) return;
    drag.fired = true;
    drag.long = true;
    const b = drag.btn;
    // 编辑模式下重建过网格，重新拿一次当前节点，避免拖到已失效的旧节点
    if (!b || !b.isConnected) {
      const page = document.querySelector("#home-pager .home-page.jiggle-on");
      const grid = page ? page.querySelector(".app-grid") : null;
      const key = drag.folderId ? '[data-folder="' + drag.folderId + '"]' : '[data-app="' + drag.id + '"]';
      const nb = grid ? grid.querySelector(".app-icon" + key) : null;
      if (!nb) { drag = null; return; }
      const nr = nb.getBoundingClientRect();
      drag.btn = nb;
      drag.ox = drag.x - nr.left;
      drag.oy = drag.y - nr.top;
      drag.w = nr.width;
      drag.h = nr.height;
    }
    // 编辑模式里重建过网格，清掉上一次长按留下的标记
    if (drag.timer) { clearTimeout(drag.timer); drag.timer = null; }
    const page = b.closest(".home-page");
    // 保险：从非编辑模式（如旧入口）直接拖动时，先补齐抖动类与右上角叉号
    if (!editMode) { setJiggle(page, true); markEditBadges(page); }
    const g = document.createElement("div");
    g.className = "drag-ghost";
    g.innerHTML = b.innerHTML;
    g.style.width = drag.w + "px";
    g.style.height = drag.h + "px";
    document.body.appendChild(g);
    drag.ghost = g;
    b.classList.add("dragging-src");
    const hint = document.createElement("div");
    hint.className = "drag-hint";
    document.body.appendChild(hint);
    drag.hint = hint;
    // 拖动期间把 move/up/cancel 绑到 window：手指滑出网格范围也不丢移动事件，
    // 松手即结束，不会因没收到 pointerup 卡在拖动状态
    window.addEventListener("pointermove", onDragMove);
    window.addEventListener("pointerup", onDragEnd);
    window.addEventListener("pointercancel", onDragCancel);
    moveGhost(drag.x, drag.y);
    if (navigator.vibrate) { try { navigator.vibrate(12); } catch (e) { } }
  }

  // 只重建当前屏（不重建整桌面），保留拖拽源节点与抖动类
  function markEditBadges(page) {
    if (!page) return;
    const i = parseInt(page.dataset.screen, 10);
    if (isNaN(i)) return;
    const grid = page.querySelector(".app-grid");
    if (!grid) return;
    const lay = normalizeLayout();
    grid.innerHTML = (lay[i] || []).map(function (node) {
      return isFolder(node) ? folderBtnHTML(node) : (APP_MAP[node] ? iconBtnHTML(APP_MAP[node]) : "");
    }).join("");
    grid.dataset.count = String(grid.querySelectorAll(".app-icon").length);
    bindGrid(grid);
    page.classList.add("jiggle-on");
    editScreen = i;
    // 抖动时错开相位，看起来更像 iOS 的编辑模式
    grid.querySelectorAll(".app-icon").forEach(function (el, k) {
      el.style.animationDelay = (k % 4) * 0.07 + "s";
    });
    const src = drag && drag.btn;
    if (src && src.dataset) {
      const key = src.dataset.folder ? '[data-folder="' + src.dataset.folder + '"]' : '[data-app="' + src.dataset.app + '"]';
      const nb = grid.querySelector(".app-icon" + key);
      if (nb) { nb.classList.add("dragging-src"); nb.style.animationDelay = "0s"; drag.btn = nb; }
    }
  }

  function moveGhost(x, y) {
    if (!drag || !drag.ghost) return;
    drag.ghost.style.transform = "translate(" + (x - drag.ox) + "px," + (y - drag.oy) + "px) rotate(-4deg) scale(1.06)";
  }

  // 提示条文本：只在内容真正变化时写 DOM，避免每帧触发重排
  function setHint(text) {
    if (!drag || !drag.hint) return;
    drag.hint.classList.add("on");
    if (drag.hintText !== text) { drag.hintText = text; drag.hint.textContent = text; }
  }

  // 换屏热区高亮：只在目标屏变化时改 class
  function setTabHighlight()
  {
    if (!drag) return;
    if (drag.tabHi === drag.screen) return;
    drag.tabHi = drag.screen;
    document.querySelectorAll(".screen-tab").forEach(function (t) {
      t.classList.toggle("drop-on", drag !== null && drag.screen !== null && t.dataset.screen === String(drag.screen));
    });
  }

  // pointermove 在部分安卓 WebView 上每秒可达 100+ 次；按帧节流，
  // 每帧只做一次命中检测/样式写入，拖动不再掉帧
  function onDragMove(e) {
    if (!drag) return;
    // 收到真实 move 说明手指确实在屏幕上移动，滑动保护可以退场
    if (drag.swipeGuard) { clearTimeout(drag.swipeGuard); drag.swipeGuard = null; }
    // 还没幽灵时也要先处理“手指先动→取消长按”的判定，不能直接等下一帧
    if (!drag.fired) { drag.px = e.clientX; drag.py = e.clientY; dragMoveFrame(drag.px, drag.py); return; }
    drag.px = e.clientX; drag.py = e.clientY;
    if (drag.raf) return;
    drag.raf = requestAnimationFrame(function () {
      if (!drag) return;
      drag.raf = 0;
      dragMoveFrame(drag.px, drag.py);
    });
  }

  function dragMoveFrame(x, y) {
    if (!drag) return;
    const far = Math.abs(x - drag.x) > 10 || Math.abs(y - drag.y) > 10;
    // 还没进入编辑模式：手指先动了就当普通滑动，不进入编辑也不拖动
    if (!editMode) { if (far) releaseDragForSwipe(); return; }
    // 编辑模式内的长按：手指先动了就取消长按计时，改成拖动
    if (drag.timer && far) { clearTimeout(drag.timer); drag.timer = null; }
    if (!drag.fired && far) {
      startGhost();
    }
    if (!drag.fired) return;
    drag.moved = true;
    moveGhost(x, y);
    // 顶部换屏热区：幽灵自身不吃事件，不会挡住命中
    const tabs = document.elementFromPoint(x, y - 26);
    const tab = tabs && tabs.closest ? tabs.closest(".screen-tab") : null;
    if (tab) drag.screen = parseInt(tab.dataset.screen, 10);
    else if (drag.screen !== null) drag.screen = null;
    // 目标图标（避开幽灵自身）
    const el = document.elementFromPoint(x, y);
    const cell = el && el.closest ? el.closest(".app-icon") : null;
    const target = (cell && cell !== drag.btn) ? cell : null;
    if (target !== drag.target) { drag.target = target; clearDwell(); }
    updateDwell(x, y);
    if (drag.hint) {
      if (drag.screen !== null) setHint("放到第 " + (drag.screen + 1) + " 屏");
      else if (drag.dwellDone && drag.target) setHint("松手收进“" + drag.target.dataset.name + "”");
      else if (drag.target && drag.target.dataset.folder) setHint("停留收进“" + drag.target.dataset.name + "”");
      else if (drag.target) setHint("与“" + drag.target.dataset.name + "”交换位置");
      else if (gridUnderPoint(x, y)) setHint("插到这里的空位");
      else setHint("放到这里");
    }
    // 插位预览：只在当前屏网格内、无交换目标时计算；隔帧执行降低拖动开销
    if (drag.screen === null && !drag.target && gridUnderPoint(x, y)) {
      drag.slotAt = { x: x, y: y };
      if (!drag.slotPend) {
        drag.slotPend = true;
        setTimeout(function () {
          if (!drag || !drag.slotPend) return;
          drag.slotPend = false;
          if (drag.slotAt) updateGridSlotPreview(drag.slotAt.x, drag.slotAt.y);
        }, 90);
      }
    } else if (drag.slotKey) { clearGridSlotPreview(); drag.slotPend = false; }
    // 换屏热区高亮
    setTabHighlight();
  }

  // 停留计时：只有悬停在文件夹上才计时，停满才允许收纳；普通图标一律交换位置
  function updateDwell(x, y) {
    if (!drag) return;
    const t = drag.target;
    const isFolder = !!(t && t.dataset.folder);
    if (!isFolder || drag.screen !== null) { clearDwell(); return; }
    if (!drag.dwell) {
      drag.dwell = { el: t, x: x, y: y, start: Date.now() };
      const ring = document.createElement("div");
      ring.className = "dwell-ring";
      ring.innerHTML = '<div class="dwell-bar"><i></i></div>';
      document.body.appendChild(ring);
      drag.dwellRing = ring;
      drag.dwellTimer = setTimeout(function () {
        if (!drag || !drag.dwell) return;
        drag.dwellDone = true;
        if (drag.dwellRing) drag.dwellRing.classList.add("done");
        if (drag.hint) drag.hint.textContent = "松手收进“" + (drag.target ? drag.target.dataset.name : "文件夹") + "”";
        if (navigator.vibrate) { try { navigator.vibrate(18); } catch (e) { } }
      }, FOLDER_DWELL_MS);
    }
    // 停留期间手指移动过大则重新开始计时
    if (Math.abs(x - drag.dwell.x) > 14 || Math.abs(y - drag.dwell.y) > 14) {
      drag.dwell.x = x; drag.dwell.y = y; drag.dwell.start = Date.now();
      if (drag.dwellTimer) { clearTimeout(drag.dwellTimer); drag.dwellTimer = null; }
      drag.dwellDone = false;
      if (drag.dwellRing) drag.dwellRing.classList.remove("done");
      drag.dwellTimer = setTimeout(function () {
        if (!drag || !drag.dwell) return;
        drag.dwellDone = true;
        if (drag.dwellRing) drag.dwellRing.classList.add("done");
        if (navigator.vibrate) { try { navigator.vibrate(18); } catch (e) { } }
      }, FOLDER_DWELL_MS);
    }
    if (drag.dwellRing) {
      drag.dwellRing.style.transform = "translate(" + (x - 24) + "px," + (y - 24) + "px)";
      const p = Math.max(0, Math.min(1, (Date.now() - drag.dwell.start) / FOLDER_DWELL_MS));
      drag.dwellRing.style.setProperty("--p", String(Math.round(p * 360)));
      const bar = drag.dwellRing.querySelector("i");
      if (bar) bar.style.width = Math.round(p * 100) + "%";
    }
  }

  // 落点是否落在当前屏的图标网格上：落在网格空白里就按插入下标重排该屏数组；
  // 悬停在另一个图标上时走交换/收纳，顶部热区走换屏，都在 applyDrop 里优先处理
  function gridUnderPoint(x, y) {
    return !!gridOfPoint(x, y);
  }

  // 手指坐标→当前屏的 .app-grid（幽灵不吃事件，不会挡住命中）
  function gridOfPoint(x, y) {
    const el = document.elementFromPoint(x, y);
    if (el && el.closest && el.closest(".app-grid")) return el.closest(".app-grid");
    const page = document.querySelector("#home-pager .home-page:not(.hidden-page)");
    const grid = page ? page.querySelector(".app-grid") : null;
    if (!grid) return null;
    const r = grid.getBoundingClientRect();
    return (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) ? grid : null;
  }

  function clearDwell() {
    if (!drag) return;
    clearDwellFor(drag);
  }

  function clearDwellFor(d) {
    if (!d) return;
    if (d.dwellTimer) { clearTimeout(d.dwellTimer); d.dwellTimer = null; }
    if (d.dwellRing) { d.dwellRing.remove(); d.dwellRing = null; }
    d.dwell = null;
    d.dwellDone = false;
  }

  // 抖动（编辑）模式开关：整屏图标抖动，并显示右上角叉号。
  // 编辑模式是全局状态，抖动类也整屏统一加，避免翻页/重建后部分屏不抖。
  function setJiggle(page, on) {
    if (on) {
      editMode = true;
      document.querySelectorAll("#home-pager .home-page").forEach(function (p) {
        p.classList.add("jiggle-on");
      });
    } else {
      editMode = false;
      editScreen = -1;
      document.querySelectorAll("#home-pager .home-page").forEach(function (p) { p.classList.remove("jiggle-on"); });
    }
    syncEditBar();
  }

  // 编辑模式提示条（含“完成”按钮）的显示与绑定
  function syncEditBar() {
    const bar = document.getElementById("edit-bar");
    if (!bar) return;
    bar.hidden = !editMode;
    const done = document.getElementById("edit-done");
    if (done && !done._bound) {
      done._bound = true;
      done.onclick = e => { e.stopPropagation(); exitEditMode(); };
    }
  }

  // 退出抖动模式：去掉抖动类与叉号（重建当前屏）
  function exitEditMode() {
    const page = document.querySelector("#home-pager .home-page.jiggle-on");
    setJiggle(null, false);
    // 自由图标的抖动类随整屏 jiggle-on 开关，退出编辑时自动停止
    if (!page) return;
    const i = parseInt(page.dataset.screen, 10);
    const grid = page.querySelector(".app-grid");
    if (isNaN(i) || !grid) return;
    const lay = normalizeLayout();
    grid.innerHTML = (lay[i] || []).map(function (node) {
      return isFolder(node) ? folderBtnHTML(node) : (APP_MAP[node] ? iconBtnHTML(APP_MAP[node]) : "");
    }).join("");
    grid.dataset.count = String(grid.querySelectorAll(".app-icon").length);
    bindGrid(grid);
  }

  function unbindWindowDrag() {
    window.removeEventListener("pointermove", onDragMove);
    window.removeEventListener("pointerup", onDragEnd);
    window.removeEventListener("pointercancel", onDragCancel);
    window.removeEventListener("touchmove", onSwipeAbort, { capture: true });
  }

  function onDragEnd() {
    if (!drag) return;
    unbindWindowDrag();
    if (drag.timer) { clearTimeout(drag.timer); drag.timer = null; }
    if (drag.swipeGuard) { clearTimeout(drag.swipeGuard); drag.swipeGuard = null; }
    const d = drag; drag = null;
    if (d.raf) cancelAnimationFrame(d.raf);
    clearDwellFor(d);
    if (d.ghost) d.ghost.remove();
    if (d.hint) d.hint.remove();
    clearGridSlotPreview();
    if (d.btn) d.btn.classList.remove("dragging-src");
    document.querySelectorAll(".screen-tab").forEach(t => t.classList.remove("drop-on"));
    if (!d.fired) return;
    if (d.btn) { d.btn.dataset.dragged = "1"; setTimeout(() => { if (d.btn) d.btn.dataset.dragged = ""; }, 60); }
    // 编辑模式里长按图标没拖动：等价于点“完成”，退出编辑模式
    if (d.editOnly) return;
    // 拖动结束：先落位（applyDrop 会重建桌面），保留编辑模式方便连续收纳
    if (d.moved) applyDrop(d);
  }

  function onDragCancel() {
    if (!drag) return;
    unbindWindowDrag();
    if (drag.timer) clearTimeout(drag.timer);
    if (drag.swipeGuard) clearTimeout(drag.swipeGuard);
    if (drag.raf) cancelAnimationFrame(drag.raf);
    clearDwell();
    if (drag.ghost) drag.ghost.remove();
    if (drag.hint) drag.hint.remove();
    clearGridSlotPreview();
    if (drag.btn) drag.btn.classList.remove("dragging-src");
    document.querySelectorAll(".screen-tab").forEach(t => t.classList.remove("drop-on"));
    drag = null;
  }

  function applyDrop(d) {
    // 1) 顶部热区换屏：直接插到目标屏开头
    if (d.screen !== null && !isNaN(d.screen)) {
      if (d.folderId) {
        const f = findFolder(d.folderId);
        if (f) { detachFolder(f); getLayout()[d.screen].splice(0, 0, f.node); save(); }
      } else {
        placeApp(d.id, d.screen, 0, null);
      }
      save(); renderDesktop(); showPage(d.screen);
      toast("已移到第 " + (d.screen + 1) + " 屏");
      return;
    }
    const t = d.target;
    // 2) 拖到另一个图标上：停留够了才收进文件夹，否则只交换两个数组下标
    if (t) {
      if (t.dataset.folder) {
        const f = findFolder(t.dataset.folder);
        if (f && d.dwellDone) {
          if (d.id) {
            detachApp(d.id);
            if (f.node.items.indexOf(d.id) < 0) f.node.items.push(d.id);
            save(); renderDesktop();
            toast("已收进“" + f.node.name + "”");
            return;
          }
          if (d.folderId) {
            const src = findFolder(d.folderId);
            if (src) {
              src.node.items.forEach(function (x) { if (f.node.items.indexOf(x) < 0) f.node.items.push(x); });
              detachFolder(src);
              save(); renderDesktop();
              toast("已合并到“" + f.node.name + "”");
              return;
            }
          }
        }
        // 没停留够：只交换桌面上的位置
        if (swapNodes(d, t)) { renderDesktop(); return; }
      } else if (d.id && t.dataset.app !== d.id) {
        if (d.dwellDone) {
          mergeIntoFolder(d.id, t.dataset.app, "文件夹");
          save(); renderDesktop();
          toast("已收纳，点文件夹可以展开");
          return;
        }
        if (swapNodes(d, t)) { renderDesktop(); toast("已交换位置"); return; }
      } else if (d.folderId && t.dataset.app) {
        if (swapNodes(d, t)) { renderDesktop(); toast("已交换位置"); return; }
      }
    }
    // 2.5) 落在当前屏网格的空白里：按插入下标重排该屏数组（同屏插排 / 跨屏插入）。
    //      下标由 dropIndexFromPoint 按网格阅读顺序算出，位置完全由数组顺序决定。
    if (gridUnderPoint(d.x, d.y)) {
      const grid = gridOfPoint(d.x, d.y);
      const host = grid.closest(".home-page");
      const screen = host ? parseInt(host.dataset.screen, 10) : visibleScreen();
      if (!isNaN(screen)) {
        // 网格里的下标要换算成布局数组里的下标（网格与数组同序，但排除了源节点）
        const index = dropIndexFromPoint(grid, d.x, d.y);
        if (moveNodeTo(d, screen, index)) { renderDesktop(); return; }
      }
      return;
    }
    // 3) 落在网格外（如顶部图片区、底部指示点/Dock）：同屏插排到末尾附近
    const cell = d.btn && d.btn.closest ? d.btn.closest(".home-page") : null;
    if (!cell) return;
    const screen = parseInt(cell.dataset.screen, 10);
    if (isNaN(screen)) return;
    const grid = cell.querySelector(".app-grid");
    const cells = grid ? gridCells(grid) : [];
    let index = cells.length;
    for (let k = 0; k < cells.length; k++) {
      const r = cells[k].getBoundingClientRect();
      if (d.y < r.top + r.height / 2 || (d.y < r.bottom && d.x < r.left + r.width / 2)) { index = k; break; }
    }
    if (moveNodeTo(d, screen, index)) { renderDesktop(); return; }
  }

  // 把拖拽节点（App 或文件夹）摘出后插到目标屏的指定下标；同屏时自动修正自身被摘掉的下标偏移
  function moveNodeTo(d, screen, index) {
    const lay = normalizeLayout();
    screen = Math.max(0, Math.min(lay.length - 1, screen | 0));
    const arr = lay[screen];
    if (d.folderId) {
      const f = findFolder(d.folderId);
      if (!f) return false;
      const from = f.screen;
      const fromIndex = f.index;
      detachFolder(f);
      if (from === screen && fromIndex < index) index -= 1;
      arr.splice(Math.max(0, Math.min(arr.length, index)), 0, f.node);
      state.desktopLayout = lay;
      save();
      return true;
    }
    if (!d.id) return false;
    const at = findApp(d.id);
    if (!at) return false;
    const from = at.screen;
    const fromIndex = at.index;
    detachApp(d.id);
    if (from === screen && fromIndex < index) index -= 1;
    const dst = lay[screen];
    index = Math.max(0, Math.min(dst.length, index));
    if (dst.indexOf(d.id) < 0) dst.splice(index, 0, d.id);
    state.desktopLayout = lay;
    save();
    return true;
  }

  // 交换两个桌面节点的位置（App ↔ App / App ↔ 文件夹 / 文件夹 ↔ 任意）
  function swapNodes(d, target) {
    const lay = normalizeLayout();
    const src = d.folderId ? findFolder(d.folderId) : findApp(d.id);
    if (!src) return false;
    const dst = target.dataset.folder ? findFolder(target.dataset.folder) : findApp(target.dataset.app);
    if (!dst) return false;
    if (src.screen === dst.screen && src.index === dst.index) return false;
    const a = lay[src.screen], b = lay[dst.screen];
    const nodeA = a[src.index], nodeB = b[dst.index];
    if (nodeA === undefined || nodeB === undefined) return false;
    a[src.index] = nodeB;
    b[dst.index] = nodeA;
    state.desktopLayout = lay;
    save();
    return true;
  }

  function findFolder(fid) {
    const lay = getLayout();
    for (let i = 0; i < lay.length; i++) {
      const arr = lay[i] || [];
      for (let j = 0; j < arr.length; j++) if (isFolder(arr[j]) && arr[j].id === fid) return { screen: i, index: j, node: arr[j] };
    }
    return null;
  }

  function detachFolder(f) {
    if (!f) return;
    getLayout()[f.screen].splice(f.index, 1);
  }

  // 文件夹展开面板
  let folderMask = null;
  function openFolder(fid) {
    const f = findFolder(fid);
    if (!f) return;
    closeFolder();
    const items = f.node.items.map(id => APP_MAP[id]).filter(Boolean);
    folderMask = document.createElement("div");
    folderMask.className = "folder-mask";
    folderMask.innerHTML =
      '<div class="folder-panel"><div class="folder-head"><b>' + esc(f.node.name) + "</b>" +
      '<button class="folder-edit" type="button" aria-label="重命名"><svg class="ico"><use href="#i-edit"/></svg></button>' +
      '<button class="folder-close" type="button" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></button></div>' +
      '<div class="folder-grid">' + items.map(iconBtnHTML).join("") + "</div>" +
      '<p class="folder-tip">' + (items.length ? "长按图标可以移出文件夹" : "这个文件夹还是空的：把桌面图标拖到文件夹上，或长按图标选收纳到文件夹") + "</p></div>";
    document.body.appendChild(folderMask);
    folderMask.addEventListener("click", e => { if (e.target === folderMask) closeFolder(); });
    folderMask.querySelector(".folder-close").onclick = closeFolder;
    folderMask.querySelector(".folder-edit").onclick = () => {
      openSheet("文件夹名称", '<div class="field"><label>名字</label><input name="n" value="' + esc(f.node.name) + '" maxlength="8"></div>',
        get => { const v = (get("n") || "").trim(); if (!v) return false; f.node.name = v; save(); closeFolder(); renderDesktop(); });
    };
    folderMask.querySelectorAll(".app-icon").forEach(btn => {
      btn.onclick = () => { const id = btn.dataset.app; if (id === "lock") { closeFolder(); lockNow(); return; } closeFolder(); openApp(id); };
      btn.addEventListener("contextmenu", e => { e.preventDefault(); openIconMenu(btn.dataset.app, btn.dataset.name, false); });
      bindLongPress(btn, () => openIconMenu(btn.dataset.app, btn.dataset.name, false));
    });
  }

  function closeFolder() { if (folderMask) { folderMask.remove(); folderMask = null; } }

  // 长按（无指针拖拽时的兼容入口）
  function bindLongPress(el, fn) {
    if (!el || el._lpBound) return;
    el._lpBound = true;
    let t = null;
    const down = () => { t = setTimeout(fn, DRAG_MS); };
    const up = () => { if (t) { clearTimeout(t); t = null; } };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointerleave", up);
    el.addEventListener("pointercancel", up);
  }

  // 图标管理菜单：改名 / 收纳 / 移出 / 换屏 / 收起
  function openIconMenu(id, name, isFolderNode) {
    const mask = document.createElement("div");
    mask.className = "dw-menu-mask";
    const at = isFolderNode ? null : findApp(id);
    const rows = [];
    rows.push('<button class="dw-menu-item" data-act="rename"><svg class="ico"><use href="#i-edit"/></svg>重命名</button>');
    if (!isFolderNode) rows.push('<button class="dw-menu-item" data-act="pack"><svg class="ico"><use href="#i-folder"/></svg>收纳到文件夹…</button>');
    if (!isFolderNode && at && at.folder) rows.push('<button class="dw-menu-item" data-act="unfolder"><svg class="ico"><use href="#i-upload"/></svg>移出文件夹</button>');
    if (isFolderNode) rows.push('<button class="dw-menu-item" data-act="empty"><svg class="ico"><use href="#i-trash"/></svg>解散文件夹</button>');
    rows.push('<button class="dw-menu-item" data-act="screen"><svg class="ico"><use href="#i-screen-add"/></svg>移到其他屏…</button>');
    // 抖动（编辑）模式：图标右上角出现叉号，点一下收进收纳盒
    if (!isFolderNode) rows.push('<button class="dw-menu-item" data-act="tray"><svg class="ico"><use href="#i-tray"/></svg>收进收纳盒</button>');
    rows.push('<button class="dw-menu-item cancel" data-act="cancel">取消</button>');
    mask.innerHTML = '<div class="dw-menu"><div class="dw-menu-title">' + esc(name || "图标") + '</div>' + rows.join("") + "</div>";
    document.body.appendChild(mask);
    requestAnimationFrame(() => mask.classList.add("open"));
    const close = () => { mask.classList.remove("open"); setTimeout(() => mask.remove(), 200); };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll(".dw-menu-item").forEach(b => {
      b.onclick = () => {
        const act = b.dataset.act;
        if (act === "cancel") { close(); return; }
        close();
        if (act === "rename") {
          openSheet("重命名", '<div class="field"><label>名字</label><input name="n" value="' + esc(name || "") + '" maxlength="8"></div>',
            get => {
              const v = (get("n") || "").trim(); if (!v) return false;
              if (isFolderNode) { const f = findFolder(id); if (f) f.node.name = v; }
              else { const c = APP_MAP[id]; if (c) c.name = v; }
              save(); renderDesktop();
            });
        } else if (act === "pack") openPackSheet(id);
        else if (act === "unfolder") { placeApp(id, at.screen, at.index + 1, null); renderDesktop(); toast("已移出文件夹"); }
        else if (act === "empty") {
          const f = findFolder(id);
          if (f) {
            const lay = getLayout(), arr = lay[f.screen];
            f.node.items.forEach(function (x, k) { arr.splice(f.index + 1 + k, 0, x); });
            arr.splice(f.index, 1);
            save(); renderDesktop(); toast("已解散文件夹");
          }
        }
        else if (act === "screen") openMoveSheet(id, isFolderNode);
        else if (act === "tray") {
          if (packToTray(id)) toast("已收进收纳盒，需要时从盒里放回桌面");
        }
      };
    });
  }

  // 收纳到已有文件夹 / 新建文件夹
  function openPackSheet(id) {
    const lay = getLayout();
    const folders = [];
    lay.forEach(function (arr, i) {
      (arr || []).forEach(function (node) { if (isFolder(node)) folders.push({ node: node, screen: i }); });
    });
    const list = folders.map(function (f, k) {
      return '<button class="dw-menu-item" data-k="' + k + '"><svg class="ico"><use href="#i-folder"/></svg>' + esc(f.node.name) + "（第 " + (f.screen + 1) + " 屏，" + f.node.items.length + " 个）</button>";
    }).join("");
    const mask = document.createElement("div");
    mask.className = "dw-menu-mask";
    mask.innerHTML = '<div class="dw-menu"><div class="dw-menu-title">收纳到哪里</div>' +
      (list || '<p class="mgr-tip">还没有文件夹，先新建一个吧</p>') +
      '<button class="dw-menu-item" data-k="new"><svg class="ico"><use href="#i-plus"/></svg>新建文件夹</button>' +
      '<button class="dw-menu-item cancel" data-k="cancel">取消</button></div>';
    document.body.appendChild(mask);
    requestAnimationFrame(() => mask.classList.add("open"));
    const close = () => { mask.classList.remove("open"); setTimeout(() => mask.remove(), 200); };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll(".dw-menu-item").forEach(b => {
      b.onclick = () => {
        const k = b.dataset.k;
        close();
        if (k === "cancel") return;
        if (k === "new") {
          openSheet("新建文件夹", '<div class="field"><label>名字</label><input name="n" value="文件夹" maxlength="8"></div>',
            get => {
              const v = (get("n") || "").trim() || "文件夹";
              const at = findApp(id);
              const screen = at ? at.screen : 0;
              const index = at ? at.index : 0;
              detachApp(id);
              const arr = getLayout()[screen];
              arr.splice(Math.max(0, Math.min(arr.length, index)), 0, { id: "f_" + uid(), name: v, items: [id] });
              save(); renderDesktop(); toast("已收纳");
            });
          return;
        }
        const f = folders[parseInt(k, 10)];
        if (!f) return;
        detachApp(id);
        if (f.node.items.indexOf(id) < 0) f.node.items.push(id);
        save(); renderDesktop(); toast("已收进“" + f.node.name + "”");
      };
    });
  }

  // 移到其他屏
  function openMoveSheet(id, isFolderNode) {
    const n = screenCount();
    const cur = isFolderNode ? null : findApp(id);
    let btns = "";
    for (let i = 0; i < n; i++) {
      if (cur && cur.screen === i) continue;
      btns += '<button class="dw-menu-item" data-s="' + i + '"><svg class="ico"><use href="#i-moments"/></svg>第 ' + (i + 1) + " 屏</button>";
    }
    if (!btns) { toast("只有 1 屏，点桌面下方“＋”圆点可以加屏"); return; }
    const mask = document.createElement("div");
    mask.className = "dw-menu-mask";
    mask.innerHTML = '<div class="dw-menu"><div class="dw-menu-title">移到哪一屏</div>' + btns + '<button class="dw-menu-item cancel" data-s="cancel">取消</button></div>';
    document.body.appendChild(mask);
    requestAnimationFrame(() => mask.classList.add("open"));
    const close = () => { mask.classList.remove("open"); setTimeout(() => mask.remove(), 200); };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll(".dw-menu-item").forEach(b => {
      b.onclick = () => {
        const s = b.dataset.s;
        close();
        if (s === "cancel") return;
        const screen = parseInt(s, 10);
        const lay = getLayout();
        if (isFolderNode) {
          const f = findFolder(id);
          if (f) { detachFolder(f); lay[screen].splice(0, 0, f.node); save(); renderDesktop(); showPage(screen); }
        } else {
          placeApp(id, screen, 0, null);
          renderDesktop(); showPage(screen);
        }
        toast("已移到第 " + (screen + 1) + " 屏");
      };
    });
  }

  // ---------- 桌面屏数（可在 Dock 上加屏） ----------
  const MAX_SCREEN_PAGES = 6;
  function screenCount() {
    const n = parseInt(state.desktop && state.desktop.screens, 10);
    return Math.max(1, Math.min(MAX_SCREEN_PAGES, isNaN(n) ? 2 : n));
  }

  // 每一屏：第 1 屏保留时钟 + 组件区，其余屏只有 App 网格；App 位置完全由布局决定
  function renderScreens() {
    const pager = document.getElementById("home-pager");
    if (!pager) return;
    const n = screenCount();
    const lay = normalizeLayout();
    let pages = pager.querySelectorAll(".home-page");
    while (pages.length < n) {
      const page = document.createElement("div");
      page.className = "home-page hidden-page";
      const grid = document.createElement("div");
      grid.className = "app-grid";
      page.appendChild(grid);
      pager.appendChild(page);
      pages = pager.querySelectorAll(".home-page");
    }
    // 超出数量的屏直接移除（减屏）
    for (let k = pages.length - 1; k >= n; k--) {
      pages[k].parentNode.removeChild(pages[k]);
      pages = pager.querySelectorAll(".home-page");
    }
    lay.length = pages.length;

    pages.forEach((page, i) => {
      page.dataset.screen = String(i);
      let grid = page.querySelector(".app-grid");
      if (!grid) {
        grid = document.createElement("div");
        grid.className = "app-grid";
        page.appendChild(grid);
      }
      grid.innerHTML = (lay[i] || []).map(function (node) {
        return isFolder(node) ? folderBtnHTML(node) : (APP_MAP[node] ? iconBtnHTML(APP_MAP[node]) : "");
      }).join("");
      // 把当前布局写到 DOM 上，方便调试与自动化检查
      grid.dataset.layout = JSON.stringify((lay[i] || []).map(function (node) {
        return isFolder(node) ? { f: node.id, n: node.name, i: node.items } : node;
      }));
      grid.dataset.screen = String(i);
      // 固定 id 方便定位某一屏的网格（app-grid-0 / app-grid-1 ...）
      grid.id = "app-grid-" + i;
      // 非当前屏的图标不可交互，避免隐藏屏的图标被误点
      page.classList.toggle("inactive-page", i !== visibleScreen(pages));
      // 列数与图标数写到 data-*，方便样式调试与自动化断言
      grid.dataset.cols = "3";
      grid.dataset.count = String(grid.querySelectorAll(".app-icon").length);
      bindGrid(grid);
      // 编辑（抖动）模式下整屏抖动，并显示右上角叉号
      page.classList.toggle("jiggle-on", editMode && i === visibleScreen(pages));
      if (editMode && i === visibleScreen(pages)) editScreen = i;
      if (!editMode) grid.querySelectorAll(".app-icon").forEach(el => { el.style.animationDelay = ""; });
      // 顶部换屏热区（不显示文字）：拖图标到屏顶部即可换屏
      let tab = page.querySelector(".screen-tab");
      if (!tab) {
        tab = document.createElement("div");
        tab.className = "screen-tab";
        page.insertBefore(tab, page.firstChild);
      }
      tab.dataset.screen = String(i);
      tab.textContent = "";
      const oldTip = page.querySelector(".page-tip");
      if (oldTip) oldTip.remove();
      if (!(lay[i] || []).length) {
        const tip = document.createElement("p");
        tip.className = "page-tip";
        tip.textContent = "这一屏还是空的：到其他屏长按图标拖动过来，或用“＋”圆点继续加屏；收起来的 App 可在收纳盒里放回桌面";
        page.appendChild(tip);
      }
    });
    renderDots(n);
  }

  // 当前可见屏序号（以 DOM 上的 hidden-page 为准，避免额外状态不同步）
  function visibleScreen(pages) {
    const list = pages || document.querySelectorAll("#home-pager .home-page");
    for (let k = 0; k < list.length; k++) if (!list[k].classList.contains("hidden-page")) return k;
    return 0;
  }

  // 同步“非当前屏图标不可交互”标记：每次翻页都必须调用。
  // 之前只有 renderScreens 在渲染时打标记，翻页后不刷新，导致切到的那一屏图标仍带
  // inactive-page（CSS 里 pointer-events:none），长按不浮起、也拖不动。
  function syncInactivePage() {
    const cur = visibleScreen();
    document.querySelectorAll("#home-pager .home-page").forEach(function (p, k) {
      p.classList.toggle("inactive-page", k !== cur);
    });
  }

  function renderDots(n) {
    const box = document.getElementById("page-dots");
    if (!box) return;
    const cur = box.querySelectorAll(".dot").length;
    if (cur !== n) {
      box.innerHTML = "";
      for (let i = 0; i < n; i++) {
        const d = document.createElement("i");
        d.className = "dot";
        box.appendChild(d);
      }
    }
    // 保留当前页：减屏后如果越界则回到前一屏
    const dots = box.querySelectorAll(".dot");
    let on = 0;
    dots.forEach((d, k) => { if (d.classList.contains("on")) on = k; });
    on = Math.min(on, n - 1);
    dots.forEach((d, k) => d.classList.toggle("on", k === on));
    const pager = document.getElementById("home-pager");
    if (pager) {
      const pages = pager.querySelectorAll(".home-page");
      pages.forEach((p, k) => p.classList.toggle("hidden-page", k !== on));
    }
    syncInactivePage();
  }

  // 加屏 / 减屏（翻页圆点后的加号圆点：短按加屏，长按减屏）
  let scrPress = null;
  function bindScreenButton(btn) {
    if (!btn || btn._scrBound) return;
    btn._scrBound = true;
    const down = () => {
      let fired = false;
      scrPress = setTimeout(() => { fired = true; removeScreen(); }, 600);
      btn._fired = () => fired;
    };
    const up = () => {
      if (!scrPress) return;
      clearTimeout(scrPress); scrPress = null;
      btn._scrHandled = true;
      if (!btn._fired || !btn._fired()) addScreen();
      btn._fired = null;
      // click 总在 pointerup 之后派发，下一个宏任务再清标记，避免短按被重复加屏
      setTimeout(() => { btn._scrHandled = false; }, 0);
    };
    if (typeof window.PointerEvent !== "undefined") {
      btn.addEventListener("pointerdown", down);
      btn.addEventListener("pointerup", up);
      btn.addEventListener("pointercancel", () => { clearTimeout(scrPress); scrPress = null; btn._fired = null; });
      btn.addEventListener("pointerleave", () => { clearTimeout(scrPress); scrPress = null; btn._fired = null; });
    } else {
      btn.addEventListener("mousedown", down);
      btn.addEventListener("mouseup", up);
      btn.addEventListener("mouseleave", () => { clearTimeout(scrPress); scrPress = null; btn._fired = null; });
    }
    // 兼容自动化环境：无指针事件时点击直接加屏
    if (!("onmousedown" in window) && typeof window.PointerEvent === "undefined") btn.onclick = addScreen;
    // 自动化环境可能只派发 click 不派发 pointerup：没有进行中的按下时点击等价于短按加屏
    btn.addEventListener("click", () => {
      if (btn._scrHandled) { btn._scrHandled = false; return; }
      if (!scrPress && !(btn._fired && btn._fired())) addScreen();
    });
    btn.setAttribute("title", "短按加一屏，长按减一屏");
  }

  // 桌面下方的收纳快捷键：在当前屏新建一个空文件夹，之后把 App 拖进去
  function addFolderShortcut() {
    const lay = normalizeLayout();
    const screen = visibleScreen();
    const arr = lay[screen] || (lay[screen] = []);
    arr.push({ id: "f_" + uid(), name: "文件夹", items: [] });
    state.desktopLayout = lay;
    save();
    renderDesktop();
    toast("已新建文件夹，把图标拖到上面就能收纳");
    const box = document.querySelector("#app-grid-" + screen);
    if (box && box.lastElementChild) box.lastElementChild.scrollIntoView({ block: "nearest" });
  }
  // 加屏：新增一屏并切过去；到上限时提示减屏
  function addScreen() {
    const n = screenCount();
    if (n >= MAX_SCREEN_PAGES) { toast("最多 " + MAX_SCREEN_PAGES + " 屏，长按指示点可以减屏"); return; }
    state.desktop.screens = n + 1;
    save();
    renderDesktop();
    showPage(n);
    toast("已加到第 " + (n + 1) + " 屏");
  }

  // 减屏：移除最后一屏（至少保留 1 屏）；该屏图标会被归到前一屏，不会丢
  function removeScreen() {
    const n = screenCount();
    if (n <= 1) { toast("至少保留 1 屏"); return; }
    const lay = normalizeLayout();
    const extra = lay[n - 1] || [];
    if (extra.length && lay[n - 2]) lay[n - 2] = lay[n - 2].concat(extra);
    lay.length = n - 1;
    state.desktopLayout = lay;
    state.desktop.screens = n - 1;
    save();
    renderDesktop();
    showPage(Math.max(0, n - 2));
    toast("已减到第 " + (n - 1) + " 屏");
  }

  // 时间组件
  function renderClockWidget() {
    const el = document.getElementById("widget-clock");
    if (!el) return;
    const d = new Date();
    const w = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][d.getDay()];
    el.innerHTML =
      '<div class="ck-time">' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + "</div>" +
      '<div class="ck-date">' + (d.getMonth() + 1) + "月" + d.getDate() + "日 " + w + "</div>";
  }

  // ---------- App 页面层 ----------
  const appLayer = document.getElementById("app-layer");
  const statusBarEl = document.querySelector(".status-bar");

  // ---------- 全局导航：唯一返回入口 ----------
  // 内部路由栈 routeStack 只存 { app, sub } 这种轻量描述，绝不塞页面 DOM/大对象，
  // 也绝不写 localStorage（存档结构不变）。history 只作为系统返回键的兜底通道，
  // 真正的“回哪去”一律由 routeStack 决定，避免依赖浏览器历史里猜不到的状态。
  const routeStack = [];
  // 本层自己 pushState 的层数；goBack 消费一层就减一，保证不会把浏览器历史退穿。
  let navDepth = 0;
  // 正在由 popstate 驱动导航，避免 goBack 与 popstate 互相触发形成循环。
  let navPop = false;
  // 当前 App 注册的子页返回钩子（聊天页、设置子页这类“先回上一层”的页面用）。
  let subBackHook = null;

  function setSubBack(fn) { subBackHook = typeof fn === "function" ? fn : null; }

  function pushHistory(entry) {
    try {
      if (window.history && history.pushState) {
        // 必须传对象，不能传 null：popstate 里要能认出这条记录。
        history.pushState({ miaoNav: 1, app: (entry && entry.app) || "", at: Date.now() }, "");
        navDepth++;
      }
    } catch (e) { /* file:// 等受限环境下静默降级，内部栈仍然可用 */ }
  }

  // 进入任何 App / 二级页 / 设置子页 / 聊天页都走这一个函数，只 push 一条记录。
  function navigateTo(entry) {
    routeStack.push(entry || { app: "", sub: "" });
    pushHistory(entry);
  }

  // 全局唯一返回入口：弹层 → 子页钩子 → 内部路由栈 → 桌面 → history.back 兜底。
  // 子页钩子必须排在弹层前面：聊天页的“＋”面板 / 表情面板也是弹层，
  // 但“先关面板还是先退页”只有本页自己知道，不能由全局代劳。
  function goBack() {
    // 1) 子页钩子：聊天页先关面板/回会话列表、设置先回上层，由本页决定怎么退。
    // 返回 false 代未处理，继续往下走路由栈；抛错时直接丢掉钩子，不卡死返回链。
    if (subBackHook) {
      let handled = false;
      try { handled = subBackHook() !== false; } catch (e) { subBackHook = null; handled = false; }
      if (handled) return true;
    }
    // 2) 弹层优先：确认框 / 底部表单盖在页面上时，返回先关最上层弹层，不顺手退出整个 App。
    // 只认 openSheet / confirmDialog 造的标准 .sheet-mask；各 App 自己的 *-sheet-mask
    // 由本页子页钩子或自身逻辑处理，避免误伤别人的弹层。
    const masks = document.body.querySelectorAll(":scope > .sheet-mask");
    if (masks.length) {
      const top = masks[masks.length - 1];
      if (top._onSheetClose) { try { top._onSheetClose(); } catch (e) { } }
      top.remove();
      return true;
    }
    // 3) 内部路由栈：还有上一页 App 就退回上一页。
    // 先取目标再弹栈，目标页不存在时不能丢栈，否则返回会“吃掉”一层而回不去。
    if (routeStack.length > 1) {
      const prev = routeStack[routeStack.length - 2];
      const prevView = prev && prev.app && window.AppViews ? window.AppViews[prev.app] : null;
      if (!prevView) {
        // 上一页已不存在（App 被卸载）：直接收摊回桌面，不造成白屏。
        routeStack.length = 0;
        closeApp();
        return true;
      }
      const cur = routeStack.pop();
      if (navDepth > 0) {
        navDepth--;
        navPop = true;
        try { history.back(); } catch (e) { }
        setTimeout(() => { navPop = false; }, 400);
      }
      openAppDirect(cur && cur.app ? cur.app : "", prev.app);
      return true;
    }
    // 4) 栈已空：回桌面。先记下是否还盖着 App 层，再清栈，
    // 避免 closeApp 清完栈后落到桌面那一步而假装“没处理”。
    const onAppPage = !appLayer.classList.contains("hidden");
    if (routeStack.length === 1 || onAppPage) {
      routeStack.length = 0;
      closeApp();
      if (navDepth > 0) {
        navDepth = 0;
        navPop = true;
        try { history.back(); } catch (e) { }
        setTimeout(() => { navPop = false; }, 400);
      }
      return true;
    }
    // 5) 已在桌面：交给浏览器/系统历史，仍不行就什么都不做（不卡死）。
    try { if (window.history && history.length > 1) history.back(); } catch (e) { }
    return false;
  }

  // 返回时同步做本页 teardown（只清定时器 / ObjectURL / 局部监听），
  // 然后恢复上一页；绝不移除全局返回监听，也不清空整个路由栈。
  function openAppDirect(fromId, toId) {
    // 只清本页资源，不把状态栏丢回 body；App 层继续接管同一个状态栏节点。
    runPageTeardown(fromId, { keepStatusBar: true });
    if (!toId) { closeApp(); return; }
    const view = window.AppViews && window.AppViews[toId];
    if (!view) { closeApp(); return; }
    // 先标记 App 层可见，再走 teardown：否则 teardown 里的状态栏归还会把
    // 状态栏丢到 body，造成“返回后白屏 / 没顶栏”。
    appLayer.classList.remove("hidden");
    appLayer.innerHTML = "";
    ensureCustomCssTags();
    if (statusBarEl) appLayer.appendChild(statusBarEl);
    const header = document.createElement("header");
    header.className = "app-header";
    // 返回按钮不再单独绑 onclick，统一由 document 上的全局委托处理（见 bindGlobalBack）。
    header.innerHTML = '<button class="app-back"><svg class="ico"><use href="#i-back"/></svg></button><h2>' + esc(view.title || "") + "</h2>";
    const body = document.createElement("div");
    body.className = "app-body";
    appLayer.appendChild(header);
    appLayer.appendChild(body);
    subBackHook = null;
    try { view.render(body, { closeApp, renderDesktop, island, goBack, setSubBack }); }
    catch (e) { body.innerHTML = '<div class="empty">页面出错了：' + esc(e.message) + "</div>"; }
    const dockBtns = document.querySelectorAll(".dock-btn[data-app]");
    dockBtns.forEach(b => b.classList.toggle("active", b.dataset.app === toId));
    island(view.title || "", true);
  }

  // 全局返回按钮：document 上只绑一次委托 + 微任务派发，
  // 既不会被页面自己的 capture 监听吃掉，也不会被子页面重复绑定覆盖。
  function bindGlobalBack() {
    if (document.body.dataset.backBound === "1") return;
    document.body.dataset.backBound = "1";
    // 用 pointerdown 而不是 click：聊天消息区等页面会在 capture 阶段用
    // document click 监听做“点外面就关面板”，会把返回按钮的 click 提前吃掉。
    // pointerdown 比 click 早一个阶段，返回链不再依赖事件能冒泡到 document。
    //
    // 但 pointerdown 只作为“按下标记”：真正派发返回仍然交给 click。
    // 桌面图标、翻页圆点这类控件用 pointerdown/pointerup 自己实现“短按/长按”，
    // 它们在 pointerup 里会 stopPropagation + preventDefault，pointerdown 阶段的全局
    // 委托因此收不到任何事件；同时 click 被 preventDefault 后不再派发，
    // 于是出现“返回键点了没反应”。这里两条通道都接住：
    // 干净点击走 click 派发，被页面吃掉的事件由 pointerdown 标记后补发。
    let backPending = false;
    function markBack(btn) {
      // 子页面自己绑了返回处理（如聊天页先回会话列表）时，尊重它的 onclick，不重复退一层。
      if (typeof btn.onclick === "function") return;
      // 同一次按下只计一次，避免重复 pointerdown 叠加补发。
      if (backPending) return;
      backPending = true;
      // 微任务里先等本页 onclick 跑完；click 若被页面吞掉，再由定时器补发一次。
      Promise.resolve().then(() => { if (backPending) fireBack(); });
      setTimeout(() => { if (backPending) fireBack(); }, 260);
    }
    function fireBack() {
      if (!backPending) return;
      backPending = false;
      goBack();
    }
    document.addEventListener("pointerdown", function (e) {
      const t = e.target;
      if (!t || !t.closest) return;
      const btn = t.closest(".app-back, [data-back]");
      if (!btn) return;
      markBack(btn);
    });
    // click 阶段兜底：正常点击在 pointerup 之后到达这里，backPending 已被微任务清掉，
    // 不会双触发；只有 pointerdown 被 stopPropagation 的页面才会走到这一支。
    document.addEventListener("click", function (e) {
      const t = e.target;
      if (!t || !t.closest) return;
      const btn = t.closest(".app-back, [data-back]");
      if (!btn) return;
      if (typeof btn.onclick === "function") { backPending = false; return; }
      // 正常点击：微任务已经派发过（backPending 已清）则不再重复；
      // 只有 pointerdown 被页面 stopPropagation 的情境才在这里补发。
      if (backPending) { backPending = false; goBack(); }
    });
    // 系统/浏览器返回键：popstate 只绑一次，且只由它驱动一次导航。
    window.addEventListener("popstate", function () {
      if (navPop) { navPop = false; return; }
      if (navDepth > 0) navDepth = 0;
      goBack();
    });
  }

  function openApp(id) {
    const view = window.AppViews && window.AppViews[id];
    if (!view) { toast("功能开发中"); return; }
    appLayer.classList.remove("hidden");
    appLayer.innerHTML = "";
    // 自定义 CSS 的 style 在文档 head 里，App 层接管 head 后重新追到末尾，保证覆盖顺序
    ensureCustomCssTags();
    // 把全局状态栏（含灵动岛）搬进软件层，软件内同样显示
    if (statusBarEl) appLayer.appendChild(statusBarEl);
    const header = document.createElement("header");
    header.className = "app-header";
    header.innerHTML = '<button class="app-back"><svg class="ico"><use href="#i-back"/></svg></button><h2>' + esc(view.title || "") + "</h2>";
    // 返回按钮交给全局委托，这里不再单独绑 onclick，避免被 chat.js 等页面覆盖后失效。
    const body = document.createElement("div");
    body.className = "app-body";
    appLayer.appendChild(header);
    appLayer.appendChild(body);
    // 新一次进入 App：清掉上一个页面留下的子页返回钩子，再 push 一条路由记录。
    // 同一个 App 重复打开不叠加路由层，否则返回要按 N 次才能回桌面。
    if (routeStack.length && routeStack[routeStack.length - 1].app === id) routeStack.pop();
    subBackHook = null;
    navigateTo({ app: id, sub: "" });
    try { view.render(body, { closeApp, renderDesktop, island, goBack, setSubBack }); }
    catch (e) { body.innerHTML = '<div class="empty">页面出错了：' + esc(e.message) + "</div>"; }
    // Dock 高亮
    const dockBtns = document.querySelectorAll(".dock-btn[data-app]");
    dockBtns.forEach(b => b.classList.toggle("active", b.dataset.app === id));
    // 灵动岛：显示当前软件名并放大
    island(view.title || "", true);
  }

  // 本页 teardown：只清本页的定时器 / ObjectURL / 局部监听与覆盖层。
  // 全局返回委托与路由栈不在这里动，返回链永远保留。
  function runPageTeardown(fromId, opts) {
    opts = opts || {};
    subBackHook = null;
    // 猫爪盲刮：退出页面时清理定时器与事件句柄，防止泄漏
    if (window.CatScratch) { try { window.CatScratch.teardown(); } catch (e) { } }
    // 咪嗷物流：清理弹层、飞行动画与定时器
    if (window.Express) { try { window.Express.teardown(); } catch (e) { } }
    // 咪嗷健康：清理弹层、长按定时器与探针
    if (window.Health) { try { window.Health.teardown(); } catch (e) { } }
    // 咪嗷金库：清理记账弹层、目标弹层、撒花与定时器
    if (window.Vault) { try { window.Vault.teardown(); } catch (e) { } }
    // 情侣空间：释放页面引用
    if (window.CoupleSpace) { try { window.CoupleSpace.teardown(); } catch (e) { } }
    // 秘密基地（机密档案室）：移除覆盖层、清理长按与打字机定时器
    if (window.SecretBase) { try { window.SecretBase.teardown(); } catch (e) { } }
    // 雾隐调香室：清理防抖与飞入定时器、移除配方弹层
    if (window.Perfume) { try { window.Perfume.teardown(); } catch (e) { } }
    // 咪嗷游戏厅：释放页面引用、作废未回来的塔罗请求
    if (window.GameCenter) { try { window.GameCenter.teardown(); } catch (e) { } }
    // 音乐：停掉轮询与事件监听（播放本身不中断，回到桌面还能继续听）
    if (window.Music) { try { window.Music.teardown(); } catch (e) { } }
    // 《家》：把自包根节点收回保管，避免随 App 层 innerHTML 清空而丢失
    if (window.HomeAppTeardown) { try { window.HomeAppTeardown.hold(); } catch (e) { } }
    // 回到桌面才把状态栏归还 body 顶层；App 之间回退时留在 App 层里继续用。
    if (!opts.keepStatusBar && statusBarEl) document.body.appendChild(statusBarEl);
  }

  function closeApp() {
    runPageTeardown("");
    // 回到桌面即路由栈清空：只清栈，不动全局监听与 navDepth 之外的东西。
    routeStack.length = 0;
    appLayer.classList.add("hidden");
    appLayer.innerHTML = "";
    // 退出 App 时把待写的 state（亲密度、聊天分段、参考图元数据）立即落盘，
    // 不等 120ms 防抖；只写 localStorage，绝不清除任何已有数据。
    saveNow();
    // 状态栏已在 runPageTeardown 里归还 body 顶层，继续盖在桌面上方。
    document.querySelectorAll(".dock-btn[data-app]").forEach(b => b.classList.remove("active"));
    // 灵动岛：恢复常态
    island("", false);
  }

  // ---------- 底部弹层表单 ----------
  function openSheet(title, fieldsHTML, onSave, opts) {
    opts = opts || {};
    const mask = document.createElement("div");
    mask.className = "sheet-mask" + (opts.wide ? " wide" : "");
    // 关闭时触发一次 onClose（只一次），避免临时 style 留在页面里影响后续主题
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      mask.remove();
      if (mask._onSheetClose) { try { mask._onSheetClose(); } catch (e) {} }
    };
    mask.innerHTML =
      '<div class="sheet"><h3>' + esc(title) + "</h3>" +
      '<div class="sheet-fields">' + fieldsHTML + "</div>" +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button><button class="btn" data-act="save">' + (opts.saveText || "保存") + "</button></div></div>";
    document.body.appendChild(mask);
    mask.querySelector('[data-act="cancel"]').onclick = close;
    // 保存按钮：onSave 返回 false 时不关闭（比如 CSS 太长），避免用户写的东西直接丢了
    mask.querySelector('[data-act="save"]').onclick = () => {
      const get = name => { const el = mask.querySelector('[name="' + name + '"]'); return el ? el.value : ""; };
      const ok = onSave ? onSave(get, close) : true;
      if (ok !== false) close();
    };
    // 无论走哪条关闭路径（取消 / 保存 / 点遮罩）都通知一声，供调用方清理临时预览等副作用
    if (opts && typeof opts.onClose === "function") mask._onSheetClose = opts.onClose;
    return mask;
  }

  // ---------- 确认框 ----------
  function confirmDialog(msg, onYes) {
    const mask = document.createElement("div");
    mask.className = "sheet-mask";
    mask.innerHTML = '<div class="sheet"><h3>请确认</h3><p style="margin:0 0 16px;color:var(--text-soft)">' + esc(msg) +
      '</p><div class="sheet-actions"><button class="btn ghost" data-act="no">取消</button><button class="btn danger" data-act="yes">确定</button></div></div>';
    document.body.appendChild(mask);
    mask.querySelector('[data-act="no"]').onclick = () => mask.remove();
    mask.querySelector('[data-act="yes"]').onclick = () => { mask.remove(); onYes && onYes(); };
  }

  // ---------- 翻页（addScreen/removeScreen 与外部共用同一个实现） ----------
  function showPage(i) {
    const pager = document.getElementById("home-pager"); if (!pager) return;
    const pages = pager.querySelectorAll(".home-page");
    const dots = document.querySelectorAll("#page-dots .dot");
    const c = Math.max(0, Math.min(pages.length - 1, i | 0));
    pages.forEach((p, k) => p.classList.toggle("hidden-page", k !== c));
    dots.forEach((d, k) => d.classList.toggle("on", k === c));
    syncInactivePage();
  }

  // ---------- 全局导出 ----------
  window.App = {
    get state() { return state; },
    save, saveNow, uid, esc, fmtTime, greeting, dateLine, toast, island,
    // 全局主题：读取 / 切换 / 主题清单
    THEMES, themeName, applyTheme, setTheme,
    normalizeVariant, setVariant,
    applyCustomCss, ensureCustomCssTags, probeBubbleCss, setCustomCss, customCssOf, customCssStatus, previewBubbleCss,
    applyWallpaper, setWallpaper, restoreWallpaper, pickAccentFromImage, setWallShade,
    currentTheme() { return normalizeTheme(state.desktop.theme); },
    avatarHTML, userAvatarHTML, userAvatarURL() { return _userAvatarURL; },
    avatarShape, setAvatarShape,
    loadUserAvatar, setUserAvatarFromDataURL, clearUserAvatar,
    openApp, closeApp, goBack, navigateTo, setSubBack, renderDesktop, openSheet, confirmDialog,
    // 供模块（如《家》）把自己的图标注册进桌面清单
    setAllApps(list) {
      if (!Array.isArray(list)) return;
      ALL_APPS.length = 0;
      list.forEach(function (a) { if (a && a.id && a.name && a.icon) ALL_APPS.push(a); });
      Object.keys(APP_MAP).forEach(function (k) { delete APP_MAP[k]; });
      ALL_APPS.forEach(a => { APP_MAP[a.id] = a; });
    },
    mediaPut, mediaGet, mediaDel, blobToDataURL, dataURLToBlob, loadAvatar, setAvatarFromDataURL,
    // 桌面图标自定义（Blob 存 IndexedDB 的 app_icons 表）
    setCustomIcon, clearCustomIcon, cropIconBlob, loadCustomIcons,
    customIconOf(id) { return _iconURL[id] || ""; },
    // 桌面贴图/吧唧图片：大图存 IndexedDB，state 里只留 imgKey，不再占用 localStorage 容量
    async mediaPutDataURL(key, dataURL) { return mediaPut(key, dataURLToBlob(dataURL)); },
    migrateStateMedia,
    // 联系人（人设）与表情包辅助
    contactName(c) { return (c && (c.remark || c.name)) || "TA"; },
    contact(id) { return (state.contacts || []).find(c => c && c.id === id) || null; },
    // 亲密度与成长阶段：按角色 id 独立存档，只存数字，大对象一律走 IndexedDB
    intimacy: {
      perLevel: INTIMITY_PER_LEVEL,
      maxLevel: INTIMITY_MAX_LEVEL,
      dailyCap: INTIMITY_DAILY_CAP,
      milestones: INTIMITY_MILESTONES,
      stageOf: intimacyStage,
      get: getIntimity,
      add: addIntimacy,
      takePending: takePendingLevels,
      mergeLegacy: mergeCoupleIntimacy
    },
    showPage,
    addScreen, removeScreen, screenCount,
    // 桌面布局（图标自由排序 / 收纳）
    allApps() { return ALL_APPS.slice(); },
    layout() { return normalizeLayout(); },
    placeApp, findApp, openIconMenu, openFolder, closeFolder,
    // 拖拽落位（数组交换法）：交换两个图标 / 插到指定下标
    swapApps(idA, idB) {
      const a = findApp(idA), b = findApp(idB);
      if (!a || !b) return false;
      const lay = normalizeLayout();
      const nodeA = lay[a.screen][a.index], nodeB = lay[b.screen][b.index];
      lay[a.screen][a.index] = nodeB;
      lay[b.screen][b.index] = nodeA;
      state.desktopLayout = lay;
      save(); renderDesktop();
      return true;
    },
    moveApp(id, screen, index) {
      if (!APP_MAP[id]) return false;
      const lay = normalizeLayout();
      screen = Math.max(0, Math.min(lay.length - 1, screen | 0));
      detachApp(id);
      const arr = lay[screen];
      const at = Math.max(0, Math.min(arr.length, index | 0));
      if (arr.indexOf(id) < 0) arr.splice(at, 0, id);
      state.desktopLayout = lay;
      save(); renderDesktop();
      return true;
    },
    // 收纳盒：收起 / 放回 / 面板 / 列表
    packToTray, unpackFromTray, openTraySheet,
    tray() { return getTray().slice(); },
    // 直接设置某屏内容（元素为 App id 或 {name, items:[...]}），用于一键恢复默认布局
    setScreen(screen, nodes) {
      const lay = normalizeLayout();
      screen = Math.max(0, Math.min(lay.length - 1, screen | 0));
      const list = Array.isArray(nodes) ? nodes : [];
      // 先记位再摘除，避免边遍历边改布局
      const targets = [];
      list.forEach(function (node) {
        if (isFolder(node)) (node.items || []).forEach(function (id) { if (targets.indexOf(id) < 0) targets.push(id); });
        else if (targets.indexOf(node) < 0) targets.push(node);
      });
      targets.forEach(detachApp);
      const clean = [];
      list.forEach(function (node) {
        if (isFolder(node)) {
          const items = [];
          (node.items || []).forEach(function (id) { if (APP_MAP[id] && items.indexOf(id) < 0) items.push(id); });
          if (items.length) clean.push({ id: "f_" + uid(), name: node.name || "文件夹", items: items });
        } else if (APP_MAP[node]) clean.push(node);
      });
      lay[screen] = clean;
      state.desktopLayout = lay;
      save();
      renderDesktop();
      return lay;
    },
    resetLayout() {
      state.desktopLayout = [DEFAULT_PAGE1.slice(), DEFAULT_PAGE2.slice(), DEFAULT_PAGE3.slice()];
      state.desktop.screens = 3;
      state.layoutVersion = 2;
      save(); renderDesktop(); showPage(0);
    },
    resetState() { state = structuredClone(DEFAULT_STATE); save(); if (window.Pet) window.Pet.reset(); },
    replaceState(obj) { state = mergeDefaults(structuredClone(DEFAULT_STATE), obj || {}); save(); }
  };

  // ---------- 自动化测试钩子（仅用于自动化验证，不参与产品交互） ----------
  // 用法：window.__ui.setScreen(屏序号, [appKey 或 {name,items:[...]}])
  //       window.__ui.addScreen() / window.__ui.showPage(n) / window.__ui.layout()
  window.__ui = {
    setScreen(scr, nodes) { return window.App.setScreen(scr, nodes); },
    addScreen() { window.App.addScreen(); return screenCount(); },
    showPage(i) { showPage(i); return i; },
    // 把某屏的图标移到目标屏（产品菜单的等价调用，用于自动化验证）
    moveToScreen(appId, screen) {
      const at = findApp(appId);
      if (!at) return false;
      placeApp(appId, screen, 0);
      return true;
    },
    // 把某屏若干图标收进新文件夹
    makeFolder(appIds, name) {
      const at = findApp(Array.isArray(appIds) ? appIds[0] : appIds);
      if (!at) return false;
      const items = (Array.isArray(appIds) ? appIds : [appIds]).filter(function (id) { return !!APP_MAP[id]; });
      const lay = normalizeLayout();
      const folder = { id: "f_" + uid(), name: name || "新文件夹", items: items };
      lay[at.screen].splice(at.index, 1, folder);
      state.desktopLayout = lay;
      save(); renderDesktop();
      return true;
    },
    layout() { return normalizeLayout(); },
    // 自动化验证专用：重置到默认桌面与空收纳盒，保证每次验证从干净状态开始
    resetForTest() {
      state = structuredClone(DEFAULT_STATE);
      // 清掉旧存档，避免浏览器验证时沿用用户自己排过的布局
      try {
        localStorage.removeItem(LS_KEY);
        localStorage.setItem(LS_KEY, JSON.stringify(state));
      } catch (e) { }
      // 旧屏数 DOM 先清空，让本次验证从新默认屏数重新建屏
      // （第 1 屏的时钟与名片在 renderScreens 里不会重建，保留静态结构）
      const pager0 = document.getElementById("home-pager");
      if (pager0) {
        pager0.querySelectorAll(".home-page").forEach(function (p, k) {
          if (k > 0 && p.parentNode) p.parentNode.removeChild(p);
        });
      }
      exitEditMode();
      const lock = document.getElementById("lock-screen");
      if (lock) { lock.classList.remove("boot-hidden"); lock.style.removeProperty("display"); lock.classList.add("hidden"); }
      const hs = document.getElementById("home-screen");
      if (hs) hs.classList.remove("hidden");
      setLocked(false);
      renderDesktop();
      showPage(0);
      return true;
    },
    // 拖拽落位（自动化验证用）：与产品拖拽共用同一套数组操作
    swapApps(idA, idB) { return window.App.swapApps(idA, idB); },
    moveApp(appId, screen, index) {
      return window.App.moveApp(appId, typeof screen === "number" ? screen : visibleScreen(), index | 0);
    },
    // 自定义 CSS（自动化验证用）：与主题页两栏调用同一个 setCustomCss，不走旁路
    setCustomCss(which, css) { return setCustomCss(which, css); },
    // 在某个元素上派发真实指针事件序列（自动化验证用：合成 click 不会保留按住时长，无法触发长按）
    // mode: "hold" 只按下不松手（等长按计时）；"press" 按下后停留 holdMs 再松手；"drag" 按下-移动-松手
    pointerOn(sel, mode, opts) {
      const el = typeof sel === "string" ? document.querySelector(sel) : sel;
      if (!el) return false;
      const o = opts || {};
      const holdMs = o.holdMs || 600;
      const r = el.getBoundingClientRect();
      const sx = r.left + r.width / 2, sy = r.top + r.height / 2;
      const mk = (type, x, y) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1 });
      el.dispatchEvent(mk("pointerdown", sx, sy));
      if (mode === "hold") return true;
      const dx = o.dx || 0, dy = o.dy || 0;
      return new Promise(function (resolve) {
        setTimeout(function () {
          if (dx || dy) {
            el.dispatchEvent(mk("pointermove", sx + dx * 0.5, sy + dy * 0.5));
            el.dispatchEvent(mk("pointermove", sx + dx, sy + dy));
          }
          el.dispatchEvent(mk("pointerup", sx + dx, sy + dy));
          resolve(true);
        }, holdMs);
      });
    }
  };

  // ---------- 启动 ----------
  function startStatusBarTimers() {
    tickClock(); tickBattery(); tickNetwork();
    setInterval(tickClock, 15000);
    setInterval(tickBattery, 60000);
    window.addEventListener("online", tickNetwork);
    window.addEventListener("offline", tickNetwork);
  }

  async function boot() {
    startStatusBarTimers();
    // 全局返回入口只绑一次：返回按钮委托 + popstate（系统返回键兜底）
    bindGlobalBack();
    applyTheme(state.desktop.theme);
    applyCustomCss();
    // 开屏动画：小猫走出 + 爪印 + Mi'ao Phone（splash.js 未加载时静默跳过）
    if (window.BootSplash) { try { window.BootSplash.start(); } catch (e) { console.warn("开屏动画启动失败", e); } }
    // 旧版本把贴图图片存在 localStorage 里，先搬进媒体库（IndexedDB）再渲染桌面，
    // 否则桌面会先按旧 dataURL 画一遍，搬完又要重画一次
    try { await migrateStateMedia(); } catch (e) {}
    // 自定义桌面图标：从 IndexedDB 的 app_icons 表恢复 objectURL，要在首次渲染桌面之前
    try { await loadCustomIcons(); } catch (e) { console.warn("自定义图标读取失败，使用默认图标", e); }
    bindIconFileInput();
    // 壁纸遮罩强度：只写透明度变量，颜色由当前主题决定
    if (typeof state.desktop.wallShade === "number") {
      document.body.style.setProperty("--wall-shade-a", (state.desktop.wallShade / 100).toFixed(2));
    }
    restoreWallpaper();
    await loadAvatar();
    // “我”的头像与 TA 同步加载，朋友圈 / 情侣空间这些首屏就要画图的地方才不会闪一下占位
    await loadUserAvatar();
    document.getElementById("lock-quote").textContent = state.desktop.tagline;
    document.getElementById("lock-screen").addEventListener("click", enterHome);
    const addBtn = document.getElementById("dot-add-screen");
    if (addBtn && !addBtn.querySelector(".dot-add-v")) {
      const v = document.createElement("i");
      v.className = "dot-add-v";
      addBtn.appendChild(v);
    }
    if (addBtn) bindScreenButton(addBtn);
    const folderBtn = document.getElementById("dot-add-folder");
    if (folderBtn && !folderBtn.querySelector(".dot-add-v")) {
      const v = document.createElement("i");
      v.className = "dot-add-v";
      folderBtn.appendChild(v);
    }
    if (folderBtn) folderBtn.onclick = addFolderShortcut;
    // 收纳盒入口：用文件夹图标，有数量时右上角显示角标
    const trayBtn = document.getElementById("dot-app-tray");
    if (trayBtn && !trayBtn.querySelector(".dot-ico")) {
      trayBtn.innerHTML = '<svg class="ico dot-ico"><use href="#i-tray"/></svg>';
    }
    if (trayBtn) trayBtn.onclick = openTraySheet;
    renderTrayBadge();
    document.querySelectorAll(".dock-btn[data-app]").forEach(b => b.onclick = () => openApp(b.dataset.app));
    island("", false);
    setupPager();
    setInterval(renderClockWidget, 30000);
    // 宠物：每次打开小手机时检查是否离家出走（pet.js 未加载时静默跳过）
    if (window.Pet) { try { window.Pet.checkRunaway(); } catch (e) { console.warn("宠物初始化失败", e); } }
  }

  // 页面隐藏/卸载前把待写状态立即落盘：亲密度与聊天分段不能只留在内存里等防抖
  window.addEventListener("pagehide", saveNow);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") saveNow();
  });

  // ---------- 双屏左右滑动 ----------
  // 只负责横向翻页：全程 passive，绝不调用 preventDefault，纵向滚动完全交给浏览器
  function setupPager() {
    const pager = document.getElementById("home-pager");
    if (!pager || pager._bound) return;
    pager._bound = true;
    let startX = 0, startY = 0, axis = "";
    const pageList = () => pager.querySelectorAll(".home-page");
    const currentIndex = () => {
      const pages = pageList();
      for (let k = 0; k < pages.length; k++) if (!pages[k].classList.contains("hidden-page")) return k;
      return 0;
    };
    // 翻页统一走 showPage，保证 hidden-page / 圆点 / inactive-page 三件事一起更新
    const go = i => showPage(i);
    go(0);
    pager.addEventListener("touchstart", e => {
      const t = e.touches[0]; if (!t) return;
      startX = t.clientX; startY = t.clientY; axis = "";
    }, { passive: true });
    // 只判定主轴：横向位移明显大于纵向才算横滑，纵向（含斜滑）一律放行给页面滚动
    pager.addEventListener("touchmove", e => {
      if (axis) return;
      const t = e.touches[0]; if (!t) return;
      const dx = Math.abs(t.clientX - startX), dy = Math.abs(t.clientY - startY);
      if (dx > 8 || dy > 8) axis = dx > dy * 1.4 ? "x" : "y";
    }, { passive: true });
    pager.addEventListener("touchend", e => {
      const t = e.changedTouches[0]; if (!t) { axis = ""; return; }
      const dx = t.clientX - startX, dy = t.clientY - startY;
      if (axis !== "y" && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        go(currentIndex() + (dx < 0 ? 1 : -1));
      }
      axis = "";
    }, { passive: true });
    pager.addEventListener("touchcancel", () => { axis = ""; }, { passive: true });
    // 编辑模式里点桌面空白处（图标与组件以外）退出编辑模式
    pager.addEventListener("click", function (e) {
      if (!editMode || drag) return;
      if (e.target && e.target.closest && e.target.closest(".app-icon, .icon-x, .icon-pen, .screen-tab, .widget-clock, .widget-zone")) return;
      exitEditMode();
    });
  }
  // 脚本一加载就先上主题（不等 DOMContentLoaded），避免进应用时闪一下默认白底
  applyTheme(state.desktop.theme);
  applyCustomCss();
  // 状态栏时钟也提前到脚本加载时：锁屏 HTML 在脚本之前解析，此时节点已存在，
  // 不会被后面的异步迁移/初始化异常卡成 --:--
  tickClock();
  // 壁纸统一异步恢复：内置渐变、相册图（存在 IndexedDB 里只有 key）都要走这里。
  // 之前只恢复 dataURL，导致“选图保存成功→重进应用桌面是渐变底”。
  restoreWallpaper();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
