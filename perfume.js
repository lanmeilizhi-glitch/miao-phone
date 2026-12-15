/* ===== perfume.js —— 雾隐调香室（双人互动调香）
   · 结构：顶部 AI 气泡 → 前调 / 中调 / 后调 三区（每区 3 个试管槽位）→ 香调材料库（横向滑动）→ 封存香水
   · 交互：点材料库成分 → 原生 DOM 克隆飞入对应区第一个空槽 → 槽位与香水瓶按已选成分做 CSS 渐变幻彩
   · AI：进屋/清空时主动邀请（≤20 字）；每次添加后 900ms 防抖请求 ≤30 字画面感点评；
         接口未就绪时不伪造 TA 的话，只提示去设置
   · 封存：先弹自定义浅色命名框（可留空让 TA 取名）→ 请求 JSON 命名 + 香评 → 入库后弹“香水已入库”
   · 记录：localStorage（saved_perfumes），首次读取会自动从旧键 perfume_recipes_v1 迁移
   · 红线：无 Canvas / 无 3D 库，全部原生 DOM + CSS 渐变与 transition；AI 请求全异步不阻塞界面 */
(function () {
  "use strict";

  const LS_KEY = "saved_perfumes";          // 香水库（用户指定的入库键名）
  const LS_KEY_OLD = "perfume_recipes_v1";  // 旧键：只用于一次性迁移，不双写
  const LS_DRAFT = "perfume_draft_v1";
  const SLOTS = 3;                 // 每区 3 个槽位
  const DEBOUNCE_MS = 900;         // 添加成分的 AI 防抖
  const MAX_NOTES = 9;             // 9 个成分全部用完才允许封存
  const BUBBLE_HOLD = 6000;        // 气泡停留时间
  const THINKING_TEXT = "Ta 正在低头闻香...";   // 请求进行中的真实等待文案（不是假数据）

  // ---------- 香调材料库：真实香水常用成分，按挥发层归类 ----------
  const NOTES = [
    // 前调：柑橘 / 清甜 / 绿叶
    { id: "citrus", name: "柑橘", layer: "top", c1: "#F6DCA0", c2: "#E9B96A", note: "明亮的开场，一挤就亮的果皮" },
    { id: "bergamot", name: "佛手柑", layer: "top", c1: "#E7E6AE", c2: "#C9CE82", note: "微苦的茶感柑橘，干净又克制" },
    { id: "lemon", name: "柠檬", layer: "top", c1: "#F8EFB2", c2: "#E4D872", note: "尖锐清爽，像刚擦过的玻璃" },
    { id: "neroli", name: "橙花", layer: "top", c1: "#FBEBD2", c2: "#F0CFA2", note: "带一点蜜的白花，柔软透明" },
    { id: "mint", name: "薄荷", layer: "top", c1: "#E2F1E6", c2: "#B4D9C4", note: "凉意一线，把整瓶空气拉开" },
    // 中调：花香 / 心核
    { id: "rose", name: "玫瑰", layer: "mid", c1: "#F7D9DE", c2: "#E3A2B2", note: "露水未干的玫瑰，带一点刺" },
    { id: "jasmine", name: "茉莉", layer: "mid", c1: "#FBF2D6", c2: "#EEDC9E", note: "夜色里的白花，越闻越近" },
    { id: "iris", name: "鸢尾", layer: "mid", c1: "#E6E4F0", c2: "#C6C1DD", note: "粉感的紫灰，安静又高级" },
    { id: "lily", name: "铃兰", layer: "mid", c1: "#E9F2E2", c2: "#C8DEBE", note: "细小的白铃，绿意裹着花香" },
    { id: "osmanthus", name: "桂花", layer: "mid", c1: "#FBEBC4", c2: "#EBC983", note: "秋日下午，甜里带一点杏" },
    // 后调：木质 / 树脂 / 麝香
    { id: "cedar", name: "雪松", layer: "base", c1: "#E4D9C6", c2: "#C0AC8C", note: "削开的铅笔木，干爽挺直" },
    { id: "sandal", name: "檀香木", layer: "base", c1: "#EBDCC4", c2: "#CBAE86", note: "奶感的木，慢慢贴住皮肤" },
    { id: "patchouli", name: "广藿香", layer: "base", c1: "#DCCDB6", c2: "#A98F6E", note: "潮湿的土与药感，很有骨架" },
    { id: "musk", name: "麝香", layer: "base", c1: "#F4EEE6", c2: "#DCCFC0", note: "干净的体温，几乎闻不到却离不开" },
    { id: "amber", name: "琥珀", layer: "base", c1: "#F2DFC0", c2: "#D6A96F", note: "暖树脂，把整瓶调子焐热" },
    { id: "vanilla", name: "香草", layer: "base", c1: "#F6E9D2", c2: "#E2C79C", note: "微甜的奶油尾韵，收尾很软" },
    { id: "vetiver", name: "岩兰草", layer: "base", c1: "#DCE3CC", c2: "#A9B891", note: "带烟的草根，苦得很稳" },
    { id: "frank", name: "乳香", layer: "base", c1: "#EFE6D4", c2: "#D2BE9C", note: "教堂里的树脂，清凉带一点辛" }
  ];
  const NOTE_MAP = {};
  NOTES.forEach(n => { NOTE_MAP[n.id] = n; });

  const LAYERS = [
    { key: "top", label: "前调", hint: "0–15 分钟 · 第一印象" },
    { key: "mid", label: "中调", hint: "15 分钟–3 小时 · 香水的骨头" },
    { key: "base", label: "后调", hint: "3 小时以后 · 留在皮肤上的" }
  ];

  // ---------- 小工具 ----------
  function A() { return window.App; }
  function esc(s) { return A() && A().esc ? A().esc(s) : String(s == null ? "" : s); }
  function uid() { return A() && A().uid ? A().uid() : Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function toast(msg) { if (A() && A().toast) A().toast(msg); }
  function personaName() {
    const s = A() && A().state;
    const p = (s && s.persona) || {};
    return String(p.name || "TA").trim() || "TA";
  }
  function callName() {
    const s = A() && A().state;
    const p = (s && s.persona) || {};
    return String(p.callUser || "你").trim() || "你";
  }

  /* ---------- 状态 ----------
     slots: { top:[id|null x3], mid:[...], base:[...] } */
  let slots = emptySlots();
  let root = null;
  let timers = [];
  let aiTimer = null;
  let aiSeq = 0;              // 只让最后一次请求上屏，旧请求静默丢弃
  let isAsking = false;       // 请求锁：上一个 AI 请求没结束就不再发新请求
  let pendingNote = null;     // 锁期间最后一次点击的成分，解锁后补一次点评
  let bubbleTimer = null;
  let sealing = false;

  function emptySlots() {
    const o = {};
    LAYERS.forEach(l => { o[l.key] = [null, null, null]; });
    return o;
  }
  function chosenIds() {
    const out = [];
    LAYERS.forEach(l => slots[l.key].forEach(id => { if (id) out.push(id); }));
    return out;
  }
  function chosenCount() { return chosenIds().length; }
  function usedIds() { return chosenIds(); }

  function saveDraft() {
    try { localStorage.setItem(LS_DRAFT, JSON.stringify(slots)); } catch (e) { }
  }
  function loadDraft() {
    try {
      const raw = localStorage.getItem(LS_DRAFT);
      if (!raw) return;
      const o = JSON.parse(raw) || {};
      LAYERS.forEach(l => {
        const arr = Array.isArray(o[l.key]) ? o[l.key] : [];
        for (let i = 0; i < SLOTS; i++) {
          const id = arr[i];
          slots[l.key][i] = (typeof id === "string" && NOTE_MAP[id]) ? id : null;
        }
      });
    } catch (e) { }
  }

  /* ---------- 配方卡存储：saved_perfumes；旧键只在第一次读取时迁移一次 ---------- */
  function readRecipes() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw != null) {
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr : [];
      }
      // 新键还没写过：把旧键的存量搬过来，老用户的香水不会凭空消失
      const legacy = localStorage.getItem(LS_KEY_OLD);
      if (legacy != null) {
        const old = JSON.parse(legacy);
        return Array.isArray(old) ? old : [];
      }
      return [];
    } catch (e) { return []; }
  }
  function writeRecipes(arr) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(arr.slice(-60)));
      return true;
    } catch (e) { return false; }
  }

  /* ---------- 渐变幻彩：把已选成分的颜色拼成一段 CSS 渐变 ---------- */
  function mixGradient(ids, angle) {
    const cols = ids.map(id => NOTE_MAP[id]).filter(Boolean);
    if (!cols.length) return "none";
    if (cols.length === 1) return "linear-gradient(160deg, " + cols[0].c1 + " 0%, " + cols[0].c2 + " 100%)";
    const step = 100 / (cols.length - 1);
    const stops = cols.map((c, i) => c.c1 + " " + Math.round(i * step * 0.5) + "%, " + c.c2 + " " + Math.round(i * step * 0.5 + step * 0.5) + "%");
    return "linear-gradient(" + (angle || 135) + "deg, " + stops.join(", ") + ")";
  }
  // 层内渐变：只按该层成分混色（试管里的液体）
  function layerGradient(key) {
    const ids = slots[key].filter(Boolean);
    if (!ids.length) return "none";
    const cols = ids.map(id => NOTE_MAP[id]);
    if (cols.length === 1) return "linear-gradient(180deg, " + cols[0].c1 + " 0%, " + cols[0].c2 + " 100%)";
    const stops = [];
    cols.forEach((c, i) => {
      const p0 = Math.round(i * 100 / cols.length);
      const p1 = Math.round((i + 1) * 100 / cols.length);
      stops.push(c.c1 + " " + p0 + "%", c.c2 + " " + p1 + "%");
    });
    return "linear-gradient(180deg, " + stops.join(", ") + ")";
  }

  /* ---------- AI：静默点评（防抖 + 异步，绝不阻塞界面） ----------
     请求链路：requestComment → window.AI.generateNoteReply → ai.js 的 callAPI（项目唯一 AI 通道，
     自动带上设置里的接口地址 / 模型名 / API Key / temperature）。本模块绝不自己拼 fetch。 */
  const LAYER_LABEL = { top: "前调", mid: "中调", base: "后调" };
  // 当前配方的真实快照：前中后调逐层报名字，没滴的写“（还没有）”
  function layerNames(key) {
    const names = slots[key].filter(Boolean).map(id => (NOTE_MAP[id] ? NOTE_MAP[id].name : ""));
    return names.length ? names.join("、") : "（还没有）";
  }
  function commentPrompt(note) {
    const layerLabel = LAYER_LABEL[note.layer] || "前调";
    return "你现在是【" + personaName() + "】。用户正在和你一起调香水。" +
      "目前香水的前调是：" + layerNames("top") +
      "，中调是：" + layerNames("mid") +
      "，后调是：" + layerNames("base") + "。" +
      "用户刚刚添加了【" + note.name + "】（加进了" + layerLabel + "：" + note.note + "）。" +
      "请结合你的人设给出 30 字以内的点评，必须有画面感或情绪价值，" +
      "像“雪松的木质香，很适合下雨天呢，你想到了什么？”这样，" +
      "最好带一个让 Ta 想接话的小追问，像是在商量而不是下结论。" +
      "直接说话，不要动作描写、不要引号、不要解释成分知识、不要换行。";
  }
  // 开局 / 清空：瓶子是空的，让 TA 主动抛一个邀请或建议，而不是干巴巴的“先滴一滴前调”
  function openerPrompt() {
    return "你现在的名字是【" + personaName() + "】。你们正在一起调香，目前瓶子是空的。" +
      "请结合你的人设，用 20 个字以内，主动提出一个调香建议或邀请" +
      "（比如：“要不要先从你最爱的柑橘味开始？”或“今天想调个清冷点的味道吗？”）。" +
      "直接说话，不要动作描写、不要引号、不要解释、不要换行。";
  }
  // 空瓶时的本地开场：接口没设置 / 请求失败时也不冷场，同样随机抽一句
  const OPEN_FALLBACKS = [
    "先从你最爱的柑橘开始？", "今天想调个清冷点的味道吗？",
    "滴一滴前调，我陪你闻", "想调一瓶像你的味道吗？",
    "先上点绿叶调，清醒一下？", "我手边有雪松，要不要试试？"
  ];
  function openLine() {
    return OPEN_FALLBACKS[Math.floor(Math.random() * OPEN_FALLBACKS.length)];
  }
  // 接口真的挂了才用：从本地数组随机抽一句，不再永远只报同一句“我走神了一下”
  const FALLBACK_NOTES = [
    "薄荷的清香，很提神呢", "嗯，这个味道我很喜欢", "这一滴，加得刚好",
    "有点上头，再多一点试试", "这个味道，很像你", "闻着就心情好",
    "很干净的一缕，我喜欢", "搭得很妙，继续呀", "这个味道很适合你"
  ];
  function fallbackComment() {
    return FALLBACK_NOTES[Math.floor(Math.random() * FALLBACK_NOTES.length)];
  }
  // 封存：要 TA 以 JSON 返回命名 + 香评；userNamed 为真时名字以用户写的为准，只让 TA 写香评
  function sealPrompt(userNamed) {
    const recipe = "前调：" + layerNames("top") + "，中调：" + layerNames("mid") + "，后调：" + layerNames("base");
    const head = "我们刚刚共同调制了一瓶香水，" + recipe + "。";
    if (userNamed) {
      return "你现在是【" + personaName() + "】。" + head +
        "用户已经给这瓶香水取好了名字。请用你的人设写一段 50 字以内的走心香评，点出前中后调的变化。" +
        "请严格以 JSON 格式输出：{\"name\": \"香水名字\", \"review\": \"香评\"}，" +
        "其中 name 原样返回用户给的名字。只输出 JSON，不要 Markdown 代码块、不要解释。";
    }
    return "你现在是【" + personaName() + "】。" + head +
      "请用你的人设，为这瓶香水命名（3-5 个字），并写一段 50 字以内的走心香评。" +
      "请严格以 JSON 格式输出：{\"name\": \"香水名字\", \"review\": \"香评\"}。" +
      "只输出 JSON，不要 Markdown 代码块、不要解释、不要多余文字。";
  }
  function aiReady() {
    return !!(window.AI && typeof window.AI.generateNoteReply === "function" &&
      window.AI.apiReady && window.AI.apiReady(A() && A().state));
  }
  function aiBlockText() {
    const reason = (window.AI && window.AI.apiBlockReason) ? window.AI.apiBlockReason(A() && A().state) : "接口未设置";
    return reason + "，设置接口后 TA 才会点评";
  }

  function scheduleComment(note) {
    // 请求锁还压着：不发新请求，只记住最后一次点击的成分，等解锁后补一次点评
    if (isAsking) { pendingNote = note; return; }
    clearTimeout(aiTimer);
    aiTimer = setTimeout(() => {
      aiTimer = null;
      requestComment(note);
    }, DEBOUNCE_MS);
  }
  function releaseCommentLock() {
    isAsking = false;
    const wait = pendingNote;
    pendingNote = null;
    if (wait && root) scheduleComment(wait);   // 解锁后再走一次防抖，连点会被合并成一次
  }
  async function requestComment(note) {
    if (!root || isAsking) return;
    if (!aiReady()) {
      setBubble(aiBlockText(), true);
      return;
    }
    const seq = ++aiSeq;
    isAsking = true;                 // 上锁：期间点材料只进试管，不再发 API
    setThinking(true);
    let text = "";
    // 只放一条 system（人设 + 完整配方 + 指令），当前成分作为唯一 user 轮次。
    // 旧写法把同一段 Prompt 既当首参又塞进 messages[0]，重复注入会让部分接口直接报错。
    const sys = commentPrompt(note);
    try { window.__pfLastPrompt = sys; } catch (_) { }
    const msgs = [
      { role: "system", content: sys },
      { role: "user", content: "我刚往" + (LAYER_LABEL[note.layer] || "前调") + "加了【" + note.name + "】，你怎么看？" }
    ];
    try {
      // 完全复用主聊天的请求通道：generateNoteReply 内部走 callAPI，自动带 Key / 地址 / 模型
      text = await window.AI.generateNoteReply(sys, msgs);
    } catch (e) {
      // 真实报错原样上控制台：跨域、401 钥匙错、Token 超限都在这行现形
      console.error("调香API报错啦：", e);
      try { window.__pfLastError = { at: Date.now(), message: (e && e.message) || String(e) }; } catch (_) { }
      releaseCommentLock();
      if (seq !== aiSeq) return;
      setThinking(false);
      setBubble(fallbackComment(), true);
      return;
    }
    releaseCommentLock();
    if (seq !== aiSeq) return;      // 期间又加了新成分：旧点评作废
    text = cleanComment(text);
    setThinking(false);
    setBubble(text || fallbackComment());
  }
  function cleanComment(t) {
    let s = String(t == null ? "" : t).replace(/\r/g, "").split("\n")[0] || "";
    s = s.replace(/^[\s"'“”‘’「『【]+/, "").replace(/[\s"'“”‘’」』】]+$/, "");
    s = s.replace(/^[^：:]{1,8}[:：]\s*/, "");   // 去掉“点评：”这类前缀
    return s.slice(0, 46);
  }
  // 从模型回复里抠出第一个 JSON 对象（模型常会包上 ```json 或多说两句）
  function extractJSON(text) {
    const s = String(text || "");
    const start = s.indexOf("{");
    if (start < 0) return null;
    for (let i = s.length - 1; i > start; i--) {
      if (s[i] !== "}") continue;
      try {
        const obj = JSON.parse(s.slice(start, i + 1));
        if (obj && typeof obj === "object") return obj;
      } catch (e) { /* 往前找正确的闭合括号 */ }
    }
    return null;
  }

  /* ---------- 开局引导：空瓶时让 TA 主动开口（进屋 / 清空都走这里） ---------- */
  function requestOpener() {
    if (!root) return;
    // 接口没设置：不伪造 TA 的话，只给一句本地开场 + 去设置的提示
    if (!aiReady()) { setBubble(aiBlockText(), true); return; }
    if (isAsking) return;                 // 已有请求在跑，不抢接口
    const seq = ++aiSeq;
    isAsking = true;
    setThinking(true);
    const sys = openerPrompt();
    try { window.__pfLastPrompt = sys; } catch (_) { }
    window.AI.generateNoteReply(sys, [
      { role: "system", content: sys },
      { role: "user", content: "瓶子还是空的，你想从哪里开始？" }
    ]).then(text => {
      releaseCommentLock();
      if (seq !== aiSeq || !root) return;
      setThinking(false);
      setBubble(cleanComment(text) || openLine());
    }).catch(e => {
      console.error("调香API报错啦：", e);
      try { window.__pfLastError = { at: Date.now(), message: (e && e.message) || String(e) }; } catch (_) { }
      releaseCommentLock();
      if (seq !== aiSeq || !root) return;
      setThinking(false);
      setBubble(openLine(), true);
    });
  }

  /* ---------- 气泡 ---------- */
  function setBubble(text, soft) {
    const b = root && root.querySelector("#pf-bubble");
    if (!b) return;
    b.classList.remove("thinking");
    b.classList.toggle("soft", !!soft);
    b.querySelector(".pf-bubble-text").textContent = text;
    b.classList.add("on");
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => { b.classList.remove("on"); }, BUBBLE_HOLD);
  }
  function setThinking(on) {
    const b = root && root.querySelector("#pf-bubble");
    if (!b) return;
    clearTimeout(bubbleTimer);
    b.classList.remove("soft");
    b.classList.toggle("thinking", !!on);
    b.querySelector(".pf-bubble-text").textContent = on ? THINKING_TEXT : b.querySelector(".pf-bubble-text").textContent;
    if (on) b.classList.add("on");
  }
  // 本地即时开场：先上屏，避免等接口的那几秒气泡是空的；空瓶时再让 TA 真发一条引导
  function idleBubble() {
    const b = root && root.querySelector("#pf-bubble");
    if (!b) return;
    b.classList.remove("thinking", "soft");
    b.querySelector(".pf-bubble-text").textContent = chosenCount()
      ? "继续加，我在旁边闻着。"
      : openLine();
    b.classList.add("on");
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => { b.classList.remove("on"); }, BUBBLE_HOLD);
    if (!chosenCount()) requestOpener();
  }

  /* ---------- 渲染 ---------- */
  function iconSvg(id, size) {
    return '<svg class="ico"' + (size ? ' style="width:' + size + 'px;height:' + size + 'px"' : "") + '><use href="#' + id + '"/></svg>';
  }
  function shellHTML() {
    let h = "";
    h += '<div class="pf-top">' +
      '<div class="pf-bubble" id="pf-bubble">' +
      '<span class="pf-bubble-face">' + iconSvg("i-cat", 16) + "</span>" +
      '<span class="pf-bubble-text"></span>' +
      '<i class="pf-dot"></i><i class="pf-dot"></i><i class="pf-dot"></i>' +
      "</div>" +
      '<button class="pf-clear" id="pf-clear" type="button">' + iconSvg("i-trash", 15) + "<span>清空</span></button>" +
      '<button class="pf-gy-btn" id="pf-gallery" type="button" aria-label="香水陈列馆">' + iconSvg("i-shelf", 17) + "</button>" +
      "</div>";

    h += '<div class="pf-desk" id="pf-desk">';
    h += '<div class="pf-bottle-wrap">' +
      '<div class="pf-bottle" id="pf-bottle"><i class="pf-bottle-neck"></i><i class="pf-bottle-cap"></i><i class="pf-bottle-liquid" id="pf-liquid"></i></div>' +
      '<div class="pf-bottle-name" id="pf-bottle-name">未命名</div>' +
      "</div>";
    h += '<div class="pf-layers" id="pf-layers">';
    LAYERS.forEach(l => {
      h += '<section class="pf-layer" data-layer="' + l.key + '">' +
        '<header class="pf-layer-head"><b>' + l.label + "</b><i>" + l.hint + "</i></header>" +
        '<div class="pf-slots">';
      for (let i = 0; i < SLOTS; i++) {
        h += '<div class="pf-slot" data-layer="' + l.key + '" data-index="' + i + '"><i class="pf-drop"></i></div>';
      }
      h += "</div></section>";
    });
    h += "</div></div>";

    h += '<div class="pf-library">' +
      '<div class="pf-lib-head"><b>香调材料库</b><i>点一下，滴进对应的调区</i></div>' +
      '<div class="pf-lib-scroll" id="pf-lib">';
    NOTES.forEach(n => {
      h += '<button class="pf-chip" type="button" data-note="' + n.id + '">' +
        '<i class="pf-chip-dot" style="background:linear-gradient(150deg,' + n.c1 + "," + n.c2 + ')"></i>' +
        "<span>" + n.name + "</span></button>";
    });
    h += "</div></div>";

    h += '<div class="pf-foot">' +
      '<p class="pf-count" id="pf-count">已选 0 / ' + MAX_NOTES + " 味</p>" +
      '<button class="pf-seal" id="pf-seal" type="button">封存香水</button>' +
      "</div>";
    return h;
  }

  function mount(body) {
    root = document.createElement("div");
    root.className = "pf-root";
    root.id = "pf-root";
    root.innerHTML = shellHTML();
    body.appendChild(root);

    root.querySelector("#pf-clear").onclick = onClear;
    const gyBtn = root.querySelector("#pf-gallery");
    if (gyBtn) gyBtn.onclick = showGallery;   // 陈列馆：只读展示
    root.querySelector("#pf-seal").onclick = onSeal;
    root.querySelector("#pf-lib").addEventListener("click", onChip);
    root.querySelector("#pf-layers").addEventListener("click", onSlotTap);

    loadDraft();
    renderAll();
    idleBubble();     // 空瓶时会顺手让 TA 主动抛一个调香邀请
  }

  function renderAll() {
    LAYERS.forEach(l => {
      const sec = root.querySelector('.pf-layer[data-layer="' + l.key + '"]');
      if (!sec) return;
      const slotEls = sec.querySelectorAll(".pf-slot");
      slots[l.key].forEach((id, i) => {
        const el = slotEls[i];
        if (!el) return;
        el.classList.toggle("filled", !!id);
        el.dataset.note = id || "";
        const drop = el.querySelector(".pf-drop");
        if (id) {
          const n = NOTE_MAP[id];
          drop.style.background = "linear-gradient(160deg," + n.c1 + "," + n.c2 + ")";
          el.title = n.name;
        } else {
          drop.style.background = "none";
          el.title = "";
        }
      });
      sec.querySelector(".pf-slots").style.setProperty("--pf-layer-grad", layerGradient(l.key));
      sec.classList.toggle("active", slots[l.key].some(Boolean));
    });
    // 香水瓶：整体渐变幻彩
    const ids = chosenIds();
    const liquid = root.querySelector("#pf-liquid");
    if (liquid) {
      liquid.style.background = mixGradient(ids, 160);
      liquid.style.height = Math.min(84, 12 + ids.length * 9) + "%";
      liquid.classList.toggle("empty", !ids.length);
    }
    const bottle = root.querySelector("#pf-bottle");
    if (bottle) bottle.classList.toggle("full", ids.length >= MAX_NOTES);
    const cnt = root.querySelector("#pf-count");
    if (cnt) cnt.textContent = "已选 " + ids.length + " / " + MAX_NOTES + " 味";
    const seal = root.querySelector("#pf-seal");
    if (seal) seal.classList.toggle("ready", ids.length >= MAX_NOTES);
    // 材料库：已用成分压暗
    root.querySelectorAll(".pf-chip").forEach(chip => {
      chip.classList.toggle("used", usedIds().indexOf(chip.dataset.note) >= 0);
    });
    saveDraft();
  }

  /* ---------- 交互：添加 / 飞入 ---------- */
  function firstEmpty(layer) {
    for (let i = 0; i < SLOTS; i++) if (!slots[layer][i]) return i;
    return -1;
  }
  function onChip(e) {
    const chip = e.target.closest(".pf-chip");
    if (!chip || !root) return;
    const n = NOTE_MAP[chip.dataset.note];
    if (!n) return;
    if (usedIds().indexOf(n.id) >= 0) { toast(n.name + " 已经滴进去了"); return; }
    if (chosenCount() >= MAX_NOTES) { toast("九格都满了，先封存或清空"); return; }
    let idx = firstEmpty(n.layer);
    let layer = n.layer;
    if (idx < 0) {                       // 该层满了：溢出到还有空位的层
      const alt = LAYERS.map(l => l.key).find(k => firstEmpty(k) >= 0);
      if (!alt) { toast("九格都满了，先封存或清空"); return; }
      layer = alt; idx = firstEmpty(alt);
    }
    slots[layer][idx] = n.id;
    flyTo(chip, layer, idx, n);
    renderAll();
    // 上一次点评还在进行中：只把材料滴进试管，不重复惊动接口
    if (isAsking) return;
    setThinking(true);
    scheduleComment(n);
  }
  function flyTo(chipEl, layer, index, n) {
    const sec = root.querySelector('.pf-layer[data-layer="' + layer + '"]');
    const slotEl = sec && sec.querySelectorAll(".pf-slot")[index];
    if (!slotEl || !chipEl.getBoundingClientRect) return;
    const from = chipEl.getBoundingClientRect();
    const to = slotEl.getBoundingClientRect();
    const ghost = document.createElement("span");
    ghost.className = "pf-ghost";
    ghost.style.cssText = "left:" + from.left + "px;top:" + from.top + "px;width:" + from.width +
      "px;height:" + from.height + "px;border-radius:" + Math.min(22, from.height / 2) + "px;" +
      "background:linear-gradient(150deg," + n.c1 + "," + n.c2 + ");";
    ghost.textContent = n.name;
    document.body.appendChild(ghost);
    const dx = (to.left + to.width / 2) - (from.left + from.width / 2);
    const dy = (to.top + to.height / 2) - (from.top + from.height / 2);
    slotEl.classList.add("receiving");
    requestAnimationFrame(() => {
      ghost.style.transform = "translate(" + dx + "px," + dy + "px) scale(.34)";
      ghost.style.opacity = ".2";
    });
    const t = setTimeout(() => {
      ghost.remove();
      slotEl.classList.remove("receiving");
      slotEl.classList.add("landed");
      const t2 = setTimeout(() => slotEl.classList.remove("landed"), 620);
      timers.push(t2);
    }, 560);
    timers.push(t);
  }
  function onSlotTap(e) {
    const slot = e.target.closest(".pf-slot");
    if (!slot || !slot.classList.contains("filled")) return;
    const k = slot.dataset.layer, i = +slot.dataset.index;
    if (!slots[k] || !slots[k][i]) return;
    const n = NOTE_MAP[slots[k][i]];
    slots[k][i] = null;
    renderAll();
    setBubble("把 " + n.name + " 撤掉了，再想想。", true);
  }
  function onClear() {
    if (!chosenCount()) { toast("试管还是空的"); return; }
    slots = emptySlots();
    clearTimeout(aiTimer);
    aiTimer = null;
    pendingNote = null;
    aiSeq++;
    renderAll();
    idleBubble();     // 清空后同样让 TA 重新开口邀请
    toast("已清空，重新开始");
  }

  /* ---------- 封存：先弹命名框 → AI 生成 JSON 命名 + 香评 → 入库后弹“香水已入库” ---------- */
  function onSeal() {
    if (sealing) return;
    const ids = chosenIds();
    if (!ids.length) { toast("至少滴一味香调"); return; }
    // 仪式感：不直接存，先让用户自己写名字（留空则让 TA 取名）
    askSealName(ids);
  }
  // 自定义浅色命名弹窗（JS 构建，不动页面布局）
  function askSealName(ids) {
    document.querySelectorAll(".pf-nm-mask").forEach(el => el.remove());
    const grad = mixGradient(ids, 150);
    const mask = document.createElement("div");
    mask.className = "pf-mask pf-nm-mask";
    mask.innerHTML =
      '<div class="pf-nm">' +
      '<div class="pf-nm-head"><b>给这瓶香水取个名字</b><i>留空就让 ' + esc(personaName()) + " 帮你取</i></div>" +
      '<i class="pf-nm-bottle" style="background:' + grad + '"></i>' +
      '<div class="pf-nm-field">' +
      '<input class="pf-nm-input" type="text" maxlength="12" placeholder="比如：雾隐之息" autocomplete="off">' +
      "</div>" +
      '<div class="pf-nm-foot">' +
      '<button class="btn ghost" data-act="cancel" type="button">再想想</button>' +
      '<button class="btn" data-act="ok" type="button">封存入库</button>' +
      "</div>" +
      "</div>";
    document.body.appendChild(mask);
    const input = mask.querySelector(".pf-nm-input");
    const close = () => mask.remove();
    const submit = () => {
      const nm = (input && input.value ? String(input.value) : "").trim().slice(0, 12);
      close();
      doSeal(ids, nm);
    };
    mask.addEventListener("click", e => {
      if (e.target === mask) { close(); return; }      // 点遮罩不算封存，随时可退
      const b = e.target.closest("[data-act]");
      if (!b) return;
      if (b.dataset.act === "cancel") close();
      else if (b.dataset.act === "ok") submit();
    });
    if (input) input.addEventListener("keydown", e => { if (e.key === "Enter") submit(); });
    // 软键盘弹起需要一点时间，稍等再聚焦
    const t = setTimeout(() => { try { if (input) input.focus(); } catch (_) { } }, 260);
    timers.push(t);
  }
  // 真正封存：占住请求锁 → 要 JSON → 写 saved_perfumes → 弹“香水已入库”
  async function doSeal(ids, userName) {
    if (sealing) return;
    if (!root) return;
    // 接口没设置时不再一口回绝：名字用用户写的，香评走本地兜底，照样入库
    if (!aiReady()) toast(aiBlockText() + "；这次先用本地香评入库");
    sealing = true;
    isAsking = true;                 // 封存也要占住这把锁，避免和点评请求抢接口
    const seal = root.querySelector("#pf-seal");
    if (seal) { seal.disabled = true; seal.textContent = "封存中…"; }
    setThinking(true);
    const userNamed = !!userName;
    const sys = sealPrompt(userNamed);
    try { window.__pfLastPrompt = sys; } catch (_) { }
    let raw = "";
    let parsed = { name: "", review: "" };
    try {
      if (!aiReady()) {
        throw new Error((window.AI && window.AI.apiBlockReason
          ? window.AI.apiBlockReason(A() && A().state) : "接口未设置") + "，先用本地香评入库");
      }
      raw = await window.AI.generateNoteReply(sys, [
        { role: "system", content: sys },
        { role: "user", content: userNamed
          ? "名字就叫“" + userName + "”，写一段香评，只返回 JSON。"
          : "帮我们这瓶香水取个名字，并写一段香评，只返回 JSON。" }
      ]);
      parsed = parseSeal(raw, userName);
    } catch (e) {
      // 接口挂了也不能抹掉用户的名字：名字用用户写的，香评用本地兜底，照常入库
      console.error("调香API报错啦：", e);
      try { window.__pfLastError = { at: Date.now(), message: (e && e.message) || String(e) }; } catch (_) { }
      parsed = { name: userName || "雾隐之息", review: fallbackComment() };
    }
    const recipe = {
      id: uid(),
      ts: Date.now(),
      name: parsed.name,
      review: parsed.review,
      top: slots.top.filter(Boolean).map(id => NOTE_MAP[id].name),
      mid: slots.mid.filter(Boolean).map(id => NOTE_MAP[id].name),
      base: slots.base.filter(Boolean).map(id => NOTE_MAP[id].name),
      ids: ids,
      grad: mixGradient(ids, 150)
    };
    const all = readRecipes();
    all.push(recipe);
    const ok = writeRecipes(all);
    sealing = false;
    releaseCommentLock();
    if (seal) { seal.disabled = false; seal.textContent = "封存香水"; }
    setThinking(false);
    setBubble("“" + recipe.name + "”——已经收进你的调香手账。");
    toast(ok ? "香水已入库" : "配方卡已生成，但本地空间不足没能存下");
    showRecipeCard(recipe, ok);
  }
  // 先按 JSON 读；模型没按格式回时退回行文本解析，名字始以用户写的优先
  function parseSeal(raw, userName) {
    const obj = extractJSON(raw);
    let name = "", review = "";
    if (obj) {
      name = String(obj.name || "").trim();
      review = String(obj.review || obj.text || obj.comment || "").trim();
    }
    if (!name || !review) {
      const lines = String(raw || "").replace(/\r/g, "").split("\n").map(s => s.trim()).filter(Boolean);
      const first = (lines[0] || "").replace(/^["'“”「【{]+|["'“”」】}]+$/g, "");
      const m = first.match(/^(.{1,14}?)\s*[|｜:：]\s*(.+)$/);
      if (m) { if (!name) name = m[1]; if (!review) review = (lines[1] || m[2]).trim(); }
      else { if (!name) name = first; if (!review) review = (lines[1] || first).trim(); }
    }
    if (userName) name = userName;                       // 用户写了名字就以用户为准
    if (!name || name.length > 12) name = "雾隐之息";
    if (!review) review = fallbackComment();
    return { name: name.slice(0, 12), review: review.replace(/^["'“”]+|["'“”]+$/g, "").slice(0, 160) };
  }

  /* ---------- 配方卡（手账风） ---------- */
  function showRecipeCard(r, saved) {
    const mask = document.createElement("div");
    mask.className = "pf-mask";
    const row = (label, arr) => '<div class="pf-rc-row"><span>' + label + "</span><em>" +
      (arr && arr.length ? esc(arr.join(" · ")) : "—") + "</em></div>";
    mask.innerHTML =
      '<div class="pf-rc">' +
      '<div class="pf-rc-tape"></div>' +
      '<div class="pf-rc-head">' +
      '<i class="pf-rc-bottle" style="background:' + r.grad + '"></i>' +
      '<div><h3>' + esc(r.name) + "</h3><p>" + esc(new Date(r.ts).toLocaleString("zh-CN", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })) + "</p></div>" +
      "</div>" +
      '<p class="pf-rc-review">' + esc(r.review || "") + "</p>" +
      row("前调", r.top) + row("中调", r.mid) + row("后调", r.base) +
      '<div class="pf-rc-foot">' +
      '<button class="btn ghost" data-act="again" type="button">再调一瓶</button>' +
      '<button class="btn" data-act="shelf" type="button">配方手账</button>' +
      "</div>" +
      "</div>";
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => {
      if (e.target === mask) { close(); return; }
      const b = e.target.closest("[data-act]");
      if (!b) return;
      if (b.dataset.act === "again") { close(); onClear(); }
      else if (b.dataset.act === "shelf") { close(); showShelf(); }
    });
    if (!saved) toast("配方卡已生成，但本地空间不足没能存下");
  }

  function showShelf() {
    const list = readRecipes().slice().reverse();
    const mask = document.createElement("div");
    mask.className = "pf-mask";
    let h = '<div class="pf-shelf"><div class="pf-shelf-head"><b>配方手账</b><i>' + list.length + " 瓶</i>" +
      '<button class="pf-shelf-x" type="button" data-act="close" aria-label="关闭">' + iconSvg("i-close", 16) + "</button></div>";
    if (!list.length) h += '<p class="pf-shelf-empty">还没有封存的香水，先去调一瓶吧。</p>';
    list.forEach(r => {
      h += '<article class="pf-shelf-card">' +
        '<i class="pf-rc-bottle sm" style="background:' + (r.grad || "none") + '"></i>' +
        '<div class="pf-shelf-main"><h4>' + esc(r.name) + "</h4>" +
        '<p>' + esc(r.review || "") + "</p>" +
        '<span>' + esc([(r.top || []).join("/"), (r.mid || []).join("/"), (r.base || []).join("/")].join(" · ")) + "</span></div>" +
        '<button class="pf-shelf-del" type="button" data-del="' + esc(r.id) + '" aria-label="删除">' + iconSvg("i-trash", 14) + "</button>" +
        "</article>";
    });
    h += "</div>";
    mask.innerHTML = h;
    document.body.appendChild(mask);
    mask.addEventListener("click", e => {
      if (e.target === mask) { mask.remove(); return; }
      const del = e.target.closest("[data-del]");
      if (del) {
        const rest = readRecipes().filter(x => String(x.id) !== del.dataset.del);
        writeRecipes(rest);
        mask.remove();
        showShelf();
        return;
      }
      if (e.target.closest('[data-act="close"]')) mask.remove();
    });
  }

  /* ---------- 香水陈列馆（纯展示，不改动调香与封存逻辑） ---------- */
  const GY_EMPTY_TEXT = "还没有存下属于我们的味道";

  function hexToRgb(hex) {
    let h = String(hex || "").trim().replace(/^#/, "");
    if (/^[0-9a-f]{3}$/i.test(h)) h = h.split("").map(c => c + c).join("");
    if (!/^[0-9a-f]{6}$/i.test(h)) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function rgbToHex(rgb) {
    return "#" + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
  }
  function mixHex(a, b, t) {
    const x = hexToRgb(a), y = hexToRgb(b);
    if (!x) return y ? rgbToHex(y) : "#D9CBB8";
    if (!y) return rgbToHex(x);
    return rgbToHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
  }
  function softHex(hex, amount) {
    const c = hexToRgb(hex);
    if (!c) return "#EFE6D8";
    return mixHex(rgbToHex(c), "#FFFFFF", amount);
  }
  // 前中后调颜色混合：优先用配方里存的色值，缺失时回退到 grad / 材料库
  function recipeShelfColors(r) {
    const saved = (r && r.colors) || {};
    const out = [];
    ["top", "mid", "base"].forEach(key => {
      if (saved[key]) { out.push(saved[key]); return; }
      const ids = (r && r[key]) || [];
      let a = null, b = null;
      ids.forEach(id => {
        const n = NOTE_MAP[id];
        if (!n) return;
        if (!a) a = n.c1;
        if (!b) b = n.c2;
      });
      if (a) out.push(mixHex(a, b || a, .5));
    });
    if (!out.length) {
      const g = String((r && r.grad) || "");
      const m = g.match(/#[0-9a-fA-F]{3,6}/g);
      if (m) m.slice(0, 3).forEach(c => out.push(c));
    }
    if (!out.length) out.push("#E6D6BE", "#CDBBA0");
    if (out.length === 1) out.push(mixHex(out[0], "#FFFFFF", .45));
    return out;
  }
  function shelfVialStyle(r) {
    const cs = recipeShelfColors(r);
    const stops = cs.map((c, i) => softHex(c, .18) + " " + Math.round(i / cs.length * 100) + "%");
    stops.push(softHex(cs[cs.length - 1], .55) + " 100%");
    return "linear-gradient(170deg," + stops.join(",") + ")";
  }
  function shelfDate(ts) {
    const d = new Date(Number(ts) || Date.now());
    const p = n => String(n).padStart(2, "0");
    return d.getFullYear() + "." + p(d.getMonth() + 1) + "." + p(d.getDate());
  }
  function shelfLayerLines(r) {
    return LAYERS.map(l => {
      const ids = (r && r[l.key]) || [];
      const names = ids.map(id => (NOTE_MAP[id] && NOTE_MAP[id].name) || "").filter(Boolean);
      return '<div class="pf-gy-row"><b>' + l.label + "</b><span>" +
        (names.length ? esc(names.join(" · ")) : "—") + "</span></div>";
    }).join("");
  }

  function showGallery() {
    if (document.querySelector(".pf-gy-mask")) return;   // 避免重复叠加
    const list = readRecipes().slice().reverse();
    const mask = document.createElement("div");
    mask.className = "pf-mask pf-gy-mask";
    let h = '<section class="pf-gy">' +
      '<header class="pf-gy-head"><b>香水陈列馆</b><i>' + list.length + " 瓶</i>" +
      '<button class="pf-gy-x" type="button" data-act="close" aria-label="关闭">' + iconSvg("i-close", 17) + "</button></header>";
    if (!list.length) {
      h += '<div class="pf-gy-empty"><i class="pf-gy-empty-vial"></i><p>' + GY_EMPTY_TEXT + "</p></div>";
    } else {
      h += '<div class="pf-gy-grid">';
      list.forEach((r, i) => {
        h += '<button class="pf-gy-item" type="button" data-gy="' + i + '">' +
          '<span class="pf-gy-vial"><i class="pf-gy-vial-cap"></i>' +
          '<i class="pf-gy-vial-body" style="background:' + shelfVialStyle(r) + '"></i></span>' +
          '<span class="pf-gy-name">' + esc(r.name || "未命名") + "</span>" +
          "</button>";
      });
      h += "</div>";
    }
    h += "</section>";
    mask.innerHTML = h;
    document.body.appendChild(mask);
    mask.addEventListener("click", e => {
      if (e.target === mask || e.target.closest('[data-act="close"]')) { mask.remove(); return; }
      const it = e.target.closest("[data-gy]");
      if (it) showGalleryDetail(list[Number(it.dataset.gy)] || list[0], mask);
    });
  }

  function showGalleryDetail(r, mask) {
    if (!r) return;
    const card = document.createElement("div");
    card.className = "pf-gy-detail";
    card.innerHTML =
      '<div class="pf-gy-d-card">' +
      '<button class="pf-gy-x" type="button" data-act="back" aria-label="返回">' + iconSvg("i-close", 17) + "</button>" +
      '<div class="pf-gy-d-top">' +
      '<span class="pf-gy-vial sm"><i class="pf-gy-vial-cap"></i>' +
      '<i class="pf-gy-vial-body" style="background:' + shelfVialStyle(r) + '"></i></span>' +
      '<div class="pf-gy-d-title"><h4>' + esc(r.name || "未命名") + "</h4>" +
      '<time>' + shelfDate(r.ts) + "</time></div></div>" +
      '<div class="pf-gy-d-formula">' + shelfLayerLines(r) + "</div>" +
      '<p class="pf-gy-d-review">' + esc(r.review || "这瓶还没有写下香评。") + "</p>" +
      "</div>";
    mask.appendChild(card);
    card.addEventListener("click", e => {
      if (e.target === card || e.target.closest('[data-act="back"]')) card.remove();
    });
  }

  /* ---------- 生命周期 ---------- */
  function teardown() {
    timers.forEach(t => clearTimeout(t));
    timers = [];
    clearTimeout(aiTimer);
    aiTimer = null;
    clearTimeout(bubbleTimer);
    pendingNote = null;
    isAsking = false;
    aiSeq++;
    sealing = false;
    document.querySelectorAll(".pf-mask, .pf-ghost").forEach(el => el.remove());
    root = null;
  }

  function register() {
    if (!window.AppViews) return;
    window.AppViews.perfume = {
      title: "雾隐调香室",
      render(body) {
        body.className = "app-body pf-body";
        body.style.padding = "0";
        teardown();
        mount(body);
      }
    };
  }

  function boot() {
    register();
    if (window.App && window.App.renderDesktop) { try { window.App.renderDesktop(); } catch (e) { } }
    window.addEventListener("pagehide", teardown);
  }
  boot();

  window.Perfume = {
    LS_KEY, LS_DRAFT, NOTES, LAYERS,
    get slots() { return JSON.parse(JSON.stringify(slots)); },
    chosenIds, mixGradient, layerGradient, parseSeal, cleanComment,
    showGallery, shelfVialStyle, recipeShelfColors, GY_EMPTY_TEXT,
    commentPrompt, openerPrompt, sealPrompt, layerNames, fallbackComment, FALLBACK_NOTES,
    OPEN_FALLBACKS, extractJSON, parseSeal,
    // 只读调试快照：真机控制台直接看最后一次真实报错与最后一次完整 Prompt
    get lastError() { return window.__pfLastError || null; },
    get lastPrompt() { return window.__pfLastPrompt || ""; },
    add(id, layer, index) {
      const n = NOTE_MAP[id];
      if (!n) return false;
      const k = layer || n.layer;
      const i = typeof index === "number" ? index : firstEmpty(k);
      if (i < 0 || i >= SLOTS || slots[k][i]) return false;
      slots[k][i] = id;
      if (root) renderAll();
      return true;
    },
    clear() { onClear(); },
    recipes: readRecipes,
    teardown
  };
})();
