/* ===== chat.js —— 微信风聊天：会话列表 + 人设（姓名/备注/角色设定/世界书绑定）+ 响应按钮 + “+”功能栏 =====
   · 会话列表：右上角“＋”创建人设；点条目进入聊天；有未响应的消息时列表显示红点
   · 聊天页：气泡 + 头像 + 时间分隔；输入框左边依次是“＋”功能栏与“响应”按钮
   · 响应按钮：发消息后角色不会自动回复，必须点“响应”才开始回复
   · 功能栏：发语音（模拟：点击后向下弹出语音内容，点气泡播放时长动画）
             表情包（玩家自导入，支持批量/任意格式文件，自动识别文件名并填入名字）
*/
(function () {
  "use strict";

  const A = () => window.App;
  const S = () => window.App.state;
  const esc = s => window.App.esc(s);

  /* ---------- 定时器登记：退出页面统一清理，防止泄漏 ---------- */
  const timers = { timeouts: new Set(), intervals: new Set() };
  function later(fn, ms) {
    const id = setTimeout(() => { timers.timeouts.delete(id); fn(); }, ms);
    timers.timeouts.add(id);
    return id;
  }
  function every(fn, ms) { const id = setInterval(fn, ms); timers.intervals.add(id); return id; }
  // 多气泡依次上屏的延时任务：同一消息只保留一条待插入队列，重绘/切页时一并清掉
  const pendingBubbles = new Map();
  function cancelPendingBubbles(id) {
    if (id != null && pendingBubbles.has(id)) {
      const t = pendingBubbles.get(id);
      pendingBubbles.delete(id);
      if (t != null) stop(t);
    }
  }
  function clearPendingBubbles() {
    pendingBubbles.forEach(t => stop(t));
    pendingBubbles.clear();
  }
  // 按 @@BUBBLE@@ 拆成干净分段（过滤空段）；只有一条时返回 null，保持原渲染路径
  // 任何变体分隔符（@BUBBLE@ / @@ BUBBLE @@）也一并吃掉，绝不漏到界面上
  function splitBubbles(text) {
    if (window.AI && typeof window.AI.splitBubbleParts === "function") {
      const parts = window.AI.splitBubbleParts(text);
      if (Array.isArray(parts) && parts.length > 1) return parts;
    }
    const parts = String(text == null ? "" : text)
      .split(/@{1,2}\s*BUBBLE\s*@{1,2}/g).map(t => t.trim()).filter(Boolean);
    return parts.length > 1 ? parts : null;
  }
  /* ---------- 兜底拆分：模型没给 @@BUBBLE@@ 时，按句末标点智能拆成多条 ----------
     条数口径与 ai.js 的【说话量】硬指标一致：话少 1 条；适中 2～3 条；话多 3～5 条。
     拆分规则：
     · 先按换行拆（双语的“外文 / ===中文=== / 中文”结构不能拆坏，同一气泡的译文必须成对跟着走）
     · 再按中英文句末标点（。！？!? …）拆；缩写（I'm / don't）、小数（3.5）、网址与文件名不断句
     · 太碎的短句（<6 字）往后合并，避免一句一顿；段数不够时不拆，超上限时往后归并 */
  const BUBBLE_RANGE = { chatty: [3, 5], normal: [2, 3], quiet: [1, 1] };
  function bubbleRangeOf(mode) { return BUBBLE_RANGE[mode] || BUBBLE_RANGE.normal; }
  // 句末切分：小数/网址/常见缩写里的点不算句末（手写扫描，不用不定长后向查找）
  function splitBySentence(s) {
    const out = [];
    // 不用后向查找到不定长分支：手写扫描，保证对缩写/小数/网址安全
    let buf = "";
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      buf += ch;
      const isEnd = "\u3002\uff01\uff1f!?\u2026".indexOf(ch) >= 0;
      if (!isEnd && ch !== ".") continue;
      if (ch === ".") {
        const prev = s[i - 1] || "";
        const next = s[i + 1] || "";
        // 小数（3.5）、网址/文件名（a.com）、缩写（don't 后面的点）都不切
        if (/[0-9a-zA-Z]/.test(next) || /[0-9a-zA-Z]/.test(prev)) continue;
        if (/['\u2019]/.test(prev)) continue;
      }
      // 连续句末标点（!! / ?! / ……）算一句结束
      let j = i + 1;
      while (j < s.length && "\u3002\uff01\uff1f!?\u2026. \t".indexOf(s[j]) >= 0) { buf += s[j]; j++; }
      i = j - 1;
      const t = buf.trim();
      if (t) out.push(t);
      buf = "";
    }
    const tail = buf.trim();
    if (tail) out.push(tail);
    return out;
  }
  // 把短句往后合并，避免“一句一顿”的碎片气泡
  function mergeTiny(list, minLen) {
    const out = [];
    for (const t of list) {
      const s = String(t || "").trim();
      if (!s) continue;
      if (out.length && s.length < minLen) out[out.length - 1] += s;
      else out.push(s);
    }
    return out;
  }
  // 收敛到 [min,max] 条：不够就不拆（返回 null），太多时把多出的尾部并进最后一条
  function clampBubbles(list, min, max) {
    const arr = (Array.isArray(list) ? list : []).map(t => String(t || "").trim()).filter(Boolean);
    if (arr.length < min) return null;
    if (arr.length <= max) return arr;
    const head = arr.slice(0, max - 1);
    const rest = arr.slice(max - 1).join(" ");
    if (rest) head.push(rest);
    return head;
  }
  // 兜底入口：只在“适中/话多”且模型没给分隔符时使用；返回 null 表示保持原样
  // 入参可以是分段后的原文数组（已拆双语），也可以是未拆的整段文本
  function fallbackSplitBubbles(input, mode) {
    const range = bubbleRangeOf(mode);
    if (range[0] <= 1) return null; // 话少模式固定 1 条，绝不拆
    // 已经是分段结构（{ text, trans }）时只拆 text，trans 整份跟着自己那条走
    if (Array.isArray(input)) {
      if (input.length !== 1) return null;
      const one = input[0] || {};
      const got = fallbackSplitText(String(one.text || ""), range);
      if (!got) return null;
      // 本段自带中文时不拆：双语的原文与译文必须成待在同一个气泡里
      if (String(one.trans || "").trim()) return null;
      return got.map(t => ({ text: t, trans: "" }));
    }
    const got = fallbackSplitText(String(input == null ? "" : input), range);
    if (!got) return null;
    return got.map(t => ({ text: t, trans: "" }));
  }
  function fallbackSplitText(src0, range) {
    const src = String(src0 == null ? "" : src0).replace(/\r\n?/g, "\n").trim();
    if (!src) return null;
    // 双语结构（自带 ===中文===）时不拆，避免把原文和它的翻译分到两条气泡
    if (src.indexOf("===") >= 0 || src.indexOf("\uff1d\uff1d\uff1d") >= 0) return null;
    const blocks = src.split(/\n{2,}/).map(t => t.trim()).filter(Boolean);
    let out = [];
    for (const b of blocks) {
      const byLine = b.split("\n").map(t => t.trim()).filter(Boolean);
      // 一行一句的短回复：一行就是一条气泡
      if (byLine.length > 1 && byLine.every(t => t.length <= 40)) { out = out.concat(byLine); continue; }
      out = out.concat(mergeTiny(splitBySentence(b), 6));
    }
    return clampBubbles(out, range[0], range[1]);
  }
  // 上屏文本的最后一道兵底：无论走哪条渲染路径，分隔符都不允许出现在气泡/译文/存档里
  function scrubBubbleSep(text) {
    return String(text == null ? "" : text)
      .replace(/@{1,2}\s*BUBBLE\s*@{1,2}/g, " ")
      // 资金决定标记的最后一道兵底：无论走哪条渲染路径都不允许上屏
      .replace(/@{1,2}\s*MONEY\s*[:：]\s*[A-Za-z\u4e00-\u9fa5]{1,8}\s*@{1,2}/g, " ")
      .replace(/[ \t]{2,}/g, " ").trim();
  }
  // 逐段双语结构（m.bilingualParts = [{ text, trans }]）的统一读取：
  // 每个气泡只拿自己那一段的原文 + 自己那一段的中文，绝不把多段原文/多段中文混进同一个气泡
  function bubblePartAt(m, i) {
    const arr = m && Array.isArray(m.bilingualParts) ? m.bilingualParts : null;
    return arr && arr[i] ? arr[i] : null;
  }
  // 分段气泡的译文槽位：只认本段自己的中文；单气泡（partIndex<0）才用整条消息的 m.trans
  function bubbleTransAt(m, i) {
    const p = bubblePartAt(m, i);
    return (p && p.trans) ? p.trans : "";
  }
  function stop(id) {
    if (id == null) return;
    if (timers.timeouts.has(id)) { clearTimeout(id); timers.timeouts.delete(id); }
    if (timers.intervals.has(id)) { clearInterval(id); timers.intervals.delete(id); }
  }
  /* ---------- 聊天容量与渲染窗口 ----------
     以前每个联系人的 messages 只进不出，聊到几千条时 draw() 会把整段历史拼成一个
     巨大的 innerHTML，还要给每条气泡重新绑事件；save() 又把整个 state 序列化一遍。
     两件事叠在一起就是“越用越卡”，DOM 节点和 JS 堆涨到 WebView 撑不住就被系统杀掉（闪退）。
     现在分两层兜底：
     · 存储上限 MSG_CAP：超过就裁掉最旧的，保留用户手动清空之外的自然上限
     · 渲染窗口 RENDER_WINDOW：屏幕上一次只画最近这么多条，更早的点“加载更早”再画 */
  const MSG_CAP = 1200;            // 单个联系人最多保留的消息条数
  const MSG_TRIM_TO = 1000;        // 触顶后裁到这么多条，留缓冲避免每发一条都裁一次
  const RENDER_WINDOW = 120;       // 首次进入聊天页渲染的最近条数
  const RENDER_STEP = 120;         // 每点一次“加载更早”追加的条数
  // 图片消息的 dataURL 缓存（模块级，避免每次重绘都读 IndexedDB）
  // 必须声明在 trimMessages 之前：裁剪时要清掉已无人引用的项，避免缓存越积越大
  const imgCache = {};
  // 就地裁剪：返回删掉的条数；图片/表情包文件已无人引用时顺手从 IndexedDB 删掉
  function trimMessages(c) {
    const list = Array.isArray(c.messages) ? c.messages : [];
    if (list.length <= MSG_CAP) return 0;
    const drop = list.length - MSG_TRIM_TO;
    if (drop <= 0) return 0;
    const cut = list.splice(0, drop);
    const still = k => list.some(x => x && x.key === k)
      || (Array.isArray(S().stickers) && S().stickers.some(x => x && x.key === k));
    for (const m of cut) {
      if ((m && m.kind === "image") || (m && m.kind === "sticker")) {
        const k = m.key;
        if (k && !still(k)) {
          try { A().mediaDel(k); } catch (e) { /* 删不掉不影响裁剪 */ }
          delete imgCache[k];
        }
      }
    }
    return drop;
  }
  // 渲染窗口大小：默认最近 RENDER_WINDOW 条；用户点过“加载更早”后沿用更大的值，
  // 重绘时不会把已经展开的历史又收回去
  let renderWindow = RENDER_WINDOW;
  // 语音播放状态（模拟播放：只走时长动画，不产生真实音频）
  const voicePlayer = { timer: null, el: null };
  // 双语补译的会话级开关：聊天页在屏上时为 true，退出后不再把译文写回已销毁的界面
  // 必须放在模块作用域：会话列表与 closeApp 都要把它置 false，写在 renderChatPage 里会报 alive is not defined
  let alive = false;
  function clearAll() {
    timers.timeouts.forEach(id => clearTimeout(id));
    timers.intervals.forEach(id => clearInterval(id));
    timers.timeouts.clear();
    timers.intervals.clear();
    if (voicePlayer.timer) { clearInterval(voicePlayer.timer); voicePlayer.timer = null; }
    voicePlayer.el = null;
    // 退出聊天页：清掉尚未上屏的多气泡延时任务，避免往已销毁的聊天区插节点
    clearPendingBubbles();
    // 聊天页销毁：停掉情绪呼吸光，避免遗留计时器往已销毁的界面上写类名
    resetMoodOverlay();
    // 退出页面时结束未完成的模拟录音，避免遗留遮罩与 mouseup 监听
    if (typeof stopRec === "function") stopRec();
    document.querySelectorAll(".wx-voice-layer").forEach(el => el.remove());
    // 退出聊天页时收起气泡旁的小菜单，避免菜单飘在别的页面上
    document.querySelectorAll(".wx-msg-pop").forEach(el => el.remove());
    // 退出聊天页时停掉 TTS 播放并释放 ObjectURL，避免后台默默响着和内存泄漏
    if (window.TTS && typeof window.TTS.stop === "function") { try { window.TTS.stop(); } catch (e) { } }
    // 退出/切换页面时中止在飞的聊天请求，避免回复写回已销毁界面；
    // 失败/超时后输入框和发送按钮本来就不锁定，不会一直转圈
    if (window.AI && typeof window.AI.cancelActiveRequest === "function") { try { window.AI.cancelActiveRequest(); } catch (e) { } }
  }

  /* ---------- 聊天字体：可导入本地字体文件 + 字号调节 ----------
     字体文件（ttf/otf/woff/woff2）存 IndexedDB（mediaPut），localStorage 只存轻量配置：
     { fontId, fontName, size }。字号是 100~160 的百分比，写进 CSS 变量 --chat-font-scale，
     字体族名写进 --chat-font-family，由 style.css 的 .chat-font-on 规则套用到气泡与输入框。
     字体族名用固定前缀 + 序号，避免中文/空格转义问题；@font-face 由本模块动态注入 <style>。 */
  const FONT_CFG_KEY = "chat_font_cfg";
  const FONT_FAMILY_PREFIX = "ChatImportedFont";
  const FONT_MAX_FILES = 8;               // 最多保留 8 份字体，避免占满存储
  const FONT_MAX_BYTES = 8 * 1024 * 1024; // 单个字体文件上限 8MB
  const FONT_SIZES = [
    { pct: 100, label: "标准" },
    { pct: 112, label: "略大" },
    { pct: 125, label: "大" },
    { pct: 140, label: "特大" }
  ];
  const fontFaceURLs = {};    // fontId -> ObjectURL，复用避免重复创建
  const fontFaceFormats = {}; // fontId -> format 字符串
  // 内置字体：走 CDN / 系统字体栈，无需导入文件，离线自动回退系统字体
  // 优先开源可商用（思源 / 霞鹜文楷 / Caveat），其余用系统字体栈，缺字形自动回退
  const BUILTIN_FONTS = [
    { id: "builtin-serif", name: "思源宋体", stack: 'var(--font-serif)' },
    { id: "builtin-lxgw", name: "霞鹜文楷", stack: '"LXGW WenKai", "LXGW WenKai GB", var(--font-serif)' },
    { id: "builtin-kai", name: "楷体", stack: '"Kaiti SC", "STKaiti", KaiTi, "楷体", serif' },
    { id: "builtin-xing", name: "行书", stack: '"Xingkai SC", "STXingkai", "华文行楷", cursive' },
    { id: "builtin-hand", name: "手写体", stack: '"Caveat", "Kaiti SC", "STKaiti", KaiTi, cursive' },
    { id: "builtin-round", name: "圆体", stack: '"Yuanti SC", "Source Han Sans Rounded", "Hiragino Sans GB", var(--font-sans)' },
    { id: "builtin-li", name: "隶书", stack: '"STLiti", "LiSu", "华文隶书", "SimLi", serif' },
    { id: "builtin-song", name: "系统宋体", stack: '"Songti SC", "STSong", SimSun, serif' }
  ];
  function builtinFont(id) { return BUILTIN_FONTS.filter(f => f.id === id)[0] || null; }
  function fontCfg() {
    try {
      const raw = localStorage.getItem(FONT_CFG_KEY);
      if (!raw) return { fontId: "", fontName: "", size: 100 };
      const o = JSON.parse(raw) || {};
      const pct = FONT_SIZES.some(s => s.pct === Number(o.size)) ? Number(o.size) : 100;
      return { fontId: String(o.fontId || ""), fontName: String(o.fontName || ""), size: pct };
    } catch (e) { return { fontId: "", fontName: "", size: 100 }; }
  }
  function saveFontCfg(cfg) {
    try { localStorage.setItem(FONT_CFG_KEY, JSON.stringify(cfg)); return true; }
    catch (e) { return false; }
  }
  function fontFaceFamily(fontId) { return FONT_FAMILY_PREFIX + String(fontId).replace(/[^A-Za-z0-9_-]/g, ""); }
  function fontFormatOf(name) {
    const m = String(name || "").toLowerCase().match(/\.(ttf|otf|woff2?|ttc)$/);
    if (!m) return "";
    if (m[1] === "woff2") return "woff2";
    if (m[1] === "woff") return "woff";
    return "truetype";
  }
  function fontExtOK(file) {
    const n = String((file && file.name) || "").toLowerCase();
    return /\.(ttf|otf|woff|woff2|ttc)$/.test(n) || /font/i.test(String((file && file.type) || ""));
  }
  function fontFaceFormat(fontId) { return fontFaceFormats[fontId] || ""; }
  // 动态注入/更新 @font-face 样式表（只保留一份）
  function ensureFontFace(fontId, url, format) {
    let st = document.getElementById("chat-font-faces");
    if (!st) {
      st = document.createElement("style");
      st.id = "chat-font-faces";
      document.head.appendChild(st);
    }
    const fam = fontFaceFamily(fontId);
    const src = format ? 'url("' + url + '") format("' + format + '")' : 'url("' + url + '")';
    st.textContent = '@font-face{font-family:"' + fam + '";src:' + src + ';font-display:swap;}';
    return fam;
  }
  // 把字体族与字号写到聊天根节点：#screen-chat 存在时挂它，否则退回聊天页 body
  function applyChatFont() {
    const cfg = fontCfg();
    const root = document.getElementById("screen-chat") || document.querySelector(".wx-chat-body");
    if (!root) return cfg;
    root.style.setProperty("--chat-font-scale", String(cfg.size / 100));
    const builtin = builtinFont(cfg.fontId);
    if (builtin) {
      // 内置字体：直接用字体栈（CDN 字体 + 系统回退），不写 @font-face
      root.style.setProperty("--chat-font-family", builtin.stack);
      root.classList.add("chat-font-on");
    } else if (cfg.fontId && fontFaceURLs[cfg.fontId]) {
      const fam = ensureFontFace(cfg.fontId, fontFaceURLs[cfg.fontId], fontFaceFormat(cfg.fontId));
      root.style.setProperty("--chat-font-family", '"' + fam + '", var(--font-sans)');
      root.classList.add("chat-font-on");
    } else {
      root.style.removeProperty("--chat-font-family");
      root.classList.remove("chat-font-on");
    }
    return cfg;
  }
  // 从 IndexedDB 读回字体并注册 @font-face（进入聊天页时恢复上次的选择）
  async function restoreChatFont() {
    const cfg = fontCfg();
    // 内置字体（CDN/系统）无需读文件，直接应用
    if (!cfg.fontId || builtinFont(cfg.fontId) || fontFaceURLs[cfg.fontId]) { applyChatFont(); return; }
    try {
      const blob = await A().mediaGet("chatfont_" + cfg.fontId);
      if (!blob) return;
      fontFaceURLs[cfg.fontId] = URL.createObjectURL(blob);
      applyChatFont();
    } catch (e) { /* 读不到字体时保持默认字体 */ }
  }
  // 已导入字体列表：轻量元数据存 state.chatFonts，文件在 IndexedDB
  function fontList() {
    if (!Array.isArray(S().chatFonts)) S().chatFonts = [];
    return S().chatFonts;
  }
  async function importChatFont(file) {
    if (!fontExtOK(file)) { A().toast("只支持 ttf / otf / woff / woff2 字体文件"); return null; }
    if (file.size > FONT_MAX_BYTES) { A().toast("字体文件太大（上限 8MB）"); return null; }
    const list = fontList();
    const id = A().uid();
    const key = "chatfont_" + id;
    try {
      await A().mediaPut(key, file);
    } catch (e) {
      A().toast(e && e.name === "QuotaExceededError" ? "存储空间不足，请先删除其它字体" : "字体保存失败");
      return null;
    }
    const name = String(file.name || "").replace(/\.[^.]+$/, "").slice(0, 20) || "自定义字体";
    const fmt = fontFormatOf(file.name);
    fontFaceURLs[id] = URL.createObjectURL(file);
    if (fmt) fontFaceFormats[id] = fmt;
    const rec = { id, name, key, fmt };
    list.unshift(rec);
    // 超出上限时删掉最旧的字体文件，当前选中的不删
    const cfg = fontCfg();
    while (list.length > FONT_MAX_FILES) {
      const drop = list[list.length - 1];
      if (drop && drop.id !== cfg.fontId) { list.pop(); try { await A().mediaDel(drop.key); } catch (e) { } }
      else break;
    }
    A().save();
    return rec;
  }
  async function useChatFont(rec) {
    const cfg = fontCfg();
    if (!rec) { cfg.fontId = ""; cfg.fontName = ""; saveFontCfg(cfg); applyChatFont(); return; }
    // 内置字体（思源宋体 / 楷体）：不读 IndexedDB，直接用字体栈
    const builtin = builtinFont(rec.id);
    if (builtin) {
      cfg.fontId = builtin.id; cfg.fontName = builtin.name; saveFontCfg(cfg);
      applyChatFont(); return;
    }
    if (!fontFaceURLs[rec.id]) {
      try {
        const blob = await A().mediaGet(rec.key);
        if (!blob) { A().toast("字体文件已丢失，请重新导入"); return; }
        fontFaceURLs[rec.id] = URL.createObjectURL(blob);
      } catch (e) { A().toast("字体读取失败"); return; }
    }
    if (rec.fmt) fontFaceFormats[rec.id] = rec.fmt;
    cfg.fontId = rec.id; cfg.fontName = rec.name; saveFontCfg(cfg);
    applyChatFont();
  }
  async function deleteChatFont(rec) {
    const list = fontList();
    const at = list.findIndex(x => x.id === rec.id);
    if (at >= 0) list.splice(at, 1);
    try { await A().mediaDel(rec.key); } catch (e) { }
    if (fontFaceURLs[rec.id]) { try { URL.revokeObjectURL(fontFaceURLs[rec.id]); } catch (e) { } delete fontFaceURLs[rec.id]; }
    const cfg = fontCfg();
    if (cfg.fontId === rec.id) { cfg.fontId = ""; cfg.fontName = ""; saveFontCfg(cfg); }
    A().save();
    applyChatFont();
  }
  function setChatFontSize(pct) {
    const cfg = fontCfg();
    cfg.size = FONT_SIZES.some(s => s.pct === pct) ? pct : 100;
    saveFontCfg(cfg);
    applyChatFont();
    return cfg.size;
  }
  function chatFontLabel() {
    const cfg = fontCfg();
    if (!cfg.fontId) return "系统默认";
    const builtin = builtinFont(cfg.fontId);
    if (builtin) return builtin.name;
    return cfg.fontName || "自定义字体";
  }

  /* ---------- “···”菜单子面板：聊天字体（导入 + 选择 + 字号 + 恢复默认） ---------- */
  function openChatFontPanel(body) {
    const mask = makeSheet(
      "<h3>聊天字体</h3>" +
      '<p class="wx-rec-count">内置多款文艺字体，也可导入手机里的字体文件；选中后聊天页气泡与输入框都会用它显示</p>' +
      '<button type="button" class="btn" data-act="import" style="width:100%"><svg class="ico"><use href="#i-upload"/></svg>导入字体文件</button>' +
      '<div class="wx-font-label">内置字体</div>' +
      '<div class="wx-font-list" id="wf-builtin"></div>' +
      '<div class="wx-font-label">已导入的字体</div>' +
      '<div class="wx-font-list" id="wf-list"></div>' +
      '<div class="wx-font-label">字号</div>' +
      '<div class="wx-delay-opts" id="wf-size">' + FONT_SIZES.map(s =>
        '<button type="button" class="wx-delay" data-pct="' + s.pct + '">' + s.label + "（" + s.pct + "%）</button>").join("") + "</div>" +
      '<p class="wx-av-note">字体文件只存在这台手机的本地数据库，不会上传。若某款字体缺少中文字形，中文会自动退回系统字体显示。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="reset">恢复默认</button>' +
      '<button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const listBox = mask.querySelector("#wf-list");
    const builtinBox = mask.querySelector("#wf-builtin");
    const sizeBox = mask.querySelector("#wf-size");
    function drawList() {
      const cfg = fontCfg();
      const list = fontList();
      // 内置字体（思源宋体 / 楷体）：用真实字体栈预览，无需导入
      builtinBox.innerHTML = BUILTIN_FONTS.map(f =>
        '<button type="button" class="wx-font' + (f.id === cfg.fontId ? " on" : "") + '" data-id="' + esc(f.id) + '">' +
        '<span class="wf-name">' + esc(f.name) + '</span>' +
        '<span class="wf-preview" style="font-family:' + f.stack + '">永 Aa 123</span>' +
        '<i class="pk-mark"></i></button>').join("") +
        '<button type="button" class="wx-font' + (!cfg.fontId ? " on" : "") + '" data-id="">' +
        '<span class="wf-name">系统默认</span>' +
        '<span class="wf-preview">永 Aa 123</span><i class="pk-mark"></i></button>';
      builtinBox.querySelectorAll(".wx-font").forEach(b => {
        b.onclick = async () => {
          const bid = b.dataset.id;
          if (!bid) { await useChatFont(null); }
          else { await useChatFont(builtinFont(bid)); }
          drawList();
        };
      });
      if (!list.length) {
        listBox.innerHTML = '<div class="pk-empty">还没有导入字体，点上面的“导入字体文件”</div>';
      } else {
        listBox.innerHTML = list.map(r =>
          '<button type="button" class="wx-font' + (r.id === cfg.fontId ? " on" : "") + '" data-id="' + esc(r.id) + '">' +
          '<span class="wf-name">' + esc(r.name) + '</span>' +
          '<span class="wf-preview" style="font-family:\'' + fontFaceFamily(r.id) + '\', var(--font-sans)">永 Aa 123</span>' +
          '<span class="wf-del" data-del="' + esc(r.id) + '" aria-label="删除">×</span><i class="pk-mark"></i></button>').join("");
      }
      sizeBox.querySelectorAll(".wx-delay").forEach(b => b.classList.toggle("on", Number(b.dataset.pct) === cfg.size));
    }
    // 预览需要 @font-face 已注册；为每份已缓存的字体补注入
    fontList().forEach(r => { if (fontFaceURLs[r.id]) ensureFontFace(r.id, fontFaceURLs[r.id], fontFaceFormat(r.id)); });
    drawList();
    const fi = document.createElement("input");
    fi.type = "file";
    fi.accept = ".ttf,.otf,.woff,.woff2,.ttc,font/*";
    fi.onchange = async () => {
      const file = (fi.files || [])[0];
      fi.value = "";
      if (!file) return;
      const btn = mask.querySelector('[data-act="import"]');
      btn.disabled = true;
      const old = btn.textContent;
      btn.textContent = "导入中…";
      const rec = await importChatFont(file);
      btn.disabled = false;
      btn.innerHTML = '<svg class="ico"><use href="#i-upload"/></svg>' + old;
      if (!rec) return;
      await useChatFont(rec);
      A().toast("已导入并启用「" + rec.name + "」");
      drawList();
    };
    mask.querySelector('[data-act="import"]').onclick = () => fi.click();
    listBox.onclick = async e => {
      const del = e.target.closest("[data-del]");
      if (del) {
        e.stopPropagation();
        const rec = fontList().filter(x => x.id === del.dataset.del)[0];
        if (!rec) return;
        await deleteChatFont(rec);
        A().toast("已删除「" + rec.name + "」");
        drawList();
        return;
      }
      const btn = e.target.closest(".wx-font");
      if (!btn) return;
      const rec = fontList().filter(x => x.id === btn.dataset.id)[0];
      if (!rec) return;
      await useChatFont(rec);
      A().toast("聊天字体：" + chatFontLabel());
      drawList();
    };
    sizeBox.querySelectorAll(".wx-delay").forEach(b => {
      b.onclick = () => {
        setChatFontSize(Number(b.dataset.pct));
        sizeBox.querySelectorAll(".wx-delay").forEach(x => x.classList.toggle("on", x === b));
      };
    });
    mask.querySelector('[data-act="reset"]').onclick = async () => {
      await useChatFont(null);
      setChatFontSize(100);
      A().toast("已恢复系统默认字体");
      drawList();
    };
  }

  /* ---------- 聊天头像形状：圆角方形（默认）/ 圆形 ----------
     状态是轻量字符串，直接存 localStorage 的 chat_avatar_shape，刷新后保持。
     圆形时给聊天根节点加 avatar-circle，由 style.css 强制双方头像 border-radius:50%；
     圆角方形时移除该类，恢复原有方圆样式。 */
  const AVATAR_SHAPE_KEY = "chat_avatar_shape";
  function avatarShape() {
    try {
      return localStorage.getItem(AVATAR_SHAPE_KEY) === "circle" ? "circle" : "rounded";
    } catch (e) { return "rounded"; }
  }
  function setAvatarShape(v) {
    const val = v === "circle" ? "circle" : "rounded";
    try { localStorage.setItem(AVATAR_SHAPE_KEY, val); } catch (e) { /* 隐私模式写不进时只在本次会话生效 */ }
    return val;
  }
  // 把当前形状同步到聊天根节点：#screen-chat 存在时挂它，否则退回聊天页 body
  function applyAvatarShape() {
    const round = avatarShape() === "circle";
    const root = document.getElementById("screen-chat") || document.querySelector(".wx-chat-body");
    if (root) root.classList.toggle("avatar-circle", round);
    return round;
  }

  /* ---------- 旧版单线聊天迁移：把 state.messages 变成第一个联系人 ---------- */
  function migrateLegacyChat() {
    const st = S();
    if (st.chatMigrated) return;
    st.chatMigrated = true;
    if (!Array.isArray(st.contacts)) st.contacts = [];
    const msgs = Array.isArray(st.messages) ? st.messages : [];
    if (!st.contacts.length) {
      const p = st.persona || {};
      st.contacts.push({
        id: A().uid(), name: p.name || "TA", remark: "", role: "",
        avatarKey: "", worldbookIds: [], cardIds: [],
        pending: false, lastTs: msgs.length ? (msgs[msgs.length - 1].ts || Date.now()) : Date.now(),
        messages: msgs.slice(-200)
      });
    }
    // 旧的全局消息交给联系人保管，避免两处重复保存
    st.messages = [];
    A().save();
  }

  /* ---------- 联系人工具 ---------- */
  function contacts() {
    if (!Array.isArray(S().contacts)) S().contacts = [];
    return S().contacts;
  }
  function lastMsg(c) { return (c.messages && c.messages.length) ? c.messages[c.messages.length - 1] : null; }
  // 红包 / 礼物 / 转账的展示与描述配置（气泡、会话列表预览、AI 上下文共用）
  const MONEY_META = {
    packet: { cls: "wm-packet", icon: "i-redpacket", tip: "恭喜发财", noun: "红包", title: m => "微信红包  " + moneyText(m) },
    gift: { cls: "wm-gift", icon: "i-gift", tip: "一点心意", noun: "礼物", title: m => (m.gift || "礼物") + "  " + moneyText(m) },
    transfer: { cls: "wm-transfer", icon: "i-transfer", tip: "转给你", noun: "转账", title: m => "转账 " + moneyText(m) }
  };
  function moneyText(m) { return (m && m.amount ? Number(m.amount).toFixed(2) : "0.00") + " 元"; }
  // 领取人称呼：只取当前角色的真实姓名/备注，取不到就说“TA”，绝不使用任何英文称呼词
  function moneyClaimNote(m) {
    const st = (m && m.status) || "pending";
    if (st === "received") {
      const who = m.claimedBy === "ta" ? (m.claimName || "TA") : "我";
      return "（已被" + who + "领取）";
    }
    if (st === "returned") return "（已退回）";
    return "（未领取）";
  }
  // 卡片右下角的状态小字：未领取 / 已领取 / 已收款 / 已退回（礼物不参与领取）
  function moneyStatusText(m, mine) {
    if (!m || m.kind === "gift") return "";
    const st = m.status || "pending";
    if (st === "returned") return mine ? "未领取" : "已退回";
    if (st === "received") return mine ? "已收款" : "已领取";
    return mine ? "待领取" : "待收款";
  }
  function callText(m) {
    if (m && m.missed) return (m.video ? "视频通话" : "语音通话") + " 未接听";
    const s = (m && m.secs) || 0;
    return (m && m.video ? "视频通话  " : "语音通话  ") + pad(Math.floor(s / 60)) + ":" + pad(s % 60);
  }
  // 把任意类型的消息转成一句可读文字（会话列表预览与 AI 上下文共用）
  function describeMsg(m) {
    if (!m) return "";
    if (m.kind === "voice") return "[语音 " + (m.secs || 1) + "″] " + (m.text || "");
    if (m.kind === "sticker") return "[表情包] " + (m.name || "");
    if (m.kind === "image") return "[图片]";
    if (m.kind === "location") return "[位置] " + (m.place || "") + (m.addr ? " " + m.addr : "");
    if (m.kind === "packet") return "[红包] " + moneyText(m) + (m.bless ? " " + m.bless : "") + moneyClaimNote(m);
    if (m.kind === "gift") return "[礼物] " + (m.gift || "礼物") + " " + moneyText(m);
    if (m.kind === "transfer") return "[转账] " + moneyText(m) + (m.bless ? " 备注：" + m.bless : "") + moneyClaimNote(m);
    if (m.kind === "fav") return "[收藏] " + (m.text || "");
    if (m.kind === "express") return "[物流卡片] " + (m.goods || "包裹") + "（" + (m.company || "快递") + "）";
    if (m.kind === "call") return "[" + callText(m) + "]";
    // 引用回复：会话列表预览里带上被引用的内容
    if (m.quote && m.quote.text) return "[引用] " + m.quote.text + " → " + (m.text || "");
    return m.text || "";
  }
  function previewText(m) {
    if (!m) return "还没有聊天记录";
    const d = describeMsg(m);
    // 列表预览与气泡保持一致：括号旁白与泄漏的时间不上屏
    if (m.role === "ta" && m.kind !== "image" && m.kind !== "sticker" && window.AI && window.AI.cleanForBubble) {
      return window.AI.cleanForBubble(d);
    }
    return d || "";
  }
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function agoText(ts) {
    if (!ts) return "";
    const d = new Date(ts), now = new Date();
    const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
    if (d.toDateString() === now.toDateString()) return hm;
    const y = new Date(now.getTime() - 86400000);
    if (d.toDateString() === y.toDateString()) return "昨天 " + hm;
    return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + hm;
  }
  function dividerText(ts) {
    const d = new Date(ts), now = new Date();
    const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
    if (d.toDateString() === now.toDateString()) return hm;
    const y = new Date(now.getTime() - 86400000);
    if (d.toDateString() === y.toDateString()) return "昨天 " + hm;
    return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + hm;
  }
  // 头像 HTML：联系人自己的头像，没有则用名字首字（微信风灰底方块）
  const avatarCache = {};
  function contactAvatarHTML(c) {
    const name = A().contactName(c);
    if (c.avatarKey && avatarCache[c.avatarKey]) {
      return '<img src="' + avatarCache[c.avatarKey] + '" alt=""/>';
    }
    return '<span class="ca-txt">' + esc(String(name).slice(0, 1)) + "</span>";
  }
  async function loadContactAvatar(c) {
    if (!c || !c.avatarKey || avatarCache[c.avatarKey]) return;
    try {
      const blob = await A().mediaGet(c.avatarKey);
      if (blob) avatarCache[c.avatarKey] = await A().blobToDataURL(blob);
    } catch (e) { /* 头像读不到时用首字兜底 */ }
  }

  // 从文件名推出表情包名字：去后缀 / 去开头序号 / 去括号噪声
  function nameFromFile(file) {
    let base = String((file && file.name) || "").replace(/\.[^.]+$/, "");
    base = base.replace(/^\s*(?:[A-Za-z]{0,4}[-_ ])?\d{1,4}\s*[-_.]?\s*/, "");
    base = base.replace(/[（(][^（()）]*[)）]/g, "");
    base = base.replace(/_+/g, " ").replace(/\s+/g, " ").trim();
    if (!base) base = "表情";
    return base.slice(0, 16);
  }
  // 取文件后缀（优先文件名，其次 MIME），用于导入列表上展示格式
  function extOf(file) {
    const m = String((file && file.name) || "").match(/\.([A-Za-z0-9]{1,5})$/);
    if (m) return m[1].toLowerCase();
    const t = String((file && file.type) || "").split("/")[1];
    return (t || "img").toLowerCase();
  }
  /* ---------- 人设编辑（新建 / 编辑：姓名、备注、角色设定、世界书绑定） ---------- */
  function bookOptions() {
    const st = S();
    const wb = (st.worldbook || []).map(w => ({ id: w.id, title: w.title || "设定", book: !!w.book }));
    const cards = (st.personaCards || []).map(c => ({ id: c.id, title: c.title || "人设卡", book: false }));
    return { wb, cards };
  }
  function pickerHTML(kind, list, selected) {
    const sel = selected || [];
    if (!list.length) return '<div class="pk-empty">还没有' + (kind === "wb" ? "世界书" : "人设卡") + "，先去对应 App 里添加</div>";
    return '<div class="pk-list" data-kind="' + kind + '">' + list.map(b =>
      '<button type="button" class="pk-item' + (sel.indexOf(b.id) >= 0 ? " on" : "") + '" data-id="' + esc(b.id) + '">' +
      '<svg class="ico"><use href="#' + (b.book ? "i-worldbook" : "i-persona") + '"/></svg>' +
      '<span class="pk-title">' + esc(b.title) + '</span><i class="pk-mark"></i></button>'
    ).join("") + "</div>";
  }
  function bindPicker(root) {
    root.querySelectorAll(".pk-item").forEach(b => {
      b.onclick = () => { b.classList.toggle("on"); };
    });
  }
  function pickedIds(root, kind) {
    return Array.from(root.querySelectorAll('.pk-list[data-kind="' + kind + '"] .pk-item.on')).map(b => b.dataset.id);
  }

  // 人设表单的弹层容器：复用 sheet 样式，但自带保存逻辑
  function makeSheet(inner) {
    const mask = document.createElement("div");
    mask.className = "sheet-mask wide";
    const sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.innerHTML = inner;
    mask.appendChild(sheet);
    return mask;
  }

  // 打开人设表单（新建：姓名 / 备注 / 角色设定 / 世界书绑定）
  function openPersonaForm(onSaved) {
    const opts = bookOptions();
    const mask = makeSheet(
      '<h3 id="pf-title">创建人设</h3>' +
      '<div class="sheet-fields">' +
      '<div class="field"><label>姓名（角色叫什么）</label><input name="name" maxlength="20" placeholder="例如：苏晚"/></div>' +
      '<div class="field"><label>备注（你自己看的名字，留空则用姓名）</label><input name="remark" maxlength="20" placeholder="例如：女朋友 · 高三同桌"/></div>' +
      '<div class="field"><label>角色设定（性格 / 说话方式 / 关系 / 口癖…）</label><textarea name="role" style="min-height:130px" placeholder="她嘴硬心软，喜欢用“哼”开头，从不主动说想你…"></textarea></div>' +
      '<div class="field"><label>头像（可选）</label><input type="file" name="avatar" accept="image/*"/></div>' +
      '<div class="field"><label>世界书绑定（选中的每次都带上）</label>' + pickerHTML("wb", opts.wb, []) + "</div>" +
      '<div class="field"><label>人设卡绑定（可选）</label>' + pickerHTML("card", opts.cards, []) + "</div>" +
      "</div>" +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button><button class="btn" data-act="save">保存</button></div>'
    );
    document.body.appendChild(mask);
    bindPicker(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    mask.querySelector('[data-act="save"]').onclick = async () => {
      const name = mask.querySelector('[name="name"]').value.trim();
      if (!name) { A().toast("先给角色起个姓名"); return; }
      const c = {
        id: A().uid(), name,
        remark: mask.querySelector('[name="remark"]').value.trim(),
        role: mask.querySelector('[name="role"]').value.trim(),
        avatarKey: "", worldbookIds: pickedIds(mask, "wb"), cardIds: pickedIds(mask, "card"),
        pending: false, lastTs: Date.now(), messages: []
      };
      const file = mask.querySelector('[name="avatar"]').files[0];
      if (file) {
        try {
          const dataURL = await readImageAsDataURL(file);
          const key = "cavatar_" + c.id;
          await A().mediaPut(key, A().dataURLToBlob(dataURL));
          c.avatarKey = key;
          avatarCache[key] = dataURL;
        } catch (e) { A().toast("头像读取失败，已先保存人设"); }
      }
      contacts().unshift(c);
      A().save();
      close();
      A().toast("已创建「" + A().contactName(c) + "」");
      onSaved && onSaved(c);
    };
  }
  // 聊天页右上角“···”菜单：TA 的形象 / 说话方式 / 人设书与世界书绑定 / 聊天外观与记录
  function openChatRecordMenu(c, body) {
    const total = (c.messages || []).length;
    const wbOn = (c.worldbookIds || []).length;
    const cardOn = (c.cardIds || []).length;
    // 绑定我的设定：全局生效，存 localStorage，所有 AI 请求都会带上
    const meIds = (window.AI && window.AI.boundUserCardIds) ? window.AI.boundUserCardIds() : [];
    const meCards = (S().userCards || []).filter(x => x && meIds.indexOf(x.id) >= 0);
    const meSub = meIds.length
      ? "已绑定 " + meIds.length + " 份：" + (meCards.map(x => x.title || "未命名").join("、") || "已选设定").slice(0, 24)
      : "选一份“关于你”的卡，让 TA 知道自己在跟谁说话";
    const talk = talkModeOf(c);
    const blang = bilingualLangOf(c);
    // 菜单行：图标 + 标题 + 当前状态 + 箭头，状态直接写在行里
    const row = (act, icon, title, sub, cls) =>
      '<button type="button" class="wx-menu-item' + (cls ? " " + cls : "") + '" data-act="' + act + '">' +
      '<span class="wmi-ico"><svg class="ico"><use href="#' + icon + '"/></svg></span>' +
      '<span class="wmi-main"><span class="wmi-title">' + esc(title) + "</span>" +
      (sub ? '<span class="wmi-sub">' + esc(sub) + "</span>" : "") + "</span>" +
      '<svg class="ico wmi-arrow"><use href="#i-chevron"/></svg></button>';
    const group = (label, rows) =>
      '<div class="wx-menu-group"><div class="wx-menu-label">' + esc(label) + "</div>" +
      '<div class="wx-menu-box">' + rows + "</div></div>";
    const mask = makeSheet(
      '<div class="wx-menu-head">' +
      '<div class="wx-avatar wx-menu-avatar">' + contactAvatarHTML(c) + "</div>" +
      '<div class="wx-menu-headmain"><h3>' + esc(A().contactName(c)) + "</h3>" +
      '<p class="wx-rec-count">共 ' + total + " 条记录 · 已绑定 " + (cardOn + wbOn) + " 本书</p></div>" +
      '<button type="button" class="wx-menu-x" data-act="cancel" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></button>' +
      "</div>" +
      group("TA 的形象", [
        row("avatar", "i-avatar-edit", "更换头像", c.avatarKey ? "已有头像，选一张新的" : "还没有头像，现在用名字首字"),
        row("face-ref", "i-image", "标准照（锁脸）", (window.ImageGen && window.ImageGen.hasFace(c.id)) ? "已上传，TA 发的图会保持这张脸" : "上传一张正面照，TA 自拍不会每次换脸"),
        row("remark", "i-edit", "更改备注", c.remark ? "当前备注：" + c.remark : "给自己看的名字，留空则用姓名「" + (c.name || "TA") + "」")
      ]) +
      group("TA 的说话方式", [
        row("talk", "i-chat-talk", "话多 / 话少", TALK_MODES[talk].label + "·" + TALK_MODES[talk].blurb, ""),
        row("bilingual", "i-translate", "双语翻译", c.bilingual ? "已开启，TA 用「" + blang + "」说话，下面附中文（一次接口）" : "已关闭，只发中文原文"),
        row("reply-mode", "i-chat-talk", "回复方式", replyModeOf(c) === "auto" ? "已开启自动回复，发完消息 " + replyDelayLabel(c) + "后 TA 自己回" : "已关闭，发完消息点“响应”键才回")
      ]) +
      group("TA 读过的书", [
        row("cards", "i-persona", "绑定人设卡", cardOn ? "已绑定 " + cardOn + " 本，回复必须贴合" : "还没绑定，点进去挑"),
        row("books", "i-worldbook", "绑定世界书", wbOn ? "已绑定 " + wbOn + " 本，回复必须贴合" : "还没绑定，点进去挑"),
        row("my-persona", "i-persona", "绑定我的设定 (User Persona)", meSub)
      ]) +
      group("聊天外观与记录", [
        row("bg", "i-image", c.bgKey ? "更换聊天背景图" : "设置聊天背景图", c.bgKey ? "当前用自定义背景" : "默认微信灰底"),
        row("auto-draw", "i-image", "TA 主动发图", c.autoDraw ? "已开启，TA 会按聊天内容画图画给你" : "已关闭，图只能你自己在“＋→生图”里发"),
        row("avatar-shape", "i-avatar-edit", "头像形状", avatarShape() === "circle" ? "当前：圆形" : "当前：圆角方形（默认）"),
        row("chat-font", "i-upload", "聊天字体", "当前：" + chatFontLabel() + " · 字号 " + fontCfg().size + "%"),
        row("reset", "i-refresh", "重新开始话题", total ? "只清掉 TA 的记忆范围，气泡记录仍然保留" : "TA 目前只带着人设开场"),
        row("find", "i-search", "查找聊天记录", total ? "共 " + total + " 条" : "还没有记录"),
        row("clear", "i-trash", "清空聊天记录", "清空后不可恢复", "danger")
      ])
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    mask.querySelector('[data-act="avatar"]').onclick = () => { close(); openContactAvatarPicker(c, body); };
    mask.querySelector('[data-act="face-ref"]').onclick = () => { close(); openFaceRefPicker(c, body); };
    mask.querySelector('[data-act="remark"]').onclick = () => { close(); openContactRemark(c, body); };
    mask.querySelector('[data-act="cards"]').onclick = () => { close(); openContactBookBind(c, body, "card"); };
    mask.querySelector('[data-act="books"]').onclick = () => { close(); openContactBookBind(c, body, "wb"); };
    mask.querySelector('[data-act="my-persona"]').onclick = () => { close(); openUserPersonaBind(body); };
    mask.querySelector('[data-act="talk"]').onclick = () => { close(); openTalkModePicker(c, body); };
    mask.querySelector('[data-act="bilingual"]').onclick = () => { close(); openBilingualPicker(c, body); };
    mask.querySelector('[data-act="find"]').onclick = () => { close(); openChatSearch(c, body); };
    mask.querySelector('[data-act="bg"]').onclick = () => { close(); pickChatBackground(c, body); };
    mask.querySelector('[data-act="avatar-shape"]').onclick = () => { close(); openAvatarShapePicker(body); };
    mask.querySelector('[data-act="chat-font"]').onclick = () => { close(); openChatFontPanel(body); };
    mask.querySelector('[data-act="auto-draw"]').onclick = () => { close(); openAutoDrawPicker(c, body); };
    mask.querySelector('[data-act="reply-mode"]').onclick = () => { close(); openReplyModePicker(c, body); };
    // 重新开始话题：TA 陷入“你就是在复读”这类循环时，只把上下文游标推到最新一条，
    // 下一条消息就只带人设不带旧记录；气泡记录与界面完全不动
    mask.querySelector('[data-act="reset"]').onclick = () => {
      const list = c.messages || [];
      const from = list.length ? (list[list.length - 1].id || "") : "";
      if (c.contextFrom === from) { close(); A().toast("已经是新话题了，发一句试试"); return; }
      c.contextFrom = from;
      c.pending = false;
      // 菜单在聊天页之上，排好的自动回复不能在新话题后回旧内容
      if (window.ChatKit && window.ChatKit.cancelPendingReply) window.ChatKit.cancelPendingReply();
      A().save();
      close();
      A().toast("已重新开始话题，TA 不再参考旧记录");
      renderChatPage(body, c);
    };
    mask.querySelector('[data-act="clear"]').onclick = () => {
      if (!total) { close(); A().toast("还没有聊天记录"); return; }
      close();
      A().confirmDialog("确定清空与「" + A().contactName(c) + "」的全部 " + total + " 条聊天记录？此操作不可恢复。", () => {
        c.messages = [];
        c.pending = false;
        if (window.ChatKit && window.ChatKit.cancelPendingReply) window.ChatKit.cancelPendingReply();
        c.lastTs = Date.now();
        A().save();
        A().toast("聊天记录已清空");
        renderChatPage(body, c);
      });
    };
  }

  /* ---------- “···”菜单子面板：更换头像 ---------- */
  function openContactAvatarPicker(c, body) {
    const mask = makeSheet(
      '<h3>更换头像</h3>' +
      '<p class="wx-rec-count">只影响与「' + esc(A().contactName(c)) + '」有关的头像显示</p>' +
      '<div class="wx-av-pick">' +
      '<div class="wx-av-stage" id="wx-av-stage"><div class="wx-avatar">' + contactAvatarHTML(c) + "</div>" +
      '<div class="wx-av-tip" id="wx-av-tip">当前头像</div></div>' +
      '<div class="wx-av-side">' +
      '<button type="button" class="btn" data-act="pick">从相册选图</button>' +
      (c.avatarKey ? '<button type="button" class="btn ghost" data-act="remove">移除头像</button>' : "") +
      "</div></div>" +
      '<p class="wx-av-note">选图后会自动裁成正方形，不会覆盖原图</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const stage = mask.querySelector("#wx-av-stage");
    const tip = mask.querySelector("#wx-av-tip");
    const fi = document.createElement("input");
    fi.type = "file";
    fi.accept = "image/*";
    fi.onchange = async () => {
      const file = (fi.files || [])[0];
      if (!file) return;
      tip.textContent = "处理中…";
      let dataURL = "";
      try { dataURL = await shrinkImage(file, 512); }
      catch (e) { tip.textContent = "图片读取失败，换一张试试"; return; }
      const oldKey = c.avatarKey;
      const key = "cavatar_" + c.id;
      const btn = mask.querySelector('[data-act="pick"]');
      btn.disabled = true;
      btn.textContent = "保存中…";
      try {
        let blob;
        try { blob = A().dataURLToBlob(dataURL); }
        catch (e) { blob = file; }
        await A().mediaPut(key, blob);
        c.avatarKey = key;
        avatarCache[key] = dataURL;
        // 新头像存好后再清旧图，失败时旧头像仍然可用
        if (oldKey && oldKey !== key) { try { await A().mediaDel(oldKey); } catch (e) { /* 旧图删除失败不影响新头像 */ } }
        A().save();
        stage.innerHTML = '<div class="wx-avatar"><img src="' + dataURL + '" alt=""/></div>';
        tip.textContent = "已换上新的头像";
        A().toast("头像已更新");
        renderChatPage(body, c);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "从相册选图";
        const reason = (err && err.name === "QuotaExceededError") ? "存储空间不足，请清理后重试"
          : (err && err.message ? err.message : "未知错误");
        tip.textContent = "保存失败：" + reason;
      }
      fi.value = "";
    };
    mask.querySelector('[data-act="pick"]').onclick = () => fi.click();
    const rm = mask.querySelector('[data-act="remove"]');
    if (rm) rm.onclick = async () => {
      rm.disabled = true;
      if (c.avatarKey) { try { await A().mediaDel(c.avatarKey); } catch (e) { /* 旧图删除失败不阻断恢复首字 */ } }
      delete c.avatarKey;
      A().save();
      A().toast("已恢复名字头像");
      close();
      renderChatPage(body, c);
    };
  }

  /* ---------- “···”菜单子面板：更改备注 ---------- */
  // 备注只影响界面上的显示名（contactName 优先取 remark），不写入人设，也不影响 AI 对 TA 的称呼
  function openContactRemark(c, body) {
    const cur = String(c.remark || "");
    const mask = makeSheet(
      "<h3>更改备注</h3>" +
      '<p class="wx-rec-count">只有你自己看得到；留空则用姓名「' + esc(c.name || "TA") + "」</p>" +
      '<div class="sheet-fields">' +
      '<div class="field"><label>备注（例如：女朋友 · 高三同桌）</label>' +
      '<input id="wx-rk-input" maxlength="20" placeholder="留空则用姓名" value="' + esc(cur) + '"/></div>' +
      "</div>" +
      '<p class="wx-av-note">备注只改列表和标题里的显示名，不会改变 TA 自己的名字与设定。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button>' +
      '<button class="btn" data-act="save">保存</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const input = mask.querySelector("#wx-rk-input");
    mask.querySelector('[data-act="save"]').onclick = () => {
      const val = (input.value || "").trim();
      if (val === cur) { close(); return; }
      if (val) c.remark = val; else delete c.remark;
      A().save();
      close();
      A().toast(val ? "备注已改为「" + val + "」" : "已清除备注，改用姓名");
      // 会话列表与聊天页标题都用 contactName；从聊天页打开时只重绘本页，
      // 避免 renderConversationList 把 body 改成列表容器却停在聊天页
      if (body.querySelector("#wx-list")) renderConversationList(body);
      else renderChatPage(body, c);
    };
  }

  /* ---------- “···”菜单子面板：绑定人设卡 / 世界书 ---------- */
  function openContactBookBind(c, body, kind) {
    const isCard = kind === "card";
    const opts = bookOptions();
    const list = isCard ? opts.cards : opts.wb;
    const field = isCard ? "cardIds" : "worldbookIds";
    const selected = (c[field] || []).slice();
    const title = isCard ? "绑定人设卡" : "绑定世界书";
    const note = isCard
      ? "选中的卡会作为 TA 的人设依据，每次都随聊天带上。"
      : "选中的世界书无条件带上；未绑定的书仍按关键词命中生效。";
    const mask = makeSheet(
      '<h3>' + title + "</h3>" +
      '<p class="wx-rec-count">' + esc(A().contactName(c)) + " · 已选 <b id=\"wx-bind-n\">" + selected.length + "</b> 本</p>" +
      '<p class="wx-av-note">' + note + "</p>" +
      '<div class="wx-bind-list">' + pickerHTML(kind, list, selected) + "</div>" +
      '<div class="sheet-actions">' +
      '<button class="btn ghost" data-act="cancel">取消</button>' +
      '<button class="btn" data-act="save">保存绑定</button></div>'
    );
    document.body.appendChild(mask);
    bindPicker(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    const nEl = mask.querySelector("#wx-bind-n");
    mask.querySelectorAll(".pk-item").forEach(b => {
      const old = b.onclick;
      b.onclick = () => { if (old) old(); nEl.textContent = mask.querySelectorAll(".pk-item.on").length; };
    });
    mask.querySelector('[data-act="save"]').onclick = () => {
      c[field] = pickedIds(mask, kind);
      A().save();
      close();
      A().toast("已绑定 " + c[field].length + " 本" + (isCard ? "人设卡" : "世界书"));
      renderChatPage(body, c);
    };
  }

  /* ---------- “···”菜单子面板：绑定我的设定（User Persona） ----------
     选中的卡 id 存 localStorage（ai.js 的 bound_user_persona），主聊天、朋友圈、主动消息全部共用 */
  function openUserPersonaBind(body) {
    const cards = Array.isArray(S().userCards) ? S().userCards : [];
    const sel = (window.AI && window.AI.boundUserCardIds) ? window.AI.boundUserCardIds() : [];
    const info = c => {
      const len = (c.content || "").length;
      const state = c.learned ? "TA 已记住" : "理解中 " + Math.round(c.progress || 0) + "%";
      // 超长卡给出注入提示，避免用户以为 4800 字会全量塞进 Prompt
      const note = len > 2000 ? "已自动提炼核心设定（不全量注入）" : "完整注入";
      return state + " · " + len + " 字 · " + note;
    };
    const mask = makeSheet(
      '<h3>绑定我的设定 (User Persona)</h3>' +
      '<p class="wx-rec-count">已选 <b id="up-bind-n">' + sel.length + '</b> 份 · 全局生效，以后聊天默认带上</p>' +
      '<p class="wx-av-note">TA 会按这份设定里的喜好、性格和避雷点与你互动；超过 2000 字的长文会自动提炼核心段落，不会全量塞进 Prompt。不选任何一份就是解除绑定。</p>' +
      '<div class="wx-bind-list">' +
      (cards.length
        ? '<div class="pk-list" data-kind="usercard">' + cards.map(x =>
          '<button type="button" class="pk-item' + (sel.indexOf(x.id) >= 0 ? " on" : "") + '" data-id="' + esc(x.id) + '">' +
          '<svg class="ico"><use href="#i-persona"/></svg>' +
          '<span class="pk-title">' + esc(x.title || "未命名") + "</span>" +
          '<span class="up-meta">' + esc(info(x)) + "</span><i class=\"pk-mark\"></i></button>").join("") + "</div>"
        : '<div class="pk-empty">还没有关于你的卡，先去「人设卡 → 关于你」导入文件或粘贴文本</div>') +
      "</div>" +
      '<div class="sheet-actions">' +
      '<button class="btn ghost" data-act="cancel">取消</button>' +
      '<button class="btn" data-act="save">保存绑定</button></div>'
    );
    document.body.appendChild(mask);
    bindPicker(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    const nEl = mask.querySelector("#up-bind-n");
    mask.querySelectorAll(".pk-item").forEach(b => {
      const old = b.onclick;
      b.onclick = () => { if (old) old(); nEl.textContent = mask.querySelectorAll(".pk-item.on").length; };
    });
    const apply = ids => {
      if (!window.AI || !window.AI.setBoundUserCardIds || !window.AI.setBoundUserCardIds(ids)) {
        A().toast("保存失败，存储空间可能不足");
        return;
      }
      close();
      A().toast(ids.length ? "已绑定我的设定，全局聊天都会带上" : "已解除绑定");
      // 绑定是全局设置，不重建当前会话页，避免白白重绘聊天记录与气泡
    };
    mask.querySelector('[data-act="save"]').onclick = () => apply(pickedIds(mask, "usercard"));
  }

  /* ---------- “···”菜单子面板：话多 / 话少 ---------- */
  // rule 只作为菜单里的说明；真正下发给模型的说话量指令在 ai.js 的 TALK_RULES（带情绪例外）
  const TALK_MODES = {
    chatty: { label: "话多", blurb: "说得开，一次多讲几句", rule: "【说话方式：话多】这次回复 3～5 条气泡，一条一句或一小段，主动补充细节、反问一句或开个话题；不写小作文、不分点、不列清单。" },
    normal: { label: "适中", blurb: "微信平时的长度", rule: "【说话方式：适中】这次回复 2～3 条气泡，每段都是一条能独立看懂的完整话。" },
    // 简练（极短）模式：字数限制只管平时，用户有负面情绪时必须放开，避免被压成复读机
    quiet: { label: "简练（极短模式）", blurb: "平时很短；你心情不好时会放开字数安慰你", rule: "【说话方式：简练（极短模式）】这次回复 1～2 条短气泡，平时每条不超过 15 个字；但用户表达负面情绪时自动放开字数，必须写出一句完整的、有温度的安慰。" }
  };
  const TALK_MODE_ORDER = ["chatty", "normal", "quiet"];
  function talkModeOf(c) {
    const v = c && c.talkMode;
    return TALK_MODES[v] ? v : "normal";
  }
  // 双语回复的目标语言（气泡上面用这门语言说话，下面附中文）
  const BILINGUAL_LANGS = [
    { id: "English", name: "英语", hint: "English" },
    { id: "日本語", name: "日语", hint: "日本語" },
    { id: "한국어", name: "韩语", hint: "한국어" },
    { id: "Español", name: "西班牙语", hint: "Español" },
    { id: "Français", name: "法语", hint: "Français" },
    { id: "Deutsch", name: "德语", hint: "Deutsch" },
    { id: "Русский", name: "俄语", hint: "Русский" }
  ];
  function bilingualLangOf(c) {
    const hit = BILINGUAL_LANGS.filter(l => l.id === (c && c.bilingualLang))[0];
    return hit ? hit.id : "English";
  }
  function bilingualLangName(c) {
    const hit = BILINGUAL_LANGS.filter(l => l.id === bilingualLangOf(c))[0];
    return hit ? hit.name : "英语";
  }

  function openTalkModePicker(c, body) {
    const cur = talkModeOf(c);
    const mask = makeSheet(
      '<h3>话多 / 话少</h3>' +
      '<p class="wx-rec-count">只作用于与「' + esc(A().contactName(c)) + '」的聊天</p>' +
      '<div class="wx-seg" role="group">' + TALK_MODE_ORDER.map(k =>
        '<button type="button" class="wx-seg-btn' + (k === cur ? " on" : "") + '" data-mode="' + k + '" aria-pressed="' + (k === cur ? "true" : "false") + '">' +
        TALK_MODES[k].label + "</button>").join("") + "</div>" +
      '<div class="wx-mode-cards">' + TALK_MODE_ORDER.map(k =>
        '<div class="wx-mode-card' + (k === cur ? " on" : "") + '" data-card="' + k + '">' +
        '<b>' + TALK_MODES[k].label + "</b><span>" + esc(TALK_MODES[k].blurb) + "</span></div>").join("") + "</div>" +
      '<p class="wx-av-note">这个选择会直接写进 TA 的提示词，下一句回复就生效。选“简练（极短模式）”也不会把 TA 逼成复读机：你抱怨累、加班、心情不好时，TA 会放开字数限制，先安慰你。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    mask.querySelectorAll(".wx-seg-btn").forEach(b => {
      b.onclick = () => {
        const k = b.dataset.mode;
        if (!TALK_MODES[k]) return;
        c.talkMode = k;
        A().save();
        mask.querySelectorAll(".wx-seg-btn").forEach(x => {
          const on = x.dataset.mode === k;
          x.classList.toggle("on", on);
          x.setAttribute("aria-pressed", on ? "true" : "false");
        });
        mask.querySelectorAll(".wx-mode-card").forEach(x => x.classList.toggle("on", x.dataset.card === k));
        A().toast("TA 现在是“" + TALK_MODES[k].label + "”模式");
      };
    });
  }

  /* ---------- “···”菜单子面板：双语翻译 ---------- */
  function openBilingualPicker(c, body) {
    const curLang = bilingualLangOf(c);
    const mask = makeSheet(
      '<h3>双语翻译</h3>' +
      '<p class="wx-rec-count">开启后，TA 会用你选的语言说话</p>' +
      '<button type="button" class="wx-switch-row' + (c.bilingual ? " on" : "") + '" data-act="toggle" aria-pressed="' + (c.bilingual ? "true" : "false") + '">' +
      '<span class="wsw-main"><b>开启双语回复</b><span class="wsw-sub">气泡里上面是外文，下面是中文</span></span>' +
      '<span class="wsw-track"><i class="wsw-knob"></i></span></button>' +
      '<div class="wx-lang-label">TA 说话的语言</div>' +
      '<div class="wx-lang-list">' + BILINGUAL_LANGS.map(l =>
        '<button type="button" class="wx-lang' + (l.id === curLang ? " on" : "") + '" data-lang="' + esc(l.id) + '">' +
        '<span class="wl-name">' + esc(l.name) + '</span><span class="wl-hint">' + esc(l.hint) + '</span><i class="pk-mark"></i></button>').join("") + "</div>" +
      '<p class="wx-av-note">外文与中文由同一次回复一起返回，气泡里同时出现，不会多调一次接口。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const toggle = mask.querySelector('[data-act="toggle"]');
    toggle.onclick = () => {
      c.bilingual = !c.bilingual;
      if (c.bilingual) c.bilingualLang = curLang;
      A().save();
      toggle.classList.toggle("on", !!c.bilingual);
      toggle.setAttribute("aria-pressed", c.bilingual ? "true" : "false");
      A().toast(c.bilingual ? "已开启双语回复" : "已关闭双语回复");
    };
    mask.querySelectorAll(".wx-lang").forEach(b => {
      b.onclick = () => {
        c.bilingualLang = b.dataset.lang;
        c.bilingual = true;
        A().save();
        mask.querySelectorAll(".wx-lang").forEach(x => x.classList.toggle("on", x === b));
        toggle.classList.add("on");
        toggle.setAttribute("aria-pressed", "true");
        A().toast("说话语言：" + bilingualLangName(c));
      };
    });
  }

  /* ---------- “···”菜单子面板：TA 主动发图 ----------
     开关存在联系人上；开启后提示词里允许 TA 带 [生成图片：描述] 暗号，
     响应时由 chat.js 调生图接口把图作为 TA 的消息发出来 */
  function openAutoDrawPicker(c, body) {
    const hasApi = !!(window.ImageGen && window.ImageGen.activeApi && window.ImageGen.activeApi());
    const on = !!c.autoDraw;
    const mask = makeSheet(
      "<h3>TA 主动发图</h3>" +
      '<p class="wx-rec-count">开启后，TA 聊到想给你画点什么时，会真的画一张图发过来</p>' +
      '<button type="button" class="wx-switch-row' + (on ? " on" : "") + '" data-act="toggle" aria-pressed="' + (on ? "true" : "false") + '">' +
      '<span class="wsw-main"><b>让 TA 能主动发图</b><span class="wsw-sub">' + (hasApi ? "用你在设置里选好的生图接口" : "还没配生图接口，去“设置→生图 API”添加") + "</span></span>" +
      '<span class="wsw-track"><i class="wsw-knob"></i></span></button>' +
      '<p class="wx-av-note">TA 想在聊天里画图时会发暗号，系统按描述调生图接口，图以 TA 的身份出现在会话里；每画一张都会消耗一次生图接口额度，不用时建议关掉。生图失败不影响文字回复。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const toggle = mask.querySelector('[data-act="toggle"]');
    toggle.onclick = () => {
      c.autoDraw = !c.autoDraw;
      A().save();
      toggle.classList.toggle("on", !!c.autoDraw);
      toggle.setAttribute("aria-pressed", c.autoDraw ? "true" : "false");
      A().toast(c.autoDraw ? "已开启，TA 可以画图画给你了" : "已关闭 TA 主动发图");
    };
  }

  /* ---------- 回复方式：自动回复 / 点击响应键回复 ----------
     开关存在联系人上（c.replyMode === "auto"）；延时档位存在 c.replyDelay（秒，0=立即）。
     没设过时保持老行为（手动点响应），不强制改变已有会话。 */
  const REPLY_DELAYS = [
    { secs: 0, label: "立即" },
    { secs: 3, label: "3 秒" },
    { secs: 8, label: "8 秒" },
    { secs: 15, label: "15 秒" }
  ];
  function replyModeOf(c) { return c && c.replyMode === "auto" ? "auto" : "manual"; }
  function replyDelayOf(c) {
    const n = Number(c && c.replyDelay);
    return REPLY_DELAYS.some(d => d.secs === n) ? n : 3;
  }
  function replyDelayLabel(c) {
    const hit = REPLY_DELAYS.filter(d => d.secs === replyDelayOf(c))[0];
    return hit ? hit.label : "3 秒";
  }

  /* ---------- “···”菜单子面板：回复方式 ---------- */
  function openReplyModePicker(c, body) {
    const auto = replyModeOf(c) === "auto";
    const mask = makeSheet(
      "<h3>回复方式</h3>" +
      '<p class="wx-rec-count">选“自动回复”后，你发完消息 TA 会自己回；选“点击响应”则保持原来的“响应”键</p>' +
      '<button type="button" class="wx-switch-row' + (auto ? " on" : "") + '" data-act="toggle" aria-pressed="' + (auto ? "true" : "false") + '">' +
      '<span class="wsw-main"><b>自动回复</b><span class="wsw-sub">' + (auto ? "已开启，底部“响应”键已隐藏" : "已关闭，发完消息自己点“响应”") + "</span></span>" +
      '<span class="wsw-track"><i class="wsw-knob"></i></span></button>' +
      '<div class="wx-delay-box' + (auto ? "" : " dim") + '" id="rd-box">' +
      '<div class="wx-delay-label">延时几秒再回</div>' +
      '<div class="wx-delay-opts">' + REPLY_DELAYS.map(d =>
        '<button type="button" class="wx-delay' + (d.secs === replyDelayOf(c) ? " on" : "") + '" data-secs="' + d.secs + '">' + d.label + "</button>").join("") +
      "</div></div>" +
      '<p class="wx-av-note">延时是为了让 TA 看起来像在“正在输入”，自动回复每次仍会消耗一次接口；中途退出聊天页会取消这次自动回复。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const toggle = mask.querySelector('[data-act="toggle"]');
    const box = mask.querySelector("#rd-box");
    const sub = toggle.querySelector(".wsw-sub");
    toggle.onclick = () => {
      c.replyMode = replyModeOf(c) === "auto" ? "manual" : "auto";
      if (c.replyMode === "auto" && c.replyDelay == null) c.replyDelay = replyDelayOf(c);
      A().save();
      const on = replyModeOf(c) === "auto";
      toggle.classList.toggle("on", on);
      toggle.setAttribute("aria-pressed", on ? "true" : "false");
      box.classList.toggle("dim", !on);
      if (sub) sub.textContent = on ? "已开启，底部“响应”键已隐藏" : "已关闭，发完消息自己点“响应”";
      A().toast(on ? "已开启自动回复，" + replyDelayLabel(c) + "后 TA 自己回" : "已改为点击“响应”键回复");
      // 当前正停在这个会话时重新渲染，响应键立即隐藏/恢复
      if (body && body.isConnected) { try { renderChatPage(body, c); } catch (e) { /* 重绘失败不影响设置已保存 */ } }
    };
    mask.querySelectorAll(".wx-delay").forEach(b => {
      b.onclick = () => {
        c.replyDelay = Number(b.dataset.secs) || 0;
        A().save();
        mask.querySelectorAll(".wx-delay").forEach(x => x.classList.toggle("on", x === b));
        if (replyModeOf(c) !== "auto") A().toast("已记住延时，开启自动回复后生效");
      };
    });
  }

  /* ---------- “···”菜单子面板：标准照（参考图锁脸） ----------
     图片用 Canvas 居中裁剪后转 Blob 存 IndexedDB（ImageGen.setFace），
     状态只存一个键名引用；绝不把 Base64 塑进 localStorage */
  function openFaceRefPicker(c, body) {
    const IG = window.ImageGen;
    if (!IG || !IG.setFace) { A().toast("生图模块未加载"); return; }
    const has = IG.hasFace(c.id);
    const mask = makeSheet(
      "<h3>标准照（锁脸）</h3>" +
      '<p class="wx-rec-count">上传一张 TA 的正面照，以后 TA 发的图都会按这张脸画</p>' +
      '<div class="fr-preview" id="fr-prev"></div>' +
      '<button class="btn" type="button" data-act="pick" style="width:100%">' + (has ? "换一张标准照" : "从相册选一张正面照") + "</button>" +
      (has ? '<button class="btn ghost" type="button" data-act="clear" style="width:100%;margin-top:8px">恢复默认（不锁脸）</button>' : "") +
      '<p class="wx-av-note">照片只存在这台手机的本地数据库（自动压成 512 方图），不会上传。生图接口支持参考图时（如 gpt-image-1）会自动带上；不支持的接口（如 dall-e-3）仍只能靠文字描述锁长相。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const prev = mask.querySelector("#fr-prev");
    let objUrl = "";
    const showPrev = async () => {
      if (!has) { prev.innerHTML = '<span class="fr-empty">还没上传</span>'; return; }
      const blob = await IG.faceBlob(c.id);
      if (!blob) { prev.innerHTML = '<span class="fr-empty">读不出照片，建议重传</span>'; return; }
      objUrl = URL.createObjectURL(blob);
      prev.innerHTML = '<img src="' + A().esc(objUrl) + '" alt="标准照"/>';
    };
    showPrev();
    mask.querySelector('[data-act="pick"]').onclick = () => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.onchange = async () => {
        const f = input.files && input.files[0];
        if (!f) return;
        A().toast("处理图片中…");
        try {
          await IG.setFace(c.id, f);
          if (objUrl) { try { URL.revokeObjectURL(objUrl); } catch (e) { } objUrl = ""; }
          A().toast("已锁住这张脸");
          close();
          later(() => openFaceRefPicker(c, body), 60);
        } catch (e) {
          A().toast("存不下：" + (e && e.message ? e.message : "图片处理失败"));
        }
      };
      input.click();
    };
    const clearBtn = mask.querySelector('[data-act="clear"]');
    if (clearBtn) clearBtn.onclick = () => {
      A().confirmDialog("不再锁这张脸？", async () => {
        await IG.clearFace(c.id);
        A().toast("已恢复默认");
        close();
      });
    };
  }

  /* ---------- “···”菜单子面板：头像形状（圆角方形 / 圆形） ----------
     全局设置：存 localStorage，聊天页双方头像统一受控，切换后立即生效 */
  function openAvatarShapePicker(body) {
    const SHAPES = [
      { id: "rounded", label: "圆角方形（默认）", blurb: "微信同款方圆头像，保持原有样式" },
      { id: "circle", label: "圆形", blurb: "双方头像外框和图片都变成正圆" }
    ];
    const cur = avatarShape();
    const mask = makeSheet(
      "<h3>头像形状</h3>" +
      '<p class="wx-rec-count">聊天页双方头像统一使用这个形状，刷新后保持</p>' +
      '<div class="wx-seg" role="group">' + SHAPES.map(s =>
        '<button type="button" class="wx-seg-btn' + (s.id === cur ? " on" : "") + '" data-shape="' + s.id + '" aria-pressed="' + (s.id === cur ? "true" : "false") + '">' + s.label + "</button>").join("") + "</div>" +
      '<div class="wx-mode-cards">' + SHAPES.map(s =>
        '<div class="wx-mode-card' + (s.id === cur ? " on" : "") + '" data-card="' + s.id + '">' +
        "<b>" + s.label + "</b><span>" + esc(s.blurb) + "</span></div>").join("") + "</div>" +
      '<p class="wx-av-note">选圆形时头像强制裁成正圆（图片自动居中裁切）；选圆角方形时恢复原有方圆样式。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const pick = k => {
      if (avatarShape() === k) return;
      setAvatarShape(k);
      applyAvatarShape();
      mask.querySelectorAll(".wx-seg-btn").forEach(x => {
        const on = x.dataset.shape === k;
        x.classList.toggle("on", on);
        x.setAttribute("aria-pressed", on ? "true" : "false");
      });
      mask.querySelectorAll(".wx-mode-card").forEach(x => x.classList.toggle("on", x.dataset.card === k));
      A().toast(k === "circle" ? "头像已改为圆形" : "头像已恢复圆角方形");
    };
    mask.querySelectorAll(".wx-seg-btn").forEach(b => { b.onclick = () => pick(b.dataset.shape); });
    mask.querySelectorAll(".wx-mode-card").forEach(card => { card.onclick = () => pick(card.dataset.card); });
  }

  // 选图并预览，确认后作为该联系人的专属聊天背景
  function pickChatBackground(c, body) {
    const fi = document.createElement("input");
    fi.type = "file";
    fi.accept = "image/*";
    fi.onchange = async () => {
      const file = (fi.files || [])[0];
      if (!file) return;
      let dataURL = "";
      try { dataURL = await shrinkImage(file, 1280); }
      catch (e) { A().toast("图片读取失败，换一张试试"); return; }
      // 同一联系人只保留一张背景：先清掉旧图，避免反复换图把存储占满
      const oldKey = c.bgKey;
      const key = "chatbg_" + c.id;
      const mask = makeSheet(
        "<h3>聊天背景预览</h3>" +
        '<img class="wx-bg-preview" src="' + dataURL + '" alt="背景预览"/>' +
        '<p class="wx-rec-count">只作用于与「' + esc(A().contactName(c)) + '」的聊天页</p>' +
        '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button>' +
        '<button class="btn" data-act="save">使用这张</button></div>'
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      mask.querySelector('[data-act="cancel"]').onclick = close;
      mask.querySelector('[data-act="save"]').onclick = async () => {
        const btn = mask.querySelector('[data-act="save"]');
        btn.disabled = true;
        btn.textContent = "保存中…";
        try {
          let blob;
          try { blob = A().dataURLToBlob(dataURL); }
          catch (e) { blob = file; /* 转换异常时直接存原始文件 */ }
          await A().mediaPut(key, blob);
          // 新图写入成功后再删旧图，失败时旧背景仍然可用
          if (oldKey && oldKey !== key) { try { await A().mediaDel(oldKey); } catch (e) { /* 旧图删除失败不影响新背景 */ } }
          c.bgKey = key;
          bgCache[c.id] = dataURL;
          A().save();
          close();
          A().toast("聊天背景已设置");
          renderChatPage(body, c);
        } catch (err) {
          btn.disabled = false;
          btn.textContent = "使用这张";
          // 背景已经存成功时，重绘失败不能当成保存失败
          if (c.bgKey === key) {
            bgCache[c.id] = dataURL;
            close();
            A().toast("聊天背景已设置");
            return;
          }
          const reason = (err && err.name === "QuotaExceededError") ? "存储空间不足，请清理表情包或相册后重试"
            : (err && err.message ? err.message : "未知错误");
          A().toast("背景保存失败：" + reason);
        }
      };
    };
    fi.click();
  }

  // 编辑已有联系人：字段与新建一致，另外可换头像 / 删除
  function openContactEditor(c, after) {
    const opts = bookOptions();
    const mask = makeSheet(
      '<h3>编辑人设</h3>' +
      '<div class="sheet-fields">' +
      '<div class="field"><label>姓名</label><input name="name" maxlength="20" value="' + esc(c.name) + '"/></div>' +
      '<div class="field"><label>备注</label><input name="remark" maxlength="20" value="' + esc(c.remark || "") + '"/></div>' +
      '<div class="field"><label>角色设定</label><textarea name="role" style="min-height:130px">' + esc(c.role || "") + "</textarea></div>" +
      '<div class="field"><label>换头像</label><input type="file" name="avatar" accept="image/*"/></div>' +
      '<div class="field"><label>世界书绑定</label>' + pickerHTML("wb", opts.wb, c.worldbookIds || []) + "</div>" +
      '<div class="field"><label>人设卡绑定</label>' + pickerHTML("card", opts.cards, c.cardIds || []) + "</div>" +
      "</div>" +
      '<div class="sheet-actions">' +
      '<button class="btn danger" data-act="del">删除</button>' +
      '<button class="btn ghost" data-act="cancel">取消</button>' +
      '<button class="btn" data-act="save">保存</button></div>'
    );
    document.body.appendChild(mask);
    bindPicker(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    mask.querySelector('[data-act="del"]').onclick = () => {
      close();
      A().confirmDialog("删除「" + A().contactName(c) + "」和你们的聊天记录？", async () => {
        if (c.avatarKey) await A().mediaDel(c.avatarKey);
        S().contacts = contacts().filter(x => x.id !== c.id);
        A().save();
        A().toast("已删除");
        after && after();
      });
    };
    mask.querySelector('[data-act="save"]').onclick = async () => {
      const name = mask.querySelector('[name="name"]').value.trim();
      if (!name) { A().toast("姓名不能为空"); return; }
      c.name = name;
      c.remark = mask.querySelector('[name="remark"]').value.trim();
      c.role = mask.querySelector('[name="role"]').value.trim();
      c.worldbookIds = pickedIds(mask, "wb");
      c.cardIds = pickedIds(mask, "card");
      const file = mask.querySelector('[name="avatar"]').files[0];
      if (file) {
        try {
          const dataURL = await readImageAsDataURL(file);
          if (c.avatarKey) await A().mediaDel(c.avatarKey);
          const key = "cavatar_" + c.id;
          await A().mediaPut(key, A().dataURLToBlob(dataURL));
          c.avatarKey = key;
          avatarCache[key] = dataURL;
        } catch (e) { A().toast("头像读取失败"); }
      }
      A().save();
      close();
      A().toast("已保存");
      after && after();
    };
  }

  // 查找聊天记录：匹配文字 / 语音内容 / 表情包名，点结果跳到对应气泡
  function openChatSearch(c, body) {
    const mask = makeSheet(
      '<h3>查找聊天记录</h3>' +
      '<div class="wx-search-bar"><svg class="ico"><use href="#i-search"/></svg>' +
      '<input type="search" id="wx-q" maxlength="50" placeholder="搜索与「' + esc(A().contactName(c)) + '」的记录"/></div>' +
      '<div class="wx-results" id="wx-results"><div class="wx-results-hint">输入关键词开始查找</div></div>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;

    const input = mask.querySelector("#wx-q");
    const box = mask.querySelector("#wx-results");
    const msgText = m => (m.kind === "sticker" ? (m.name || "") : (m.text || ""));

    function renderHits(kw) {
      const list = c.messages || [];
      const q = kw.trim().toLowerCase();
      if (!q) { box.innerHTML = '<div class="wx-results-hint">输入关键词开始查找</div>'; return; }
      const hits = [];
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (msgText(m).toLowerCase().includes(q)) hits.push({ idx: i, m });
      }
      if (!hits.length) { box.innerHTML = '<div class="wx-results-hint">没有找到“' + esc(kw.trim()) + '”</div>'; return; }
      box.innerHTML = '<div class="wx-results-hint">找到 ' + hits.length + " 条</div>" + hits.slice(0, 80).map(h => {
        const who = h.m.role === "me" ? "我" : (h.m.role === "sys" ? "系统" : A().contactName(c));
        const tag = h.m.kind === "voice" ? "[语音] " : (h.m.kind === "sticker" ? "[表情包] " : "");
        return '<button type="button" class="wx-hit" data-idx="' + h.idx + '">' +
          '<span class="wx-hit-who">' + esc(who) + " · " + esc(agoText(h.m.ts)) + "</span>" +
          '<span class="wx-hit-txt">' + esc(tag) + highlight(msgText(h.m), q) + "</span></button>";
      }).join("");
      box.querySelectorAll(".wx-hit").forEach(b => {
        b.onclick = () => { close(); jumpToMessage(body, c, Number(b.dataset.idx)); };
      });
    }
    let timer = null;
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(() => renderHits(input.value), 200); };
    input.onkeydown = e => { if (e.key === "Enter") { clearTimeout(timer); renderHits(input.value); } };
    setTimeout(() => input.focus(), 60);
  }

  // 关键词高亮（先转义再包裹，避免注入）
  function highlight(text, q) {
    const src = String(text || "");
    const out = [];
    let i = 0;
    const low = src.toLowerCase(), key = q.toLowerCase();
    while (i < src.length) {
      const at = low.indexOf(key, i);
      if (at < 0) { out.push(esc(src.slice(i))); break; }
      out.push(esc(src.slice(i, at)), "<em>", esc(src.slice(at, at + key.length)), "</em>");
      i = at + key.length;
    }
    return out.join("");
  }

    // 从查找结果跳到聊天页对应消息：目标可能在渲染窗口之外，先把它纳入窗口再重绘，
    // 然后按 data-mid 定位（窗口渲染后 DOM 下标与数组下标不再一一对应）
    function jumpToMessage(body, c, idx) {
      const list = Array.isArray(c.messages) ? c.messages : [];
      const target = list[idx];
      if (!target) return;
      if (idx < list.length - renderWindow) renderWindow = list.length - idx;
      renderChatPage(body, c);
      setTimeout(() => {
        const msgs = body.querySelector("#wx-msgs");
        if (!msgs) return;
        const key = String(target.id || "").replace(/"/g, "");
        const target2 = key ? msgs.querySelector('[data-mid="' + key + '"]') : null;
        if (!target2) return;
        target2.scrollIntoView({ block: "center", behavior: "smooth" });
        target2.classList.add("wx-flash");
        setTimeout(() => target2.classList.remove("wx-flash"), 1600);
      }, 80);
    }

  // 图片文件 → dataURL（任意图片格式都走浏览器解码）
  function readImageAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error("图片读取失败"));
      r.readAsDataURL(file);
    });
  }

  /* ================= 视图 1：会话列表 ================= */
  function renderConversationList(body) {
    clearAll();
    // 离开聊天页：停掉未完成的中文回译写回
    alive = false;
    cleanHeader("聊天");
    migrateLegacyChat();
    body.className = "app-body wx-list-body";
    body.style.padding = "0";
    body.innerHTML = '<div class="wx-list" id="wx-list"></div>';
    const list = body.querySelector("#wx-list");

    const draw = () => {
      const arr = contacts().slice().sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0));
      if (!arr.length) {
        list.innerHTML = '<div class="empty"><svg class="ico"><use href="#i-chat"/></svg><div>还没有联系人<br/>点右上角“＋”创建一个 TA 的人设</div></div>';
        return;
      }
      list.innerHTML = arr.map(c => {
        const m = lastMsg(c);
        return '<div class="wx-item" data-id="' + c.id + '">' +
          '<div class="wx-avatar">' + contactAvatarHTML(c) + "</div>" +
          '<div class="wx-main"><div class="wx-top"><span class="wx-name">' + esc(A().contactName(c)) + "</span>" +
          '<span class="wx-time">' + esc(agoText(c.lastTs)) + "</span></div>" +
          '<div class="wx-sub">' + esc(previewText(m)) + "</div></div>" +
          (c.pending ? '<i class="wx-dot" aria-label="等待响应"></i>' : "") +
          "</div>";
      }).join("");
      arr.forEach(c => { loadContactAvatar(c).then(() => {
        // 已经离开会话列表（进入聊天页/退出软件）时不再重绘，避免覆盖聊天内容
        if (!list.isConnected) return;
        const box = list.querySelector('.wx-item[data-id="' + c.id + '"] .wx-avatar');
        if (box && c.avatarKey && avatarCache[c.avatarKey]) box.innerHTML = '<img src="' + avatarCache[c.avatarKey] + '" alt=""/>';
      }); });
      list.querySelectorAll(".wx-item").forEach(el => {
        el.onclick = () => {
          // 长按刚触发过就忽略这次点击，避免编辑人设后又被当成进入聊天页
          if (el._holdFired) { el._holdFired = false; return; }
          const c = A().contact(el.dataset.id);
          if (c) renderChatPage(body, c);
        };
        // 长按会话：编辑 / 删除人设（计时器必须走 later/stop，否则进入聊天页后仍会重绘会话列表）
        let hold = null;
        el._holdFired = false;
        const clearHold = () => { if (hold != null) { stop(hold); hold = null; } };
        el.oncontextmenu = e => { e.preventDefault(); };
        el.ontouchstart = () => {
          clearHold();
          hold = later(() => {
            hold = null;
            el._holdFired = true;
            const c = A().contact(el.dataset.id);
            if (c) openContactEditor(c, () => renderConversationList(body));
          }, 550);
        };
        el.ontouchend = clearHold;
        el.ontouchmove = clearHold;
        el.ontouchcancel = clearHold;
      });
    };
    draw();

    // 右上角“＋”：创建人设（姓名 / 备注 / 角色设定 / 世界书绑定）
    const header = document.getElementById("app-layer").querySelector(".app-header");
    if (header && !header.querySelector(".wx-add")) {
      const btn = document.createElement("button");
      btn.className = "wx-add";
      btn.type = "button";
      btn.setAttribute("aria-label", "创建人设");
      btn.innerHTML = '<svg class="ico"><use href="#i-plus"/></svg>';
      btn.onclick = () => openPersonaForm(() => { draw(); });
      header.appendChild(btn);
    }
  }

  /* ================= 聊天背景（每个联系人一张图） ================= */
  const bgCache = {};
  async function loadChatBg(c) {
    if (!c || !c.bgKey) return "";
    if (bgCache[c.id]) return bgCache[c.id];
    try {
      const blob = await A().mediaGet(c.bgKey);
      if (!blob) return "";
      bgCache[c.id] = await A().blobToDataURL(blob);
      return bgCache[c.id];
    } catch (e) { return ""; }
  }
  // 背景图缩到最长边 1280，避免原图太大影响加载
  function shrinkImage(file, maxSide) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onerror = () => reject(new Error("图片读取失败"));
      r.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("图片解析失败"));
        img.onload = () => {
          const side = Math.max(img.width, img.height) || 1;
          const k = side > maxSide ? maxSide / side : 1;
          const cv = document.createElement("canvas");
          cv.width = Math.max(1, Math.round(img.width * k));
          cv.height = Math.max(1, Math.round(img.height * k));
          const ctx = cv.getContext("2d");
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, cv.width, cv.height);
          ctx.drawImage(img, 0, 0, cv.width, cv.height);
          // gif 等画不出帧时退回原图
          try { resolve(cv.toDataURL("image/jpeg", 0.85)); } catch (e) { resolve(String(r.result)); }
        };
        img.src = String(r.result);
      };
      r.readAsDataURL(file);
    });
  }

  // 聊天页录音清理句柄（由 renderChatPage 内部赋值，退出/重绘时调用）
  // 必须是函数：首次进入聊天页时 renderChatPage 会先调它，写成 null 会抛 TypeError 导致输入框渲染不出来
  let stopRec = function () { };

  /* ================= 视图 2：聊天页 ================= */
  function renderChatPage(body, c) {
    clearAll();
    // 新一次进入聊天页：重新允许双语回译写回界面
    alive = true;
    // 新一次进入：渲染窗口回到默认大小，不把上次展开的几千条 DOM 背进来
    renderWindow = RENDER_WINDOW;
    const header = document.getElementById("app-layer").querySelector(".app-header");
    if (header) {
      const old = header.querySelector(".wx-add");
      if (old) old.remove();
      // 标题：只显示名字，水平居中，不再带副标题小字
      const title = header.querySelector("h2");
      if (title) title.textContent = A().contactName(c);
      // 聊天页右上角：只做聊天记录查找与删除，不在这里改人设
      if (!header.querySelector(".wx-more")) {
        const more = document.createElement("button");
        more.className = "wx-more";
        more.type = "button";
        more.setAttribute("aria-label", "聊天记录");
        more.innerHTML = '<svg class="ico"><use href="#i-more"/></svg>';
        header.appendChild(more);
        more.onclick = () => openChatRecordMenu(c, body);
      } else {
        header.querySelector(".wx-more").onclick = () => openChatRecordMenu(c, body);
      }
      header.querySelector(".app-back").onclick = () => {
        cleanHeader("聊天");
        renderConversationList(body);
      };
      drawChatLevelBadge(c);
    }

    body.innerHTML = '';
    // 先结束上一份页面留下的录音状态，再清空内容（顺序不能反）
    if (typeof stopRec === "function") stopRec();
    body.className = "app-body wx-chat-body";
    if (header) header.classList.add("wx-header");
    // 头像形状：进入聊天页时按 localStorage 里的设置立即生效
    applyAvatarShape();
    // 聊天字体：进入聊天页时按上次选择恢复字体族与字号（字体文件从 IndexedDB 异步读回）
    applyChatFont();
    restoreChatFont();
    // 告知生图面板当前会话：从“＋→生图”发出的图默认发到这个会话，而不是第一个联系人
    if (window.ImageGen && window.ImageGen.setCurrentContact) { try { window.ImageGen.setCurrentContact(c.id); } catch (e) { /* 生图模块未加载时忽略 */ } }
    body.style.padding = "0";
    body.style.display = "flex";
    body.style.flexDirection = "column";
    // 自定义聊天背景（右上角“···”里设置）
    loadChatBg(c).then(url => {
      if (!url || !body.isConnected) return;
      body.style.setProperty("--wx-bg", 'url("' + url + '")');
      body.classList.add("has-bg");
    });
    body.innerHTML =
      '<div class="chat-body wx-msgs" id="wx-msgs"></div>' +
      '<div class="chat-input wx-input">' +
      '<div class="wx-quote-bar hidden"><span class="wq-tag">引用</span><span class="wq-text"></span><button type="button" class="wq-close" aria-label="取消引用">×</button></div>' +
      '<button type="button" class="wx-voice-toggle" id="wx-voice-toggle" aria-label="语音输入"><svg class="ico"><use href="#i-voice"/></svg></button>' +
      '<input type="text" id="wx-text" placeholder="说点什么…" maxlength="500"/>' +
      '<button type="button" class="wx-hold hidden" id="wx-hold">按住 说话</button>' +
      '<button type="button" class="wx-plus" id="wx-plus" aria-label="功能栏"><svg class="ico"><use href="#i-plus"/></svg></button>' +
      '<button type="button" class="wx-respond" id="wx-respond" disabled>响应</button>' +
      '<button type="button" class="send-btn" id="wx-send" aria-label="发送"><svg class="ico"><use href="#i-send"/></svg></button>' +
      "</div>" +
      // 功能栏 / 表情包面板放在输入框下方，点“＋”后向下展开，不遮住聊天内容
      '<div class="wx-panel hidden" id="wx-panel"></div>' +
      '<div class="wx-sticker hidden" id="wx-sticker"></div>' +
      // 情绪呼吸环境光：绝对定位空层，不接事件，不影响输入框与按钮点击
      '<div id="mood-overlay" aria-hidden="true"></div>';

    const moodOverlay = body.querySelector("#mood-overlay");
    const msgs = body.querySelector("#wx-msgs");
    const inp = body.querySelector("#wx-text");

    /* ---------- 情绪呼吸环境光：隐藏标签优先，关键词兜底，3.5s 自动息灯 ---------- */
    const MOOD_CLASS = { happy: "happy", love: "love", flirty: "flirty", sad: "sad", angry: "angry", excited: "excited" };
    // 隐藏标签只认行尾那一个（允许后面跟空白），避免把正文中间的示例当成指令
    const MOOD_TAG_RE = /[\[［【]\s*(?:mood|情绪|Mood)\s*[:：]\s*([A-Za-z\u4e00-\u9fa5]{1,8})\s*[\]］】]\s*$/;
    const MOOD_ALIAS = {
      "开心": "happy", "高兴": "happy", "快乐": "happy", "哈哈": "happy",
      "爱意": "love", "爱": "love", "喜欢": "love", "想你": "love", "宝贝": "love",
      "暧昧": "flirty", "害羞": "flirty", "亲亲": "flirty",
      "难过": "sad", "伤心": "sad", "委屈": "sad", "累": "sad",
      "生气": "angry", "吃醋": "angry", "哼": "angry",
      "兴奋": "excited", "惊喜": "excited", "激动": "excited"
    };
    // 兜底关键词按优先级排：先强情绪（爱/气/难过），再一般情绪，避免“哈哈哈我好想你”只判成开心
    const MOOD_KEYWORDS = [
      ["love", /\b(love|darling|baby)\b|爱你|喜欢你|好想你|想你|宝贝|亲亲|抱一下/i],
      ["flirty", /暧昧|害羞|脸红|撩/i],
      ["angry", /生气|气死|吃醋|哼|别理我|烦死|讨厌/i],
      ["sad", /难过|伤心|委屈|心酸|好累|累了|哭了|想哭|失落|孤单/i],
      ["excited", /兴奋|惊喜|哇塞|天呐|真的吗|不敢相信/i],
      ["happy", /开心|高兴|哈哈|嘿嘿|笑死|太棒|好耶/i]
    ];
    let moodTimer = null;
    function clearMoodGlow() {
      if (moodTimer != null) { stop(moodTimer); moodTimer = null; }
      if (!moodOverlay) return;
      for (const k in MOOD_CLASS) moodOverlay.classList.remove(k);
      moodOverlay.classList.remove("on");
    }
    // 识别情绪并剔掉隐藏标签；返回的 text 是洗干净的正文，绝不能带标签上屏
    function pickMood(text) {
      const t = String(text == null ? "" : text);
      const m = t.match(MOOD_TAG_RE);
      if (m) {
        const raw = m[1].trim();
        const key = MOOD_ALIAS[raw] || (/^[A-Za-z]+$/.test(raw) ? raw.toLowerCase() : "");
        return { mood: MOOD_CLASS[key] ? key : "", text: t.slice(0, m.index).replace(/\s+$/, "") };
      }
      for (const pair of MOOD_KEYWORDS) { if (pair[1].test(t)) return { mood: pair[0], text: t }; }
      return { mood: "", text: t };
    }
    // 连续回复时先清旧类名再重新计时，避免动画叠加卡顿
    function applyMoodGlow(mood) {
      clearMoodGlow();
      if (!moodOverlay || !MOOD_CLASS[mood]) return;
      moodOverlay.classList.add(mood, "on");
      moodTimer = later(() => {
        moodTimer = null;
        if (!moodOverlay) return;
        moodOverlay.classList.remove(mood);
        moodOverlay.classList.remove("on");
      }, 3500);
    }
    // 离开聊天页（返回列表/退出应用）时停掉计时器，避免在别的页面里空转
    try {
      const moodGuard = new MutationObserver(() => { if (!body.isConnected) clearMoodGlow(); });
      moodGuard.observe(body.parentNode || document.body, { childList: true });
    } catch (e) { /* 不支持时只靠 3.5s 自动息灯 */ }
    const respondBtn = body.querySelector("#wx-respond");
    const panel = body.querySelector("#wx-panel");
    const holdBtn = body.querySelector("#wx-hold");
    const voiceToggle = body.querySelector("#wx-voice-toggle");
    const stickerBox = body.querySelector("#wx-sticker");

    /* ---------- 消息渲染 ---------- */
    // true 时多气泡一次性还原（历史回显/重绘），不重播逐条延迟
    let instantDraw = false;
    // 正在加载更早：这一轮重绘不能贴底，否则刚补的历史会被滚回底部抵消
    let loadingEarlier = false;
    function draw() {
      const list = c.messages || (c.messages = []);
      // 本轮情绪：只看刚生成的这条 TA 回复；渲染前先剔掉隐藏标签再触发呼吸光晕
      const lastTa = list.length ? list[list.length - 1] : null;
      if (lastTa && lastTa.role === "ta" && lastTa.text) {
        const hit = pickMood(lastTa.text);
        if (hit.text !== lastTa.text) lastTa.text = hit.text;
        applyMoodGlow(hit.mood);
      } else {
        clearMoodGlow();
      }
      // 重绘前清掉待插入的分段气泡任务：本轮 DOM 由下面统一生成，避免重复上屏
      clearPendingBubbles();
      instantDraw = true;
      // 只渲染窗口内的消息：窗口起点之前的历史不建 DOM，也不绑事件
      const winStart = Math.max(0, list.length - renderWindow);
      let html = "", lastTs = 0;
      if (winStart > 0) {
        html += '<button type="button" class="wx-load-more" id="wx-load-more">加载更早的 ' +
          Math.min(RENDER_STEP, winStart) + " 条（共 " + list.length + " 条）</button>";
      }
      for (let i = winStart; i < list.length; i++) {
        const m = list[i];
        if (m.ts && m.ts - lastTs > 5 * 60000) {
          html += '<div class="wx-time-div">' + esc(dividerText(m.ts)) + "</div>";
          lastTs = m.ts;
        }
        if (m.role === "ta" && m.kind !== "text" && m.kind != null) {
          html += msgHTML(m);
          continue;
        }
        // TA 的文字回复：按 @@BUBBLE@@ 拆成多个兄弟气泡；存档里保留原始分段文本
        // 分段气泡的译文只取本段自己的中文（bilingualParts[i].trans），不共用整条消息的合并译文
      // 先清掉旧存档里残留的分隔符，避免把分隔符当成一条“内容气泡”
        const parts = m.role === "ta" ? (Array.isArray(m.bubbles) && m.bubbles.length > 1 ? m.bubbles : splitBubbles(scrubBubbleSep(m.text))) : null;
        if (parts && parts.length > 1) {
          if (!Array.isArray(m.bubbles) || m.bubbles.length !== parts.length) m.bubbles = parts;
          // 分段槽位与原文一一对应；旧存档里整条合并的 m.trans 不再归到某一段，
          // 先清掉避免被当成第一段的译文，后续由逐段补译重新对应
          if (!Array.isArray(m.bilingualParts) || m.bilingualParts.length !== parts.length) {
            m.bilingualParts = parts.map(t => ({ text: t, trans: "" }));
          }
          html += msgHTML(m, { text: parts[0], mid: m.id, partIndex: 0 });
          // 历史回显 / 重绘按保存的分段一次性还原；新回复由 queueBubbles 逐条上屏
          if (!instantDraw) queueBubbles(m, parts);
          continue;
        }
        html += msgHTML(m);
      }
      if (!list.length) {
        html = '<div class="wx-hint">还没有聊天。发条消息，然后点“响应”让 ' + esc(A().contactName(c)) + " 开口。</div>";
      }
      msgs.innerHTML = html;
      instantDraw = false;
      // “加载更早”：先记下原来第一条的屏内位置，插入后把滚动补回去，避免画面跳到顶部
      const moreBtn = msgs.querySelector("#wx-load-more");
      if (moreBtn) moreBtn.onclick = () => {
        const keep = msgs.querySelector(".wx-row");
        const keepTop = keep ? keep.getBoundingClientRect().top : 0;
        renderWindow += RENDER_STEP;
        loadingEarlier = true;
        draw();
        loadingEarlier = false;
        const anchor = msgs.querySelector(".wx-row");
        if (anchor) msgs.scrollTop += anchor.getBoundingClientRect().top - keepTop;
      };
      // 语音 / 图片 / 表情包的异步内容绑定，以及长按菜单
      bindMsgEvents();
      bindMsgLongPress();
      // 加载更早时保持原位；其余重绘（发消息/新回复）贴到底部
      if (!loadingEarlier) msgs.scrollTop = msgs.scrollHeight;
      respondBtn.disabled = !c.pending;
      respondBtn.classList.toggle("armed", !!c.pending);
      respondBtn.textContent = c.pending ? "响应" : "待你发言";
      // 自动回复模式下隐藏“响应”键，避免与自动回复重复触发；关自动时自动恢复
      respondBtn.classList.toggle("hidden", replyModeOf(c) === "auto");
      // 接口未设置时给出可见提醒（点响应也会再次提醒并跳转设置）
      const noApi = window.AI && window.AI.apiReady && !window.AI.apiReady(S());
      respondBtn.classList.toggle("need-api", !!noApi);
      respondBtn.title = noApi ? window.AI.apiBlockReason(S()) + "，点一下设置接口" : "点一下让 TA 回复";
      syncProbe();
    }
    /* ---------- 分段气泡逐条上屏：真人式“隔几秒再发一条” ----------
       · 第 1 条已由 draw() 的主气泡立即显示；这里只负责第 2 条起
       · 每条出现前先显示“对方正在输入…”，间隔按字数微调（500 + 字数×25，限 600～1800ms）
       · 每次排队带唯一 queueId；重绘、重新生成、离开聊天页都会取消旧队列与输入提示 */
    let bubbleQueueId = 0;
    // 逐段上屏的间隔：400～800ms，字数多的稍等久一点，保留“连发几条”的节奏感
    function bubbleGap(text) { return Math.max(400, Math.min(800, 400 + String(text || "").length * 12)); }
    function queueBubbles(m, parts) {
      const myQueue = ++bubbleQueueId;
      // 先清掉上一条回复还没走完的定时任务，避免两拨气泡交叉上屏
      clearPendingBubbles();
      const next = i => {
        if (myQueue !== bubbleQueueId || !alive || !body.isConnected || !msgs.isConnected) return;
        if (!c.messages.includes(m)) return;
        const key = m.id + "#" + i;
        const text = String(parts[i] || "");
        const delay = bubbleGap(text);
        showTyping();
        const t = later(() => {
          pendingBubbles.delete(key);
          if (myQueue !== bubbleQueueId || !alive || !body.isConnected || !msgs.isConnected) return;
          if (!c.messages.includes(m)) return;
          if (msgs.querySelector("[data-mid=\"" + (m.id + "_" + i) + "\"]")) return;
          hideTyping();
          const sub = Object.assign({}, m, { text: parts[i], bubbles: null });
          const rowHtml = msgHTML(sub, { text: parts[i], partIndex: i }) || "";
          // 锚点用消息主行 data-mid，避免时间分隔行导致插错位
          const anchor = msgs.querySelector("[data-mid=\"" + m.id + "\"]");
          if (!anchor) return;
          const tmp = document.createElement("div");
          tmp.innerHTML = rowHtml;
          const node = tmp.firstElementChild;
          if (!node) return;
          node.classList.add("wx-bub-in");
          node.dataset.mid = m.id + "_" + i;
          // 接到同一条消息已插入兄弟气泡的后面
          let ref = anchor;
          let sib = ref.nextSibling;
          while (sib && sib.dataset && sib.dataset.mid && sib.dataset.mid.indexOf(m.id + "_") === 0) {
            ref = sib;
            sib = sib.nextSibling;
          }
          if (ref.parentNode === msgs) ref.parentNode.insertBefore(node, ref.nextSibling);
          else msgs.appendChild(node);
          bindMsgEvents();
          bindMsgLongPress();
          msgs.scrollTop = msgs.scrollHeight;
          if (i + 1 < parts.length) next(i + 1);
        }, delay);
        pendingBubbles.set(key, t);
      };
      next(1);
    }
    // 只读状态探针：把会话状态写成 data-* 属性，方便调试与自动检查（无副作用）
    // 探针节点由聊天页固定持有，不会被消息重绘清掉
    const probe = document.createElement("div");
    probe.className = "wx-probe hidden";
    body.appendChild(probe);
    function syncProbe() {
      const p = probe;
      const list = c.messages || [];
      p.dataset.name = c.name || "";
      p.dataset.remark = c.remark || "";
      p.dataset.role = c.role ? "1" : "";
      p.dataset.pending = c.pending ? "1" : "0";
      p.dataset.replyMode = replyModeOf(c);
      p.dataset.replyDelay = String(replyDelayOf(c));
      p.dataset.respondDisabled = respondBtn.disabled ? "1" : "0";
      p.dataset.respondHidden = respondBtn.classList.contains("hidden") ? "1" : "0";
      p.dataset.ta = String(list.filter(m => m.role === "ta" && m.text).length);
      p.dataset.voice = String(list.filter(m => m.kind === "voice").length);
      p.dataset.sticker = String(list.filter(m => m.kind === "sticker").length);
      p.dataset.stickers = String((S().stickers || []).length);
      p.dataset.hold = rec.active ? "rec" : (document.querySelector("#vp-text") ? "sheet" : (voiceMode ? "voice" : "text"));
      p.dataset.bg = c.bgKey ? "1" : "0";
    }
    function msgHTML(m, opts) {
      // opts.text：多气泡渲染时只覆盖显示文本，不改写消息对象（存档仍保存原始分段文本）
      // opts.partIndex：当前是第几段，用来取本段自己的中文译文
      if (opts && typeof opts.text === "string") m = Object.assign({}, m, { text: opts.text, bubbles: null });
      const partIndex = opts && typeof opts.partIndex === "number" ? opts.partIndex : -1;
      const midAttr = opts && opts.mid ? " data-mid=\"" + esc(opts.mid) + "\"" : "";
      if (m.role === "sys") return '<div class="msg sys">' + esc(m.text) + "</div>";
      const mine = m.role === "me";
      // 译文只在文字气泡分支里赋值；非文字消息（图片/表情/语音等）统一为空
      let transText = "";
      const who = mine ? "" : '<div class="wx-avatar sm' + (A().avatarShape && A().avatarShape() === "circle" ? " avatar-round" : "") + '">' + contactAvatarHTML(c) + "</div>";
      // “我”这一侧必须用关于我里设的头像（userAvatarHTML）；avatarHTML 是 TA 的头像，用错了就会“换了没反应”
      const tail = mine ? A().userAvatarHTML("sm") : "";
      let bubble;
      if (m.kind === "voice") {
        const w = Math.min(190, 60 + (m.secs || 1) * 3);
        bubble = '<div class="msg wx-voice' + (mine ? " me" : " ta") + '" data-voice="' + esc(m.id) + '" style="width:' + w + 'px">' +
          '<span class="wv-icon"><svg class="ico"><use href="#i-voice"/></svg></span>' +
          '<span class="wv-wave"><i></i><i></i><i></i><i></i></span>' +
          '<span class="wv-secs">' + (m.secs || 1) + "″</span></div>";
      } else if (m.kind === "sticker") {
        // 只留大图：名字已经写进 alt，不再在气泡下方重复显示一行文字
        bubble = '<div class="msg wx-stk' + (mine ? " me" : " ta") + '" data-sticker="' + esc(m.id) + '">' +
          (m.key ? '<img class="stk-img" data-key="' + esc(m.key) + '" alt="' + esc(m.name || "表情包") + '"/>' : '<span class="stk-miss">表情包已丢失</span>') + "</div>";
      } else if (m.kind === "image") {
        bubble = '<div class="msg wx-imgwrap' + (mine ? " me" : " ta") + '">' +
          '<img class="wx-img" data-key="' + esc(m.key || "") + '" alt="图片"/>' +
          '<span class="wx-img-tip">图片加载中…</span></div>';
      } else if (m.kind === "location") {
        bubble = '<div class="msg wx-loc' + (mine ? " me" : " ta") + '">' +
          '<div class="wl-head"><b>' + esc(m.place || "位置") + "</b></div>" +
          '<div class="wl-addr">' + esc(m.addr || "详细地址未填写") + "</div>" +
          '<div class="wl-map"><span class="wl-grid"></span><span class="wl-road"></span><span class="wl-road v"></span>' +
          '<svg class="ico wl-pin"><use href="#i-pin"/></svg>' +
          '<svg class="ico wl-corner"><use href="#i-pin"/></svg></div></div>';
      } else if (m.kind === "packet" || m.kind === "gift" || m.kind === "transfer") {
        const cfg = MONEY_META[m.kind] || MONEY_META.packet;
        // 红包与转账可领取：未领取时可点击，领取后显示领取人头像与名称
        const claimable = m.kind !== "gift";
        const st = claimable ? (m.status || "pending") : "";
        const got = st === "received";
        const back = st === "returned";
        const whoName = m.claimedBy === "ta" ? (m.claimName || A().contactName(c) || "TA") : "我";
        // 领取人头像：TA 用联系人头像（异步从 IndexedDB 取），我用“关于我”里的头像
        const avHTML = m.claimedBy === "ta"
          ? '<span class="wm-claim-av" data-claim-av="ta"></span>'
          : (A().userAvatarHTML ? A().userAvatarHTML("wm-claim-av") : '<span class="wm-claim-av">我</span>');
        const claimRow = got
          ? '<span class="wm-claim">' + avHTML + '<b>' + esc(whoName) + "</b>" + (back ? '<i class="wm-back">未领取</i>' : "") + "</span>"
          : back
            ? '<span class="wm-claim"><i class="wm-back">未领取</i></span>'
            : claimable
              ? '<span class="wm-claim wm-todo">' + (mine ? "等待对方领取" : "点一下领取") + "</span>"
              : "";
        // 微信式结构：图标在左，中间祝福语/金额，右下角小字标类型与状态；配色全部走主题变量
        const statusTxt = moneyStatusText(m, mine);
        bubble = '<div class="msg wx-money ' + cfg.cls + (mine ? " me" : " ta") + (claimable ? " claimable" : "") + (got ? " got" : "") + (back ? " back" : "") + '"' +
          (claimable ? ' data-claim="' + esc(m.id) + '" role="button" tabindex="0"' : "") + ">" +
          '<span class="wm-ico"><svg class="ico"><use href="#' + cfg.icon + '"/></svg></span>' +
          '<span class="wm-main"><b>' + esc(m.bless || cfg.tip) + "</b><span>" + esc(cfg.title(m)) + "</span>" +
          claimRow + "</span>" +
          '<span class="wm-foot"><i>' + cfg.noun + "</i>" + (statusTxt ? '<em>' + esc(statusTxt) + "</em>" : "") + "</span></div>";
      } else if (m.kind === "fav") {
        bubble = '<div class="msg wx-favmsg' + (mine ? " me" : " ta") + '">' +
          '<div class="wfv">' + esc(m.text) + "</div>" +
          '<div class="wft"><svg class="ico"><use href="#i-star"/></svg><span>' + esc(m.title || "收藏") + "</span></div></div>";
      } else if (m.kind === "express") {
        // 咪嗷物流：用户反向寄件时生成的物流卡片（虚拟单号，不接真实接口）
        bubble = '<div class="msg wx-express' + (mine ? " me" : " ta") + '">' +
          '<div class="we-head"><span class="we-ico"><svg class="ico"><use href="#i-express"/></svg></span>' +
          '<b>' + esc(m.goods || "包裹") + "</b><span class=\"we-tag\">" + esc(m.company || "快递") + "</span></div>" +
          '<div class="we-rows">' +
          '<span>运单号</span><i>' + esc(m.waybill || "—") + "</i>" +
          '<span>取件码</span><i>' + esc(m.code || "—") + "</i>" +
          "</div>" +
          (m.note ? '<div class="we-note">' + esc(m.note) + "</div>" : "") +
          '<div class="we-foot">咪嗷物流 · 已寄出</div></div>';
      } else if (m.kind === "call") {
        bubble = '<div class="msg wx-callmsg' + (mine ? " me" : " ta") + '">' +
          '<span>' + esc(callText(m)) + "</span>" +
          '<span class="wc-ico"><svg class="ico"><use href="#' + (m.video ? "i-video" : "i-call") + '"/></svg></span></div>';
      } else {
        // 上屏前再清洗一次：分隔符本身绝不进 innerHTML，原文只放主气泡，译文只放下方小字
        // 分段气泡的显示文本已不含分隔符；仍走清洗以去掉旁白与泄漏，最后再兜底刷一次分隔符
        const clean = (window.AI && window.AI.sanitizeReply)
          ? window.AI.sanitizeReply(scrubBubbleSep(m.text))
          : { text: scrubBubbleSep(m.text), trans: "" };
        const bodyText = scrubBubbleSep(clean.text || "");
        // 分段气泡只取本段自己的中文；单气泡（partIndex<0）才用整条消息的译文
        const ownTrans = partIndex >= 0 ? bubbleTransAt(m, partIndex) : "";
        transText = ownTrans || (partIndex >= 0 ? "" : (m.trans || scrubBubbleSep(clean.trans || "")));
        // 原文单独包在 .msg-original 里：TTS 只读这块纯外语原文，绝不把中文翻译传进去
        bubble = '<div class="msg ' + (mine ? "me" : "ta") + '">' + '<div class="msg-original">' + esc(bodyText) + "</div>" +
          // 对方文字气泡：纯 SVG 播放三角形，点一下朗读这条消息（不使用任何 Emoji 字符）
          (mine ? "" : '<button type="button" class="tts-play" data-tts="' + esc(m.id) + '" aria-label="播放语音">' +
            '<svg class="tts-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.2 19 12 8 18.8z"/></svg>' +
            "</button>") +
          "</div>";
        // 清洗顺带拆出了中文译文，而消息上还没写回时，补一份到消息数据里，保证一条回复只有一个气泡
        if (!mine && !m.trans && clean.trans && partIndex < 0) { m.trans = clean.trans; m.transLang = "中文"; }
        // 旧存档里可能存着带标记的原文：就地洗成干净文本写回，下次不再重复拆，也不会再被误判成多条
        // 旧存档里可能存着带标记的原文：就地洗成干净文本写回（多气泡只改当前显示副本，不动存档分段）
        if (!mine && !Array.isArray(m.bubbles) && bodyText !== String(m.text == null ? "" : m.text)) { m.text = bodyText; A().save(); }
        // 只有双语会话才需要中文译文；分段气泡已有本段译文时不再标记失败
        if (!mine && c.bilingual && !transText && !m.transPending) m.transFailed = true;
      }
      // 双语回复：虚线分隔后附斜体中文，不改变 .wx-row 的子节点结构
      if (!mine && m.kind !== "image" && m.kind !== "sticker") {
        const tr = (typeof transText === "string" ? transText : "") || m.trans || "";
        if (tr) {
          bubble = bubble.replace(/<\/div>\s*$/, '<span class="wx-trans msg-translation"><span class="wt-line"></span><span class="wt-text">' + esc(tr) + "</span></span></div>");
        } else if (m.transPending) {
          // 正在回译：先给出可见占位，避免用户以为双语没生效
          bubble = bubble.replace(/<\/div>\s*$/, '<span class="wx-trans msg-translation"><span class="wt-line"></span><span class="wt-text wt-wait">中文翻译中…</span></span></div>');
        } else if (m.transFailed) {
          // 模型这次没按格式带中文：只留虚线分隔，不再摆橙色“补译”块，避免破坏气泡观感
          bubble = bubble.replace(/<\/div>\s*$/, '<span class="wx-trans msg-translation"><span class="wt-line"></span><button type="button" class="wt-retry" data-retry-trans="' + esc(m.id) + '" hidden>补译</button></span></div>');
        }
      }
      // 引用块作为气泡的子节点，不改变 .wx-row 的子节点结构（避免影响语音展开与查找定位）
      if (m.quote) {
        bubble = bubble.replace(/<\/div>\s*$/, '<div class="wx-quote">' +
          '<span class="wq-who">' + esc(m.quote.who || "TA") + "</span>" +
          '<span class="wq-txt">' + esc(m.quote.text || "") + "</span></div></div>");
      }
      return '<div class="wx-row' + (mine ? " mine" : "") + '"' + midAttr + '">' + who + bubble + tail + "</div>";
    }
    // 语音 / 表情包的异步内容绑定
    function bindMsgEvents() {
      // 语音：点击播放时长动画，并向下展开显示语音内容
      msgs.querySelectorAll(".wx-voice").forEach(el => {
        el.onclick = () => {
          const m = c.messages.find(x => x.id === el.dataset.voice);
          if (!m) return;
          playVoice(el, m);
        };
      });
      // 双语补译：只有模型没自带中文的气泡才会出现这个按钮
      msgs.querySelectorAll("[data-retry-trans]").forEach(btn => {
        btn.onclick = ev => { ev.stopPropagation(); translateMsg(btn.dataset.retryTrans); };
      });
      // 语音合成：只把气泡里 .msg-original 的纯外语原文交给 TTS，绝不把中文翻译传进去
      msgs.querySelectorAll("[data-tts]").forEach(btn => {
        btn.onclick = ev => {
          ev.stopPropagation();
          const bubble = btn.closest(".msg");
          const orig = bubble ? bubble.querySelector(".msg-original") : null;
          // 防错：旧消息或异常结构下 .msg-original 可能不存在，回退到消息数据里的原文（仍不含译文）
          let txt = orig ? (orig.textContent || "").trim() : "";
          if (!txt) {
            const m = c.messages.find(x => x.id === btn.dataset.tts);
            txt = m ? String(m.text || "").trim() : "";
          }
          // 结果写成 data-* 探针：toast 几秒就消失，不能依赖它判断是否真的调用过
          btn.dataset.ttsText = txt;
          try {
            const r = window.TTS.playTTS(txt, btn);
            if (r && r.catch) r.then(ok => { btn.dataset.ttsResult = ok ? "ok" : "fail"; }).catch(() => { btn.dataset.ttsResult = "fail"; });
          } catch (e) { console.error("[TTS] 播放按钮异常", e); btn.dataset.ttsResult = "error"; }
        };
      });
      // 红包 / 转账：未领取时点一下走领取流程（TA 发的我领，我发的由 TA 领）
      msgs.querySelectorAll("[data-claim]").forEach(el => {
        el.onclick = () => openClaimSheet(el.dataset.claim);
      });
      // 领取人头像（TA 那一侧）：从联系人头像缓存里填
      msgs.querySelectorAll('[data-claim-av="ta"]').forEach(sp => {
        if (sp.dataset.done) return;
        sp.dataset.done = "1";
        const html = contactAvatarHTML(c);
        sp.innerHTML = html;
        if (c.avatarKey) loadContactAvatar(c).then(() => { sp.innerHTML = contactAvatarHTML(c); });
      });
      // 表情包图片从 IndexedDB 取回
      msgs.querySelectorAll(".stk-img").forEach(img => {
        if (img.dataset.loaded) return;
        img.dataset.loaded = "1";
        A().mediaGet(img.dataset.key).then(blob => {
          if (blob) return A().blobToDataURL(blob);
        }).then(url => { if (url) img.src = url; }).catch(() => {});
      });
      // 图片消息：取回内容 + 点击放大
      fillChatImg(msgs, imgCache);
      msgs.querySelectorAll(".wx-imgwrap").forEach(el => {
        const tip = el.querySelector(".wx-img-tip");
        const img = el.querySelector(".wx-img");
        if (!tip || !img) return;
        const done = () => { tip.classList.add("hidden"); img.classList.add("ready"); };
        if (img.getAttribute("src")) done();
        else {
          img.onload = done;
          img.onerror = () => { tip.textContent = "图片已丢失"; };
        }
      });
      bindImageZoom(msgs);
    }

    /* ---------- 模拟语音播放 ---------- */
    function playVoice(el, m) {
      if (voicePlayer.timer) { clearInterval(voicePlayer.timer); voicePlayer.timer = null; }
      if (voicePlayer.el && voicePlayer.el !== el) voicePlayer.el.classList.remove("playing");
      el.classList.add("playing");
      voicePlayer.el = el;
      const secs = Math.max(1, Math.min(60, m.secs || 1));
      showVoiceContent(m);
      const t0 = Date.now();
      voicePlayer.timer = setInterval(() => {
        if (Date.now() - t0 >= secs * 1000) {
          clearInterval(voicePlayer.timer); voicePlayer.timer = null;
          el.classList.remove("playing");
          if (voicePlayer.el === el) voicePlayer.el = null;
        }
      }, 120);
    }
    // 语音内容：在语音气泡下方展开一条小字（模拟“转成文字”）
    function showVoiceContent(m) {
      const row = m && m.id ? msgs.querySelector('[data-voice="' + m.id + '"]') : null;
      const wrap = row ? row.closest(".wx-row") : null;
      if (!wrap) return;
      const old = wrap.parentNode.querySelector('.wv-caption[data-for="' + m.id + '"]');
      if (old) { old.remove(); return; }
      const cap = document.createElement("div");
      cap.className = "wv-caption";
      cap.dataset.for = m.id;
      cap.innerHTML = '<span class="wv-cap-tag">语音内容</span>' + esc(m.text || "（没有内容）");
      wrap.parentNode.insertBefore(cap, wrap.nextSibling);
    }

    /* ---------- 点击消息：在气泡旁弹小菜单（复制 / 引用 / 收藏 / 重新回复 / 编辑 / 删除） ---------- */
    function msgCopyable(m) {
      if (!m) return "";
      if (m.kind === "voice" || m.kind === "text" || m.kind === "fav") return m.text || "";
      if (m.kind === "sticker") return "[表情包] " + (m.name || "");
      return describeMsg(m);
    }
    // 只有纯文字气泡才能被改写 / 让 TA 重答：图片、红包、位置这类卡片改了也没意义
    function msgEditable(m) {
      return !!m && m.role !== "sys" && (!m.kind || m.kind === "text");
    }
    function bindMsgLongPress() {
      // 自己的和 TA 的消息都支持点击弹菜单（引用/删除对双方都有效，复制/收藏只对有内容的消息开放）
      msgs.querySelectorAll(".wx-row .msg").forEach(bubble => {
        if (bubble.dataset.lped) return;
        if (bubble.classList.contains("sys")) return;
        bubble.dataset.lped = "1";
        // 点气泡就弹菜单；气泡内部的按钮（朗读 / 补译 / 领取）与图片放大自己处理，不抢它们的点击
        bubble.addEventListener("click", e => {
          if (e.target.closest("button, a, input, textarea, img")) return;
          e.preventDefault();
          openMsgMenu(bubble);
        });
        // 桌面预览里右键仍然弹同一个菜单，不弹浏览器原生菜单
        bubble.addEventListener("contextmenu", e => { e.preventDefault(); openMsgMenu(bubble); });
      });
    }
    // 找到气泡对应的消息对象与它在数组里的下标：优先用主气泡的 data-mid 查 id，
    // 窗口渲染后 DOM 只剩最近一段，再靠“只数 .wx-row”数下标会整体偏移
    function locateMsg(bubble) {
      const row = bubble.closest(".wx-row");
      if (!row) return { m: null, idx: -1 };
      const list = c.messages || [];
      const mid = row.dataset && row.dataset.mid ? String(row.dataset.mid) : "";
      // 分段兄弟气泡的 data-mid 是“消息id_序号”，取主 id；主气泡就是消息 id
      const key = mid.indexOf("_") > 0 ? mid.slice(0, mid.indexOf("_")) : mid;
      if (key) {
        for (let i = list.length - 1; i >= 0; i--) {
          if (String(list[i].id) === key) return { m: list[i], idx: i };
        }
      }
      return { m: null, idx: -1 };
    }
    /* ---------- 气泡旁的就近小菜单 ----------
       不再用底部大弹层：菜单贴在气泡上方/下方，箭头指向气泡，点空白或滚动就收起 */
    let openMenu = null;
    function closeMsgMenu() {
      if (!openMenu) return;
      const pop = openMenu;
      openMenu = null;
      // 菜单自己触发的动作也会先收起菜单，这里先拆掉全局监听，避免本次 click 被再处理一次
      if (typeof pop._teardown === "function") pop._teardown();
      pop.remove();
    }
    function placeMsgMenu(pop, bubble) {
      const pad = 8, gap = 9;
      const b = bubble.getBoundingClientRect();
      const w = pop.offsetWidth, h = pop.offsetHeight;
      // 默认贴在气泡上方；上方放不下就换到下方；再不行落在气泡中间
      let top = b.top - gap - h;
      pop.classList.remove("below");
      if (top < pad) {
        top = b.bottom + gap;
        pop.classList.add("below");
        if (top + h > window.innerHeight - pad) top = Math.max(pad, (window.innerHeight - h) / 2);
      }
      let left = b.left + b.width / 2 - w / 2;
      left = Math.max(pad, Math.min(left, window.innerWidth - w - pad));
      pop.style.top = Math.round(top) + "px";
      pop.style.left = Math.round(left) + "px";
      // 箭头始终指向气泡中心（菜单被边界推开后也能对上）
      const ax = Math.max(14, Math.min(b.left + b.width / 2 - left, w - 14));
      pop.style.setProperty("--wx-menu-arrow", Math.round(ax) + "px");
    }
    function openMsgMenu(bubble) {
      const found = locateMsg(bubble);
      const m = found.m;
      if (!m) return;
      // 再点一次同一个气泡：收起菜单，不重复弹
      if (openMenu && openMenu.dataset.msgId === String(m.id)) { closeMsgMenu(); return; }
      closeMsgMenu();
      const mine = m.role === "me";
      const text = msgCopyable(m);
      const editable = msgEditable(m);
      const canRegen = !mine && m.role === "ta";
      const pop = document.createElement("div");
      pop.className = "wx-msg-pop";
      pop.dataset.msgId = String(m.id);
      pop.innerHTML =
        '<div class="wx-msg-menu">' +
        (text ? '<button type="button" data-act="copy"><svg class="ico"><use href="#i-download"/></svg>复制</button>' : "") +
        '<button type="button" data-act="quote"><svg class="ico"><use href="#i-chat-talk"/></svg>引用</button>' +
        (canRegen ? '<button type="button" data-act="regen"><svg class="ico"><use href="#i-refresh"/></svg>重新回复</button>' : "") +
        (editable ? '<button type="button" data-act="edit"><svg class="ico"><use href="#i-pen"/></svg>编辑</button>' : "") +
        (mine && text ? '<button type="button" data-act="fav"><svg class="ico"><use href="#i-star"/></svg>收藏</button>' : "") +
        '<button type="button" class="danger" data-act="del"><svg class="ico"><use href="#i-trash"/></svg>删除</button>' +
        "</div>";
      document.body.appendChild(pop);
      openMenu = pop;
      placeMsgMenu(pop, bubble);
      const close = () => closeMsgMenu();
      // 点菜单外任意处 / 滚动聊天区都收起；点菜单自身不关
      const onDoc = e => { if (!pop.contains(e.target)) close(); };
      const onScroll = () => close();
      document.addEventListener("click", onDoc, true);
      msgs.addEventListener("scroll", onScroll, { passive: true });
      pop._teardown = () => {
        document.removeEventListener("click", onDoc, true);
        msgs.removeEventListener("scroll", onScroll);
      };
      const pick = act => pop.querySelector('[data-act="' + act + '"]');
      const copyBtn = pick("copy");
      if (copyBtn) copyBtn.onclick = () => {
        close();
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text);
          A().toast("已复制");
        } catch (e) { A().toast("复制失败"); }
      };
      const quoteBtn = pick("quote");
      if (quoteBtn) quoteBtn.onclick = () => { close(); startQuote(m); };
      const regenBtn = pick("regen");
      if (regenBtn) regenBtn.onclick = () => { close(); regenerateMessage(found.idx, regenBtn); };
      const editBtn = pick("edit");
      if (editBtn) editBtn.onclick = () => { close(); openMsgEditor(m); };
      const favBtn = pick("fav");
      if (favBtn) favBtn.onclick = () => {
        close();
        A().toast(addFavorite(text, m.kind === "fav" ? m.title : "聊天记录") ? "已收藏，可在“+”→收藏里发出" : "这条消息没内容");
      };
      const delBtn = pick("del");
      if (delBtn) delBtn.onclick = () => {
        close();
        A().confirmDialog("删除这条消息？删除后无法恢复", () => deleteMessage(found.idx));
      };
    }

    /* ---------- 编辑回复：就地改写这条消息的文字 ---------- */
    function openMsgEditor(m) {
      const cur = String(m.text || "");
      const mask = makeSheet(
        '<h3>' + (m.role === "me" ? "编辑我的消息" : "编辑 TA 的回复") + "</h3>" +
        '<div class="sheet-fields">' +
        '<div class="field"><label>正文（保存后气泡里就显示这份文字）</label>' +
        '<textarea name="text" style="min-height:140px" maxlength="2000" placeholder="写点什么…"></textarea></div>' +
        (m.role !== "me" ? '<div class="field"><label>中文译文（可选，双语会话里显示在气泡下方）</label>' +
          '<textarea name="trans" style="min-height:70px" maxlength="2000" placeholder="留空则不显示译文"></textarea></div>' : "") +
        "</div>" +
        '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button><button class="btn" data-act="save">保存</button></div>'
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      const ta = mask.querySelector('[name="text"]');
      ta.value = cur;
      const tr = mask.querySelector('[name="trans"]');
      if (tr) tr.value = m.trans || "";
      mask.querySelector('[data-act="cancel"]').onclick = close;
      mask.querySelector('[data-act="save"]').onclick = () => {
        const text = ta.value.trim();
        if (!text) { A().toast("内容不能为空"); return; }
        m.text = text;
        if (m.role !== "me") {
          const t = tr ? tr.value.trim() : "";
          if (t) { m.trans = t; m.transLang = "中文"; }
          else { delete m.trans; delete m.transLang; }
          // 手动改写过就不再提示“补译”
          delete m.transFailed;
          delete m.transPending;
        }
        A().save();
        close();
        draw();
        A().toast("已保存");
      };
      later(() => { try { ta.focus(); } catch (e) { /* 某些 WebView 不允许自动聚焦，忽略 */ } }, 60);
    }

    /* ---------- 重新回复：让 TA 就同一个问题再答一次，新回复直接替掉旧的那条 ---------- */
    async function regenerateMessage(idx, btn) {
      if (responding) { A().toast("TA 正在回复，稍等一下"); return; }
      const list = c.messages || [];
      const m = list[idx];
      if (!m || m.role !== "ta") { A().toast("这条消息已经不存在了"); return; }
      if (!m || m.role !== "ta") { A().toast("这条消息已经不存在了"); return; }
      if (!m || m.role !== "ta") { A().toast("这条消息已经不存在了"); return; }
      if (needApi()) return;
      // 往前找到触发这条回复的那句用户消息
      let userMsg = null;
      for (let i = idx - 1; i >= 0; i--) {
        const x = list[i];
        if (x.role !== "me") continue;
        userMsg = x;
        break;
      }
      let userText = "";
      if (userMsg) {
        userText = describeMsg(userMsg) || userMsg.text || "";
        if (userMsg.kind === "image") userText = "（我发了一张图片给你）";
        if (userMsg.kind === "sticker") userText = "（我给你发了一个表情包：" + (userMsg.name || "无名") + "）";
      }
      if (!userText) { A().toast("这条回复没找到对应的提问，发条消息再让 TA 回吧"); return; }
      responding = true;
      if (btn) { btn.disabled = true; btn.textContent = "重新回复中…"; }
      showTyping();
      try {
        const gen = window.AI && window.AI.regenerateReply ? window.AI.regenerateReply : window.AI.generateReply;
        const res = await gen(userText, { contact: c, messages: c.messages, userTextId: userMsg ? userMsg.id : "" });
        hideTyping();
        if (!alive) { responding = false; return; }
        // 第一步先剖走资金决定标记，再进入情绪/表情包/分段/翻译/渲染
        const moneyDecisionInfo = takeMoneyDecision(res.text, res, userMsg);
        const moodInfo = extractMoodTag(moneyDecisionInfo.text);
        const mood = moodInfo.mood || detectMood(moodInfo.text);
        const stk = extractStickerCodes(moodInfo.text);
        const money = extractMoneyCodes(stk.text);
        const drawn = extractDrawPrompt(money.text);
        // 重答也走同一套“先分段、再逐段拆双语”，并按回复模式兜底拆条，与首次回复保持一致
        const replyParts = enforceBubbleCount(splitReplyParts(drawn.text));
        // 旧回复就地改写成新回复：位置不变，不会把后面的聊天记录顶掉
        applySplitToMsg(m, replyParts);
        // 重答的新回复逐条上屏，同时作废上一轮未走完的队列
        instantDraw = false;
        bubbleQueueId++;
        m.ts = Date.now();
        c.lastTs = Date.now();
        A().save();
        draw();
        applyMoodGlow(mood);
        responding = false;
        A().toast("已重新回复");
        // 重答里带的表情包 / 红包 / 生图暗号：接在这条回复后面，与首次回复一致
        if (stk.hits.length) {
          for (const s of stk.hits) c.messages.push({ id: A().uid(), role: "ta", kind: "sticker", key: s.key, name: s.name, text: "", ts: Date.now() });
          c.lastTs = Date.now();
          A().save();
          draw();
        }
        if (money.hits.length) {
          const taName = A().contactName(c) || "TA";
          for (const h of money.hits) {
            c.messages.push({
              id: A().uid(), role: "ta", kind: h.kind,
              amount: h.amount, bless: h.bless || (h.kind === "packet" ? "恭喜发财，大吉大利" : "给你花"),
              status: "pending", claimName: taName, text: "", ts: Date.now()
            });
          }
          c.lastTs = Date.now();
          A().save();
          draw();
        }
        if (c.bilingual && pendingTransSlots(m).length) { m.transFailed = true; A().save(); draw(); }
        if (drawn.prompt) sendDrawnImage(drawn.prompt, m.id, c.id);
      } catch (e) {
        hideTyping();
        responding = false;
        const msg = e && e.message ? e.message : "未知错误";
        settleMoneyOnFailure(userMsg);
        if (btn) { btn.disabled = false; btn.textContent = "重新回复"; }
        A().toast("重新回复失败：" + msg);
        if (/需要设置接口|未填写接口地址|未填写模型名|还没有填写/.test(msg)) {
          later(() => { try { A().openApp("api"); } catch (_) { /* 忽略 */ } }, 400);
        }
      }
    }

    /* ---------- 引用：输入框上方显示被引用内容，发出的消息带上引用块 ---------- */
    let quoting = null;
    const quoteBar = body.querySelector(".wx-quote-bar");
    const quoteText = quoteBar.querySelector(".wq-text");
    function quotePreview(m) {
      const who = m.role === "me" ? "我" : A().contactName(c);
      const body0 = describeMsg(m) || "（空消息）";
      return who + "：" + String(body0).slice(0, 60);
    }
    function startQuote(m) {
      quoting = { who: m.role === "me" ? "我" : A().contactName(c), text: String(describeMsg(m) || "（空消息）").slice(0, 60) };
      quoteText.textContent = quotePreview(m);
      quoteBar.classList.remove("hidden");
      setVoiceMode(false);
      try { inp.focus(); } catch (e) { /* 某些 WebView 不允许自动聚焦，忽略 */ }
    }
    function clearQuote() {
      quoting = null;
      quoteText.textContent = "";
      quoteBar.classList.add("hidden");
    }
    quoteBar.querySelector(".wq-close").onclick = clearQuote;

    /* ---------- 删除单条消息 ---------- */
    function deleteMessage(idx) {
      const list = c.messages || [];
      if (idx < 0 || idx >= list.length) { A().toast("这条消息已经不存在了"); return; }
      const m = list[idx];
      // 图片/表情包文件不再被引用时顺手清掉，避免占用空间
      // 表情包文件同时被库里登记（TA 以后还会发同一张），只有库里也没了才真删
      if ((m.kind === "image" || m.kind === "sticker") && m.key) {
        const still = list.some((x, i) => i !== idx && x.key === m.key)
          || (Array.isArray(S().stickers) && S().stickers.some(x => x && x.key === m.key));
        if (!still) { try { A().mediaDel(m.key); } catch (e) { /* 删不掉不影响消息删除 */ } }
        delete imgCache[m.key];
      }
      list.splice(idx, 1);
      const rest = list.filter(x => x.role === "me" || x.role === "ta");
      c.pending = rest.length > 0 && rest[rest.length - 1].role === "me";
      c.lastTs = list.length ? (list[list.length - 1].ts || c.lastTs || Date.now()) : (c.lastTs || Date.now());
      if (quoting) clearQuote();
      // 删掉一条后窗口里可能空出一段，补回默认窗口量，避免删完只剩两三条
      if (renderWindow < RENDER_WINDOW) renderWindow = RENDER_WINDOW;
      A().save();
      draw();
      A().toast("已删除");
    }

    /* ---------- 发消息（手动模式等用户点“响应”；自动模式排一个延时任务） ---------- */
    // 自动回复的延时任务：同一会话只留一个，重发新消息时取消上一个
    // 登记到模块级 currentCancel，让“···”菜单（在聊天页作用域外）也能取消待发的自动回复
    let autoTimer = null;
    // “正在输入…”气泡：自动回复等待期间复用，避免手拼一份 DOM
    const typing = document.createElement("div");
    typing.className = "wx-row";
    typing.innerHTML = '<div class="wx-avatar sm">' + contactAvatarHTML(c) + '</div><div class="typing"><i></i><i></i><i></i></div>';
    let typingOn = false;
    function showTyping() {
      if (typingOn) return;
      typingOn = true;
      msgs.appendChild(typing);
      msgs.scrollTop = msgs.scrollHeight;
    }
    function hideTyping() { typingOn = false; typing.remove(); }
    function cancelAutoReply() {
      stop(autoTimer); autoTimer = null;
      // 取消自动回复时一并作废逐条气泡队列与输入中提示
      bubbleQueueId++;
      clearPendingBubbles();
      hideTyping();
    }
    currentCancel = cancelAutoReply;
    function scheduleAutoReply() {
      cancelAutoReply();
      if (replyModeOf(c) !== "auto") return;
      const secs = replyDelayOf(c);
      // 延时期间先显示“正在输入…”，让等待看起来像 TA 在看手机；
      // 接口没配好时不白等，直接交给 respond() 弹提示并跳设置（否则会默默卡住）
      autoTimer = later(() => {
        autoTimer = null;
        if (!alive || !c.pending || responding) return;
        if (window.AI && window.AI.apiReady && !window.AI.apiReady(S())) { respond(); return; }
        showTyping();
        // 输入动画至少站得住 600ms，避免“立即”档时一闪而过
        later(() => { hideTyping(); respond(); }, Math.min(900, secs ? 900 : 600));
      }, secs * 1000);
    }
    function pushMsg(obj) {
      if (!Array.isArray(c.messages)) c.messages = [];
      obj.id = A().uid();
      obj.ts = Date.now();
      // 红包 / 转账：我发出去的先记为未领取，TA 会在下一轮回复里领掉
      if (obj.kind === "packet" || obj.kind === "transfer") {
        obj.status = "pending";
        // 记下这笔钱对应哪个角色，供 TA 自主决定领取/退回时定位
        obj.claimName = A().contactName(c) || "TA";
      }
      c.messages.push(obj);
      // 触顶就裁掉最旧的：不裁的话 state 会无限膨胀，save() 序列化与渲染都会越来越慢
      if (trimMessages(c)) renderWindow = RENDER_WINDOW;
      c.lastTs = obj.ts;
      c.pending = true;   // 手动模式等点“响应”；自动模式下面延时自动回
      A().save();
      draw();
      syncProbe();
      // 亲密度：用户发消息 +1；语音与红包/礼物/转账这类互动 +3（日上限由 app.js 卡）
      gainIntimacy(INTIMATE_KINDS.indexOf(obj.kind) >= 0 ? 3 : 1);
      scheduleAutoReply();
    }
    // 发送前清空输入框（引用消息也适用），抽出来方便引用逻辑复用
    function clearInput() { try { inp.value = ""; } catch (e) { /* 输入框不在时忽略 */ } }
    function sendText() {
      const text = inp.value.trim();
      if (!text) { A().toast("先说点什么吧"); return; }
      // 输入框内容就是消息本身，引用只附在消息上，不能把引用文本拼进正文（否则引用会无限套娃）
      const quote = quoting ? { who: quoting.who, text: quoting.text } : null;
      clearQuote();
      clearInput();
      pushMsg({ role: "me", text, kind: "text", quote });
      // 发送后不再弹“已发送，点‘响应’让 TA 回复”的黑色提示条；底部“响应”按钮与回复逻辑不变
    }

    /* ---------- 亲密度：只调 app.js 的唯一累计入口，不在这里存任何数据 ----------
       用户发消息 +1；语音 / 红包 / 礼物 / 转账 / 视频通话这类互动 +3；
       TA 回复 +1，强情绪回复再 +3。每日上限 200 与升级判定全部在 app.js。 */
    const INTIMATE_KINDS = ["voice", "packet", "gift", "transfer", "video"];
    // 一次回复可能同时触发“升级”与“纪念”，排队依次弹，不叠两层卡片
    const lvQueue = [];
    let lvShowing = false;
    function gainIntimacy(amount) {
      let r = null;
      try { r = window.App && window.App.intimacy ? window.App.intimacy.add(c.id, amount) : null; } catch (e) { return null; }
      if (!r) return null;
      if (r.leveled) lvQueue.push({ kind: "level", level: r.levels[r.levels.length - 1] });
      for (const m of r.milestones || []) lvQueue.push({ kind: "milestone", value: m });
      drawLevelBadge();
      pumpLevelQueue();
      return r;
    }
    // 顶栏等级徽章：贴在居中标题下方，不改动标题本身
    function drawLevelBadge() {
      if (!header) return;
      let el = header.querySelector(".wx-level-badge");
      let info = null;
      try { info = window.App && window.App.intimacy ? window.App.intimacy.get(c.id) : null; } catch (e) { info = null; }
      if (!info) { if (el) el.remove(); return; }
      if (!el) {
        el = document.createElement("div");
        el.className = "wx-level-badge";
        el.innerHTML = '<span class="wlb-lv"></span><span class="wlb-dot"></span><span class="wlb-bar"><i></i></span><span class="wlb-stage"></span>';
        header.appendChild(el);
      }
      el.querySelector(".wlb-lv").textContent = "Lv." + info.level;
      el.querySelector(".wlb-bar i").style.width = info.percent + "%";
      el.querySelector(".wlb-stage").textContent = info.maxLevel ? info.stage : info.stage + " · 还差 " + info.needNext;
    }
    // 升级台词：只读现有 ai.js 入参通道，失败就用本地兜底，绝不因为台词卡住卡片
    const LV_FALLBACK = [
      "原来我们已经走了这么远。",
      "下一步，我也想和你一起。",
      "有你在，日子变得很轻。",
      "我会记得今天。"
    ];
    async function levelLine(info) {
      const fallback = LV_FALLBACK[info.level % LV_FALLBACK.length];
      try {
        if (!window.AI || !window.AI.generateNoteReply || !window.AI.apiReady || !window.AI.apiReady(S())) return fallback;
        const name = A().contactName(c);
        const sys = "你是「" + name + "」本人，正在和喜欢的人说话。你们的关系刚刚升到 Lv." + info.level
          + "（阶段：" + info.stage + "）。用一句 12 到 26 个字的话回应这一刻，语气温柔克制、贴合你自己的人设。"
          + "只输出这一句话，不要引号、不要括号旁白、不要解释，不要出现猫、猫爪、铲屎官一类的词。";
        let text = await window.AI.generateNoteReply(sys, [
          { role: "system", content: sys },
          { role: "user", content: "（我们的亲密度升级了）" }
        ]);
        text = String(text || "").replace(/[\r\n]+/g, "").replace(/^["“”'\s]+|["“”'\s]+$/g, "").trim();
        if (!text || text.length > 60) return fallback;
        return text;
      } catch (e) {
        return fallback;
      }
    }
    // 升级卡片：极简毛玻璃，连续升级已在 app.js 合并成最高那一级，这里只弹一次
    async function pumpLevelQueue() {
      if (lvShowing || !lvQueue.length) return;
      lvShowing = true;
      const job = lvQueue.shift();
      const mask = document.createElement("div");
      mask.className = "lv-mask";
      const isLv = job.kind === "level";
      let info = null;
      try { info = window.App && window.App.intimacy ? window.App.intimacy.get(c.id) : null; } catch (e) { info = null; }
      const lv = info ? info.level : (isLv ? job.level : 1);
      const stage = info ? info.stage : (isLv ? window.App.intimacy.stageOf(lv) : "笃定");
      mask.innerHTML =
        '<div class="lv-card">' +
        '<div class="lv-cap">' + (isLv ? "关系更新" : "值得记住") + "</div>" +
        (isLv
          ? '<div class="lv-num">Lv.' + lv + "</div>" + '<div class="lv-stage">' + esc(stage) + "</div>"
          : '<div class="lv-num">' + job.value + "</div>" + '<div class="lv-stage">' + esc(stage) + " · Lv." + lv + "</div>") +
        '<div class="lv-line' + (isLv ? "" : " milestone") + '"></div>' +
        '<div class="lv-text wait">…</div>' +
        (isLv && info && !info.maxLevel
          ? '<div class="lv-bar"><i style="width:' + info.percent + '%"></i></div><div class="lv-meta">距下一级还差 ' + info.needNext + "</div>"
          : "") +
        '<button type="button" class="lv-close">知道了</button>' +
        "</div>";
      document.body.appendChild(mask);
      const close = () => {
        mask.remove();
        lvShowing = false;
        later(pumpLevelQueue, 260);
      };
      mask.querySelector(".lv-close").onclick = close;
      mask.onclick = e => { if (e.target === mask) close(); };
      const textEl = mask.querySelector(".lv-text");
      const line = await levelLine(isLv ? { level: lv, stage } : { level: lv, stage });
      // 卡片可能已经被用户关掉，不要往已脱离文档的节点上写字
      if (textEl.isConnected) { textEl.textContent = line; textEl.classList.remove("wait"); }
      // 升级卡片弹过就算看过，清掉待弹队列，避免下次回到聊天页重复提醒
      if (isLv) { try { if (window.App && window.App.intimacy) window.App.intimacy.takePending(c.id); } catch (e) { /* 忽略 */ } }
    }

    /* ---------- 响应：只有点它角色才开始回复（必须先设置接口，否则不运行） ---------- */
    let responding = false;
    // 接口未就绪：提示并直接打开接口设置，不产生任何回复
    function needApi() {
      // 防御：ai.js 未加载/加载失败时 window.AI 不存在，直接读属性会抛 TypeError
      if (!window.AI || typeof window.AI.apiReady !== "function") return "接口脚本未加载";
      const reason = (window.AI.apiBlockReason) ? window.AI.apiBlockReason(A().state) : "接口不可用";
      if (window.AI.apiReady(A().state)) return false;
      A().toast(reason + "，去接口设置");
      later(() => { try { A().openApp("api"); } catch (e) { /* 打开失败时仅保留提示 */ } }, 400);
      return true;
    }
    // 会话级开关：聊天页在屏上时为 true，退出后不再把未完成的补译写回已销毁的界面
    alive = true;
    // 系统小字：只在会话里留一条 sys 消息并重绘（生图失败等附加流程共用）
    function pushSys(text) {
      c.messages.push({ id: A().uid(), role: "sys", text, ts: Date.now() });
      A().save();
      draw();
    }
    /* ---------- 双语处理：先分段、再逐段翻译 ----------
       正常情况模型一次就带回“外文 + ===中文=== + 中文”，这里按段一一对应拆好；
       只有模型没自带中文时才走补译，且每段单独调翻译接口，结果写回自己那一段。 */
    // 正在补译的槽位（"msgId" 或 "msgId#段号"），避免重复点击叠加发请求
    const translating = new Set();
    // 统一拆分入口：先按 @@BUBBLE@@ 切段，每段再各自拆双语；分隔符与双语标记一律被吃掉
    // 双语处理只能在拆分之后做：绝不先把整篇送去翻译或拆双语，否则多条气泡会被合并成一条
    function splitReplyParts(raw) {
      const src = String(raw == null ? "" : raw);
      if (window.AI && typeof window.AI.splitBubblesBilingual === "function") {
        const r = window.AI.splitBubblesBilingual(src);
        if (r && Array.isArray(r.parts) && r.parts.length) return r.parts;
      }
      // 回退：先拆段再逐段走 sanitizeReply，顺序绝不反过来
      const rawParts = src.split(/@{1,2}\s*BUBBLE\s*@{1,2}/g).map(t => t.trim()).filter(Boolean);
      const list = [];
      for (const one of (rawParts.length ? rawParts : [src.trim()])) {
        if (!one) continue;
        const r = (window.AI && window.AI.sanitizeReply) ? window.AI.sanitizeReply(one) : { text: one, trans: "" };
        if (!r.text && !r.trans) continue;
        list.push({ text: scrubBubbleSep(r.text), trans: scrubBubbleSep(r.trans) });
      }
      return list;
    }
    // 回复模式兜底：适中/话多模式下模型没给 @@BUBBLE@@ 只回了一整段时，按句末标点智能拆成多条
    // 话少模式不拆；双语已拆好的分段只拆原文，译文成对跟着对应气泡走
    function enforceBubbleCount(parts) {
      const list = Array.isArray(parts) ? parts.filter(p => p && (p.text || p.trans)) : [];
      if (list.length > 1) return list;
      const fb = fallbackSplitBubbles(list.length ? list : "", talkModeOf(c));
      return Array.isArray(fb) && fb.length > 1 ? fb : list;
    }
    // 把拆分结果写回消息对象：bubbles 存分段原文，bilingualParts 存每段自己的原文+中文
    function applySplitToMsg(m, parts) {
      const list = Array.isArray(parts) ? parts.filter(p => p && (p.text || p.trans)) : [];
      delete m.bubbles;
      delete m.bilingualParts;
      delete m.trans;
      delete m.transLang;
      delete m.transFailed;
      delete m.transPending;
      if (list.length > 1) {
        m.bubbles = list.map(p => p.text || "");
        m.bilingualParts = list.map(p => ({ text: p.text || "", trans: p.trans || "" }));
        m.text = (window.AI && window.AI.joinBubbleParts)
          ? window.AI.joinBubbleParts(m.bubbles) : m.bubbles.join("\n");
      } else if (list.length === 1) {
        m.text = list[0].text || "";
        if (list[0].trans) { m.trans = list[0].trans; m.transLang = "中文"; }
      } else {
        m.text = "";
      }
      return list;
    }
    // 本条消息里还缺中文的段（多气泡逐段、单气泡一段）
    function pendingTransSlots(m) {
      if (Array.isArray(m.bubbles) && m.bubbles.length > 1) {
        const slots = [];
        for (let i = 0; i < m.bubbles.length; i++) {
          const p = bubblePartAt(m, i);
          // 本段已有中文 / 本段没有原文 → 不需要补译
          if (p && p.trans) continue;
          if (!String(m.bubbles[i] || "").trim()) continue;
          // 旧存档没有分段译文时，第一段可复用整条消息的合并译文
          if (i === 0 && !p && m.trans) continue;
          slots.push(i);
        }
        return slots;
      }
      return String(m.text || "").trim() && !m.trans ? [0] : [];
    }
    async function translateMsg(id) {
      const m = (c.messages || []).filter(x => x.id === id)[0];
      if (!alive || !m) return;
      const slots = pendingTransSlots(m);
      if (!slots.length) return;
      for (const i of slots) {
        if (!alive || c.messages.indexOf(m) < 0) return;
        const key = id + (i > 0 ? "#" + i : "");
        if (translating.has(key)) continue;
        translating.add(key);
        m.transPending = true;
        m.transFailed = false;
        draw();
        // 只译本段原文：分隔符绝不送进翻译接口，多段也不会混在一起译
        // 分段消息必须取本段自己的原文，不能拿整条拼接文本去译
        const multi = Array.isArray(m.bubbles) && m.bubbles.length > 1;
        const srcText = scrubBubbleSep(multi ? String(m.bubbles[i] || "") : String(m.text || ""));
        if (!srcText) { translating.delete(key); continue; }
        try {
          const tr = await window.AI.translateText(srcText, "中文（简体）");
          const clean = scrubBubbleSep(String(tr || "").trim());
          if (!clean) throw new Error("接口返回的译文为空");
          if (!alive || c.messages.indexOf(m) < 0) { translating.delete(key); return; }
          const part = bubblePartAt(m, i);
          if (part) part.trans = clean.slice(0, 600);
          else if (Array.isArray(m.bilingualParts) && m.bilingualParts[i]) m.bilingualParts[i].trans = clean.slice(0, 600);
          else if (i === 0) { m.trans = clean.slice(0, 600); m.transLang = "中文"; }
          m.transPending = pendingTransSlots(m).length > 0;
          m.transFailed = false;
        } catch (e) {
          if (!alive) { translating.delete(key); return; }
          // 手动补译失败时不自动重发（避免背对背重复调接口），只恢复成可再点一次
          if (c.messages.indexOf(m) >= 0) {
            m.transPending = false;
            m.transFailed = true;
            A().save();
            draw();
          }
          A().toast("补译失败，再点一次试试");
          translating.delete(key);
          return;
        }
        translating.delete(key);
      }
      if (!alive || c.messages.indexOf(m) < 0) return;
      m.transPending = false;
      m.transFailed = pendingTransSlots(m).length > 0;
      A().save();
      draw();
    }
    /* ---------- TA 主动发图：回复末尾的 [生成图片：描述] 暗号 → 调生图接口发图 ----------
       暗号在清洗前从原文里剖出来，气泡只留文字；图作为 TA 的图片消息追加，失败只留系统小字 */
    const DRAW_RE = /\[\s*(?:生成图片|生成图像|画图|拍照|自拍)\s*[:：]\s*([^\[\]\n]{1,80}?)\s*\]/;
    function extractDrawPrompt(raw) {
      const src = String(raw == null ? "" : raw);
      let m = src.match(DRAW_RE);
      // 容错：模型只写了 [生成图片] 没带描述时，用整段回复当画面描述
      if (!m && /\[\s*(?:生成图片|生成图像|画图|拍照|自拍)\s*\]/.test(src)) {
        return { text: src.replace(/\[\s*(?:生成图片|生成图像|画图|拍照|自拍)\s*\]/g, "").trim(), prompt: "TA 视角下的日常场景，温暖真实的生活感，第一人称或自拍视角" };
      }
      if (!m) return { text: src, prompt: "" };
      return { text: src.replace(m[0], "").trim(), prompt: m[1].trim() };
    }
    async function sendDrawnImage(prompt, taId, contactId) {
      if (!alive || !window.ImageGen || !window.ImageGen.activeApi) return;
      const cfg = window.ImageGen.activeApi();
      if (!cfg) { pushSys("TA 想给你画一张图，但还没有配生图接口（设置→生图 API）"); return; }
      // 参考图锁脸：TA 传过标准照就自动带上，保证“自拍”每次都是同一张脸
      const cid = contactId || (c && c.id) || "";
      let ref = null;
      if (cid && window.ImageGen.hasFace && window.ImageGen.hasFace(cid)) {
        ref = await window.ImageGen.faceBlob(cid);
      }
      try {
        const r = await window.ImageGen.generate(cfg, prompt, "api", { faceBlob: ref });
        if (!alive) return;
        // 图只能接在当轮那条 TA 消息还在的时候发，避免会话被清空/切换后乱插
        if (taId && !c.messages.some(x => x.id === taId)) return;
        c.messages.push({ id: A().uid(), role: "ta", kind: "image", key: r.key, text: "", ts: Date.now() });
        c.lastTs = Date.now();
        A().save();
        draw();
      } catch (e) {
        if (!alive) return;
        pushSys("TA 想给你画一张图，但生图失败了：" + (e && e.message ? e.message : "未知错误"));
      }
    }
    /* ---------- TA 搭配表情包：回复里的 [表情包：名字] 暗号 → 从表情包库发出对应图 ----------
       暗号在清洗前从原文里剖出来，气泡只留文字；表情包作为 TA 的表情包消息追加，名字对不上时静默丢弃 */
    const STK_RE = /\[\s*(?:表情包|表情|贴纸|sticker)\s*[:：]\s*([^\[\]\n]{1,30}?)\s*\]/gi;
    function extractStickerCodes(raw) {
      const src = String(raw == null ? "" : raw);
      const lib = Array.isArray(S().stickers) ? S().stickers : [];
      if (!lib.length || !/\[\s*(?:表情包|表情|贴纸|sticker)\s*[:：]/i.test(src)) return { text: src, hits: [] };
      const hits = [];
      const text = src.replace(STK_RE, (all, nm) => {
        const want = String(nm || "").trim();
        if (!want) return "";
        // 先精确后包合：模型偶尔会多打空格或书名号，也可能把清单里的“（图上：…）”一并拄上
        const bare = want.replace(/[（(][^（()）]*[)）]/g, "").trim();
        const key = t => String(t || "").trim().replace(/[（(][^（()）]*[)）]/g, "").trim();
        const hit = lib.find(x => String(x.name || "").trim() === want)
          || (bare ? lib.find(x => String(x.name || "").trim() === bare) : null)
          || lib.find(x => key(x.name) && (key(x.name).indexOf(bare || want) >= 0 || (bare || want).indexOf(key(x.name)) >= 0));
        // 同一张图不重复发；名字对不上时静默丢弃，不能把图名当文字漏进气泡
        if (hit && hits.indexOf(hit) < 0 && hits.length < 2) hits.push(hit);
        return "";
      }).trim();
      return { text, hits };
    }
    /* ---------- TA 主动发红包 / 转账：回复里的 [红包:金额|祝福语]、[转账:金额|说明] 暗号 ----------
       暗号在清洗前从原文剖出，气泡只留文字；钱作为 TA 的红包/转账消息追加，金额非法时静默丢弃
       每日发红包数量不做限制，单条回复最多取 3 个暗号，避免整屏刷钱 ---------- */
    const MONEY_CODE_RE = /\[\s*(红包|转账|transfer|redpacket|hongbao)\s*[:：]\s*([0-9]+(?:\.[0-9]{1,2})?)\s*(?:[|｜,，、\s]*([^\[\]\n]{0,40}))?\s*\]/gi;
    function extractMoneyCodes(raw) {
      const src = String(raw == null ? "" : raw);
      if (!/\[\s*(?:红包|转账|transfer|redpacket|hongbao)\s*[:：]/i.test(src)) return { text: src, hits: [] };
      const hits = [];
      const text = src.replace(MONEY_CODE_RE, (all, kindRaw, amtRaw, noteRaw) => {
        const amt = Math.round(parseFloat(amtRaw) * 100) / 100;
        if (!(amt > 0) || amt > 999999) return "";
        if (hits.length >= 3) return "";
        const isPacket = /红包|redpacket|hongbao/i.test(kindRaw);
        const note = String(noteRaw || "").trim();
        hits.push({ kind: isPacket ? "packet" : "transfer", amount: amt, bless: note });
        return "";
      }).trim();
      return { text, hits };
    }
    /* ---------- 领取红包 / 转账：两步交互（红包先拆封再进详情；转账先确认收款再进内部详情） ----------
       入账仍走 claimMoney 唯一入口，新增 receivedAt 记录领取时间；防连点靠 claiming 标记 + 按钮 disabled */
    function findMsg(id) { return (c.messages || []).find(x => x.id === id) || null; }
    function moneyHeadHTML(m, mine, taName, sub) {
      // 头像只作小圆头像（44~56px，CSS 里限死），绝不参与封面铺图
      const av = mine
        ? (A().userAvatarHTML ? A().userAvatarHTML("rp-avatar") : '<span class="rp-avatar">我</span>')
        : '<span class="rp-avatar" data-claim-av="ta"></span>';
      return '<div class="rp-head">' + av +
        '<div class="rp-from"><b>' + esc(mine ? "我" : taName) + "</b><span>" + esc(sub) + "</span></div>" +
        "</div>";
    }
    function moneyWhoHTML(m, mine, taName) {
      const st = m.status || "pending";
      if (st === "received") {
        const av = m.claimedBy === "ta"
          ? '<span class="rp-av" data-claim-av="ta"></span><span class="rp-name">' + esc(m.claimName || taName) + "</span>"
          : (A().userAvatarHTML ? A().userAvatarHTML("rp-av") : '<span class="rp-av">我</span>') + '<span class="rp-name">我</span>';
        return '<div class="rp-who">' + av + '<span class="rp-tag">' + esc(mine ? "已收款" : "已领取") + "</span></div>";
      }
      if (st === "returned") {
        return '<div class="rp-who"><span class="rp-name">' + esc(mine ? "未领取，钱已退回你的账上" : "已退回，钱回到对方账上") + "</span></div>";
      }
      return '<div class="rp-who"><span class="rp-name">' + esc(mine ? "待领取" : "待收款") + "</span></div>";
    }
    function openClaimSheet(id) {
      const m = findMsg(id);
      if (!m || (m.kind !== "packet" && m.kind !== "transfer")) return;
      // 先收起长按菜单等浮层，避免复制/引用菜单贴在红包后面
      try { closeMsgMenu(); } catch (e) { /* 菜单没打开过就跳过 */ }
      const isPacket = m.kind === "packet";
      const noun = isPacket ? "红包" : "转账";
      const amt = moneyText(m);
      const taName = A().contactName(c) || "TA";
      const claiming = { busy: false };
      const mask = makeSheet('<div class="rp-stage"></div>');
      document.body.appendChild(mask);
      mask.classList.add("rp-open");
      const stage = mask.querySelector(".rp-stage");
      const close = () => {
        mask.classList.add("closing");
        setTimeout(() => mask.remove(), 220);
      };
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      // 弹层里的 TA 头像：先首字后取图，两次渲染都要重新填
      function fillAv(root) {
        root.querySelectorAll('[data-claim-av="ta"]').forEach(box => {
          box.innerHTML = contactAvatarHTML(c);
          loadContactAvatar(c).then(() => { box.innerHTML = contactAvatarHTML(c); });
        });
      }
      // 领取后的内部详情页：金额 / 祝福语 / 领取时间 / 状态，底部只留一个关闭
      function renderDetail() {
        const st = m.status || "pending";
        const ts = m.receivedAt || m.claimTs || m.ts;
        stage.innerHTML =
          '<div class="rp-sheet' + (isPacket ? " rp-packet" : " rp-transfer") + (st === "pending" ? "" : " dimmed") + '">' +
          moneyHeadHTML(m, m.role === "me", taName, (m.role === "me" ? "发出的" : "发来的") + noun) +
          '<div class="rp-amt"><b>' + esc(amt) + "</b></div>" +
          (m.bless ? '<div class="rp-bless">' + esc(m.bless) + "</div>" : "") +
          moneyWhoHTML(m, m.role === "me", taName) +
          (st === "received" ? '<div class="rp-note">' + esc(m.claimedBy === "me" ? "已存入零钱" : (taName || "TA") + " 已收下") + "</div>" : "") +
          '<div class="rp-time">' + esc(A().fmtTime(ts)) + "</div>" +
          '<div class="rp-deco"></div>' +
          "</div>" +
          '<div class="sheet-actions rp-actions">' +
          // 已处理（已领取/已退回）：只留置灰只读的状态按钮，防重复操作
          (st === "pending"
            ? '<button class="btn rp-btn-ghost" data-act="cancel">关闭</button>'
            : '<button class="btn rp-btn-ghost" data-act="cancel" disabled>' + esc(m.role === "me" ? (st === "received" ? "已收款" : "未领取") : (st === "received" ? "已领取" : "已退回")) + "</button>") +
          (st === "received" && m.role === "me" ? '<button class="btn rp-btn-ghost" data-act="return">退回给 TA</button>' : "") +
          "</div>";
        stage.querySelector('[data-act="cancel"]').onclick = close;
        const rb = stage.querySelector('[data-act="return"]');
        if (rb) rb.onclick = () => { if (claiming.busy) return; claiming.busy = true; rb.disabled = true; claimMoney(m, "return"); close(); };
        fillAv(stage);
      }
      // 第一步：红包是拆封大圆按钮，转账是待确认收款详情
      function renderFirst() {
        const st = m.status || "pending";
        const mine = m.role === "me";
        if (st !== "pending") { renderDetail(); return; }
        if (isPacket) {
          // 紧凑卡片：顶部主题色封面条（小圆头像 + 发来的红包）→ 祝福语 → 圆按钮 → 提示 → 时间
          stage.innerHTML =
            '<div class="rp-envelope' + (mine ? " mine" : "") + '">' +
            '<div class="rp-cover">' +
            (mine
              ? (A().userAvatarHTML ? A().userAvatarHTML("rp-avatar") : '<span class="rp-avatar">我</span>')
              : '<span class="rp-avatar" data-claim-av="ta"></span>') +
            '<div class="rp-from"><b>' + esc(mine ? "我" : taName) + "</b><span>发来的红包</span></div>" +
            "</div>" +
            '<div class="rp-body">' +
            (m.bless ? '<div class="rp-bless">' + esc(m.bless) + "</div>" : "") +
            '<button class="rp-open-btn" data-act="open"><span>開</span></button>' +
            '<div class="rp-hint">' + esc(mine ? "等 TA 来拆这个红包" : "点一下拆开红包") + "</div>" +            '<div class="rp-time">' + esc(A().fmtTime(m.ts)) + "</div>" +
            "</div>" +
            '<div class="rp-deco"></div>' +
            "</div>" +
            '<div class="sheet-actions rp-actions"><button class="btn rp-btn-ghost" data-act="cancel">关闭</button></div>';
          stage.querySelector('[data-act="cancel"]').onclick = close;
          const btn = stage.querySelector('[data-act="open"]');
          btn.onclick = () => {
            if (claiming.busy) return;
            claiming.busy = true;
            btn.disabled = true;
            stage.classList.add("is-opening");
            // 翻转/展开动画走完再入账并切到详情页，避免动画期间重复点击
            setTimeout(() => {
              if (mine) { claimMoney(m, "ta"); close(); }
              else { claimMoney(m, "me"); renderDetail(); }
            }, 460);
          };
        } else {
          stage.innerHTML =
            '<div class="rp-sheet rp-transfer">' +
            '<div class="rp-deco"></div>' +
            moneyHeadHTML(m, mine, taName, (mine ? "发出的" : "发来的") + "转账") +
            '<div class="rp-amt"><b>' + esc(amt) + "</b></div>" +
            (m.bless ? '<div class="rp-bless">' + esc(m.bless) + "</div>" : "") +
            '<div class="rp-who"><span class="rp-name">' + esc(mine ? "等待对方收款" : "收到一笔转账，确认收款后入账") + "</span></div>" +            '<div class="rp-time">' + esc(A().fmtTime(m.ts)) + "</div>" +
            "</div>" +
            '<div class="sheet-actions rp-actions">' +
            '<button class="btn rp-btn-ghost" data-act="cancel">关闭</button>' +
            '<button class="btn rp-btn-main" data-act="confirm">' + esc(mine ? "提醒 TA 收款" : "确认收款") + "</button>" +
            "</div>";
          stage.querySelector('[data-act="cancel"]').onclick = close;
          const btn = stage.querySelector('[data-act="confirm"]');
          btn.onclick = () => {
            if (claiming.busy) return;
            claiming.busy = true;
            btn.disabled = true;
            if (mine) { claimMoney(m, "ta"); close(); }
            else { claimMoney(m, "me"); renderDetail(); }
          };
        }
        fillAv(stage);
      }
      renderFirst();
    }
    /* ---------- 资金事件：TA 自主决定收下还是退回用户发来的红包 / 转账 ----------
       处理顺序固定：收到原始回复后先剖出 @@MONEY:accept@@ / @@MONEY:reject@@，
       再进入情绪标签 / 表情包 / 分段 / 翻译 / 渲染；标记绝不进气泡、译文与聊天正文。
       没解析到标记时走本地兜底（按亲密度与金额简单判断），保持待领取也不算失败。 */
    function intimacyValue() {
      try {
        const info = window.App && window.App.intimacy ? window.App.intimacy.get(c.id) : null;
        return info && typeof info.value === "number" ? info.value : (info && typeof info.score === "number" ? info.score : 0);
      } catch (e) { return 0; }
    }
    // 本地兜底：接口失败或没按格式回标记时，按亲密度与金额简单判断收下还是退回；
    // 拿不准就返回空字符串，保持待领取，绝不替 TA 擅自处理钱
    function fallbackMoneyDecision(m) {
      try {
        const amt = Number(m && m.amount) || 0;
        const score = intimacyValue();
        if (score >= 60 && amt <= 520) return "accept";
        if (score < 20 && amt > 52) return "reject";
      } catch (e) { /* 判断不了就保持待领取 */ }
      return "";
    }
    // 接口失败或回复里没带标记时走这里：能判断就处理，判断不了就保持待领取，绝不重复入账
    function settleMoneyOnFailure(userMsg) {
      try {
        const target = moneyEventFor(null, userMsg);
        if (!target) return;
        const decision = fallbackMoneyDecision(target);
        if (decision) resolveMoneyEvent(target, decision);
      } catch (e) { /* 兜底失败就保持待领取 */ }
    }
    // 状态与钱包：只处理还没被处理过的钱，已领取/已退回一律不再变动，防重复入账与重复退款
    function resolveMoneyEvent(m, decision) {
      if (!m || (m.kind !== "packet" && m.kind !== "transfer")) return "";
      if (m.role !== "me") return "";
      if (m.status && m.status !== "pending") return m.status;
      const noun = m.kind === "transfer" ? "转账" : "红包";
      const who = A().contactName(c) || "TA";
      if (decision === "accept") {
        m.status = "received";
        m.claimedBy = "ta";
        m.claimTs = Date.now();
        m.receivedAt = m.claimTs;
        m.claimName = who;
        // 发出时没有预先扣款，这里只按原钱包逻辑记一次入账，不重复加钱
        if (!m.credited) {
          m.credited = true;
          try {
            if (window.App && typeof window.App.addWalletAmount === "function") window.App.addWalletAmount(m.kind, m.amount || 0);
          } catch (e) { /* 没有钱包入口时只记状态，不影响领取 */ }
        }
        gainIntimacy(3);
        try { pushSys("（" + who + " 收下了你发的" + noun + "：" + moneyText(m) + "）"); } catch (e) { /* 忽略 */ }
        return "received";
      }
      if (decision === "reject") {
        m.status = "returned";
        m.returnedAt = Date.now();
        // 发出时已扣过余额才退回，并且只退一次
        if (m.debited && !m.refunded) {
          m.refunded = true;
          try {
            if (window.App && typeof window.App.refundWalletAmount === "function") window.App.refundWalletAmount(m.kind, m.amount || 0);
          } catch (e) { /* 没有钱包入口时只记状态，不重复退款 */ }
        }
        try { pushSys("（" + who + " 把你发的" + noun + "：" + moneyText(m) + " 退回给你了）"); } catch (e) { /* 忽略 */ }
        return "returned";
      }
      return "pending";
    }
    // 本轮要处理的那笔钱：只认本轮触发回复的那条消息（红包/转账也算），
    // 优先用接口回传的 id，否则取本轮输入本身，避免误处理旧红包
    function moneyEventFor(res, userMsg) {
      const list = c.messages || [];
      const id = res && res.moneyEventId ? String(res.moneyEventId) : "";
      if (id) {
        const hit = list.find(x => x && String(x.id) === id && x.role === "me"
          && (x.kind === "packet" || x.kind === "transfer")
          && (!x.status || x.status === "pending"));
        if (hit) return hit;
      }
      if (userMsg && userMsg.role === "me"
        && (userMsg.kind === "packet" || userMsg.kind === "transfer")
        && (!userMsg.status || userMsg.status === "pending")) {
        return list.find(x => x && x.id === userMsg.id) || userMsg;
      }
      return null;
    }
    // 唯一入口：返回去掉标记后的正文；没带标记时走本地兜底，判断不了就保持待领取。
    // 整个函数包 try/catch：任何解析异常都只跳过资金处理，不能中断回复气泡的显示。
    function takeMoneyDecision(raw, res, userMsg) {
      const src = String(raw == null ? "" : raw);
      let decision = "";
      let text = src;
      try {
        if (window.AI && typeof window.AI.moneyDecision === "function") {
          const r = window.AI.moneyDecision(src);
          decision = (r && r.decision) || "";
          text = (r && typeof r.text === "string") ? r.text : src;
        } else {
          const hit = src.match(/@{1,2}\s*MONEY\s*[:：]\s*(accept|reject|收下|退回)\s*@{1,2}/i);
          if (hit) {
            const k = String(hit[1] || "").toLowerCase();
            decision = (k === "reject" || k === "退回") ? "reject" : "accept";
            text = src.replace(/@{1,2}\s*MONEY\s*[:：][\s\S]{0,20}?@{1,2}/g, "").trim();
          }
        }
        // 本轮要处理的那笔钱（只认本轮触发回复的那条），取不到就是 null
        const target = moneyEventFor(res, userMsg);
        if (!decision) {
          if (target) {
            const fb = fallbackMoneyDecision(target);
            if (fb) resolveMoneyEvent(target, fb);
          }
          return { text, decision: "" };
        }
        if (target) resolveMoneyEvent(target, decision);
      } catch (e) {
        // 资金处理失败不影响气泡：正文只保留已剔标记的结果，钱保持原状态
        try { console.warn("[chat] 资金事件处理已跳过：", e && e.message); } catch (_) {}
      }
      return { text, decision };
    }
    // 领取：状态与领取人写回消息，保存后重画；对方领走时顺带让 TA 在下一轮知道收到了钱
    function claimMoney(m, by) {
      const isPacket = m.kind === "packet";
      const noun = isPacket ? "红包" : "转账";
      if (by === "return") {
        // 已经退回过就不再动，防重复退款
        if (m.status === "returned") { A().toast("这笔已经退回过了"); return; }
        m.status = "returned";
        m.returnedAt = Date.now();
        if (m.debited && !m.refunded) {
          m.refunded = true;
          try {
            if (window.App && typeof window.App.refundWalletAmount === "function") window.App.refundWalletAmount(m.kind, m.amount || 0);
          } catch (e) { /* 没有钱包入口时只记状态 */ }
        }
        A().save(); draw(); syncProbe();
        A().toast("已退回，钱回到你的账上");
        return;
      }
      // 已处理过的钱不再重复入账
      if (m.status && m.status !== "pending") { A().save(); draw(); return; }
      m.status = "received";
      m.claimedBy = by;
      m.claimTs = Date.now();
      m.receivedAt = m.claimTs;
      m.claimName = A().contactName(c) || "TA";
      if (by === "me" && !m.credited) {
        m.credited = true;
        try {
          if (window.App && typeof window.App.addWalletAmount === "function") window.App.addWalletAmount(m.kind, m.amount || 0);
        } catch (e) { /* 没有钱包入口时只记状态 */ }
      }
      A().save(); draw(); syncProbe();
      if (by === "me") {
        A().toast(noun + "已领取，" + moneyText(m) + " 已存入零钱");
        gainIntimacy(3);
      } else {
        A().toast((A().contactName(c) || "TA") + " 已经领走了");
        // 让 TA 下一轮真的知道收到了钱：追加一条系统提示（不进气泡，只进上下文）
        try { if (typeof pushSys === "function") pushSys("（" + (A().contactName(c) || "TA") + " 领取了你发的" + noun + "：" + moneyText(m) + "）"); } catch (e) { /* 没这个函数就跳过 */ }
      }
    }
    async function respond() {
      if (responding) return;
      if (!c.pending) { A().toast("还没有需要回应的新消息"); return; }
      if (needApi()) return;
      const list = c.messages || [];
      // 取最近一条用户消息作为本轮输入（非文字消息转成文字描述）
      let userText = "";
      let userMsg = null;
      for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i];
        if (m.role !== "me") continue;
        userMsg = m;
        userText = describeMsg(m) || m.text || "";
        if (m.kind === "image") userText = "（我发了一张图片给你）";
        // 玩家发来的表情包要让 TA 看得见名字，否则 TA 不知道你在抛哪个梗
        if (m.kind === "sticker") userText = "（我给你发了一个表情包：" + (m.name || "无名") + "）";
        break;
      }
      if (!userText) { c.pending = false; A().save(); draw(); return; }
      responding = true;
      respondBtn.disabled = true;
      respondBtn.classList.remove("armed");
      respondBtn.textContent = "正在响应…";
      showTyping();
      try {
        const res = await window.AI.generateReply(userText, { contact: c, messages: c.messages });
        hideTyping();
        // 第一步先剖走资金决定标记（必须早于分段/翻译/渲染），保证标记绝不上屏
        const moneyDecisionInfo = takeMoneyDecision(res.text, res, userMsg);
        // 情绪呼吸光：先剥掉回复末尾的隐藏情绪标签（不上气泡），没标签时用关键词兜底
        const moodInfo = extractMoodTag(moneyDecisionInfo.text);
        res.text = moodInfo.text;
        const mood = moodInfo.mood || detectMood(moodInfo.text);
        // TA 搭配表情包：先从原文剖出 [表情包：名字] 暗号，气泡只留文字，表情包随后追加
        const stk = extractStickerCodes(res.text);
        // TA 主动发钱：先剖出 [红包:金额|祝福语] / [转账:金额|说明] 暗号，气泡只留文字，钱随后追加
        const money = extractMoneyCodes(stk.text);
        // TA 主动发图：先清洗前从原文剖出 [生成图片：描述] 暗号，气泡只留文字，图随后追加
        const drawn = extractDrawPrompt(money.text);
        // 双语回复：先按 @@BUBBLE@@ 拆段，再逐段拆“外文 + 中文”，绝不先把整篇送去拆/译
        // 适中/话多模式下模型没给分隔符时，在这里按句末标点兜底拆成多条
        const replyParts = enforceBubbleCount(splitReplyParts(drawn.text));
        // 一条回复仍是一个消息对象：bubbles 存分段原文，bilingualParts 存每段自己的中文，
        // text 存拼接文本（供记忆/上下文）；每个气泡只带自己那一段的原文与译文
        const taMsg = { id: A().uid(), role: "ta", text: "", kind: "text", ts: Date.now() };
        applySplitToMsg(taMsg, replyParts);
        // 本轮新回复逐条上屏，同时作废上一轮未走完的队列
        instantDraw = false;
        bubbleQueueId++;
        c.messages.push(taMsg);
        c.lastTs = Date.now();
        c.pending = false;
        A().save();
        // Ta 在对话里报了四位数字密码 → 查手机的锁屏密码以 Ta 说的为准，不写死
        // 按会话同步：扫本联系人最近的消息（含双语译文），并且只改这个 Ta 的手机
        if (window.PhoneCheck && window.PhoneCheck.syncPasscodeFor) {
          try { window.PhoneCheck.syncPasscodeFor(c.id); } catch (e) { /* 没提到密码就保持原样 */ }
        }
        responding = false;
        draw();
        // 气泡上屏后再亮环境光，让呼吸和回复同时发生
        applyMoodGlow(mood);
        // 亲密度：TA 回复 +1；强情绪（爱意/厕味/兴奋）回复再 +3
        gainIntimacy(1);
        if (STRONG_MOODS.indexOf(mood) >= 0) gainIntimacy(3);
        // TA 发了表情包暗号：接在当轮文字后面作为 TA 的表情包消息发出
        if (stk.hits.length) {
          for (const s of stk.hits) {
            c.messages.push({ id: A().uid(), role: "ta", kind: "sticker", key: s.key, name: s.name, text: "", ts: Date.now() });
          }
          c.lastTs = Date.now();
          A().save();
          draw();
        }
        // TA 发了红包/转账暗号：接在当轮文字后面，作为 TA 发出的未领取红包/转账
        if (money.hits.length) {
          const taName = A().contactName(c) || "TA";
          for (const h of money.hits) {
            c.messages.push({
              id: A().uid(), role: "ta", kind: h.kind,
              amount: h.amount, bless: h.bless || (h.kind === "packet" ? "恭喜发财，大吉大利" : "给你花"),
              status: "pending", claimName: taName, text: "", ts: Date.now()
            });
          }
          c.lastTs = Date.now();
          A().save();
          draw();
        }
        // 模型没按格式带中文时，才退回“点一下补译”（只补这一句，不影响已上屏的外文）
        // 中文回复本来就不需要译文，不开补译按钮，避免气泡里多出一个可点项
        if (c.bilingual && pendingTransSlots(taMsg).length) {
          taMsg.transFailed = true;
          A().save();
          draw();
        }
        // 暗号里带了画面描述：后台调生图接口，画好后作为 TA 的图片消息发出来
        // 必须把当轮 TA 消息的 id 传进去；之前写成引用未定义的 taMsg，抛 ReferenceError 导致图永远发不出来
        if (drawn.prompt) sendDrawnImage(drawn.prompt, taMsg.id, c.id);
      } catch (e) {
        hideTyping();
        responding = false;
        const msg = e && e.message ? e.message : "未知错误";
        settleMoneyOnFailure(userMsg);
        c.messages.push({ id: A().uid(), role: "sys", text: "响应失败：" + msg, ts: Date.now() });
        A().save();
        A().toast("响应失败，请检查接口设置");
        if (/需要设置接口|未填写接口地址|未填写模型名|还没有填写/.test(msg)) {
          later(() => { try { A().openApp("api"); } catch (_) { /* 忽略 */ } }, 400);
        }
        draw();
        return;
      }
    }

    /* ---------- “+”功能栏：微信同款常用功能，每一项都能真实发出消息 ---------- */
    const PANEL_ITEMS = [
      { act: "imagegen", icon: "i-image", label: "生图" },
      { act: "sticker", icon: "i-sticker", label: "表情包" },
      { act: "album", icon: "i-image", label: "相册" },
      { act: "camera", icon: "i-camera", label: "拍摄" },
      { act: "video", icon: "i-video", label: "视频通话" },
      { act: "loc", icon: "i-pin", label: "位置" },
      { act: "packet", icon: "i-redpacket", label: "红包" },
      { act: "gift", icon: "i-gift", label: "礼物" },
      { act: "transfer", icon: "i-transfer", label: "转账" },
      { act: "fav", icon: "i-star", label: "收藏" }
    ];
    function drawPanel() {
      panel.innerHTML = PANEL_ITEMS.map(it =>
        '<button type="button" class="wp-item" data-act="' + it.act + '">' +
        '<span class="wp-ico"><svg class="ico"><use href="#' + it.icon + '"/></svg></span><span>' + it.label + "</span></button>"
      ).join("");
      panel.querySelectorAll(".wp-item").forEach(b => {
        b.onclick = () => { panel.classList.add("hidden"); runPanelAction(b.dataset.act); };
      });
    }
    function closePanels() {
      panel.classList.add("hidden");
      stickerBox.classList.add("hidden");
      syncInputSafeArea();
    }
    // 面板在底栏下方展开：面板可见时安全区交给面板，避免底栏与面板双重留白
    function syncInputSafeArea() {
      const open = !panel.classList.contains("hidden") || !stickerBox.classList.contains("hidden");
      body.querySelector(".wx-input").classList.toggle("has-panel", open);
    }
    // 功能栏入口：按项分发到具体功能（push 统一走 pushMsg，保证红点与“响应”同步）
    function runPanelAction(act) {
      if (act === "imagegen") { if (window.ImageGen) window.ImageGen.openPanel(); else A().toast("生图模块未加载"); return; }
      if (act === "sticker") { drawStickerPanel(); stickerBox.classList.remove("hidden"); syncInputSafeArea(); return; }
      if (act === "album") { sendFromAlbum(pushMsg, imgCache); return; }
      if (act === "camera") { pickImageFile(pushMsg, imgCache, "camera"); return; }
      if (act === "video") { startVideoCall(c, pushMsg); return; }
      if (act === "loc") { sendLocation(pushMsg); return; }
      if (act === "packet") { openMoneySheet("packet", pushMsg); return; }
      if (act === "gift") { openMoneySheet("gift", pushMsg); return; }
      if (act === "transfer") { openMoneySheet("transfer", pushMsg); return; }
      if (act === "fav") { openFavoritePicker(pushMsg); }
    }
    body.querySelector("#wx-plus").onclick = () => {
      const willOpen = panel.classList.contains("hidden");
      closePanels();
      if (willOpen) { drawPanel(); panel.classList.remove("hidden"); }
      syncInputSafeArea();
    };
    body.querySelector("#wx-respond").onclick = respond;
    body.querySelector("#wx-send").onclick = sendText;
    inp.addEventListener("keydown", e => { if (e.key === "Enter") sendText(); });

    /* ---------- 微信同款语音模式：点按钮切换键盘/语音，按住说话松手发送 ---------- */
    let voiceMode = false;
    function setVoiceMode(on) {
      voiceMode = !!on;
      holdBtn.classList.toggle("hidden", !voiceMode);
      inp.classList.toggle("hidden", voiceMode);
      voiceToggle.innerHTML = '<svg class="ico"><use href="' + (voiceMode ? "#i-keyboard" : "#i-voice") + '"/></svg>';
      voiceToggle.setAttribute("aria-label", voiceMode ? "切换到键盘输入" : "切换到语音输入");
      if (voiceMode) inp.blur();
    }
    voiceToggle.onclick = () => setVoiceMode(!voiceMode);

    // 模拟录音：不采麦，只计时；松手后补上“说”的内容再发送
    const rec = { active: false, t0: 0, timer: null, layer: null, secs: 0, cancel: false };
    function stopRecTimer() {
      if (rec.timer) { clearInterval(rec.timer); rec.timer = null; }
      if (rec.layer) { rec.layer.remove(); rec.layer = null; }
      holdBtn.classList.remove("rec");
      holdBtn.textContent = "按住 说话";
    }
    // 本次页面的录音清理实现，同时暴露给 clearAll / 重绘使用
    stopRec = function () {
      rec.active = false;
      rec.cancel = false;
      stopRecTimer();
      document.removeEventListener("mouseup", finishRec);
    };
    function startRec(e) {
      if (e && e.cancelable) e.preventDefault();
      if (rec.active) return;
      rec.active = true;
      rec.cancel = false;
      rec.t0 = Date.now();
      rec.secs = 0;
      holdBtn.classList.add("rec");
      holdBtn.textContent = "松开发送 · 上滑取消";
      const layer = document.createElement("div");
      layer.className = "wx-voice-layer";
      // data-secs 让录音时长可被外部读取（调试 / 自动检查）
      layer.innerHTML = '<div class="wx-voice-bubble" id="wvb" data-secs="0">' +
        '<span class="wvb-wave"><i></i><i></i><i></i><i></i><i></i></span>' +
        '<span class="wvb-secs">0″</span><span class="wvb-tip">松开发送，手指上滑取消发送</span></div>';
      body.appendChild(layer);
      rec.layer = layer;
      rec.timer = every(() => {
        rec.secs = Math.min(60, Math.floor((Date.now() - rec.t0) / 1000));
        const secs = rec.layer && rec.layer.querySelector(".wvb-secs");
        if (secs) secs.textContent = rec.secs + "″";
        const bub = rec.layer && rec.layer.querySelector("#wvb");
        if (bub) { bub.classList.toggle("cancel", rec.cancel); bub.dataset.secs = String(rec.secs); }
        if (rec.secs >= 60) finishRec();
      }, 150);
    }
    function moveRec(e) {
      if (!rec.active || !rec.layer) return;
      const pt = (e.touches && e.touches[0]) || e;
      const r = holdBtn.getBoundingClientRect();
      // 手指上滑超过 70px 视为取消（微信同款手势）
      rec.cancel = pt.clientY < r.top - 70;
    }
    function finishRec(e) {
      // 点击“按住 说话”以外的地方不算松手发送（避免页面其他点击误触发）
      if (e && e.type === "mouseup" && rec.active && e.target !== holdBtn) return;
      if (!rec.active) return;
      const secs = Math.max(1, Math.min(60, rec.secs || Math.floor((Date.now() - rec.t0) / 1000) || 1));
      const cancelled = rec.cancel;
      rec.active = false;
      stopRecTimer();
      if (cancelled) { A().toast("已取消语音"); return; }
      openVoiceContentSheet(secs);
    }
    holdBtn.addEventListener("touchstart", startRec, { passive: false });
    holdBtn.addEventListener("touchmove", moveRec, { passive: true });
    holdBtn.addEventListener("touchend", finishRec);
    holdBtn.addEventListener("touchcancel", () => { rec.active = false; stopRecTimer(); });
    holdBtn.addEventListener("mousedown", startRec);
    holdBtn.addEventListener("mousemove", moveRec);
    document.addEventListener("mouseup", finishRec);
    holdBtn.addEventListener("contextmenu", e => e.preventDefault());

    // 模拟录音结果：只补文字内容，时长用按住的时间
    function openVoiceContentSheet(secs) {
      const mask = makeSheet(
        "<h3>发送语音</h3>" +
        '<div class="vp-inline"><textarea id="vp-text" maxlength="200" placeholder="说出这条语音的内容（模拟发送，不会真的录音）…"></textarea>' +
        '<div class="vp-meta"><span>时长 <b id="vp-secs">' + secs + '</b>″</span>' +
        '<input id="vp-range" type="range" min="1" max="60" value="' + secs + '"/></div></div>' +
        '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button>' +
        '<button class="btn" data-act="send">发送语音</button></div>'
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      mask.querySelector('[data-act="cancel"]').onclick = close;
      const range = mask.querySelector("#vp-range");
      const secsLabel = mask.querySelector("#vp-secs");
      range.oninput = () => { secsLabel.textContent = range.value; };
      const ta = mask.querySelector("#vp-text");
      later(() => ta.focus(), 60);
      mask.querySelector('[data-act="send"]').onclick = () => {
        const text = ta.value.trim();
        if (!text) { A().toast("语音总得说点什么"); return; }
        const s = Math.max(1, Math.min(60, parseInt(range.value, 10) || secs));
        close();
        pushMsg({ role: "me", kind: "voice", text, secs: s });
        syncProbe();
        A().toast("语音已发出，点“响应”让 TA 听");
      };
    }

    /* ---------- 表情包：导入 / 批量导入 / 自动识别名字 / 分栏 / 批量删除 ---------- */
    const STK_ALL = "__all";   // 分栏虚拟项：全部
    const STK_NONE = "";       // 未分组（旧数据没有 series 字段时归到这里）
    const stkView = { tab: STK_ALL, multi: false, picked: {} };
    // 从库里收集已有系列名（保持首次出现顺序）
    function stickerSeries(arr) {
      const seen = {}, out = [];
      for (const s of arr) {
        const n = String(s && s.series || "").trim();
        if (!n || seen[n]) continue;
        seen[n] = 1; out.push(n);
      }
      return out;
    }
    function stickerTabCount(arr, tab) {
      if (tab === STK_ALL) return arr.length;
      if (tab === STK_NONE) return arr.filter(s => !String(s.series || "").trim()).length;
      return arr.filter(s => String(s.series || "").trim() === tab).length;
    }
    function drawStickerPanel() {
      const arr = Array.isArray(S().stickers) ? S().stickers : (S().stickers = []);
      const series = stickerSeries(arr);
      // 当前栏对应的系列已被删空时退回“全部”
      if (stkView.tab !== STK_ALL && stkView.tab !== STK_NONE && !series.includes(stkView.tab)) stkView.tab = STK_ALL;
      const tabs = [STK_ALL].concat(series, series.length ? [STK_NONE] : []);
      const shown = arr.filter(s => stkView.tab === STK_ALL ? true
        : stkView.tab === STK_NONE ? !String(s.series || "").trim()
          : String(s.series || "").trim() === stkView.tab);
      const pickedCount = Object.keys(stkView.picked).length;
      stickerBox.innerHTML =
        '<div class="stk-bar">' +
        '<button type="button" class="btn sm" id="stk-import">导入表情包</button>' +
        '<button type="button" class="btn ghost sm" id="stk-import-multi">批量导入</button>' +
        '<button type="button" class="btn ghost sm" id="stk-import-pdf">从 PDF/docx 导入</button>' +
        '<span class="stk-count">共 ' + arr.length + " 个</span>" +
        "</div>" +
        (series.length ? '<div class="stk-tabs">' + tabs.map(t =>
          '<button type="button" class="stk-tab' + (t === stkView.tab ? " on" : "") + '" data-tab="' + esc(t) + '">' +
          (t === STK_ALL ? "全部" : t === STK_NONE ? "未分组" : esc(t)) +
          '<i>' + stickerTabCount(arr, t) + "</i></button>").join("") +
          '<button type="button" class="stk-tab add" id="stk-series-add" aria-label="新建系列">＋系列</button>' +
          "</div>" : "") +
        '<div class="stk-bar stk-bar2">' +
        (series.length ? '<button type="button" class="btn ghost sm" id="stk-series-manage">管理系列</button>' : "") +
        '<button type="button" class="btn ghost sm" id="stk-multi-toggle">' + (stkView.multi ? "退出多选" : "多选删除") + "</button>" +
        (stkView.multi ? '<button type="button" class="btn ghost sm" id="stk-pick-all">' + (pickedCount && pickedCount >= shown.length ? "取消全选" : "全选本页") + "</button>" : "") +
        '<span class="stk-count">' + (stkView.multi ? "已选 " + pickedCount + " 个" : "") + "</span>" +
        "</div>" +
        (shown.length
          ? '<div class="stk-grid' + (stkView.multi ? " multi" : "") + '">' + shown.map(s =>
            '<div class="stk-cell' + (stkView.picked[s.id] ? " picked" : "") + '" data-id="' + s.id + '" title="' + esc(s.name) + '">' +
            '<img class="stk-img" data-key="' + esc(s.key) + '" alt="' + esc(s.name) + '" title="' + esc(s.name) + '"/>' +
            (stkView.multi
              ? '<span class="stk-check"><svg class="ico"><use href="#i-check"/></svg></span>'
              : '<button type="button" class="stk-cell-del" data-del="' + s.id + '" aria-label="删除"><svg class="ico"><use href="#i-close"/></svg></button>') +
            "</div>").join("") + "</div>"
          : '<div class="stk-empty">' + (arr.length
            ? (series.length
              ? "这一栏还没有表情包。长按（或右键）任意表情包可以改所属系列，也可以用“管理系列”把整栏改名或清除。"
              : "还没有分栏。先点上面的“＋系列”建一个系列，再长按表情包把它归进去。")
            : "还没有表情包。支持一次选多个文件、任意格式（png / jpg / gif / webp / bmp…），名字会自动按文件名填好，可以改。也可以用“从 PDF/docx 导入”直接读文档里的图片链接。") + "</div>") +
        (stkView.multi
          ? '<div class="sheet-actions"><button class="btn ghost" data-act="cancel-multi">取消</button>' +
            '<button class="btn danger" data-act="del-multi"' + (pickedCount ? "" : " disabled") + '>删除选中 ' + pickedCount + ' 个</button></div>'          : "");
      // 异步填图
      stickerBox.querySelectorAll(".stk-img").forEach(img => {
        A().mediaGet(img.dataset.key).then(blob => {
          if (blob) return A().blobToDataURL(blob);
        }).then(url => { if (url) img.src = url; }).catch(() => {});
      });
      stickerBox.querySelectorAll(".stk-tab").forEach(b => {
        if (b.id === "stk-series-add") return;
        b.onclick = () => { stkView.tab = b.dataset.tab; stkView.picked = {}; drawStickerPanel(); };
      });
      const addBtn = stickerBox.querySelector("#stk-series-add");
      if (addBtn) addBtn.onclick = () => openSeriesSheet(null, arr);
      const manageBtn = stickerBox.querySelector("#stk-series-manage");
      if (manageBtn) manageBtn.onclick = () => openSeriesManageSheet(arr);
      stickerBox.querySelector("#stk-multi-toggle").onclick = () => {
        stkView.multi = !stkView.multi;
        stkView.picked = {};
        drawStickerPanel();
      };
      const pickAll = stickerBox.querySelector("#stk-pick-all");
      if (pickAll) pickAll.onclick = () => {
        const all = shown.length && shown.every(s => stkView.picked[s.id]);
        stkView.picked = {};
        if (!all) shown.forEach(s => { stkView.picked[s.id] = 1; });
        drawStickerPanel();
      };
      stickerBox.querySelectorAll(".stk-cell").forEach(cell => {
        cell.onclick = e => {
          if (e.target.closest(".stk-cell-del")) return;
          const s = arr.find(x => x.id === cell.dataset.id);
          if (!s) return;
          // 多选模式：点一下只勾选，不发送
          if (stkView.multi) {
            if (stkView.picked[s.id]) delete stkView.picked[s.id]; else stkView.picked[s.id] = 1;
            drawStickerPanel();
            return;
          }
          pushMsg({ role: "me", kind: "sticker", key: s.key, name: s.name, text: "" });
          stickerBox.classList.add("hidden");
          A().toast("已发送表情包，点“响应”");
        };
        // 长按改所属系列（多选模式下不抢长按）
        if (!stkView.multi) {
          let lp = null;
          const cancel = () => { if (lp) { clearTimeout(lp); lp = null; } };
          const open = () => { cancel(); openStickerSeriesSheet(s, arr); };
          cell.addEventListener("touchstart", () => { cancel(); lp = setTimeout(open, 550); }, { passive: true });
          cell.addEventListener("touchend", cancel);
          cell.addEventListener("touchmove", cancel);
          cell.addEventListener("touchcancel", cancel);
          cell.addEventListener("contextmenu", ev => { ev.preventDefault(); open(); });
        }
      });
      stickerBox.querySelectorAll(".stk-cell-del").forEach(b => {
        b.onclick = e => {
          e.stopPropagation();
          A().confirmDialog("删除这个表情包？", async () => {
            const s = arr.find(x => x.id === b.dataset.del);
            if (s) await A().mediaDel(s.key);
            S().stickers = arr.filter(x => x.id !== b.dataset.del);
            delete stkView.picked[b.dataset.del];
            A().save();
            drawStickerPanel();
          });
        };
      });
      const cm = stickerBox.querySelector('[data-act="cancel-multi"]');
      if (cm) cm.onclick = () => { stkView.multi = false; stkView.picked = {}; drawStickerPanel(); };
      const dm = stickerBox.querySelector('[data-act="del-multi"]');
      if (dm) dm.onclick = () => {
        const ids = Object.keys(stkView.picked);
        if (!ids.length) { A().toast("先点选要删除的表情包"); return; }
        A().confirmDialog("删除选中的 " + ids.length + " 个表情包？图片文件会一并删掉，不可恢复。", async () => {
          dm.disabled = true;
          dm.textContent = "删除中…";
          for (const id of ids) {
            const s = S().stickers.find(x => x.id === id);
            // 聊天里还在引用这张图时保留文件，只从库里移除
            if (s && !stickerStillUsed(s.key)) { try { await A().mediaDel(s.key); } catch (e) { /* 删不掉不阻断其余 */ } }
          }
          S().stickers = S().stickers.filter(x => ids.indexOf(x.id) < 0);
          stkView.picked = {};
          A().save();
          drawStickerPanel();
          A().toast("已删除 " + ids.length + " 个表情包");
        });
      };
      stickerBox.querySelector("#stk-import").onclick = () => pickStickerFiles(false);
      stickerBox.querySelector("#stk-import-multi").onclick = () => pickStickerFiles(true);
      stickerBox.querySelector("#stk-import-pdf").onclick = pickStickerPdf;
    }
    // 聊天消息里是否还在引用这张图（在引用时只退库不删文件，避免历史消息掉图）
    function stickerStillUsed(key) {
      const list = (S().contacts || []).reduce((n, p) => n.concat(p.messages || []), []);
      return list.some(m => m && (m.kind === "sticker" || m.kind === "image") && m.key === key);
    }
    // 单个表情包改所属系列
    function openStickerSeriesSheet(st, arr) {
      openSeriesSheet(st, arr, "把「" + st.name + "」放进哪个系列？");
    }
    // 系列选择弹层：st 传入时改单个；不传时新建系列（只记名字）
    function openSeriesSheet(st, arr, tip, onPick) {
      const series = stickerSeries(arr);
      const cur = st ? String(st.series || "").trim() : "";
      const mask = makeSheet(
        "<h3>" + (st ? "所属系列" : "新建系列") + "</h3>" +
        '<p class="stk-tip">' + esc(tip || "不同系列会分成不同的栏，方便 TA 按场景选图。") + "</p>" +
        (series.length
          ? '<div class="pdf-opts stk-series-opts">' + series.map(n =>
            '<button type="button" class="chip' + (n === cur ? " on" : "") + '" data-series="' + esc(n) + '">' + esc(n) + "</button>").join("") +
            (st ? '<button type="button" class="chip' + (!cur ? " on" : "") + '" data-series="">未分组</button>' : "") + "</div>"
          : "") +
        '<div class="field"><label>' + (st ? "新系列名字（输入后点“使用”）" : "系列名字") + "</label>" +
        '<input id="stk-series-new" maxlength="12" placeholder="例如：线条小狗 / 柴犬日常"/></div>' +
        '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button>' +
        '<button class="btn" data-act="ok">' + (st ? "使用这个系列" : "创建") + "</button></div>"
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      mask.querySelector('[data-act="cancel"]').onclick = close;
      mask.querySelectorAll("[data-series]").forEach(b => {
        b.onclick = () => {
          mask.querySelectorAll("[data-series]").forEach(x => x.classList.toggle("on", x === b));
          const nv = mask.querySelector("#stk-series-new");
          if (nv && !nv.value.trim()) nv.placeholder = "或输入新系列名字";
        };
      });
      const newEl = mask.querySelector("#stk-series-new");
      mask.querySelector('[data-act="ok"]').onclick = () => {
        const typed = (newEl.value || "").trim();
        // 输入框优先；没输入时用当前选中的系列（“未分组”的 data-series 是空串）
        const picked = mask.querySelector('[data-series].on');
        const name = typed || (picked ? String(picked.dataset.series || "").trim() : "");
        if (!name && !picked) { A().toast("选一个已有系列，或输入新系列名字"); return; }
        if (st) { st.series = name; A().save(); }
        else if (!name) { A().toast("系列名字不能空着"); return; }
        close();
        if (onPick) onPick(name);
        else drawStickerPanel();
      };
      later(() => newEl.focus(), 60);
    }
    // 管理系列：重命名 / 整栏挪到别的系列 / 删掉系列（只退栏不删图）
    function openSeriesManageSheet(arr) {
      const mask = makeSheet(
        "<h3>管理系列</h3>" +
        '<p class="stk-tip">改名字后聊天里的分栏会跟着变；“清除”只把这一栏的图退回未分组，不会删图。</p>' +
        '<div class="stk-name-list">' + stickerSeries(arr).map((n, i) =>
          '<div class="sn-row" data-series="' + esc(n) + '">' +
          '<input class="sn-name" name="s' + i + '" maxlength="12" value="' + esc(n) + '"/>' +
          '<span class="sn-file">' + arr.filter(s => String(s.series || "").trim() === n).length + " 个</span>" +
          '<button type="button" class="btn ghost sm" data-rename="' + i + '">改名</button>' +
          '<button type="button" class="btn ghost sm" data-clear="' + esc(n) + '">清除</button>' +
          "</div>").join("") + "</div>" +
        '<div class="sheet-actions"><button class="btn" data-act="done">完成</button></div>'
      );
      document.body.appendChild(mask);
      const close = () => { mask.remove(); drawStickerPanel(); };
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      mask.querySelector('[data-act="done"]').onclick = close;
      mask.querySelectorAll("[data-rename]").forEach(b => {
        b.onclick = () => {
          const row = b.closest(".sn-row");
          const from = row ? row.dataset.series : "";
          const to = String((mask.querySelector('[name="s' + b.dataset.rename + '"]') || {}).value || "").trim();
          if (!to || to === from) { A().toast("先改个名字再点改名"); return; }
          arr.forEach(s => { if (String(s.series || "").trim() === from) s.series = to; });
          if (stkView.tab === from) stkView.tab = to;
          A().save();
          A().toast("已改名为「" + to + "」");
          close();
        };
      });
      mask.querySelectorAll("[data-clear]").forEach(b => {
        b.onclick = () => {
          const from = b.dataset.clear;
          A().confirmDialog("清除系列「" + from + "」？图不会删，只是退回未分组。", () => {
            arr.forEach(s => { if (String(s.series || "").trim() === from) s.series = ""; });
            if (stkView.tab === from) stkView.tab = STK_ALL;
            A().save();
            mask.remove();
            drawStickerPanel();
          });
        };
      });
    }
    // 名字识别与后缀函数已提到模块顶层（nameFromFile / extOf）
    function pickStickerFiles(multi) {
      const fi = document.createElement("input");
      fi.type = "file";
      // 任意格式都能选（非图片导入时会提示失败）
      fi.accept = "*/*";
      fi.multiple = !!multi;
      fi.onchange = () => {
        const files = Array.from(fi.files || []);
        if (!files.length) return;
        openStickerNameSheet(files);
      };
      fi.click();
    }
    // 批量导入：每个文件一行，名字已按文件名自动填好，可逐条修改
    function openStickerNameSheet(files) {
      const mask = makeSheet(
        "<h3>导入表情包（" + files.length + " 个）</h3>" +
        '<p class="stk-tip">名字已按文件名自动填好，可以直接改；gif 等格式原样保留。<br/>“图上写了什么”可选，填了 TA 才能看懂这张图是什么情绪，选图才不会反复用同一张。</p>' +
        '<div class="stk-name-list">' + files.map((f, i) =>
          '<div class="sn-row" data-i="' + i + '">' +
          '<span class="sn-ext">' + esc(extOf(f)) + "</span>" +
          '<input class="sn-name" name="n' + i + '" maxlength="16" value="' + esc(nameFromFile(f)) + '"/>' +
          '<input class="sn-cap" name="c' + i + '" maxlength="24" placeholder="图上写了什么（可选，例：骄傲）"/>' +
          '<span class="sn-file">' + esc(f.name) + "</span></div>"
        ).join("") + "</div>" +
        '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button><button class="btn" data-act="save">导入</button></div>'
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      mask.querySelector('[data-act="cancel"]').onclick = close;
      mask.querySelector('[data-act="save"]').onclick = async () => {
        const btn = mask.querySelector('[data-act="save"]');
        btn.disabled = true;
        btn.textContent = "导入中…";
        if (!Array.isArray(S().stickers)) S().stickers = [];
        const seriesName = ((newSeriesEl && newSeriesEl.value) || "").trim() || series;
        let ok = 0, fail = 0;
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const nameEl = mask.querySelector('[name="n' + i + '"]');
          const name = (nameEl && nameEl.value.trim()) || nameFromFile(f);
          const capEl = mask.querySelector('[name="c' + i + '"]');
          const caption = (capEl && capEl.value.trim() || "").slice(0, 24);
          try {
            const dataURL = await readImageAsDataURL(f);
            const key = "sticker_" + A().uid();
            // 原样存原始字节，gif 动图不掉帧
            const blob = /\.gif$/i.test(f.name) || f.type === "image/gif" ? f : A().dataURLToBlob(dataURL);
            await A().mediaPut(key, blob);
            S().stickers.unshift({ id: A().uid(), name, key, caption, series: seriesName, mime: f.type || "", ext: extOf(f), ts: Date.now() });
            ok++;
          } catch (e) { fail++; }
        }
        if (S().stickers.length > 400) S().stickers = S().stickers.slice(0, 400);
        A().save();
        close();
        if (seriesName) stkView.tab = seriesName;
        drawStickerPanel();
        A().toast(fail ? "已导入 " + ok + " 个，" + fail + " 个失败" : "已导入 " + ok + " 个表情包");
      };
    }

    /* ---------- 从 PDF / docx 导入：读文字层里的图片链接，批量下载入库 ---------- */
    function pickStickerPdf() {
      if (!window.PdfSticker) { A().toast("文档导入模块未加载"); return; }
      const fi = document.createElement("input");
      fi.type = "file";
      // docx 解 zip 就能拿正文，比 PDF 快很多；两种都收，按后缀分流
      fi.accept = "application/pdf,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx";
      fi.onchange = async () => {
        const file = (fi.files || [])[0];
        if (!file) return;
        const isDocx = /\.docx$/i.test(file.name) || /wordprocessingml/.test(file.type || "");
        const mask = makeSheet(
          "<h3>正在读文档</h3>" +
          '<p class="stk-tip">' + esc(file.name) + "<br/>" +
          (isDocx ? "docx 解包读正文，很快…" : "只读文字层，不渲染页面，稍等一下…") + "</p>" +
          '<div class="pdf-status" id="pdf-status">解析中…</div>'
        );
        document.body.appendChild(mask);
        const status = mask.querySelector("#pdf-status");
        try {
          const list = isDocx
            ? await window.PdfSticker.extractFromDocx(file)
            : await window.PdfSticker.extractFromPdf(file, (p, total) => {
              status.textContent = "已读第 " + p + " / " + total + " 页…";
            });
          mask.remove();
          if (!list.length) {
            A().toast("没找到图片链接，确认文档里的链接是 .png/.jpg 这类直链");
            return;
          }
          openPdfStickerSheet(list);
        } catch (e) {
          mask.remove();
          A().toast((e && e.message) || "文档解析失败");
        }
      };
      fi.click();
    }

    // 解析结果列表：名字可改，默认全选；下载状态逐条回写
    function openPdfStickerSheet(list) {
      // 下载方式：auto 先直连、不行走中转；relay 只走中转；direct 只直连
      let mode = "auto";
      const mask = makeSheet(
        "<h3>从文档找到 " + list.length + " 个图片链接</h3>" +
        '<p class="stk-tip">名字取自链接上一行，可以直接改。不需要的取消勾选。</p>' +
        '<div class="pdf-opts">' +
        '<div class="pdf-opts-row"><span>下载</span>' +
        '<button type="button" class="chip on" data-mode="auto">智能（直连→中转）</button>' +
        '<button type="button" class="chip" data-mode="relay">只用中转</button>' +
        '<button type="button" class="chip" data-mode="direct">只直连</button></div>' +
        '<div class="pdf-opts-row"><span>并发</span>' +
        '<button type="button" class="chip" data-conc="1">1</button>' +
        '<button type="button" class="chip" data-conc="2">2</button>' +
        '<button type="button" class="chip on" data-conc="4">4</button></div>' +
        '<div class="pdf-legend"><b class="ok">绿</b>=已下载 <b class="bad">红</b>=失败 <b class="via">中转</b>=直连被拦但中转拿到了</div>' +
        "</div>" +
        '<div class="stk-name-list pdf-list">' + list.map((it, i) =>
          '<div class="sn-row pdf-row" data-i="' + i + '">' +
          '<input type="checkbox" class="pdf-ck" name="p' + i + '" checked/>' +
          '<input class="sn-name" name="n' + i + '" maxlength="16" value="' + esc(it.name) + '"/>' +
          '<span class="sn-file" title="' + esc(it.url) + '">' + esc(it.url.replace(/^https?:\/\//, "")) + "</span>" +
          '<span class="pdf-state" data-st="' + i + '">待下载</span></div>'
        ).join("") + "</div>" +
        '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button>' +
        '<button class="btn ghost hidden" data-act="retry">重试失败项</button>' +
        '<button class="btn" data-act="save">下载并导入</button></div>'
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      mask.querySelector('[data-act="cancel"]').onclick = close;
      // 下载方式与并发是本地选择，不入库，只影响本次下载
      let conc = 4;
      mask.querySelectorAll("[data-mode]").forEach(b => {
        b.onclick = () => {
          mode = b.dataset.mode;
          mask.querySelectorAll("[data-mode]").forEach(x => x.classList.toggle("on", x === b));
        };
      });
      mask.querySelectorAll("[data-conc]").forEach(b => {
        b.onclick = () => {
          conc = Number(b.dataset.conc) || 4;
          mask.querySelectorAll("[data-conc]").forEach(x => x.classList.toggle("on", x === b));
        };
      });

      // 跑一轮下载：只处理还挂在列表里且未成功的项，状态逐条回写
      async function runRound(items, btn) {
        const setState = (r) => {
          const el = mask.querySelector('[data-st="' + r.idx + '"]');
          if (!el) return;
          el.textContent = r.ok ? "已下载" : r.err;
          el.className = "pdf-state " + (r.ok ? "ok" : "bad");
        };
        let got = 0;
        const done = await window.PdfSticker.downloadAll(items, r => {
          setState(r);
          got++;
          btn.textContent = "下载中 " + got + "/" + items.length;
        }, { mode: mode, concurrency: conc, delayMs: 350 });
        return done;
      }

      // 把下载成功的写进表情包库：先登记，真正写库由 flushStore 等完
      function store(done) {
        if (!Array.isArray(S().stickers)) S().stickers = [];
        let ok = 0, fail = 0;
        for (const r of done) {
          if (!r.ok) { fail++; continue; }
          try {
            const key = "sticker_" + A().uid();
            const ext = (r.url.match(/\.([A-Za-z0-9]{1,5})(?:[?#]|$)/) || [])[1] || "png";
            pendingStore.push({ key, blob: r.blob });
            S().stickers.unshift({ id: A().uid(), name: r.name, key, caption: "", mime: (r.blob && r.blob.type) || "", ext: ext.toLowerCase(), ts: Date.now() });
            ok++;
          } catch (e) { fail++; }
        }
        if (S().stickers.length > 400) S().stickers = S().stickers.slice(0, 400);
        A().save();
        return { ok, fail };
      }
      // 声明提到 store 之前，避免先用后声明
      const pendingStore = [];
      // mediaPut 是异步的，入库要真的等完，否则面板关了图还没进库
      async function flushStore() {
        for (const p of pendingStore) {
          try { await A().mediaPut(p.key, p.blob); } catch (e) { /* 单张写不进不阻断其余 */ }
        }
        pendingStore.length = 0;
      }

      const saveBtn = mask.querySelector('[data-act="save"]');
      const retryBtn = mask.querySelector('[data-act="retry"]');
      // 收集当前勾选且还没下载成功的项
      function pickTodo() {
        const todo = [];
        for (let i = 0; i < list.length; i++) {
          const el = mask.querySelector('[data-st="' + i + '"]');
          if (el && el.classList.contains("ok")) continue;
          const ck = mask.querySelector('[name="p' + i + '"]');
          if (!ck || !ck.checked) continue;
          const nameEl = mask.querySelector('[name="n' + i + '"]');
          todo.push({ url: list[i].url, name: ((nameEl && nameEl.value.trim()) || list[i].name), idx: i });
        }
        return todo;
      }

      saveBtn.onclick = async () => {
        const todo = pickTodo();
        if (!todo.length) { A().toast("没有需要下载的项，或都没勾选"); return; }
        saveBtn.disabled = true;
        mask.querySelectorAll(".pdf-ck,.sn-name").forEach(el => { el.disabled = true; });
        const done = await runRound(todo, saveBtn);
        const r1 = store(done);
        await flushStore();
        drawStickerPanel();
        saveBtn.textContent = "完成";
        const left = list.length - mask.querySelectorAll(".pdf-state.ok").length;
        if (left > 0) retryBtn.classList.remove("hidden");
        if (!r1.ok) {
          A().toast("全部失败：直连被跨域拦、中转也没拉到，换“只用中转”再试");
          saveBtn.disabled = false;
          return;
        }
        if (!left) { later(close, 900); }
        A().toast(r1.fail ? "已导入 " + r1.ok + " 个，还有 " + left + " 个失败" : "已导入 " + r1.ok + " 个表情包");
        saveBtn.disabled = false;
      };

      // 重试只跑失败项，不重跑已成功的
      retryBtn.onclick = async () => {
        const todo = pickTodo();
        if (!todo.length) { A().toast("没有失败项了"); return; }
        retryBtn.disabled = true;
        saveBtn.disabled = true;
        const done = await runRound(todo, retryBtn);
        const r2 = store(done);
        await flushStore();
        drawStickerPanel();
        const left = list.length - mask.querySelectorAll(".pdf-state.ok").length;
        retryBtn.textContent = left ? "重试失败项（剩 " + left + "）" : "全部完成";
        if (!left) retryBtn.classList.add("hidden");
        A().toast(r2.ok ? "又拉到 " + r2.ok + " 个" : "还是拉不到，可能链接已失效或中转被限流");
        retryBtn.disabled = false;
        saveBtn.disabled = false;
      };
    }

    loadContactAvatar(c).then(() => { if (msgs.isConnected) draw(); });
    draw();
  }

  // 图片气泡内容从 IndexedDB 异步取回（带缓存，避免重绘时反复读库）
  function fillChatImg(root, cache) {
    (root || document).querySelectorAll(".wx-img[data-key]").forEach(img => {
      if (img.dataset.loaded) return;
      img.dataset.loaded = "1";
      const key = img.dataset.key;
      if (cache[key]) { img.src = cache[key]; return; }
      A().mediaGet(key).then(blob => blob ? A().blobToDataURL(blob) : "").then(url => {
        if (!url) { if (img.isConnected) img.classList.add("miss"); return; }
        cache[key] = url;
        if (img.isConnected) img.src = url;
      }).catch(() => { if (img.isConnected) img.classList.add("miss"); });
    });
  }
  // 点击气泡里的图片放大查看（复用相册页 lightbox 样式）
  function bindImageZoom(msgs) {
    msgs.querySelectorAll(".wx-img").forEach(el => {
      el.onclick = () => {
        const src = el.getAttribute("src");
        if (!src) { A().toast("图片已丢失"); return; }
        const lb = document.createElement("div");
        lb.className = "lightbox";
        lb.innerHTML = '<img src="' + src + '"/><button class="lb-close" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></button>';
        lb.onclick = () => lb.remove();
        document.body.appendChild(lb);
      };
    });
  }
  // 选一张图发出：mode=camera 时优先调用相机，缩图后写入 IndexedDB
  function pickImageFile(push, cache, mode) {
    const fi = document.createElement("input");
    fi.type = "file";
    fi.accept = "image/*";
    if (mode === "camera") fi.capture = "environment";
    fi.onchange = async () => {
      const file = (fi.files || [])[0];
      if (!file) return;
      let dataURL = "";
      try { dataURL = await shrinkImage(file, 1080); }
      catch (e) { A().toast("图片读取失败，换一张试试"); return; }
      try {
        const key = "chatimg_" + A().uid();
        await A().mediaPut(key, A().dataURLToBlob(dataURL));
        cache[key] = dataURL;
        push({ role: "me", kind: "image", key, text: "" });
        A().toast("图片已发送，点“响应”让 TA 看");
      } catch (e) {
        A().toast(e && e.name === "QuotaExceededError" ? "存储空间不足，发送失败" : "图片保存失败");
      }
    };
    fi.click();
  }
  // 从相册选一张已有照片发出（直接引用相册的 key，不重复占用存储）
  function sendFromAlbum(push, cache) {
    const photos = Array.isArray(S().photos) ? S().photos : [];
    if (!photos.length) {
      const mask = makeSheet(
        "<h3>相册里还没有照片</h3>" +
        '<p class="wx-rec-count">先去相册导入几张图，再回来发送。</p>' +
        '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button>' +
        '<button class="btn" data-act="go">去相册导入</button></div>'
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      mask.querySelector('[data-act="cancel"]').onclick = close;
      mask.querySelector('[data-act="go"]').onclick = () => {
        close();
        try { A().openApp("album"); } catch (e) { A().toast("打不开相册"); }
      };
      return;
    }
    const list = photos.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 60);
    const mask = makeSheet(
      "<h3>选择照片发送</h3>" +
      '<p class="wx-rec-count">共 ' + photos.length + " 张，显示最近 " + list.length + " 张</p>" +
      '<div class="wx-photo-grid">' + list.map(p =>
        '<button type="button" class="wx-photo" data-id="' + esc(p.id) + '"><span class="wxp-loading"></span></button>'
      ).join("") + "</div>" +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    mask.querySelectorAll(".wx-photo").forEach(async btn => {
      const p = list.find(x => x.id === btn.dataset.id);
      if (!p) return;
      try {
        const blob = await A().mediaGet(p.key);
        if (!blob) return;
        const url = await A().blobToDataURL(blob);
        if (!btn.isConnected) return;
        const img = document.createElement("img");
        img.src = url;
        img.alt = "照片";
        btn.insertBefore(img, btn.firstChild);
      } catch (e) { /* 单张取不到时保留占位 */ }
    });
    mask.querySelectorAll(".wx-photo").forEach(btn => {
      btn.onclick = () => {
        const p = list.find(x => x.id === btn.dataset.id);
        if (!p) return;
        close();
        push({ role: "me", kind: "image", key: p.key, text: "" });
        A().toast("照片已发送，点“响应”让 TA 看");
      };
    });
  }
  // 发送位置：常用地点 + 可选详细地址，真实发出 location 消息
  function sendLocation(push) {
    const PLACES = ["家", "学校", "公司", "咖啡厅", "电影院", "公园", "地铁站", "餐厅", "健身房", "机场"];
    const mask = makeSheet(
      "<h3>发送位置</h3>" +
      '<div class="wx-place-grid">' + PLACES.map(p =>
        '<button type="button" class="wx-place" data-place="' + esc(p) + '"><svg class="ico"><use href="#i-pin"/></svg><span>' + esc(p) + "</span></button>"
      ).join("") + "</div>" +
      '<div class="field"><label>详细地址（可选）</label><input name="addr" maxlength="40" placeholder="例如：天街 3 楼靠窗"/></div>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    mask.querySelectorAll(".wx-place").forEach(b => {
      b.onclick = () => {
        const addr = mask.querySelector('[name="addr"]').value.trim();
        close();
        push({ role: "me", kind: "location", place: b.dataset.place, addr, text: "" });
        A().toast("位置已发送");
      };
    });
  }
  // 红包 / 礼物 / 转账：共用一个金额弹层，只是标题、图标与字段不同
  function openMoneySheet(kind, push) {
    const CFG = {
      packet: { title: "发红包", label: "红包金额", tip: "发出去后 TA 一点开就能看到", send: "塞进红包", bless: "恭喜发财，大吉大利", noun: "红包" },
      gift: { title: "送礼物", label: "礼物价值", tip: "挑一句想说的话，TA 拆礼物时会看到", send: "送出礼物", bless: "给你点的奶茶，趁热喝", noun: "礼物" },
      transfer: { title: "转账", label: "转账金额", tip: "转账说明会一起发出去", send: "确认转账", bless: "拿去买好吃的", noun: "转账" }
    };
    const GIFTS = ["奶茶", "鲜花", "电影票", "蛋糕", "口红", "游戏", "演唱会门票", "拥抱"];
    const cfg = CFG[kind] || CFG.packet;
    const giftRow = kind === "gift"
      ? '<div class="field"><label>礼物名称</label><input name="gname" maxlength="16" placeholder="例如：一杯奶茶"/>' +
      '<div class="wx-chips">' + GIFTS.map(g => '<button type="button" class="wx-chip" data-gift="' + esc(g) + '">' + esc(g) + "</button>").join("") + "</div></div>"
      : "";
    const mask = makeSheet(
      "<h3>" + cfg.title + "</h3>" + giftRow +
      '<div class="field"><label>' + cfg.label + "（元）</label>" +
      '<input name="amt" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="例如：52.00"/></div>' +
      '<div class="field"><label>' + (kind === "gift" ? "想说的话" : "祝福语 / 说明") + "</label>" +
      '<input name="bless" maxlength="40" placeholder="' + cfg.bless + '"/></div>' +
      '<p class="wx-rec-count">' + cfg.tip + "</p>" +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button>' +
      '<button class="btn" data-act="send">' + cfg.send + "</button></div>"
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    mask.querySelectorAll(".wx-chip").forEach(ch => {
      ch.onclick = () => {
        const g = mask.querySelector('[name="gname"]');
        if (g) g.value = ch.dataset.gift;
        mask.querySelectorAll(".wx-chip").forEach(x => x.classList.toggle("on", x === ch));
      };
    });
    mask.querySelector('[data-act="send"]').onclick = () => {
      const amt = parseFloat(mask.querySelector('[name="amt"]').value);
      if (!(amt > 0)) { A().toast("金额要大于 0"); return; }
      if (amt > 999999) { A().toast("金额太大了"); return; }
      const bless = mask.querySelector('[name="bless"]').value.trim();
      const gname = kind === "gift" ? (mask.querySelector('[name="gname"]').value.trim() || "小礼物") : "";
      close();
      push({ role: "me", kind, amount: Math.round(amt * 100) / 100, gift: gname, bless, text: "" });
      A().toast(cfg.noun + "已发出");
    };
  }
  // 收藏：把已有收藏作为消息发出；没有收藏时告诉用户怎么收藏
  function openFavoritePicker(push) {
    const favs = Array.isArray(S().favorites) ? S().favorites : [];
    if (!favs.length) {
      const mask = makeSheet(
        "<h3>还没有收藏</h3>" +
        '<p class="wx-rec-count">在聊天页点自己的消息可以收藏，之后随时发回给 TA。</p>' +
        '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">知道了</button></div>'
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      mask.querySelector('[data-act="cancel"]').onclick = close;
      return;
    }
    const list = favs.slice().reverse().slice(0, 80);
    const mask = makeSheet(
      "<h3>收藏</h3>" +
      '<p class="wx-rec-count">共 ' + favs.length + " 条，点一条发出去</p>" +
      '<div class="wx-fav-list">' + list.map(f =>
        '<button type="button" class="wx-fav" data-id="' + esc(f.id) + '"><span class="wfv">' + esc(f.text) + "</span>" +
        '<span class="wft">' + esc(A().fmtTime(f.ts)) + "</span></button>"
      ).join("") + "</div>" +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    mask.querySelectorAll(".wx-fav").forEach(b => {
      b.onclick = () => {
        const f = favs.find(x => x.id === b.dataset.id);
        if (!f) return;
        close();
        push({ role: "me", kind: "fav", text: f.text, title: f.title || "收藏" });
        A().toast("收藏已发送");
      };
    });
  }
  // 收藏一条文字（供消息长按菜单与“收藏”功能共用）
  function addFavorite(text, title) {
    const t = String(text || "").trim();
    if (!t) return false;
    if (!Array.isArray(S().favorites)) S().favorites = [];
    S().favorites.push({ id: A().uid(), text: t.slice(0, 500), title: title || "收藏", ts: Date.now() });
    if (S().favorites.length > 300) S().favorites = S().favorites.slice(-300);
    A().save();
    return true;
  }
  // 视频通话：全屏呼叫层，接听后计时，挂断后在会话里留下通话记录
  function startVideoCall(c, push) {
    const mask = document.createElement("div");
    mask.className = "wx-call-layer";
    let timer = null, secs = 0, connected = false;
    const fmt = s => pad(Math.floor(s / 60)) + ":" + pad(s % 60);
    mask.innerHTML =
      '<div class="wx-call-inner">' +
      '<div class="wx-call-avatar">' + contactAvatarHTML(c) + "</div>" +
      '<div class="wx-call-name">' + esc(A().contactName(c)) + "</div>" +
      '<div class="wx-call-state" id="wc-state">正在等待对方接听…</div>' +
      '<div class="wx-call-btns">' +
      '<button type="button" class="wcb on" id="wc-on" aria-label="接听"><svg class="ico"><use href="#i-phone-on"/></svg><span>接听</span></button>' +
      '<button type="button" class="wcb off" id="wc-off" aria-label="挂断"><svg class="ico"><use href="#i-phone-off"/></svg><span>挂断</span></button>' +
      "</div></div>";
    document.body.appendChild(mask);
    function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }
    function hangup() {
      stopTimer();
      mask.remove();
      push({ role: "me", kind: "call", video: true, secs: connected ? secs : 0, missed: !connected, text: "" });
      try {
        if (!Array.isArray(S().calls)) S().calls = [];
        S().calls.push({ id: A().uid(), dir: "out", ts: Date.now(), secs: connected ? secs : 0 });
        A().save();
      } catch (e) { /* 通话记录写不进去不影响会话 */ }
      A().toast(connected ? "视频通话已结束" : "已取消通话");
    }
    mask.querySelector("#wc-on").onclick = () => {
      if (connected) return;
      connected = true;
      secs = 0;
      const st = mask.querySelector("#wc-state");
      if (st) st.textContent = fmt(0);
      timer = every(() => {
        secs++;
        const el = mask.querySelector("#wc-state");
        if (!el) { stopTimer(); return; }
        el.textContent = fmt(secs);
        if (secs >= 3600) hangup();
      }, 1000);
    };
    mask.querySelector("#wc-off").onclick = hangup;
  }
  /* ---------- 对外投递：其他模块（如咪嗷物流）往指定联系人发一条消息 ----------
     · 正在看这个会话时直接重绘聊天页；否则只写入会话并保存，下次进入自然可见
     · 返回联系人对象，方便调用方拿到名字 会话 id */
  function pushToContact(contactId, msg) {
    migrateLegacyChat();
    const arr = contacts();
    const c = arr.find(x => x && x.id === contactId) || arr[0];
    if (!c) return null;
    if (!Array.isArray(c.messages)) c.messages = [];
    const obj = Object.assign({}, msg || {});
    obj.id = A().uid();
    obj.ts = Date.now();
    c.messages.push(obj);
    // 外部模块（情侣空间/快递等）直接往会话里塞消息，同样要走上限，否则又会长回去
    if (trimMessages(c)) renderWindow = RENDER_WINDOW;
    c.lastTs = obj.ts;
    if (obj.role === "me") c.pending = true;
    A().save();
    // 当前正停在这个会话的聊天页时，直接重绘，消息立刻出现在屏幕上
    const body = document.querySelector("#app-layer .app-body");
    if (body && body.querySelector("#wx-msgs") && body.classList.contains("wx-chat-body")) {
      try { renderChatPage(body, c); } catch (e) { /* 重绘失败不影响消息已保存 */ }
    }
    return c;
  }

  /* ---------- 自动回复的跨作用域取消口 ----------
     延时任务在 renderChatPage 内部，而“重新开始话题/清空记录”在菜单作用域，
     两边靠这个变量握手；聊天页销毁或退出时置空，避免调到已失效的闭包 */
  let currentCancel = null;
  function cancelPendingReply() {
    if (typeof currentCancel === "function") { try { currentCancel(); } catch (e) { /* 页面已销毁时忽略 */ } }
  }

  /* ---------- 情绪呼吸环境光 ----------
     只影响聊天页的显示层：不写存储、不动其他页面。
     优先读回复末尾的隐藏标签（如 【mood: 爱意】），没标签时用关键词兜底。 */
  const MOOD_ALIASES = {
    happy: "happy", 开心: "happy", 高兴: "happy", 哈哈: "happy", 哈哈笑: "happy", 快乐: "happy",
    love: "love", 爱意: "love", 爱: "love", 喜欢: "love", 想你: "love", 宝贝: "love", darling: "love", love: "love",
    flirty: "flirty", 暧昧: "flirty", 害羞: "flirty", 亲亲: "flirty", 撒娇: "flirty",
    sad: "sad", 难过: "sad", 累: "sad", 委屈: "sad", 伤心: "sad", 悲伤: "sad", 哭: "sad",
    angry: "angry", 生气: "angry", 哼: "angry", 吃醋: "angry", 愤怒: "angry", 恼: "angry",
    excited: "excited", 兴奋: "excited", 惊喜: "excited", 激动: "excited", 期待: "excited"
  };
  // 关键词优先级：先强情绪（生气/难过/兴奋），再爱/开心，避免一句里多个词时抢错
  const MOOD_PATTERNS = [
    ["angry", ["生气", "吃醋", "哼", "恼火", "气死"]],
    ["sad", ["难过", "委屈", "伤心", "想哭", "好累", "累了", "疲惫"]],
    ["excited", ["兴奋", "惊喜", "太好啦", "好激动", "哇塞"]],
    ["flirty", ["暧昧", "害羞", "亲亲", "抱抱", "蹭蹭"]],
    ["love", ["爱你", "喜欢你", "想你", "宝贝", "darling", "love"]],
    ["happy", ["开心", "高兴", "哈哈", "嘿嘿", "嘻嘻"]]
  ];
  // 强情绪：除回复基础 +1 外再 +3（爱/厕味/兴奋）
  const STRONG_MOODS = ["love", "flirty", "excited"];
  // 从末尾取隐藏情绪标签；返回去掉标签后的正文与情绪名
  function extractMoodTag(text) {
    let t = String(text || "");
    let mood = "";
    const re = /[\s\u3000]*(?:【\s*mood\s*[:：]\s*([^】]{1,12})】|\[\s*mood\s*[:：]\s*([^\]]{1,12})\])/gi;
    t = t.replace(re, (all, a, b) => {
      const key = String(a || b || "").trim().toLowerCase();
      if (MOOD_ALIASES[key]) mood = MOOD_ALIASES[key];
      return "";
    });
    // 标签可能在任意位置（模型常把它放句尾），清掉后顺手收拾留下的行首空白
    return { text: t.replace(/^[ \t\r\n]+/, "").replace(/[ \t\r\n]+$/, ""), mood };
  }

  function detectMood(text) {
    const s = String(text || "").toLowerCase();
    for (const [mood, words] of MOOD_PATTERNS) {
      for (const w of words) { if (s.indexOf(w) >= 0) return mood; }
    }
    return "normal";
  }

  // 环境光的发光/息灯只保留聊天页里那份实现（renderChatPage 内）。
  // 这里只留一个“兜底复位”：离开聊天页时把残留的类名和内联 animation 清掉，
  // 避免两份实现互相覆盖、类名对不上（旧版这里还有一套 getMoodOverlay/applyMoodGlow，
  // 用的是 mood-xxx 类名，和 style.css 里的 #mood-overlay.xxx 不匹配，纯属重复代码）。
  function resetMoodOverlay() {
    const el = document.getElementById("mood-overlay");
    if (!el) return;
    el.className = "";
    el.style.animation = "";
  }

  /* ---------- 顶栏等级徽章：进入聊天页时先亮一次，不等第一条亲密度变动 ---------- */
  function drawChatLevelBadge(c) {
    const header = document.getElementById("app-layer") && document.getElementById("app-layer").querySelector(".app-header");
    if (!header || !c) return;
    let el = header.querySelector(".wx-level-badge");
    let info = null;
    try { info = window.App && window.App.intimacy ? window.App.intimacy.get(c.id) : null; } catch (e) { info = null; }
    if (!info) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement("div");
      el.className = "wx-level-badge";
      el.innerHTML = '<span class="wlb-lv"></span><span class="wlb-dot"></span><span class="wlb-bar"><i></i></span><span class="wlb-stage"></span>';
      header.appendChild(el);
    }
    el.querySelector(".wlb-lv").textContent = "Lv." + info.level;
    el.querySelector(".wlb-bar i").style.width = info.percent + "%";
    el.querySelector(".wlb-stage").textContent = info.maxLevel ? info.stage : info.stage + " · 还差 " + info.needNext;
  }

  /* ---------- 注册视图：聊天（Dock 与桌面入口都用它） ---------- */
  // 兼容两种时序：features.js 已建好 AppViews 则直接挂；若本文件先执行，
  // 则等 DOMContentLoaded（所有 script 同步执行完）再补挂，避免点图标时 AppViews.chat 不存在而报“功能开发中”
  function registerChatView() {
    if (!window.AppViews) return false;
    window.AppViews.chat = {
      title: "聊天",
      render(body) { renderConversationList(body); }
    };
    return true;
  }
  if (!registerChatView()) {
    document.addEventListener("DOMContentLoaded", function () {
      if (!registerChatView()) console.error("[chat] AppViews 未初始化，聊天视图无法注册");
    });
  }

  /* ---------- 头部清理：离开聊天时去掉“＋”/设置与副标题 ---------- */
  function cleanHeader(fullTitle) {
    const header = document.getElementById("app-layer") && document.getElementById("app-layer").querySelector(".app-header");
    if (!header) return;
    // 离开聊天页：取消还没发出去的自动回复
    cancelPendingReply();
    currentCancel = null;
    // 环境光只在聊天页呼吸，离开时顺手熄掉
    resetMoodOverlay();
    // 等级徽章贴在聊天页标题上，离开时必须一起去掉
    const badge = header.querySelector(".wx-level-badge");
    if (badge) badge.remove();
    // 离开聊天页：清掉生图面板记住的当前会话，避免以后发的图落到已退出的会话
    if (window.ImageGen && window.ImageGen.setCurrentContact) { try { window.ImageGen.setCurrentContact(""); } catch (e) { /* 忽略 */ } }
    [".wx-add", ".wx-more"].forEach(sel => {
      const el = header.querySelector(sel);
      if (el) el.remove();
    });
    const title = header.querySelector("h2");
    if (title) title.textContent = fullTitle || "聊天";
    // 会话列表里名字靠左，去掉聊天页的绝对居中样式
    header.classList.remove("wx-header");
    const back = header.querySelector(".app-back");
    if (back) back.onclick = () => window.App.closeApp();
  }

  /* ---------- 退出聊天页时清理定时器、播放状态与头部按钮 ---------- */
  const origClose = window.App && window.App.closeApp;
  if (origClose && !window.App.__chatPatched) {
    window.App.closeApp = function () {
      alive = false;
      clearAll();
      cleanHeader("聊天");
      return origClose.apply(this, arguments);
    };
    window.App.__chatPatched = true;
  }

  window.ChatKit = {
    openPersonaForm, openContactEditor, renderConversationList, renderChatPage,
    nameFromFile, migrateLegacyChat, pushToContact, cancelPendingReply, teardown: clearAll
  };
})();
