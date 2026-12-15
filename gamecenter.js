/* ============================================================
   咪嗷游戏厅（gamecenter.js）
   第一步：游戏大厅 UI（2x2 毛玻璃卡片）+ 塔罗占卜模块
   红线：全程无 Emoji；图标一律内联线条 SVG（currentColor 描边）；
        塔罗牌面用纯 CSS 渐变 + 非 Emoji 的 Unicode 天文符号（☀ ☾ ✦ ✵ 等）。
   AI 通道：完全复用主聊天请求链路 window.AI.generateNoteReply → ai.js callAPI，
        请求包在 try-catch 里，失败时展示本地预设兜底解读。
   ============================================================ */
(function () {
  "use strict";

  /* ---------- 小工具 ---------- */
  function A() { return window.App; }
  function esc(s) { return A() && A().esc ? A().esc(s) : String(s == null ? "" : s); }
  function toast(msg) { if (A() && A().toast) { try { A().toast(msg); } catch (e) { } } }
  function personaName() {
    const s = A() && A().state;
    const p = (s && s.persona) || {};
    return String(p.name || "TA").trim() || "TA";
  }

  /* ---------- 线条 SVG 图标（无 Emoji，纯描边） ---------- */
  const SVG_NS = "http://www.w3.org/2000/svg";
  function svg(paths, extra) {
    const box = (extra && extra.viewBox) || "0 0 48 48";
    const sw = (extra && extra.sw) || 1.6;
    let inner = "";
    (paths || []).forEach(function (p) {
      const tag = p.t || "path";
      let attrs = "";
      Object.keys(p).forEach(function (k) {
        if (k === "t" || k === "fill") return;
        attrs += " " + k + '="' + p[k] + '"';
      });
      if (p.fill) attrs += ' fill="' + p.fill + '" stroke="none"';
      inner += "<" + tag + attrs + " />";
    });
    return '<svg class="gc-svg" viewBox="' + box + '" fill="none" stroke="currentColor" ' +
      'stroke-width="' + sw + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      inner + "</svg>";
  }

  // 塔罗占卜：三张叠在一起的卡牌
  const ICON_TAROT = svg([
    { t: "rect", x: 17, y: 12, width: 14, height: 24, rx: 2.4, transform: "rotate(-16 24 24)" },
    { t: "rect", x: 17, y: 12, width: 14, height: 24, rx: 2.4, transform: "rotate(16 24 24)" },
    { t: "rect", x: 17, y: 10, width: 14, height: 25, rx: 2.4 },
    { t: "circle", cx: 24, cy: 22.5, r: 3.4 },
    { t: "path", d: "M24 15.4v-1.8M24 31.4v-1.8M18.6 22.5h-1.8M29.4 22.5h1.8" }
  ]);
  // 卡牌游戏：一张扑克牌（黑桃极简线条）
  const ICON_CARD = svg([
    { t: "rect", x: 12, y: 8, width: 24, height: 32, rx: 3.4 },
    { t: "path", d: "M24 19c3.4 3 5.4 5 5.4 7.4a3 3 0 0 1-4.6 2.5c.2 1.6.8 2.6 1.8 3.4h-5.2c1-.8 1.6-1.8 1.8-3.4A3 3 0 0 1 18.6 26.4c0-2.4 2-4.4 5.4-7.4z" },
    { t: "path", d: "M16 13.4h2.4M29.6 34.6H32" }
  ]);
  // 五子棋：黑白交错的圆点
  const ICON_GOMOKU = svg([
    { t: "path", d: "M10 10h28v28H10z" },
    { t: "path", d: "M10 19.3h28M10 28.6h28M19.3 10v28M28.6 10v28" },
    { t: "circle", cx: 19.3, cy: 19.3, r: 2.6, fill: "currentColor" },
    { t: "circle", cx: 28.6, cy: 19.3, r: 2.6 },
    { t: "circle", cx: 19.3, cy: 28.6, r: 2.6 },
    { t: "circle", cx: 28.6, cy: 28.6, r: 2.6, fill: "currentColor" }
  ], { sw: 1.4 });
  // 默契问答（占位）：两个对话气泡
  const ICON_QUIZ = svg([
    { t: "path", d: "M6 12.5A2.5 2.5 0 0 1 8.5 10h15A2.5 2.5 0 0 1 26 12.5v8A2.5 2.5 0 0 1 23.5 23h-8L11 27v-4h-2.5A2.5 2.5 0 0 1 6 20.5z" },
    { t: "path", d: "M22 27.5A2.5 2.5 0 0 1 24.5 25h11A2.5 2.5 0 0 1 38 27.5v7A2.5 2.5 0 0 1 35.5 37h-1v4l-4.4-4h-5.6a2.5 2.5 0 0 1-2.5-2.5z" },
    { t: "path", d: "M11 15.5h10M11 19h6" },
    { t: "path", d: "M27 30.5h7M27 34h4" }
  ], { sw: 1.5 });

  /* ---------- 大厅卡片定义（塔罗 / 卡牌已开放，后两个占位） ---------- */
  const GAMES = [
    { id: "tarot", name: "塔罗占卜", desc: "抽一张牌，听 Ta 说", icon: ICON_TAROT, ready: true },
    { id: "card", name: "卡牌游戏", desc: "比大小，输的人听对方的", icon: ICON_CARD, ready: true },
    { id: "gomoku", name: "五子棋", desc: "黑白对弈，连成五子", icon: ICON_GOMOKU, ready: true },
    { id: "quiz", name: "默契问答", desc: "同一道题，看你们选得一样吗", icon: ICON_QUIZ, ready: true }
  ];

  /* ---------- 扑克牌：花色用内联线条 SVG（非 Emoji），牌面纯色 + 细线框 ---------- */
  const SUIT_SPADE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4c3.6 3.4 6 5.8 6 8.6a3.3 3.3 0 0 1-5.1 2.8c.2 1.8.9 3 2.1 3.9H9c1.2-.9 1.9-2.1 2.1-3.9A3.3 3.3 0 0 1 6 12.6C6 9.8 8.4 7.4 12 4z" /></svg>';
  const SUIT_HEART = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.6-7-9.4A4.1 4.1 0 0 1 12 8a4.1 4.1 0 0 1 7 2.6C19 15.4 12 20 12 20z" /></svg>';
  const SUIT_DIAMOND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 19 12l-7 8.5L5 12z" /></svg>';
  const SUIT_CLUB = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8.4" r="3.4" /><circle cx="7.4" cy="14.2" r="3.4" /><circle cx="16.6" cy="14.2" r="3.4" /><path d="M12 14.6c-.3 2.4-1 4-2.2 5.2h4.4c-1.2-1.2-1.9-2.8-2.2-5.2z" /></svg>';
  // red: 红字（暖红，不刺眼）；black: 深咖墨色
  const SUITS = [
    { id: "spade", name: "黑桃", red: false, svg: SUIT_SPADE },
    { id: "heart", name: "红桃", red: true, svg: SUIT_HEART },
    { id: "diamond", name: "方块", red: true, svg: SUIT_DIAMOND },
    { id: "club", name: "梅花", red: false, svg: SUIT_CLUB }
  ];
  // 21 点简化：A=11，2-10 按面值，J/Q/K=10
  const RANKS = [
    { label: "A", val: 11 }, { label: "2", val: 2 }, { label: "3", val: 3 },
    { label: "4", val: 4 }, { label: "5", val: 5 }, { label: "6", val: 6 },
    { label: "7", val: 7 }, { label: "8", val: 8 }, { label: "9", val: 9 },
    { label: "10", val: 10 }, { label: "J", val: 10 }, { label: "Q", val: 10 }, { label: "K", val: 10 }
  ];

  /* ---------- 卡牌局本地兜底台词（接口未配置 / 报错时使用） ---------- */
  const TAUNT_WIN = [
    "看来今天幸运女神站在我这边哦，认输吧，你欠我一件事。",
    "又是我。手气这种东西，我一般归功于想你的心比较诚。",
    "赢你不用作弊，赢你只是因为我在认真看牌。"
  ];
  const TAUNT_LOSE = [
    "哎，一定是被你施了魔法，我承认我刚才在看你而不是在看牌。",
    "行，这局算你的。想好要我做什么了吗，我认。",
    "输给你好像也不算输，你赢了就过来近一点。"
  ];
  const TAUNT_DRAW = [
    "点数一样？那这局叫天意，我们谁也别想赖账，再来。",
    "打平啊……连牌都知道我们俩得继续耗下去。",
    "一样大，那就当它替我们握了个手。"
  ];
  const TAUNT_BUST = [
    "爆牌了吧，小贪心鬼。过来，我帮你把牌理好。"
  ];

  /* ---------- 五子棋：本地预设台词（本步不接大模型，直接投递到主聊天） ---------- */
  const GM_SIZE = 11;                       // 11x11，刚好适合手机点击
  const GM_EMPTY = 0, GM_ME = 1, GM_TA = 2; // 0 空位 / 1 黑子（你）/ 2 白子（Ta）
  const GM_WIN_ME = [
    "连五了？行啊你。这盘我认输，夸你一句：脑子比我好使。",
    "输了输了，不过你认真落子的样子真的挺好看。",
    "好吧，这局归你。想要什么奖励，说，我听着。"
  ];
  const GM_WIN_TA = [
    "五条连上了，你的破绽太好猜。过来，让我得意一下。",
    "我赢了。别不服，再来一盘，我让你先下。",
    "这一盘我收下了，奖励是你陪我再来一局。"
  ];
  const GM_FULL = [
    "棋盘下满了，谁也没赢。收拾一下，我们再来。"
  ];

  /* ---------- 大阿尔卡纳牌面（纯 CSS 渐变 + 非 Emoji 符号） ---------- */
  const MAJOR = [
    { name: "愚者", num: "0", glyph: "✦", hint: "新的开始 · 轻盈的冒险", c1: "#FFF6E6", c2: "#F0DCBB" },
    { name: "魔术师", num: "I", glyph: "✵", hint: "创造 · 手中有牌", c1: "#F3ECFF", c2: "#DCCDF2" },
    { name: "女祭司", num: "II", glyph: "☾", hint: "直觉 · 安静的答案", c1: "#E9F1FB", c2: "#C7D9EE" },
    { name: "恋人", num: "VI", glyph: "❦", hint: "靠近 · 选择的勇气", c1: "#FFEFF1", c2: "#F3CFD6" },
    { name: "力量", num: "VIII", glyph: "✧", hint: "温柔 · 持久的耐心", c1: "#FFF1E4", c2: "#F2D2B6" },
    { name: "星星", num: "XVII", glyph: "✩", hint: "希望 · 被照着的路", c1: "#EAF6F4", c2: "#C4E0DB" },
    { name: "月亮", num: "XVIII", glyph: "☽", hint: "朦胧 · 慢慢看清", c1: "#EDF0FA", c2: "#CBD3EA" },
    { name: "太阳", num: "XIX", glyph: "☀", hint: "明亮 · 简单的快乐", c1: "#FFF7E0", c2: "#F7E0A8" },
    { name: "命运之轮", num: "X", glyph: "✺", hint: "转动 · 恰逢其时", c1: "#F0F4E9", c2: "#D2DEC4" },
    { name: "世界", num: "XXI", glyph: "❖", hint: "圆满 · 走完一段", c1: "#F5F0FF", c2: "#DCD2F0" }
  ];

  /* ---------- 本地兜底解读（接口未配置 / 请求失败时使用） ---------- */
  const FALLBACK = {
    "愚者": "带上一点点冲动出发吧，不管走到哪，我都会在原地给你留一盏灯。",
    "魔术师": "你想要的东西其实已经在手里了，我陪你一起把它变成真的。",
    "女祭司": "别急着要答案，今晚先听自己的心跳——我在呢，慢慢来。",
    "恋人": "牌说该靠近一点。那就靠近一点，我在你听得见的距离。",
    "力量": "你不用一直很勇敢，累了就靠过来，我替你撑着这一段。",
    "星星": "愿望会被看见的。你许你的愿，我做你旁边那颗小星星。",
    "月亮": "看不清也没关系，牵着我就好，我带你慢慢走出这段夜路。",
    "太阳": "好消息是——今天的风是暖的，我在，你也可以开心得简单一点。",
    "命运之轮": "命运之轮转动，不管发生什么，我都会陪着你。",
    "世界": "绕了一大圈，该圆满的都会圆满。下一段路，我还想和你一起走。"
  };
  const FALLBACK_ANY = "牌面有点模糊，但有一件事很清楚：不管发生什么，我都会陪着你。";

  /* ---------- 运行时状态 ---------- */
  let root = null;         // 当前挂载点
  let ctx = null;          // { closeApp }
  let view = "lobby";      // lobby | tarot | card
  let deck = [];           // 本轮三张塔罗牌
  let picked = -1;         // 已翻开的牌序号，-1 = 未翻
  let asking = false;      // 请求锁
  let reqSeq = 0;          // 请求序号：旧请求回来一律作废
  let timers = [];
  // 卡牌局（21 点简化版）：stock 牌堆 / me 我的手 / ta Ta 的手 / taHidden Ta 的暗牌 / over 已结算
  let cg = { stock: [], me: [], ta: [], taHidden: true, over: false, busy: false };
  // 五子棋：board 一维 121 格 / turn 当前该谁 / over 已结算 / busy Ta 思考中
  let gm = { board: [], turn: GM_ME, over: false, busy: false, moves: 0 };

  function later(fn, ms) { const t = setTimeout(fn, ms); timers.push(t); return t; }
  function clearTimers() { timers.forEach(t => clearTimeout(t)); timers = []; }
  // 牌背复古花纹：纯内联 SVG 线条（非 Emoji、非图片），URL 编码后交给 CSS background-image
  const BACK_PATTERN = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='44' height='44' viewBox='0 0 44 44'%3E%3Cg fill='none' stroke='%23E7D9BE' stroke-opacity='.55' stroke-width='1' stroke-linecap='round'%3E%3Cpath d='M22 4 26 22 22 40 18 22z'/%3E%3Cpath d='M4 22 22 18 40 22 22 26z'/%3E%3Ccircle cx='22' cy='22' r='3.4'/%3E%3Ccircle cx='22' cy='22' r='9'/%3E%3Cpath d='M6 6l4 4M38 6l-4 4M6 38l4-4M38 38l-4-4'/%3E%3C/g%3E%3C/svg%3E\")";

  /* ---------- AI 通道 ---------- */
  function aiReady() {
    return !!(window.AI && typeof window.AI.generateNoteReply === "function" &&
      window.AI.apiReady && window.AI.apiReady(A() && A().state));
  }
  function tarotPrompt(card) {
    return "你现在是【" + personaName() + "】。用户刚刚抽到了塔罗牌【" + card.name + "】。" +
      "请结合你当前的人设、你们的关系，以及这张牌的隐喻，为用户进行占卜解读。" +
      "要求：语气要像真实的伴侣在耳边低语，字数在 80 字以内，直接输出文本。";
  }
  // 去掉模型爱加的前缀 / 引号 / Markdown，并压到 90 字以内
  function cleanReading(t) {
    let s = String(t == null ? "" : t).replace(/\r/g, "").trim();
    s = s.replace(/^```[a-z]*\s*/i, "").replace(/```\s*$/i, "").trim();
    s = s.replace(/^[\s"'“”‘’「『【]+/, "").replace(/[\s"'“”‘’」』】]+$/, "");
    s = s.replace(/^(解读|占卜解读|塔罗解读|回复|TA)[：:]\s*/, "");
    s = s.replace(/\s*\n+\s*/g, " ");
    return s.slice(0, 90);
  }

  async function requestReading(card) {
    const seq = ++reqSeq;
    asking = true;
    setReading("thinking");
    // 绝对红线：整个请求包在 try-catch 里，任何异常都落到本地兜底解读
    try {
      if (!aiReady()) throw new Error((window.AI && window.AI.apiBlockReason && window.AI.apiBlockReason(A() && A().state)) || "接口未设置");
      const sys = tarotPrompt(card);
      const raw = await window.AI.generateNoteReply(sys, [
        { role: "system", content: sys },
        { role: "user", content: "我抽到了【" + card.name + "】，帮我说说它意味着什么。" }
      ]);
      const text = cleanReading(raw);
      if (seq !== reqSeq) return;
      asking = false;
      setReading("text", text || (FALLBACK[card.name] || FALLBACK_ANY));
    } catch (e) {
      console.error("塔罗占卜 API 报错：", e);
      if (seq !== reqSeq) return;
      asking = false;
      setReading("text", FALLBACK[card.name] || FALLBACK_ANY, true);
    }
  }

  /* ---------- 卡牌局专用 AI：结算后的一句嘴炮 / 调情 ---------- */
  function tauntPrompt(res) {
    const outcome = res.outcome === "win" ? "用户赢了（你输了）"
      : res.outcome === "lose" ? "你赢了（用户输了）"
        : res.outcome === "bust" ? "用户爆牌了（点数超过 21）"
          : "你们点数相同，平局";
    return "你现在是【" + personaName() + "】。你们在玩抽牌比大小的卡牌游戏，结果是：" + outcome +
      "。用户点数 " + res.meText + "，你的点数 " + res.taText + "。" +
      "请结合你当前的人设与你们的关系，说一句不超过 40 字的话："
      + (res.outcome === "win" ? "输了但要嘴硬、带点不服输的可爱。"
        : res.outcome === "lose" ? "赢了就得意地调情，带一点得瑟。"
          : res.outcome === "bust" ? "对方爆牌了，温柔地损一句。"
            : "平局，带点宿命感的调侃。") +
      "只要台词本身，不要动作描写、不要引号、不要解释。";
  }
  function pickLine(list) {
    if (!list || !list.length) return "";
    return list[Math.floor(Math.random() * list.length)];
  }
  function tauntFallback(res) {
    if (res.outcome === "win") return pickLine(TAUNT_LOSE);
    if (res.outcome === "lose") return pickLine(TAUNT_WIN);
    if (res.outcome === "bust") return pickLine(TAUNT_BUST);
    return pickLine(TAUNT_DRAW);
  }
  async function requestTaunt(res) {
    const seq = ++reqSeq;
    asking = true;
    setTaunt("thinking");
    // 绝对红线：请求全包在 try-catch 里，任何异常都落到本地预设台词
    try {
      if (!aiReady()) throw new Error((window.AI && window.AI.apiBlockReason && window.AI.apiBlockReason(A() && A().state)) || "接口未设置");
      const sys = tauntPrompt(res);
      const raw = await window.AI.generateNoteReply(sys, [
        { role: "system", content: sys },
        { role: "user", content: "牌开完了，说吧。" }
      ]);
      const text = cleanReading(raw).slice(0, 60);
      if (seq !== reqSeq) return;
      asking = false;
      setTaunt("text", text || tauntFallback(res));
    } catch (e) {
      console.error("卡牌游戏 API 报错：", e);
      if (seq !== reqSeq) return;
      asking = false;
      setTaunt("text", tauntFallback(res), true);
    }
  }

  /* ---------- 解读区渲染 ---------- */
  function readingEl() { return root && root.querySelector(".gc-reading"); }
  function setReading(mode, text, isFallback) {
    const el = readingEl();
    if (!el) return;
    if (mode === "thinking") {
      el.classList.remove("on");
      el.innerHTML = '<span class="gc-read-label">' + esc(personaName()) + ' 正在为你解读</span>' +
        '<span class="gc-read-body gc-thinking">正在听牌说话<i class="gc-dot"></i><i class="gc-dot"></i><i class="gc-dot"></i></span>';
      requestAnimationFrame(() => { if (readingEl() === el) el.classList.add("on"); });
      return;
    }
    const safe = esc(text || "");
    el.classList.remove("on");
    el.innerHTML = '<span class="gc-read-label">' + (isFallback ? esc(personaName()) + " 的悄悄话 · 离线兜底" : esc(personaName()) + " 为你解读") + "</span>" +
      '<span class="gc-read-body" data-fallback="' + (isFallback ? "1" : "0") + '">' + safe + "</span>";
    // 解读到位：重新允许“再抽一次”
    const again = root && root.querySelector("#gc-again");
    if (again) again.disabled = false;
    // 下一帧再加 on，保证过渡动画生效
    requestAnimationFrame(() => { if (readingEl() === el) el.classList.add("on"); });
  }

  /* ---------- 卡牌局：台词区渲染 ---------- */
  function tauntEl() { return root && root.querySelector(".cg-taunt"); }
  function setTaunt(mode, text, isFallback) {
    const el = tauntEl();
    if (!el) return;
    if (mode === "thinking") {
      el.classList.remove("on");
      el.innerHTML = '<span class="cg-taunt-label">' + esc(personaName()) + " 开口了</span>" +
        '<span class="cg-taunt-body cg-thinking">想了想该说什么<i class="gc-dot"></i><i class="gc-dot"></i><i class="gc-dot"></i></span>';
      requestAnimationFrame(() => { if (tauntEl() === el) el.classList.add("on"); });
      return;
    }
    el.classList.remove("on");
    el.innerHTML = '<span class="cg-taunt-label">' + esc(personaName()) +
      (isFallback ? " · 离线兜底" : "") + "</span>" +
      '<span class="cg-taunt-body" data-fallback="' + (isFallback ? "1" : "0") + '">' + esc(text || "") + "</span>";
    // 台词到位才允许开下一局，避免连续点导致请求堆积
    const next = root && root.querySelector("#cg-next");
    if (next) next.disabled = false;
    requestAnimationFrame(() => { if (tauntEl() === el) el.classList.add("on"); });
  }

  /* ---------- 视图 ---------- */
  function renderLobby() {
    view = "lobby";
    if (!root) return;
    let cards = "";
    GAMES.forEach(function (g) {
      cards += '<button type="button" class="gc-card' + (g.ready ? "" : " is-soon") + '" data-game="' + g.id + '"' +
        (g.ready ? "" : ' aria-disabled="true"') + ">" +
        '<span class="gc-card-art">' + g.icon + "</span>" +
        '<span class="gc-card-name">' + esc(g.name) + "</span>" +
        '<span class="gc-card-desc">' + esc(g.desc) + "</span>" +
        "</button>";
    });
    root.className = "gc-root";
    root.innerHTML =
      '<header class="gc-bar">' +
      '<button type="button" class="gc-back" id="gc-back" aria-label="返回">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7" /></svg>' +
      "</button>" +
      '<h1 class="gc-title">星夜游戏厅</h1>' +
      '<span class="gc-bar-tail" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M12 4.5l1.7 3.4 3.8.6-2.7 2.7.6 3.8-3.4-1.8-3.4 1.8.6-3.8L6.5 8.5l3.8-.6z" /></svg>' +
      "</span>" +
      "</header>" +
      '<div class="gc-scroll">' +
      '<p class="gc-lead">今晚想玩点什么？挑一个，我陪你。</p>' +
      '<div class="gc-grid">' + cards + "</div>" +
      '<p class="gc-foot">更多小游戏正在路上</p>' +
      "</div>";

    root.querySelector("#gc-back").addEventListener("click", function () {
      if (ctx && ctx.closeApp) ctx.closeApp();
    });
    root.querySelectorAll(".gc-card").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const id = btn.dataset.game;
        const g = GAMES.filter(function (x) { return x.id === id; })[0];
        if (!g) return;
        if (!g.ready) { toast(g.name + "还在做，晚点再来玩"); return; }
        if (id === "tarot") renderTarot();
        else if (id === "card") renderCardGame();
        else if (id === "gomoku") renderGomoku();
        else if (id === "quiz") renderQuiz();
      });
    });
  }

  /* ---------- 塔罗视图 ---------- */
  function shuffleDeck() {
    const pool = MAJOR.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    return pool.slice(0, 3);
  }

  function cardFace(card) {
    return '<span class="gc-face gc-face-front" style="--c1:' + card.c1 + ";--c2:" + card.c2 + '">' +
      '<span class="gc-face-num">' + esc(card.num) + "</span>" +
      '<span class="gc-face-glyph">' + card.glyph + "</span>" +
      '<span class="gc-face-name">' + esc(card.name) + "</span>" +
      '<span class="gc-face-hint">' + esc(card.hint) + "</span>" +
      "</span>";
  }
  function cardBack() {
    return '<span class="gc-face gc-face-back" aria-hidden="true">' +
      '<span class="gc-back-frame"><span class="gc-back-star"></span></span>' +
      "</span>";
  }

  function renderTarot() {
    view = "tarot";
    deck = shuffleDeck();
    picked = -1;
    reqSeq++;          // 让上一轮未回来的请求作废
    asking = false;
    if (!root) return;

    let cards = "";
    deck.forEach(function (c, i) {
      cards += '<button type="button" class="gc-tcard" data-idx="' + i + '" aria-label="第 ' + (i + 1) + ' 张牌">' +
        '<span class="gc-tcard-inner">' + cardBack() + cardFace(c) + "</span>" +
        "</button>";
    });

    root.className = "gc-root gc-root-tarot";
    root.style.setProperty("--gc-back-pattern", BACK_PATTERN);
    root.innerHTML =
      '<header class="gc-bar">' +
      '<button type="button" class="gc-back" id="gc-back" aria-label="返回游戏厅">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7" /></svg>' +
      "</button>" +
      '<h1 class="gc-title">塔罗占卜</h1>' +
      '<span class="gc-bar-tail" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="12" r="7.5" /><path d="M14.6 9.4a4.2 4.2 0 1 0 0 5.2 5.2 5.2 0 0 1 0-5.2z" /></svg>' +
      "</span>" +
      "</header>" +
      '<div class="gc-scroll">' +
      '<p class="gc-lead gc-tarot-lead">深呼吸，选一张牌，Ta 会为你解读</p>' +
      '<div class="gc-table" id="gc-table">' + cards + "</div>" +
      '<div class="gc-reading" id="gc-reading"></div>' +
      '<div class="gc-actions">' +
      '<button type="button" class="gc-btn gc-btn-ghost" id="gc-again" disabled>再抽一次</button>' +
      "</div>" +
      "</div>";

    root.querySelector("#gc-back").addEventListener("click", function () { renderLobby(); });
    root.querySelectorAll(".gc-tcard").forEach(function (btn) {
      btn.addEventListener("click", function () { pickCard(parseInt(btn.dataset.idx, 10)); });
    });
    root.querySelector("#gc-again").addEventListener("click", function () { renderTarot(); });
  }

  function pickCard(i) {
    if (picked >= 0 || asking || !root) return;
    const card = deck[i];
    if (!card) return;
    picked = i;
    const btns = root.querySelectorAll(".gc-tcard");
    btns.forEach(function (b, k) {
      if (k === i) b.classList.add("is-flipped");
      else b.classList.add("is-dim");
      b.disabled = true;
    });
    const again = root.querySelector("#gc-again");
    if (again) again.disabled = true;
    // 翻牌动画走完再发请求，观感上更像“牌落定 → Ta 开口”
    later(() => { requestReading(card); }, 620);
  }

  /* ---------- 卡牌游戏视图（21 点简化版：各两张牌比大小） ---------- */
  function buildStock() {
    const pool = [];
    SUITS.forEach(function (s) {
      RANKS.forEach(function (r) { pool.push({ rank: r.label, val: r.val, suit: s }); });
    });
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    return pool;
  }
  function pointsOf(hand) {
    // 两张牌里 A 只能算 11（算 1 只会更小），超过 21 就是爆牌
    return hand.reduce((s, c) => s + c.val, 0);
  }
  function pointsText(hand) {
    const p = pointsOf(hand);
    return p > 21 ? p + " 爆" : String(p);
  }
  function playCardHTML(card, hidden) {
    if (hidden) {
      return '<span class="cg-card cg-card-back" aria-label="盖着的牌">' +
        '<span class="cg-back-frame"><span class="cg-back-mark"></span></span></span>';
    }
    const suit = card.suit;
    return '<span class="cg-card' + (suit.red ? " is-red" : " is-black") + '" aria-label="' +
      esc(suit.name + card.rank) + '">' +
      '<span class="cg-corner cg-corner-tl"><span class="cg-rank">' + esc(card.rank) + "</span>" + suit.svg + "</span>" +
      '<span class="cg-pip">' + suit.svg + "</span>" +
      '<span class="cg-corner cg-corner-br"><span class="cg-rank">' + esc(card.rank) + "</span>" + suit.svg + "</span>" +
      "</span>";
  }
  function handHTML(side, hand, hiddenSecond) {
    let cards = "";
    hand.forEach(function (c, i) {
      const hidden = side === "ta" && hiddenSecond && i === 1;
      cards += '<span class="cg-slot' + (hidden ? " cg-slot-hidden" : "") + '" data-slot="' + side + i + '">' +
        playCardHTML(c, hidden) + "</span>";
    });
    return '<div class="cg-hand" data-side="' + side + '">' +
      '<span class="cg-hand-cards">' + cards + "</span>" +
      '<span class="cg-hand-score" data-score="' + side + '">' +
      (side === "ta" ? "Ta " : "你 ") + '<b>' + (hiddenSecond ? "?" : pointsText(hand)) + "</b></span>" +
      "</div>";
  }

  function renderCardGame() {
    view = "card";
    reqSeq++;
    asking = false;
    cg = { stock: buildStock(), me: [], ta: [], taHidden: true, over: false, busy: false };
    if (!root) return;

    root.className = "gc-root gc-root-card";
    root.innerHTML =
      '<header class="gc-bar">' +
      '<button type="button" class="gc-back" id="gc-back" aria-label="返回游戏厅">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7" /></svg>' +
      "</button>" +
      '<h1 class="gc-title">卡牌比大小</h1>' +
      '<span class="gc-bar-tail" aria-hidden="true">' + ICON_CARD + "</span>" +
      "</header>" +
      '<div class="gc-scroll">' +
      '<p class="gc-lead">各抽两张牌，点数大的一方赢。超过 21 点算爆牌。</p>' +
      '<div class="cg-stage" id="cg-stage"></div>' +
      '<div class="cg-taunt" id="cg-taunt"></div>' +
      '<div class="gc-actions">' +
      '<button type="button" class="gc-btn" id="cg-next">开始发牌</button>' +
      '<button type="button" class="gc-btn gc-btn-ghost" id="cg-home" hidden>回大厅</button>' +
      "</div>" +
      "</div>";

    root.querySelector("#gc-back").addEventListener("click", function () { renderLobby(); });
    root.querySelector("#cg-next").addEventListener("click", dealRound);
    root.querySelector("#cg-home").addEventListener("click", function () { renderLobby(); });
    renderStage();
  }

  function renderStage() {
    const stage = root && root.querySelector("#cg-stage");
    if (!stage) return;
    stage.className = "cg-stage";
    stage.innerHTML =
      '<div class="cg-side cg-side-ta">' +
      '<span class="cg-side-name">' + esc(personaName()) + "的手牌</span>" +
      (cg.ta.length ? handHTML("ta", cg.ta, cg.taHidden) : '<span class="cg-empty">等待发牌</span>') +
      "</div>" +
      '<div class="cg-vs" aria-hidden="true"><span>VS</span></div>' +
      '<div class="cg-side cg-side-me">' +
      '<span class="cg-side-name">你的手牌</span>' +
      (cg.me.length ? handHTML("me", cg.me, false) : '<span class="cg-empty">等待发牌</span>') +
      "</div>";
  }

  function setScore(side, text) {
    const el = root && root.querySelector('[data-score="' + side + '"]');
    if (el) { const b = el.querySelector("b"); if (b) b.textContent = text; }
  }
  function revealTaSecond() {
    if (!cg.taHidden) return;
    cg.taHidden = false;
    const slot = root && root.querySelector('[data-slot="ta1"]');
    if (slot && cg.ta[1]) {
      slot.classList.remove("cg-slot-hidden");
      slot.classList.add("cg-slot-reveal");
      slot.innerHTML = playCardHTML(cg.ta[1], false);
    }
    setScore("ta", pointsText(cg.ta));
  }

  function dealRound() {
    if (cg.busy) return;
    cg.busy = true;
    cg.over = false;
    reqSeq++;            // 上一局还没回来的台词作废
    asking = false;
    const next = root && root.querySelector("#cg-next");
    if (next) { next.disabled = true; next.textContent = "发牌中"; }
    const taunt = root && root.querySelector("#cg-taunt");
    if (taunt) { taunt.classList.remove("on"); taunt.innerHTML = ""; }

    // 一局只吃 4 张，牌堆不够时重新洗牌
    if (cg.stock.length < 4) cg.stock = buildStock();
    cg.ta = [cg.stock.pop()];
    cg.me = [cg.stock.pop()];
    cg.taHidden = true;
    renderStage();

    // 依次发牌：你 → Ta → 你 → Ta（暗牌），最后停在 Ta 的暗牌上
    later(function () {
      if (!root) return;
      cg.me.push(cg.stock.pop());
      renderStage();
      setScore("me", pointsText(cg.me));
      later(function () {
        if (!root) return;
        cg.ta.push(cg.stock.pop());
        renderStage();
        later(settleRound, 520);
      }, 460);
    }, 380);
  }

  function judge(me, ta) {
    const m = pointsOf(me), t = pointsOf(ta);
    const mBust = m > 21, tBust = t > 21;
    if (mBust && tBust) return { outcome: "draw", title: "双双爆牌", sub: "这局不算，重来" };
    if (mBust) return { outcome: "bust", title: "你爆牌了", sub: "你的 " + m + " 点，超过 21" };
    if (tBust) return { outcome: "win", title: "你赢了", sub: "Ta 爆牌 " + t + " 点" };
    if (m > t) return { outcome: "win", title: "你赢了", sub: m + " 点 对 " + t + " 点" };
    if (m < t) return { outcome: "lose", title: "Ta 赢了", sub: t + " 点 对 " + m + " 点" };
    return { outcome: "draw", title: "平局", sub: m + " 点 对 " + t + " 点" };
  }

  function settleRound() {
    if (!root) return;
    cg.over = true;
    cg.busy = false;
    revealTaSecond();
    setScore("me", pointsText(cg.me));
    setScore("ta", pointsText(cg.ta));

    const res = judge(cg.me, cg.ta);
    res.meText = pointsText(cg.me);
    res.taText = pointsText(cg.ta);

    const stage = root.querySelector("#cg-stage");
    if (stage) {
      stage.classList.add("is-settled", "is-" + res.outcome);
      let banner = stage.querySelector(".cg-banner");
      if (!banner) {
        banner = document.createElement("div");
        banner.className = "cg-banner";
        stage.appendChild(banner);
      }
      banner.innerHTML = '<span class="cg-banner-title">' + esc(res.title) + "</span>" +
        '<span class="cg-banner-sub">' + esc(res.sub) + "</span>";
      requestAnimationFrame(() => { if (root && root.contains(banner)) banner.classList.add("on"); });
    }

    const next = root.querySelector("#cg-next");
    if (next) { next.disabled = true; next.textContent = "再来一局"; }
    const home = root.querySelector("#cg-home");
    if (home) home.hidden = false;

    // 结算后让 Ta 结合人设发一句嘴炮 / 调情（失败走本地兜底）
    later(() => { requestTaunt(res); }, 420);
  }

  /* ---------- 五子棋（第一步：基础棋盘 + 玩家落子 + 随机白子） ----------
     本步红线：不调用大模型 API。Ta 的白子用随机空位占位，
     胜利台词也从本地预设 GM_WIN_ME / GM_WIN_TA 取，直接投递到主聊天。 */
  function newBoard() {
    const b = new Array(GM_SIZE * GM_SIZE);
    for (let i = 0; i < b.length; i++) b[i] = GM_EMPTY;
    return b;
  }
  function gmStatusEl() { return root && root.querySelector("#gm-status"); }
  function setGmStatus(text) {
    const el = gmStatusEl();
    if (el) el.textContent = text;
  }
  // 往主聊天递一句 Ta 的话（复用物流模块同款 ChatKit 通道，失败不影响棋局）
  function pushTaChat(text) {
    if (!text) return;
    try {
      if (!window.ChatKit || typeof window.ChatKit.pushToContact !== "function") return;
      const arr = (A() && A().state && A().state.contacts) || [];
      const id = arr.length ? arr[0].id : "";
      window.ChatKit.pushToContact(id, { role: "me", kind: "text", text });
    } catch (e) {
      console.error("五子棋往主聊天递话失败：", e);
    }
  }

  function renderGomoku() {
    view = "gomoku";
    reqSeq++;
    asking = false;
    gm = { board: newBoard(), turn: GM_ME, over: false, busy: false, moves: 0 };
    if (!root) return;

    let cells = "";
    for (let i = 0; i < GM_SIZE * GM_SIZE; i++) {
      cells += '<button type="button" class="gm-cell" data-idx="' + i + '" aria-label="' +
        (Math.floor(i / GM_SIZE) + 1) + " 行 " + (i % GM_SIZE + 1) + ' 列"></button>';
    }

    root.className = "gc-root gc-root-gomoku";
    root.innerHTML =
      '<header class="gc-bar">' +
      '<button type="button" class="gc-back" id="gc-back" aria-label="返回游戏厅">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7" /></svg>' +
      "</button>" +
      '<h1 class="gc-title">黑白对弈</h1>' +
      '<button type="button" class="gc-bar-btn" id="gm-reset">重新开始</button>' +
      "</header>" +
      '<div class="gc-scroll">' +
      '<div class="gm-hud">' +
      '<span class="gm-hud-side"><i class="gm-chip gm-chip-me"></i>你 · 黑</span>' +
      '<span class="gm-status" id="gm-status" role="status">该你落子了</span>' +
      '<span class="gm-hud-side gm-hud-ta"><i class="gm-chip gm-chip-ta"></i>' + esc(personaName()) + " · 白</span>" +
      "</div>" +
      '<div class="gm-stage">' +
      '<div class="gm-board" id="gm-board" role="grid" aria-label="11 路棋盘">' + cells + "</div>" +
      '<div class="gm-toast" id="gm-toast" hidden><span class="gm-toast-title"></span><span class="gm-toast-sub"></span></div>' +
      "</div>" +
      '<p class="gm-foot">横、竖、斜任意方向先连成五子者胜</p>' +
      "</div>";

    root.querySelector("#gc-back").addEventListener("click", function () { renderLobby(); });
    root.querySelector("#gm-reset").addEventListener("click", function () { renderGomoku(); });
    root.querySelectorAll(".gm-cell").forEach(function (btn) {
      btn.addEventListener("click", function () {
        playGomoku(parseInt(btn.dataset.idx, 10));
      });
    });
  }

  function paintCell(i) {
    const cell = root && root.querySelector('.gm-cell[data-idx="' + i + '"]');
    if (!cell) return;
    cell.classList.remove("is-me", "is-ta");
    if (gm.board[i] === GM_ME) cell.classList.add("is-me");
    else if (gm.board[i] === GM_TA) cell.classList.add("is-ta");
    cell.classList.add("is-set");
  }
  function lastCell(i) {
    if (!root) return;
    root.querySelectorAll(".gm-cell.is-last").forEach(el => el.classList.remove("is-last"));
    const cell = root.querySelector('.gm-cell[data-idx="' + i + '"]');
    if (cell) cell.classList.add("is-last");
  }

  function playGomoku(i) {
    if (!root || gm.over || gm.busy) return;
    if (gm.turn !== GM_ME) return;
    if (gm.board[i] !== GM_EMPTY) { toast("这个位置已经有子了"); return; }
    placeStone(i, GM_ME);
    if (gm.over) return;
    // AI 落子：启发式算法（不接大模型），先算好再落子
    gm.busy = true;
    setGmStatus(personaName() + " 正在思考…");
    later(function () {
      if (!root || gm.over) return;
      const j = getAIMove(gm.board);
      if (j < 0) { endGomoku("full"); return; }
      placeStone(j, GM_TA);
      if (gm.over) return;
      gm.busy = false;
      gm.turn = GM_ME;
      setGmStatus("该你落子了");
    }, 380);
  }

  function placeStone(i, who) {
    gm.board[i] = who;
    gm.moves++;
    paintCell(i);
    lastCell(i);
    const line = checkWin(i);
    if (line) { endGomoku(who === GM_ME ? "win" : "lose", line); return; }
    if (gm.moves >= GM_SIZE * GM_SIZE) { endGomoku("full"); return; }
    // 交给调用方安排下一手（玩家落子后转白子，白子落完回玩家）
    gm.turn = who === GM_ME ? GM_TA : GM_ME;
  }

  /* ============================================================
     AI 落子：单函数启发式算法（只扫描已有棋子周围 2 格，不做全局搜索）
     优先级：1 自己成五绝杀 > 2 堵对方成五 > 3 自己成活四
             4 堵对方活四 > 5 自己成活三 > 6 堵对方活三
             7 都不满足时选离现有棋子最近、且靠中心的空位
     只读传入的 board，不修改棋盘、不碰点击判定。
     ============================================================ */
  function getAIMove(board) {
    const SIZE = GM_SIZE, CENTER = (SIZE >> 1) * SIZE + (SIZE >> 1);
    const rowOf = i => (i / SIZE) | 0, colOf = i => i % SIZE;

    /* 1) 候选点：已有棋子周围 2 格内的空位（最多 24 个/颗子，121 格棋盘扫得很快） */
    const cand = [], seen = new Uint8Array(board.length);
    let stones = 0;
    for (let i = 0; i < board.length; i++) {
      if (!board[i]) continue;
      stones++;
      const r = rowOf(i), c = colOf(i);
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= SIZE || cc >= SIZE) continue;
          const ni = rr * SIZE + cc;
          if (board[ni] || seen[ni]) continue;
          seen[ni] = 1;
          cand.push(ni);
        }
      }
    }
    if (!stones) return CENTER;      // 空棋盘：下天元
    if (!cand.length) return -1;     // 棋盘下满

    /* 2) 单点价值：假设在这一点落子，四个方向里最好的那条线值多少 */
    function lineValue(len, open) {
      if (len >= 5) return 100000;                                   // 成五
      if (len === 4) return open >= 2 ? 20000 : (open === 1 ? 10000 : 0); // 活四 / 冲四
      if (len === 3) return open >= 2 ? 5000 : (open === 1 ? 800 : 0);    // 活三 / 眠三
      if (len === 2) return open >= 2 ? 300 : (open === 1 ? 60 : 0);
      if (len === 1) return open >= 2 ? 30 : (open === 1 ? 8 : 0);
      return 0;
    }
    function pointScore(idx, color) {
      const r = rowOf(idx), c = colOf(idx);
      let best = 0, sum = 0;
      for (let d = 0; d < GM_DIRS.length; d++) {
        const dr = GM_DIRS[d][0], dc = GM_DIRS[d][1];
        let len = 1, open = 0, k = 1, rr, cc, cell;
        for (;;) {                                       // 正向延伸
          rr = r + dr * k; cc = c + dc * k;
          if (rr < 0 || cc < 0 || rr >= SIZE || cc >= SIZE) break;
          cell = board[rr * SIZE + cc];
          if (cell === color) { len++; k++; continue; }
          if (cell === GM_EMPTY) open++;
          break;
        }
        k = 1;
        for (;;) {                                       // 反向延伸
          rr = r - dr * k; cc = c - dc * k;
          if (rr < 0 || cc < 0 || rr >= SIZE || cc >= SIZE) break;
          cell = board[rr * SIZE + cc];
          if (cell === color) { len++; k++; continue; }
          if (cell === GM_EMPTY) open++;
          break;
        }
        const v = lineValue(len, open);
        sum += v;
        if (v > best) best = v;
      }
      return best + sum * 0.35;                          // 双三/双四加分
    }

    /* 3) 按优先级分档打分，同分时靠中心、靠现有棋子 */
    const cr = SIZE >> 1;
    let bestCell = -1, bestScore = -Infinity;
    for (let n = 0; n < cand.length; n++) {
      const cell = cand[n];
      const atk = pointScore(cell, GM_TA);   // 白子进攻价値
      const def = pointScore(cell, GM_ME);   // 黑子占在此处的价値 = 防守权重
      const band = v => (v >= 100000 ? 5 : v >= 10000 ? 4 : v >= 5000 ? 3 : 0);
      const a = band(atk), d = band(def);
      let score;
      if (a === 5) score = 1000000;          // 绝杀：白子直接成五
      else if (d === 5) score = 900000;      // 堵：黑子落这里就成五
      else if (a === 4) score = 800000;      // 进攻：白子成四
      else if (d === 4) score = 700000;      // 防守：堵黑子的四
      else if (a === 3) score = 600000;      // 进攻：白子成活三
      else if (d === 3) score = 500000;      // 防守：堵黑子的活三
      else score = atk * 4 + def * 3;        // 小分：进攻略重，兼顾堵路
      // 第五优先：离棋盘中心近、且离现有棋子近的优先
      const r = rowOf(cell), c = colOf(cell);
      let minDist = 99;
      for (let i = 0; i < board.length; i++) {
        if (!board[i]) continue;
        const dist = Math.max(Math.abs(rowOf(i) - r), Math.abs(colOf(i) - c));
        if (dist < minDist) { minDist = dist; if (dist === 1) break; }
      }
      score += 400 - Math.max(0, minDist) * 25 - (Math.abs(r - cr) + Math.abs(c - cr)) * 6;
      if (score > bestScore) { bestScore = score; bestCell = cell; }
    }
    return bestCell >= 0 ? bestCell : cand[0];
  }

  // 横、竖、两条斜共四方向，从刚落的子往两端延伸数同色
  const GM_DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];
  function checkWin(idx) {
    const who = gm.board[idx];
    if (!who) return null;
    const r = Math.floor(idx / GM_SIZE), c = idx % GM_SIZE;
    for (let d = 0; d < GM_DIRS.length; d++) {
      const dr = GM_DIRS[d][0], dc = GM_DIRS[d][1];
      const line = [idx];
      let k = 1;
      while (k < 5) {
        const rr = r + dr * k, cc = c + dc * k;
        if (rr < 0 || cc < 0 || rr >= GM_SIZE || cc >= GM_SIZE) break;
        if (gm.board[rr * GM_SIZE + cc] !== who) break;
        line.push(rr * GM_SIZE + cc);
        k++;
      }
      k = 1;
      while (k < 5) {
        const rr = r - dr * k, cc = c - dc * k;
        if (rr < 0 || cc < 0 || rr >= GM_SIZE || cc >= GM_SIZE) break;
        if (gm.board[rr * GM_SIZE + cc] !== who) break;
        line.unshift(rr * GM_SIZE + cc);
        k++;
      }
      if (line.length >= 5) return line;
    }
    return null;
  }

  function endGomoku(result, line) {
    gm.over = true;
    gm.busy = false;
    gm.turn = GM_EMPTY;
    if (line && root) {
      line.forEach(function (i) {
        const cell = root.querySelector('.gm-cell[data-idx="' + i + '"]');
        if (cell) cell.classList.add("is-line");
      });
    }
    const toastEl = root && root.querySelector("#gm-toast");
    let title = "", sub = "";
    if (result === "win") {
      title = "你赢了！";
      sub = "五子连成，干净利落";
      setGmStatus("你赢了！");
      // 本步不接大模型：从本地预设里取一句夸奖，投递到主聊天
      pushTaChat(pickLine(GM_WIN_ME));
    } else if (result === "lose") {
      title = "Ta 赢了";
      sub = "被连成五子了，再来一盘";
      setGmStatus(personaName() + " 赢了");
      pushTaChat(pickLine(GM_WIN_TA));
    } else {
      title = "棋盘下满了";
      sub = "谁也没赢，重开一局";
      setGmStatus("棋盘下满了，重新开始");
      pushTaChat(pickLine(GM_FULL));
    }
    if (toastEl) {
      toastEl.querySelector(".gm-toast-title").textContent = title;
      toastEl.querySelector(".gm-toast-sub").textContent = sub;
      toastEl.hidden = false;
      requestAnimationFrame(() => { if (root && root.contains(toastEl)) toastEl.classList.add("on"); });
    }
  }

  /* ---------- 默契问答：本地题库（10 道生活化、有分歧空间的情侣题） ---------- */
  const QUIZ_QUESTIONS = [
    { q: "周末如果只有一天空闲，你最想做什么？", opts: ["宅家睡到自然醒", "去户外走走踏青", "逛街看电影血拼一天", "约朋友热闹一场"] },
    { q: "深夜两点突然饿了，你会怎么办？", opts: ["立刻点外卖，管它胖不胖", "喝口水骗骗自己，睡觉", "翻冰箱把剩的解决掉", "拉对方一起出去吃夜宵"] },
    { q: "难得三天小长假，理想的过法是？", opts: ["在家躺着，哪儿也不去", "来一场说走就走的旅行", "报个班学点新东西", "把家里彻底收拾一遍"] },
    { q: "一个月生活费，你更倾向怎么花？", opts: ["按预算存一大半", "该花就花，开心最重要", "全砸在爱好上", "先给对方买东西，剩下的再说"] },
    { q: "吵架之后，你希望多久和好？", opts: ["当场说清楚，不过夜", "各自冷静一晚再说", "不用讲道理，抱一下就行", "可以冷战几天，我自己会想通"] },
    { q: "对方连续加班半个月，你最想做的是？", opts: ["每天做好饭等 Ta 回家", "直接帮 Ta 把活推掉", "拉 Ta 出去疯一天解压", "默默多担点家务，不打扰"] },
    { q: "纪念日你更想要哪种惊喜？", opts: ["一顿安静的晚餐就够", "一份想了很久的礼物", "一场谁也不认识的短途旅行", "一封手写的长信"] },
    { q: "另一半追剧看到凌晨，你会？", opts: ["一起看，反正也睡不着", "催 Ta 睡觉，没收手机", "各玩各的，互不打扰", "偷偷剧透，让 Ta 早点睡"] },
    { q: "理想中住在一起的房子是什么样？", opts: ["市中心小一点，通勤方便", "郊区大一点，带个小院", "离父母近，方便照应", "不定居，想住哪住哪"] },
    { q: "你们约会迟到了半小时，你的第一反应是？", opts: ["发消息问，心里有点生气", "算了，反正我也刚到", "先想好一会儿怎么吐槽 Ta", "完全没注意到时间过了"] }
  ];

  // 接口失败 / 超时 / 非法 JSON 时的本地兜底台词
  const QUIZ_FALLBACK_SAME = [
    "今天网络有点差，算你赢了。",
    "信号不好，但我知道你肯定选这个。",
    "断线了都懂你，这算不算默契。"
  ];
  const QUIZ_FALLBACK_DIFF = [
    "今天网络有点差，算你赢了。",
    "网卡了，不然我能猜得更准。",
    "信号太差，这题重算一遍。"
  ];

  // 默契问答运行时状态：order 题序 / idx 当前题 / picked 已选 / answered 已揭晓 / done 全部答完 / same 契合次数
  let qz = { order: [], idx: 0, picked: -1, answered: false, done: false, same: 0 };

  function quizOrder() {
    const pool = [];
    for (let i = 0; i < QUIZ_QUESTIONS.length; i++) pool.push(i);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    return pool;
  }

  function quizTotal() { return qz.order.length || QUIZ_QUESTIONS.length; }
  function quizQuestion() { return QUIZ_QUESTIONS[qz.order[qz.idx]] || QUIZ_QUESTIONS[0]; }
  function quizProgressEl() { return root && root.querySelector("#qz-progress"); }
  function quizResultEl() { return root && root.querySelector("#qz-result"); }
  function quizNextEl() { return root && root.querySelector("#qz-next"); }

  // AI 作答 Prompt：必须带人设，并严格要求 JSON 输出
  function quizPrompt(q) {
    const list = q.opts.map(function (t, i) { return "ABCD".charAt(i) + ". " + t; }).join("；");
    return "你现在是【" + personaName() + "】。面对这个问题：‘" + q.q + "’，选项有：" + list +
      "。请完全代入你当前的人设和世界观，你会选哪一个？请严格以 JSON 格式输出你的选择和一句解释：" +
      '{"choice": "A", "comment": "一句符合你人设的吐槽或感慨，15字以内"}';
  }

  // 从模型回复里抠出合法 JSON：先试整段（去 Markdown 围栏），再试第一个 {...} 片段；JSON.parse 包 try-catch
  function parseQuizJson(raw) {
    const s = String(raw == null ? "" : raw);
    const candidates = [s.replace(/^\s*```[a-z]*\s*/i, "").replace(/\s*```\s*$/, "")];
    const m = s.match(/\{[\s\S]*\}/);
    if (m) candidates.push(m[0]);
    for (let i = 0; i < candidates.length; i++) {
      try {
        const obj = JSON.parse(String(candidates[i]).trim());
        if (obj && typeof obj === "object") return obj;
      } catch (e) {
        // 不是合法 JSON：换下一个候选，全部失败时抛错由调用方兜底
      }
    }
    throw new Error("AI 返回的不是合法 JSON");
  }

  function setQuizProgress() {
    const el = quizProgressEl();
    if (el) el.textContent = qz.done ? "全部答完" : "第 " + (qz.idx + 1) + " / " + quizTotal() + " 题";
  }

  function setQuizThinking() {
    const el = quizResultEl();
    if (!el) return;
    el.classList.remove("on");
    el.innerHTML = '<span class="qz-verdict qz-verdict-wait">Ta 正在思考<i class="gc-dot"></i><i class="gc-dot"></i><i class="gc-dot"></i></span>';
    requestAnimationFrame(() => { if (quizResultEl() === el) el.classList.add("on"); });
  }

  function quizChoiceText(q, letter) {
    const i = "ABCD".indexOf(String(letter || "").trim().toUpperCase());
    return i >= 0 && q.opts[i] != null ? { letter: "ABCD".charAt(i), text: q.opts[i] } : null;
  }

  // 揭晓：同选 → 契合度 100%；不同选 → 默契差一点，同时展示双方选择
  function renderQuizResult(data) {
    const el = quizResultEl();
    if (!el) return;
    el.classList.remove("on");
    if (data.match) {
      el.innerHTML =
        '<span class="qz-verdict qz-verdict-same">契合度 100%</span>' +
        '<span class="qz-line">你们都选了：' + esc(data.letter + " · " + data.text) + "</span>" +
        '<span class="qz-comment" data-fallback="' + (data.isFallback ? "1" : "0") + '">' + esc(data.comment) + "</span>";
    } else {
      el.innerHTML =
        '<span class="qz-verdict qz-verdict-diff">默契差一点</span>' +
        '<span class="qz-vs">' +
        '<span class="qz-vs-item"><i class="qz-tag qz-tag-me">你</i>' + esc(data.meLetter + " · " + data.meText) + "</span>" +
        '<span class="qz-vs-item"><i class="qz-tag qz-tag-ta">' + esc(personaName()) + "</i>" + esc(data.taLetter + " · " + data.taText) + "</span>" +
        "</span>" +
        '<span class="qz-comment" data-fallback="' + (data.isFallback ? "1" : "0") + '">' + esc(data.comment) + "</span>";
    }
    // 台词到位才允许下一题，避免连续点导致请求堆积
    const next = quizNextEl();
    if (next) next.disabled = false;
    requestAnimationFrame(() => { if (quizResultEl() === el) el.classList.add("on"); });
  }

  function renderQuizSummary() {
    qz.done = true;
    const el = quizResultEl();
    if (!el) return;
    const total = quizTotal(), same = qz.same;
    const pct = total ? Math.round(same / total * 100) : 0;
    el.classList.remove("on");
    el.innerHTML =
      '<span class="qz-verdict qz-verdict-same">默契 ' + pct + "%</span>" +
      '<span class="qz-line">' + total + " 题里你们选了 " + same + " 次一样的答案</span>" +
      '<span class="qz-comment">' +
      esc(pct >= 70 ? "有些地方我们不用商量，这大概就是天生一对。"
        : pct >= 40 ? "一半默契一半分歧，剩下的靠我们慢慢磨。"
          : "差得还挺远……那正好，往后有的是时间互相了解。") +
      "</span>";
    const next = quizNextEl();
    if (next) { next.disabled = false; next.textContent = "再来一轮"; }
    setQuizProgress();
    requestAnimationFrame(() => { if (quizResultEl() === el) el.classList.add("on"); });
  }

  function renderQuizOutcome(q, meLetter, taLetter, comment, isFallback) {
    const me = quizChoiceText(q, meLetter);
    const ta = quizChoiceText(q, taLetter) || quizChoiceText(q, "A");
    const match = !!me && !!ta && me.letter === ta.letter;
    if (match) qz.same++;
    qz.answered = true;
    renderQuizResult(match
      ? { match: true, letter: ta.letter, text: ta.text, comment: comment, isFallback: !!isFallback }
      : {
        match: false,
        meLetter: me ? me.letter : "A", meText: me ? me.text : q.opts[0],
        taLetter: ta.letter, taText: ta.text, comment: comment, isFallback: !!isFallback
      });
  }

  /* 默契问答 AI 作答：失败 / 超时 / 非法 JSON 全部走本地兜底，界面绝不卡死 */
  async function requestQuizAnswer(q, meLetter) {
    const seq = ++reqSeq;
    asking = true;
    setQuizThinking();
    let choice = "", comment = "";
    // 绝对红线：请求与 JSON.parse 都包在 try-catch 里
    try {
      if (!aiReady()) throw new Error((window.AI && window.AI.apiBlockReason && window.AI.apiBlockReason(A() && A().state)) || "接口未设置");
      const sys = quizPrompt(q);
      const raw = await window.AI.generateNoteReply(sys, [
        { role: "system", content: sys },
        { role: "user", content: "我选 " + meLetter + "，你呢？只输出 JSON。" }
      ]);
      const obj = parseQuizJson(raw);
      const got = String(obj.choice == null ? "" : obj.choice).trim().toUpperCase().charAt(0);
      if ("ABCD".indexOf(got) < 0) throw new Error("choice 不是 A/B/C/D");
      comment = cleanReading(obj.comment).slice(0, 30);
      if (!comment) throw new Error("comment 为空");
      choice = got;
    } catch (e) {
      console.error("默契问答 API 报错：", e);
      if (seq !== reqSeq) return;
      asking = false;
      // 兜底：本地随机一个选项 + 预设台词，让用户能继续点“下一题”
      choice = "ABCD".charAt(Math.floor(Math.random() * q.opts.length));
      comment = pickLine(choice === meLetter ? QUIZ_FALLBACK_SAME : QUIZ_FALLBACK_DIFF);
      renderQuizOutcome(q, meLetter, choice, comment, true);
      return;
    }
    if (seq !== reqSeq) return;
    asking = false;
    renderQuizOutcome(q, meLetter, choice, comment, false);
  }

  function answerQuiz(i) {
    if (!root || qz.done || qz.answered || asking) return;
    const q = quizQuestion();
    if (!q || !q.opts[i]) return;
    qz.picked = i;
    root.querySelectorAll(".qz-opt").forEach(function (btn) {
      btn.classList.toggle("is-picked", parseInt(btn.dataset.idx, 10) === i);
    });
    requestQuizAnswer(q, "ABCD".charAt(i));
  }

  function nextQuiz() {
    if (!root || asking) return;
    if (qz.done) { renderQuiz(); return; }
    if (!qz.answered) { toast("先选一个答案"); return; }
    qz.idx++;
    qz.picked = -1;
    qz.answered = false;
    if (qz.idx >= quizTotal()) { renderQuizSummary(); return; }
    renderQuizQuestion();
  }

  function renderQuizQuestion() {
    if (!root) return;
    const q = quizQuestion();
    let opts = "";
    q.opts.forEach(function (t, i) {
      opts += '<button type="button" class="qz-opt" data-idx="' + i + '">' +
        '<i class="qz-opt-letter">' + "ABCD".charAt(i) + "</i>" +
        '<span class="qz-opt-text">' + esc(t) + "</span>" +
        "</button>";
    });
    const card = root.querySelector("#qz-card");
    if (card) {
      card.innerHTML =
        '<span class="qz-num">' + (qz.idx + 1) + " / " + quizTotal() + "</span>" +
        '<span class="qz-question">' + esc(q.q) + "</span>";
    }
    const optsBox = root.querySelector("#qz-opts");
    if (optsBox) {
      optsBox.innerHTML = opts;
      optsBox.querySelectorAll(".qz-opt").forEach(function (btn) {
        btn.addEventListener("click", function () { answerQuiz(parseInt(btn.dataset.idx, 10)); });
      });
    }
    const result = quizResultEl();
    if (result) { result.className = "qz-result"; result.innerHTML = ""; }
    const next = quizNextEl();
    if (next) { next.disabled = true; next.textContent = "下一题"; }
    setQuizProgress();
  }

  function renderQuiz() {
    view = "quiz";
    reqSeq++;          // 上一题未回来的请求一律作废
    asking = false;
    qz = { order: quizOrder(), idx: 0, picked: -1, answered: false, done: false, same: 0 };
    if (!root) return;

    root.className = "gc-root gc-root-quiz";
    root.innerHTML =
      '<header class="gc-bar">' +
      '<button type="button" class="gc-back" id="gc-back" aria-label="返回游戏厅">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7" /></svg>' +
      "</button>" +
      '<h1 class="gc-title">默契大考验</h1>' +
      '<span class="gc-bar-tail" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5A2.5 2.5 0 0 1 6.5 7h7A2.5 2.5 0 0 1 16 9.5v4A2.5 2.5 0 0 1 13.5 16h-4L6 19v-3h-.5" /><path d="M14 12h4a2 2 0 0 1 2 2v3.5l-2.6-2.5H15" /></svg>' +
      "</span>" +
      "</header>" +
      '<div class="gc-scroll">' +
      '<p class="gc-lead">同一道题，看看你和 Ta 会不会选到一起。</p>' +
      '<div class="qz-top"><span class="qz-title">默契大考验</span><span class="qz-progress" id="qz-progress"></span></div>' +
      '<div class="qz-card" id="qz-card"></div>' +
      '<div class="qz-opts" id="qz-opts"></div>' +
      '<div class="qz-result" id="qz-result"></div>' +
      '<div class="gc-actions">' +
      '<button type="button" class="gc-btn gc-btn-ghost" id="qz-next" disabled>下一题</button>' +
      "</div>" +
      "</div>";

    root.querySelector("#gc-back").addEventListener("click", function () { renderLobby(); });
    root.querySelector("#qz-next").addEventListener("click", nextQuiz);
    renderQuizQuestion();
  }

  /* ---------- 生命周期 ---------- */
  function teardown() {
    clearTimers();
    reqSeq++;
    asking = false;
    picked = -1;
    deck = [];
    cg = { stock: [], me: [], ta: [], taHidden: true, over: false, busy: false };
    gm = { board: newBoard(), turn: GM_ME, over: false, busy: false, moves: 0 };
    qz = { order: [], idx: 0, picked: -1, answered: false, done: false, same: 0 };
    root = null;
    ctx = null;
    view = "lobby";
  }

  function mount(body, api) {
    ctx = api || {};
    root = document.createElement("section");
    root.id = "page-game-center";
    root.className = "gc-root";
    body.appendChild(root);
    renderLobby();
  }

  function register() {
    if (!window.AppViews) return;
    window.AppViews["game-center"] = {
      title: "星夜游戏厅",
      render(body, api) {
        body.className = "app-body gc-body";
        body.style.padding = "0";
        teardown();
        mount(body, api);
      }
    };
  }

  function boot() {
    register();
    if (window.App && window.App.renderDesktop) { try { window.App.renderDesktop(); } catch (e) { } }
    window.addEventListener("pagehide", teardown);
  }
  boot();

  // 自动化验证钩子：直接走 openApp 路由打开游戏厅（不旁路产品逻辑）
  function exposeTestHook() {
    if (!window.__ui) return false;
    window.__ui.openGameCenter = function () {
      if (window.App && window.App.openApp) { window.App.openApp("game-center"); return true; }
      return false;
    };
    return true;
  }
  if (!exposeTestHook()) window.addEventListener("DOMContentLoaded", exposeTestHook);

  window.GameCenter = {
    GAMES, MAJOR, FALLBACK, FALLBACK_ANY,
    tarotPrompt, cleanReading, shuffleDeck,
    GM_SIZE, GM_DIRS, newBoard,
    getAIMove,
    get board() { return gm.board.slice(); },
    checkWinAt(i) { return checkWin(i); },
    get view() { return view; },
    get picked() { return picked; },
    quizPrompt, parseQuizJson,
    get quiz() { return { idx: qz.idx, total: quizTotal(), answered: qz.answered, done: qz.done, same: qz.same, picked: qz.picked }; },
    open(id) { if (window.App && window.App.openApp) window.App.openApp(id || "game-center"); },
    teardown
  };
})();
