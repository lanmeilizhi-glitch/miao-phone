/* ===== heartnotes.js —— 心纸条（传纸条）：完全独立于主聊天的互动小游戏 =====
   · 独立数据：localStorage 键 heartNotes（数组 { sender:'user'|'char', text, timestamp }）
   · 独立 Prompt：绝不复用主聊天的长 System Prompt
   · 纯 CSS @keyframes 做折纸 / 飞行 / 拆纸动画，不引入任何 Canvas 库
   · 所有 setTimeout / setInterval 句柄集中登记，查看纸条或关闭页面时彻底清理
*/
(function () {
  "use strict";

  const LS_KEY = "heartNotes";
  const SEIZE_RATE = 0.3;      // 纸条被老师没收的概率
  const BLIND_RATE = 0.2;      // 展开纸条时附带彩蛋的概率
  const IDLE_WARN_MS = 3000;   // 打字停顿多久拉响“老师靠近”
  const WARN_COUNTDOWN = 3;    // 警告倒计时（秒）
  const GRAB_WINDOW = 3000;    // 抢回窗口（毫秒）
  const GRAB_TAPS = 5;         // 抢回需要的连击次数

  function A() { return window.App; }
  function esc(s) { return A().esc(s); }

  /* ---------- 定时器登记：统一清理，防止内存泄漏与冲突 ---------- */
  const timers = { timeouts: new Set(), intervals: new Set() };
  function later(fn, ms) {
    const id = setTimeout(() => { timers.timeouts.delete(id); fn(); }, ms);
    timers.timeouts.add(id);
    return id;
  }
  function every(fn, ms) { const id = setInterval(fn, ms); timers.intervals.add(id); return id; }
  function stop(id) {
    if (id == null) return;
    if (timers.timeouts.has(id)) { clearTimeout(id); timers.timeouts.delete(id); }
    if (timers.intervals.has(id)) { clearInterval(id); timers.intervals.delete(id); }
  }
  function clearAllTimers() {
    timers.timeouts.forEach(id => clearTimeout(id));
    timers.intervals.forEach(id => clearInterval(id));
    timers.timeouts.clear();
    timers.intervals.clear();
  }

  /* ---------- 数据层：heartNotes 数组 ---------- */
  function loadNotes() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.filter(n => n && (n.sender === "user" || n.sender === "char") && typeof n.text === "string");
    } catch (e) { return []; }
  }
  let notes = loadNotes();
  function saveNotes() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(notes)); }
    catch (e) { if (A() && A().toast) A().toast("纸条太多存不下了，先撕掉一些吧"); }
  }
  function pushNote(sender, text, egg) {
    const n = { sender: sender, text: text, timestamp: Date.now() };
    if (egg) n.egg = egg;
    notes.push(n);
    if (notes.length > 200) notes = notes.slice(-200);
    saveNotes();
    return n;
  }

  /* ---------- 防 OOC 的独立 System Prompt（核心防线） ----------
     人设卡 / 世界书只提供“语气与共同记忆”片段，纸条格式红线永远排在最后，不被设定覆盖。
     注意：这里只借用设定，绝不复用主聊天的长 System Prompt 和 messages。 */
  const CHAR_BUDGET = 900;   // 人设卡与设定书共用字数预算
  const WB_BUDGET = 500;     // 世界书片段的字数预算

  function personaStyle() {
    const s = A() && A().state;
    if (!s) return "";
    const parts = [];
    // 1) 已学完的人设卡：优先取名字/性格/说话风格相关段落
    const cards = (s.personaCards || []).filter(c => c && c.learned && c.content);
    if (cards.length) {
      const txt = cards.slice(-2)
        .map(c => snippet(String(c.content), /(?:说话|语气|口癖|风格|性格|称呼|口头禅|自称)/, 340))
        .filter(Boolean)
        .join(" / ");
      if (txt) parts.push("人设卡摘录：" + txt);
    }
    // 2) 已学完的设定书（世界书整本）：取世界观/关系段落
    const books = (s.worldbook || []).filter(w => w && w.book && w.learned && w.content);
    if (books.length) {
      const txt = books.slice(-1)
        .map(b => snippet(String(b.content), /(?:关系|背景|世界|设定|校园|班级|同学|学校)/, 240))
        .filter(Boolean)
        .join(" / ");
      if (txt) parts.push("设定书摘录：" + txt);
    }
    // 3) 用户人设：只取性格/喜恶/雷区，让纸条知道该避开什么
    const u = s.userProfile || {};
    const useg = [["nickname", "称呼"], ["personality", "性格"], ["likes", "喜欢"], ["dislikes", "讨厌"], ["taboos", "别碰"]]
      .map(x => (String(u[x[0]] || "").trim() ? x[1] + "：" + String(u[x[0]]).trim() : ""))
      .filter(Boolean).join("；");
    if (useg) parts.push("关于你：" + clamp(useg, 220));
    // 4) 长期记忆：只取最近 3 条，让纸条能接上旧话题
    if (s.memories && s.memories.length) {
      parts.push("你们之间的事：" + s.memories.slice(-3).map(m => m.text).join("；").slice(0, 200));
    }
    return clamp(parts.join("\n"), CHAR_BUDGET);
  }

  // 世界书：按用户这句话的关键词命中，只带最相关的 1～2 条
  function worldbookHint(userText) {
    const s = A() && A().state;
    if (!s || !window.AI || !window.AI.activeWorldbook) return "";
    let hits = [];
    try { hits = window.AI.activeWorldbook(s, userText) || []; } catch (e) { return ""; }
    if (!hits.length) return "";
    return clamp("与本张纸条有关的课堂设定（提到时才用，别硬塞）：" +
      hits.slice(0, 2).map(w => w.title + "：" + String(w.content).slice(0, 160)).join("；"), WB_BUDGET);
  }

  // 优先返回命中关键词的段落，否则退回开头
  function snippet(text, re, max) {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    if (!t) return "";
    const paras = String(text).split(/\n+/).map(p => p.replace(/\s+/g, " ").trim()).filter(Boolean);
    const hit = paras.filter(p => re.test(p)).join("；");
    return clamp(hit || t, max);
  }

  function clamp(s, n) { s = String(s || ""); return s.length > n ? s.slice(0, n) + "…" : s; }

  function heartNotePrompt(userText) {
    let charName = localStorage.getItem("char_name") || "Ta";
    if (A() && A().state && A().state.persona && A().state.persona.name) charName = A().state.persona.name;
    const p = (A() && A().state && A().state.persona) || {};
    const call = p.callUser ? "你平时称呼对方「" + p.callUser + "」。" : "";
    const style = personaStyle();
    const wb = worldbookHint(userText);
    const setting = (style || wb)
      ? "\n【你的设定：只用来决定语气、称呼和共同记忆】\n" + [style, wb].filter(Boolean).join("\n") + "\n"
      : "\n";
    return "\n你现在是【" + charName + "】。你正在上课偷偷和用户传纸条。" + call + "\n" +
      setting +
      "【绝对红线：纸条规则】\n" +
      "1. 纸条内容必须是你直接“说”的话。\n" +
      "2. 绝对禁止任何动作描写、神态描写、心理描写！绝不能出现“（笑）”、“嘴角上扬”、“偷偷看你”等字眼。\n" +
      "3. 字数极少，每次只写 1 句话，不超过 15 个字。\n" +
      "4. 语气、用词和口癖必须照上面的设定来，不许换成温柔客服腔，也不许提自己是 AI 或模型。\n" +
      "5. 必须先看清用户最后一张纸条在问什么或说什么，直接回应这句话本身；不许答非所问，不许自说自话，不许重复之前纸条里已经写过的内容。\n" +
      "6. 不知道接什么时，就用符合性格的一短句反问或吐槽，仍然只写 1 句。\n\n" +
      "现在，请回复用户刚刚传给你的那张纸条。\n";
  }

  // 兜底清洗：去掉括号里的动作/神态，超长时只留一句
  function sanitizeNote(raw) {
    let t = String(raw || "").replace(/（[^）]*）?/g, "").replace(/\([^)]*\)?/g, "").replace(/【[^】]*】/g, "").replace(/\*+/g, "");
    t = t.replace(/\s+/g, " ").trim();
    const parts = t.split(/[。！？!?\n]/).filter(s => s.trim());
    t = (parts[0] || t).trim();
    if (t.length > 18) t = t.slice(0, 15) + "…";
    return t || "…";
  }

  /* ---------- 请求 AI：独立 messages，绝不复用主聊天上下文 ---------- */
  async function requestNoteReply(userText) {
    const s = A().state;
    const sys = heartNotePrompt(userText);
    const desk = root.querySelector("#hn-desk");
    if (desk) {
      desk.setAttribute("data-prompt-has-style", String(sys.indexOf("只用来决定语气") > -1));
      desk.setAttribute("data-prompt-has-redline", String(sys.indexOf("不许答非所问") > -1));
      desk.setAttribute("data-prompt-has-format", String(sys.indexOf("绝对红线：纸条规则") > -1));
    }
    // 只读调试快照：供真机在控制台核对完整 Prompt 内容
    try { window.__hnLastPrompt = sys; } catch (e) {}
    const messages = [{ role: "system", content: sys }];
    // 只带最近 8 张纸条，保证能接上刚才的话题，又不把主聊天历史拖进来
    const recent = notes.slice(-8);
    for (let i = 0; i < recent.length; i++) {
      messages.push({ role: recent[i].sender === "user" ? "user" : "assistant", content: recent[i].text });
    }
    messages.push({ role: "user", content: userText });

    // 所有 AI 能力都必须走接口：未设置接口时不生成任何回复，由调用方提示用户
    if (window.AI && window.AI.apiReady && !window.AI.apiReady(s)) {
      return { text: "", source: "none", reason: window.AI.apiBlockReason(s) + "，设置接口后才能回复" };
    }
    try {
      const text = await window.AI.generateNoteReply(sys, messages);
      return { text: sanitizeNote(text), source: "api" };
    } catch (e) {
      return { text: "", source: "error", reason: (e && e.message) || "接口调用失败" };
    }
  }

  /* ---------- 盲盒彩蛋 ---------- */
  const EGG_NARRATION = [
    "这张纸条带着淡淡的咖啡香", "纸条边缘画了一只小狗", "纸角被折了一个小三角",
    "纸上有一点铅笔灰的味道", "背面写着不许给别人看", "纸条上有一点点橘子味",
    "折痕压得很用力，像是想了很久"
  ];
  const EGG_EMOJI = ["🐱", "🎁", "🍬", "🍊", "🧸", "⭐", "🍡", "🐌", "🎧", "🌙"];
  function rollEgg() {
    if (Math.random() >= BLIND_RATE) return null;
    const kinds = ["doodle", "narration", "emoji"];
    const kind = kinds[Math.floor(Math.random() * kinds.length)];
    if (kind === "doodle") return { kind: kind, art: Math.floor(Math.random() * 3) };
    if (kind === "narration") return { kind: kind, text: EGG_NARRATION[Math.floor(Math.random() * EGG_NARRATION.length)] };
    return { kind: kind, emoji: EGG_EMOJI[Math.floor(Math.random() * EGG_EMOJI.length)] };
  }
  function doodleSVG(i) {
    if (i === 1) {
      return '<svg class="hn-doodle" viewBox="0 0 60 60" aria-hidden="true"><path d="M30 12 36 27 52 28 39 38 44 53 30 44 16 53 21 38 8 28 24 27z"/></svg>';
    }
    if (i === 2) {
      return '<svg class="hn-doodle" viewBox="0 0 60 60" aria-hidden="true"><path d="M12 40c8-14 16 8 20-4 3-9 12-6 14 2"/><circle cx="16" cy="20" r="2.4"/><circle cx="44" cy="18" r="2.4"/></svg>';
    }
    return '<svg class="hn-doodle" viewBox="0 0 60 60" aria-hidden="true"><path d="M30 48C16 38 9 31 9 23a10 10 0 0 1 19-5l2 4 2-4A10 10 0 0 1 51 23c0 8-7 15-21 25z"/></svg>';
  }
  function eggHTML(egg) {
    if (!egg) return "";
    if (egg.kind === "doodle") return '<div class="hn-egg hn-egg-doodle">' + doodleSVG(egg.art | 0) + "</div>";
    if (egg.kind === "narration") return '<div class="hn-egg hn-egg-narr">· ' + esc(egg.text) + " ·</div>";
    return '<div class="hn-egg hn-egg-emoji">' + esc(egg.emoji) + "</div>";
  }

  /* ---------- 页面状态 ---------- */
  let root = null;      // 模块根节点
  let busy = false;     // 动画/请求锁，防止连点
  let warnTimer = null, warnTick = null;
  let grabTimer = null, grabTick = null;

  function charName() {
    let n = localStorage.getItem("char_name");
    if (A() && A().state && A().state.persona && A().state.persona.name) n = A().state.persona.name;
    return n || "Ta";
  }

  function shellHTML() {
    return '<div class="hn-desk" id="hn-desk">' +
      '<div class="hn-warn" id="hn-warn" aria-hidden="true">' +
      '<span class="hn-warn-icon">⚠️</span><span class="hn-warn-text">老师正在靠近！</span>' +
      '<span class="hn-warn-count" id="hn-warn-count">3</span></div>' +
      '<button class="hn-tear" id="hn-tear" type="button" aria-label="撕毁全部纸条">撕毁全部纸条</button>' +
      '<div class="hn-stage" id="hn-stage">' +
      '<div class="hn-empty" id="hn-empty">课桌上空空如也，写张纸条扔给 ' + esc(charName()) + " 吧</div>" +
      '<div class="hn-stack" id="hn-stack"></div>' +
      '<div class="hn-fx" id="hn-fx"></div>' +
      "</div>" +
      '<div class="hn-compose">' +
      '<div class="hn-input-row">' +
      '<input id="hn-input" type="text" maxlength="60" placeholder="偷偷写点什么…" autocomplete="off" data-ink="#2f2a20" data-ink-size="17px"/>' +
      '<button id="hn-send" class="hn-send" type="button">扔出去</button>' +
      "</div>" +
      '<div class="hn-hint" id="hn-hint">停顿 3 秒不发，老师就会看过来…</div>' +
      "</div>" +
      "</div>";
  }


  /* ---------- 纸条堆渲染 ---------- */
  function drawStack() {
    const stack = root && root.querySelector("#hn-stack");
    if (!stack) return;
    const empty = root.querySelector("#hn-empty");
    if (empty) empty.style.display = notes.length ? "none" : "";
    stack.innerHTML = notes.slice(-40).map((n, i) => {
      const mine = n.sender === "user";
      const tilt = ((i % 5) - 2) * 1.6;
      const stamp = new Date(n.timestamp || Date.now());
      const hh = (stamp.getHours() < 10 ? "0" : "") + stamp.getHours();
      const mm = (stamp.getMinutes() < 10 ? "0" : "") + stamp.getMinutes();
      return '<div class="hn-note' + (mine ? " mine" : " theirs") + '" data-sender="' + n.sender + '" style="transform:rotate(' + tilt.toFixed(2) + 'deg)">' +
        '<div class="hn-note-head"><span class="hn-note-who">' + (mine ? "我" : esc(charName())) + "</span>" +
        '<span class="hn-note-time">' + hh + ":" + mm + "</span></div>" +
        '<div class="hn-note-text">' + esc(n.text) + "</div>" +
        eggHTML(n.egg) +
        "</div>";
    }).join("");
    const stage = root.querySelector("#hn-stage");
    if (stage) stage.scrollTop = stage.scrollHeight;
  }

  /* ---------- 老师靠近警告（打字停顿 3 秒触发） ---------- */
  function armWarnTimer() {
    clearWarn();
    warnTimer = later(showWarn, IDLE_WARN_MS);
  }
  function clearWarn() {
    stop(warnTimer); warnTimer = null;
    stop(warnTick); warnTick = null;
    if (root) {
      const w = root.querySelector("#hn-warn");
      if (w) { w.classList.remove("on"); w.setAttribute("aria-hidden", "true"); }
      const box = root.querySelector("#hn-input");
      if (box) { box.classList.remove("danger"); box.removeAttribute("data-danger"); }
    }
  }
  function showWarn() {
    if (!root || busy) return;
    const w = root.querySelector("#hn-warn");
    const count = root.querySelector("#hn-warn-count");
    const box = root.querySelector("#hn-input");
    if (!w) return;
    w.classList.add("on");
    w.setAttribute("aria-hidden", "false");
    if (box) { box.classList.add("danger"); box.setAttribute("data-danger", "1"); }
    let left = WARN_COUNTDOWN;
    if (count) { count.textContent = String(left); count.setAttribute("data-warn", "1"); }
    warnTick = every(() => {
      left--;
      if (count) count.textContent = String(Math.max(0, left));
      if (left <= 0) {
        clearWarn();
        if (A() && A().toast) A().toast("老师走开了…继续传吧");
      }
    }, 1000);
  }

  /* ---------- 折纸飞行（纯 CSS @keyframes，折法与路线每次随机） ---------- */
  const FOLD_SHAPES = [
    // 纸飞机（尖头 / 宽头）
    { cls: "plane", html: '<div class="hn-plane"><i class="hn-plane-top"></i><i class="hn-plane-bottom"></i></div>' },
    { cls: "plane wide", html: '<div class="hn-plane wide"><i class="hn-plane-top"></i><i class="hn-plane-bottom"></i></div>' },
    // 折纸心
    { cls: "heart", html: '<div class="hn-heart"><i class="hn-heart-l"></i><i class="hn-heart-r"></i><b class="hn-heart-fold"></b></div>' },
    // 揉成纸团
    { cls: "crumple", html: '<div class="hn-crumple"><i></i><i></i><i></i></div>' },
    // 方块信
    { cls: "square", html: '<div class="hn-square"><i></i><i></i><b></b></div>' },
    // 纸条卷
    { cls: "scroll", html: '<div class="hn-scroll"><i></i><i></i></div>' }
  ];
  const FOLD_MOTION = ["glide", "tumble", "arc"];

  function rnd(min, max) { return min + Math.random() * (max - min); }
  function sign() { return Math.random() < 0.5 ? -1 : 1; }

  function flyPaper(text, onArrive) {
    const fx = root && root.querySelector("#hn-fx");
    if (!fx) { if (onArrive) onArrive(); return; }

    // 1) 随机折法（自动化测试可用 window.__hnFoldOverride 指定，默认 undefined 不影响正常随机）
    let shape;
    if (typeof window.__hnFoldOverride === "number") {
      shape = FOLD_SHAPES[Math.max(0, Math.min(FOLD_SHAPES.length - 1, window.__hnFoldOverride | 0))];
    } else {
      shape = FOLD_SHAPES[Math.floor(Math.random() * FOLD_SHAPES.length)];
    }
    // 2) 随机运动轨迹（滑翔 / 翻滚 / 抛物线）
    let motion;
    if (typeof window.__hnMotionOverride === "number") {
      motion = FOLD_MOTION[Math.max(0, Math.min(FOLD_MOTION.length - 1, window.__hnMotionOverride | 0))];
    } else {
      motion = FOLD_MOTION[Math.floor(Math.random() * FOLD_MOTION.length)];
    }
    // 3) 随机时长与幅度，写入 CSS 变量交给 @keyframes 使用
    const dur = rnd(1.15, 1.95);
    const dir = sign();
    const style = [
      "--dur:" + dur.toFixed(2) + "s",
      "--sx:" + Math.round(rnd(-26, 26)) + "px",
      "--p1x:" + Math.round(dir * rnd(40, 118)) + "px",
      "--p1y:" + rnd(-32, -20).toFixed(1) + "vh",
      "--p1r:" + Math.round(dir * rnd(6, 26)) + "deg",
      "--p2x:" + Math.round(-dir * rnd(34, 104)) + "px",
      "--p2y:" + rnd(-46, -34).toFixed(1) + "vh",
      "--p2r:" + Math.round(-dir * rnd(8, 30)) + "deg",
      "--p3x:" + Math.round(rnd(-30, 30)) + "px",
      "--p3y:" + rnd(-60, -46).toFixed(1) + "vh",
      "--spin:" + Math.round(dir * rnd(180, 420)) + "deg"
    ].join(";");

    const el = document.createElement("div");
    el.className = "hn-fly hn-fly-" + shape.cls.split(" ")[0] + " hn-motion-" + motion + (motion === "glide" ? "" : " " + motion);
    el.setAttribute("data-fold", shape.cls.split(" ")[0]);
    el.setAttribute("data-motion", motion);
    el.setAttribute("style", style);
    el.innerHTML = shape.html;
    fx.appendChild(el);

    const ghost = document.createElement("div");
    ghost.className = "hn-ghost";
    ghost.setAttribute("style", style);
    ghost.textContent = text;
    fx.appendChild(ghost);

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      el.remove();
      ghost.remove();
      if (onArrive) onArrive();
    };
    el.addEventListener("animationend", finish, { once: true });
    // 保险丝：动画意外未结束时也要推进流程（句柄统一登记，关闭时清理）
    later(finish, Math.round(dur * 1000) + 350);
  }

  function setSendEnabled(on) {
    const btn = root && root.querySelector("#hn-send");
    if (btn) btn.disabled = !on;
    const hint = root && root.querySelector("#hn-hint");
    if (hint && on) hint.textContent = "停顿 3 秒不发，老师就会看过来…";
  }

  /* ---------- 没收 / 疯狂点击抢回 ---------- */
  function seize(reply) {
    const fx = root && root.querySelector("#hn-fx");
    if (!fx) { deliver(reply, null); return; }
    const mask = document.createElement("div");
    mask.className = "hn-seize";
    mask.setAttribute("data-seized", "1");
    mask.innerHTML = '<div class="hn-seize-card">' +
      '<div class="hn-seize-title">🛑 纸条被老师没收了！</div>' +
      '<div class="hn-seize-blur">' + esc(reply) + "</div>" +
      '<div class="hn-seize-sub" id="hn-seize-sub">3 秒内连点 5 次，把纸条抢回来！</div>' +
      '<button class="hn-grab" id="hn-grab" type="button">疯狂点击抢回 <b id="hn-grab-n">0</b>/' + GRAB_TAPS + "</button>" +
      '<div class="hn-seize-bar"><i id="hn-seize-fill"></i></div>' +
      "</div>";
    fx.appendChild(mask);

    let taps = 0, settled = false;
    const btn = mask.querySelector("#hn-grab");
    const num = mask.querySelector("#hn-grab-n");
    const fill = mask.querySelector("#hn-seize-fill");
    const sub = mask.querySelector("#hn-seize-sub");
    const finishTimers = () => { stop(grabTimer); stop(grabTick); grabTimer = null; grabTick = null; };

    // 3 秒内没抢够次数：纸条消失
    grabTimer = later(() => {
      if (settled) return;
      settled = true;
      mask.classList.add("gone");
      finishTimers();
      later(() => { mask.remove(); busy = false; setSendEnabled(true); }, 340);
      pushNote("char", "Ta 说明天再给你写");
      drawStack();
      if (A() && A().toast) A().toast("没抢回来…Ta 说明天再给你写");
    }, GRAB_WINDOW);

    const start = Date.now();
    grabTick = every(() => {
      const p = Math.max(0, 1 - (Date.now() - start) / GRAB_WINDOW);
      if (fill) fill.style.transform = "scaleX(" + p.toFixed(3) + ")";
    }, 60);

    btn.onclick = () => {
      if (settled) return;
      taps++;
      if (num) num.textContent = String(Math.min(GRAB_TAPS, taps));
      btn.classList.remove("pop");
      void btn.offsetWidth;
      btn.classList.add("pop");
      if (taps >= GRAB_TAPS) {
        settled = true;
        finishTimers();
        if (sub) sub.textContent = "抢回来了！";
        btn.disabled = true;
        later(() => { mask.remove(); deliver(reply, rollEgg()); }, 360);
      }
    };
  }

  /* ---------- 收到回复：先出现折叠纸条，点击才展开 ---------- */
  function deliver(reply, egg) {
    const fx = root && root.querySelector("#hn-fx");
    if (!fx) {
      pushNote("char", reply, egg);
      drawStack();
      busy = false;
      setSendEnabled(true);
      return;
    }
    const mask = document.createElement("div");
    mask.className = "hn-fold-mask";
    mask.innerHTML = '<div class="hn-folded" id="hn-folded" data-folded="1" role="button" tabindex="0" aria-label="展开纸条">' +
      '<div class="hn-fold-inner">' +
      '<div class="hn-fold-line l1"></div><div class="hn-fold-line l2"></div>' +
      '<div class="hn-fold-seal">♥</div>' +
      '<div class="hn-fold-tip">点我展开</div>' +
      "</div></div>";
    fx.appendChild(mask);
    // 入场动画结束后才开放点击，避免飞入过程中误触
    const folded = mask.querySelector("#hn-folded");
    let armed = false;
    folded.style.pointerEvents = "none";
    const arm = () => {
      if (armed) return;
      armed = true;
      folded.style.pointerEvents = "";
      folded.setAttribute("data-openable", "1");
    };
    folded.addEventListener("animationend", arm, { once: true });
    later(arm, 620);

    let opened = false;
    const open = () => {
      if (opened || !armed) return;
      opened = true;
      folded.classList.add("opening");
      // 展开后立即清理本流程的所有倒计时
      later(() => {
        mask.remove();
        clearWarn();
        stop(grabTimer); stop(grabTick);
        grabTimer = grabTick = null;
        pushNote("char", reply, egg);
        drawStack();
        busy = false;
        setSendEnabled(true);
      }, 640);
    };
    folded.addEventListener("click", open);
    folded.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") open(); });
  }

  /* ---------- 发送流程 ---------- */
  async function sendNote(text) {
    if (busy) return;
    const t = String(text || "").trim();
    if (!t) { if (A() && A().toast) A().toast("纸条是空的呀"); return; }
    clearWarn();
    busy = true;
    setSendEnabled(false);
    const input = root && root.querySelector("#hn-input");
    if (input) { input.value = ""; input.blur(); }

    pushNote("user", t);
    drawStack();
    const hint = root && root.querySelector("#hn-hint");
    if (hint) hint.textContent = "纸条飞出去了…";

    flyPaper(t, async () => {
      const res = await requestNoteReply(t);
      // 未设置接口或接口失败：不伪造纸条回复，只提示并恢复可发送
      if (!res.text) {
        busy = false;
        setSendEnabled(true);
        const hint = root && root.querySelector("#hn-hint");
        if (hint) hint.textContent = "没收到回信：" + (res.reason || "接口不可用");
        if (A() && A().toast) A().toast(res.reason || "接口不可用");
        if (A() && /设置接口|未填写/.test(String(res.reason || ""))) {
          setTimeout(() => { try { A().openApp("api"); } catch (e) { /* 忽略 */ } }, 400);
        }
        return;
      }
      // 回复即将到达时，30% 概率被老师拦截
      let seizeNow = Math.random() < SEIZE_RATE;
      try {
        // 调试开关：hn_force_seize=1 必然拦截；hn_no_seize=1 或 URL 带 hn_no_seize=1 从不拦截
        const flag = localStorage.getItem("hn_force_seize");
        if (flag === "1") { seizeNow = true; localStorage.removeItem("hn_force_seize"); }
        else if (flag === "0") { seizeNow = false; }
        if (/hn_no_seize=1/.test(window.location.search) || /hn_no_seize=1/.test(window.location.hash)) seizeNow = false;
        // 自动化测试钩子：window.__hnNoSeize === true 时强制不拦截（默认 undefined，不影响正常使用）
        if (window.__hnNoSeize === true) seizeNow = false;
        // 只读调试快照：本次发送到底有没有被拦，供自动化核对分支
        const dsk = root && root.querySelector("#hn-desk");
        if (dsk) dsk.setAttribute("data-last-seize", seizeNow ? "1" : "0");
      } catch (e) {}
      if (seizeNow) { seize(res.text); return; }
      deliver(res.text, rollEgg());
    });
  }

  /* ---------- 撕毁全部纸条（二次确认） ---------- */
  function tearAll() {
    if (!notes.length) { if (A() && A().toast) A().toast("课桌上已经没有纸条了"); return; }
    A().confirmDialog("撕毁全部 " + notes.length + " 张纸条？碎屑扫不掉，无法恢复。", () => {
      clearAllTimers();
      warnTimer = grabTimer = warnTick = grabTick = null;
      notes = [];
      saveNotes();
      const fx = root && root.querySelector("#hn-fx");
      if (fx) {
        const bits = document.createElement("div");
        bits.className = "hn-confetti";
        bits.setAttribute("data-torn", "1");
        let html = "";
        for (let i = 0; i < 14; i++) {
          html += '<i style="left:' + (4 + i * 6.6).toFixed(1) + "%;--dx:" + (Math.random() * 90 - 45).toFixed(1) +
            "px;--rt:" + (Math.random() * 520 - 260).toFixed(0) + "deg;--dl:" + (Math.random() * 0.18).toFixed(2) + 's"></i>';
        }
        bits.innerHTML = html;
        fx.appendChild(bits);
        later(() => { if (bits.parentNode) bits.remove(); }, 1300);
      }
      drawStack();
      if (A() && A().toast) A().toast("全部撕掉了，课桌干干净净");
    });
  }

  /* ---------- 生命周期 ---------- */
  function teardown() {
    clearAllTimers();
    warnTimer = grabTimer = warnTick = grabTick = null;
    busy = false;
    root = null;
  }

  function mount(body) {
    // 离开时清理上一次注入的调试属性
    if (typeof window !== "undefined") { try { delete window.__hnLastPrompt; } catch (e) {} }
    root = document.createElement("div");
    root.className = "hn-root";
    root.innerHTML = shellHTML();
    body.innerHTML = "";
    body.appendChild(root);

    const input = root.querySelector("#hn-input");
    const send = root.querySelector("#hn-send");
    if (input) {
      input.addEventListener("input", () => { clearWarn(); armWarnTimer(); });
      input.addEventListener("focus", () => { clearWarn(); armWarnTimer(); });
      input.addEventListener("blur", clearWarn);
      input.addEventListener("keydown", e => { if (e.key === "Enter") { clearWarn(); sendNote(input.value); } });
    }
    if (send) send.onclick = () => { clearWarn(); sendNote(input ? input.value : ""); };

    const tear = root.querySelector("#hn-tear");
    if (tear) tear.onclick = tearAll;

    drawStack();
    armWarnTimer();
    // 布局自检：课桌必须撑满可用高度（供调试与自动化观察）
    const desk = root.querySelector("#hn-desk");
    if (desk) {
      const h = desk.offsetHeight;
      const avail = root.offsetHeight;
      desk.setAttribute("data-height", String(h));
      desk.setAttribute("data-root-height", String(avail));
      desk.setAttribute("data-fill", avail > 0 && h >= avail - 2 ? "1" : "0");
    }
  }

  /* ---------- 注册 App（独立入口，不共用主聊天） ---------- */
  function register() {
    if (!window.AppViews) return;
    window.AppViews.heartnotes = {
      title: "心纸条",
      render(body) {
        body.className = "app-body hn-body";
        body.style.padding = "0";
        teardown();
        mount(body);
      }
    };
  }

  function boot() {
    register();
    // 关闭 App（返回桌面）时清理所有定时器，避免泄漏与冲突
    const layer = document.getElementById("app-layer");
    if (layer && typeof MutationObserver !== "undefined") {
      const obs = new MutationObserver(() => {
        if (!layer.querySelector("#hn-stack")) { teardown(); obs.disconnect(); }
      });
      obs.observe(layer, { childList: true, subtree: true });
    }
    window.addEventListener("pagehide", teardown);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else setTimeout(boot, 0);

  /* ---------- 导出（供调试与自动化观察） ---------- */
  window.HeartNotes = {
    get notes() { return notes; },
    heartNotePrompt, personaStyle, worldbookHint, sanitizeNote, rollEgg, clearAllTimers, teardown,
    sendNote(t) { return sendNote(t); },
    seed(arr) { notes = Array.isArray(arr) ? arr : []; saveNotes(); drawStack(); },
    clear() { try { localStorage.removeItem(LS_KEY); } catch (e) {} notes = []; saveNotes(); drawStack(); },
    LS_KEY, SEIZE_RATE, BLIND_RATE, GRAB_TAPS
  };
})();
