/* ===== phonecheck.js —— 查手机模块：锁屏解锁 → 奶油风桌面 → APP 内容（AI 生成） =====
   1) 锁屏：自定义数字键盘输入 4 位密码（保持暗黑风，本文件不改锁屏结构）
   2) 桌面：解锁后是明亮极简奶油风，满屏常用 APP，左上“< 退出”关闭整个模块，底部 Home 键收起弹窗
   3) APP 内容：点图标弹白底卡片，先显示“正在加载...”，再让大模型以 Ta 的人设生成内容
   4) 兜底红线：AI 请求全部 try-catch；接口未就绪或报错时，直接随机展示本地假数据，绝不报错卡住
   说明：模块入口 window.PhoneCheck.open()；所有点击均用 addEventListener 绑定。 */
(function () {
  "use strict";

  const A = () => window.App;

  /* ---------- 元素 ---------- */
  function lockEl() { return document.getElementById("page-phone-check"); }
  function deskEl() { return document.getElementById("page-phone-desktop"); }
  function modalEl() { return document.getElementById("phone-app-modal"); }
  function hintEl() { return document.getElementById("pc-hint"); }
  function dotsEl() { return document.getElementById("pc-dots"); }
  function bodyEl() { return document.getElementById("phone-app-body"); }
  function titleEl() { return document.getElementById("phone-app-title"); }
  function tagEl() { return document.getElementById("phone-app-tag"); }

  /* ---------- 状态 ---------- */
  const CODE_LEN = 4;
  let code = "";            // 当前输入的密码
  let passcode = "";        // 本机 4 位密码：以 Ta 亲口说出的那个为准，没有时随机生成并保存
  let passOwner = "";       // 这份密码属于哪个联系人；换人时重新取值，避免多人串码
  let unlocked = false;     // 是否已解锁
  let reqSeq = 0;           // 请求序号：关闭弹窗后旧结果不再写回界面
  let curApp = "";          // 当前弹窗对应的 APP：渲染卡片时按类型选择版式
  let clockTimer = null;

  /* ---------- 小工具 ---------- */
  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }
  function personaName() {
    const s = (A() && A().state) || {};
    return (s.persona && s.persona.name) || "TA";
  }
  /* ---------- 当前绑定的人设（联系人）：APP 内容必须活在这个人的设定里 ----------
     优先取最近聊过的那个联系人（和主聊天是同一个 TA），没有再退回列表第一个。 */
  function activeContact() {
    const s = (A() && A().state) || {};
    const arr = Array.isArray(s.contacts) ? s.contacts.filter(c => c && (c.id || c.name)) : [];
    if (!arr.length) return null;
    return arr.slice().sort((a, b) => (Number(b.lastTs) || 0) - (Number(a.lastTs) || 0))[0];
  }
  function whoName() {
    const c = activeContact();
    if (c && A() && A().contactName) return A().contactName(c);
    return (c && c.name) || personaName();
  }
  function toast(msg) { if (A() && A().toast) { try { A().toast(msg); } catch (e) { } } }
  function randCode() { return String(Math.floor(1000 + Math.random() * 9000)); }

  /* ---------- 本机密码：不写死，以 Ta 在聊天里亲口说出的那四位为准 ----------
     · 首次进入随机生成一个并写进 state，之后一直沿用，不会每次打开都变
     · Ta 在对话里报了密码，就调用 setPasscode() 覆盖它 */
  // 密码跟着联系人走：每个 Ta 只有自己那一份，不会互相顶掉
  function ownerKey() {
    const c = activeContact();
    if (c && c.id != null) return String(c.id);
    const s = (A() && A().state) || {};
    return String((s.persona && s.persona.name) || "__default__");
  }
  function passStore() {
    const s = (A() && A().state) || null;
    if (!s) return null;
    if (!s.phonePasscodes || typeof s.phonePasscodes !== "object") s.phonePasscodes = {};
    return s.phonePasscodes;
  }
  function readSavedPasscode(key) {
    try {
      const st = passStore();
      const v = String((st && st[key]) || "").replace(/\D/g, "");
      return v.length === CODE_LEN ? v : "";
    } catch (e) { return ""; }
  }
  function ensurePasscode() {
    const key = ownerKey();
    // 换了聊天对象：丢掉上一个人的密码，重新走一遍同步
    if (passcode && passOwner !== key) { passcode = ""; }
    passOwner = key;
    passcode = readSavedPasscode(key);
    if (passcode) return passcode;
    passcode = randCode();
    try {
      const st = passStore();
      if (st) { st[key] = passcode; if (A() && A().save) A().save(); }
    } catch (e) { /* 存不下就在本次运行内记住 */ }
    return passcode;
  }
  function setPasscode(v) {
    const d = String(v == null ? "" : v).replace(/\D/g, "");
    if (d.length !== CODE_LEN) return "";
    const key = ownerKey();
    passOwner = key;
    passcode = d;
    try {
      const st = passStore();
      if (st) { st[key] = d; if (A() && A().save) A().save(); }
    } catch (e) { /* 存不下就在本次运行内记住 */ }
    return d;
  }

  /* ---------- 从 Ta 的原话里抓出真正生效的密码 ----------
     1) 只认肯定句：先去掉“假密码 / 骗你 / 才不是 / 不是这个”这类否定句，避免把逗人的假码当真
     2) 带标签最可靠（密码是 1234 / 口令：1234 / passcode: 1234）
     3) 没标签时认“明确让你输入”的写法：try 0520 / 试试 7220 / 输入 1234 / 就设 0520
        关键词和数字隔了词也算（Try typing 0227 backwards, 7220. → 取最后一个四位）
     4) 再退一步只认整句就是一个四位数字（0227 单独成句这种）
     年份、时刻、金额这类带前后数字或单位的串一律不当密码 */
  const NEG_WORD = /(假密码|假的|骗你|骗你的|猜错|才不是|并不是|不是这个|不对的|乱说|逗你|开玩笑|别输|不要输|猜不到)/i;
  const POS_LABEL = /(?:密码|口令|锁屏码|解锁码|passcode|password|pin)\s*(?:是|为|叫|[:：|=])?\s*[\u3001,，.。;；:：\s]*(\d{4})(?!\d)/i;
  // 关键词只判断“这句在让你输码”，具体取哪个四位由 lastCodeIn 决定
  const TRY_WORD = /(?:\b(?:try|type|enter|use|input)\b|试试|试一下|试下|输入|填|就设|设成|改成|改为)/i;
  // 独立的四位数字串：前后不能其是数字，避开 20240 / 12:34:56 这类长串
  const CODE_GROUP = /(?:^|\D)(\d{4})(?!\d)/g;
  // 取行内最后一个四位：Ta 说“把 0227 倒过来，7220”时，生效的是后者
  function lastCodeIn(line) {
    let m = null, last = "";
    CODE_GROUP.lastIndex = 0;
    while ((m = CODE_GROUP.exec(line)) !== null) last = m[1];
    return last;
  }
  const BARE_CODE = /^[\s"“”'`*（(]*?(\d{4})(?!\d)[\s"“”'`*）)]*$/;
  function extractPasscode(text) {
    const raw = String(text == null ? "" : text);
    if (!raw) return "";
    const lines = raw.split("\n")
      .map(line => line.trim())
      // 整行都是括号里的动作/内心注释时不算 Ta 说出口的话
      .filter(line => line && !(/^[（(【\[]/.test(line) && /[）)】\]]$/.test(line)))
      .filter(line => !NEG_WORD.test(line));
    if (!lines.length) return "";
    for (let i = 0; i < lines.length; i++) {
      const labeled = lines[i].match(POS_LABEL);
      if (labeled) return labeled[1];
    }
    for (let i = 0; i < lines.length; i++) {
      if (!TRY_WORD.test(lines[i])) continue;
      const trying = lastCodeIn(lines[i]);
      if (trying) return trying;
    }
    for (let i = 0; i < lines.length; i++) {
      const bare = lines[i].match(BARE_CODE);
      if (bare) return bare[1];
    }
    return "";
  }

  /* ---------- 锁屏机主头像：显示当前聊天对象（Ta）的头像与昵称 ----------
     有头像图就用图（IndexedDB 异步读取，同一 key 只读一次）；没有就用名字首字兜底。 */
  const ownerAvatarCache = {};
  function ownerAvatarHTML(c) {
    const name = whoName();
    if (c && c.avatarKey && ownerAvatarCache[c.avatarKey]) {
      return '<img src="' + ownerAvatarCache[c.avatarKey] + '" alt="头像"/>';
    }
    return '<span>' + esc(String(name).slice(0, 1)) + '</span>';
  }
  async function loadOwnerAvatar(c) {
    if (!c || !c.avatarKey || ownerAvatarCache[c.avatarKey]) return;
    try {
      const A2 = A();
      const blob = A2 && A2.mediaGet ? await A2.mediaGet(c.avatarKey) : null;
      if (blob && A2 && A2.blobToDataURL) ownerAvatarCache[c.avatarKey] = await A2.blobToDataURL(blob);
    } catch (e) { /* 读不到图就用首字兜底 */ }
  }
  async function renderOwner() {
    const box = document.getElementById("pc-owner");
    const av = document.getElementById("pc-owner-avatar");
    const nm = document.getElementById("pc-owner-name");
    if (!box || !av || !nm) return;
    const c = activeContact();
    // 没有联系人时退回全局人设头像
    const s = (A() && A().state) || {};
    if (!c && !s.persona) { box.hidden = true; return; }
    await loadOwnerAvatar(c);
    // 异步回来后可能已切了联系人或关了模块
    const now = activeContact();
    if (now !== c) return;
    av.innerHTML = ownerAvatarHTML(c);
    nm.textContent = whoName() + " 的手机";
    box.hidden = false;
  }

  /* ---------- 锁屏小折叠：存放正确解锁密码 ----------
     默认收起，点标题展开后显示当前生效的 4 位密码；每次展开都重新同步一次会话，
     保证 Ta 在聊天里改过密码后这里显示的也是最新码。 */
  let foldOpen = false;
  function foldEl() { return document.getElementById("pc-pass-fold"); }
  function foldValue() { return document.getElementById("pc-pass-value"); }
  function renderFoldValue() {
    const v = foldValue();
    if (!v) return;
    const p = resyncBeforeTry();
    v.textContent = p ? String(p).split("").join(" ") : "----";
  }
  function toggleFold() {
    const f = foldEl();
    if (!f) return;
    foldOpen = !foldOpen;
    f.classList.toggle("is-open", foldOpen);
    const btn = f.querySelector(".pc-fold-head");
    if (btn) btn.setAttribute("aria-expanded", foldOpen ? "true" : "false");
    if (foldOpen) renderFoldValue();
  }

  /* ---------- 状态栏时间：桌面与锁屏共用真实时间 ---------- */
  function tickClock() {
    const d = new Date();
    const hm = pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    const a = document.querySelector("#page-phone-check .pc-status-time");
    const b = document.querySelector("#page-phone-check .pc-clock-time");
    const c = document.querySelector("#page-phone-check .pc-clock-date");
    // 桌面状态栏已改用 pcd- 前缀（奶油风），不能再写回锁屏的 .pc-status-time
    const e = document.getElementById("pcd-status-time");
    if (a) a.textContent = hm;
    if (b) b.textContent = hm;
    if (c) c.textContent = (d.getMonth() + 1) + "月" + d.getDate() + "日 " +
      ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][d.getDay()];
    if (e) e.textContent = hm;
  }
  function startClock() {
    tickClock();
    if (clockTimer) return;
    clockTimer = setInterval(tickClock, 20000);
  }
  function stopClock() {
    if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
  }

  /* ---------- 密码点 ---------- */
  function renderDots() {
    const dots = dotsEl() ? Array.prototype.slice.call(dotsEl().children) : [];
    dots.forEach((d, i) => {
      d.classList.toggle("is-filled", i < code.length);
      d.classList.toggle("is-active", i === code.length);
    });
  }
  function setHint(text, isError) {
    const el = hintEl();
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("is-error", !!isError);
  }
  function shakeDots() {
    const el = dotsEl();
    if (!el) return;
    el.classList.remove("is-shake");
    // 强制重排，保证连续输错时动画能重播
    void el.offsetWidth;
    el.classList.add("is-shake");
  }

  /* ---------- 显示切换 ---------- */
  function showLock() {
    const l = lockEl(), d = deskEl();
    if (d) { d.style.display = "none"; d.setAttribute("aria-hidden", "true"); }
    if (l) { l.style.display = "flex"; l.setAttribute("aria-hidden", "false"); }
    closeModal();
  }
  function showDesktop() {
    const l = lockEl(), d = deskEl();
    if (l) { l.style.display = "none"; l.setAttribute("aria-hidden", "true"); }
    if (d) { d.style.display = "flex"; d.setAttribute("aria-hidden", "false"); }
    tickClock();
  }

  /* ---------- 解锁 ---------- */
  function doUnlock() {
    unlocked = true;
    code = "";
    renderDots();
    setHint("已解锁", false);
    showDesktop();
  }
  function tryUnlock() {
    if (code.length < CODE_LEN) { setHint("请输入四位数字密码", false); return; }
    // 先按会话里 Ta 最新说过的密码校一次，再判断对错
    resyncBeforeTry();
    if (code === passcode) {
      doUnlock();
    } else {
      shakeDots();
      setHint("密码不对，再想想", true);
      code = "";
      // 抖动结束后再恢复圆点，避免动画中途跳变
      setTimeout(() => { renderDots(); }, 260);
    }
  }
  function pressKey(k) {
    if (unlocked) return;
    if (k === "del") {
      code = code.slice(0, -1);
      renderDots();
      setHint("请输入四位数字密码", false);
      return;
    }
    if (k === "ok") { tryUnlock(); return; }
    if (!/^[0-9]$/.test(k)) return;
    if (code.length >= CODE_LEN) return;
    code += k;
    renderDots();
    setHint("请输入四位数字密码", false);
    // 满 4 位自动确认，少一次点击
    if (code.length === CODE_LEN) setTimeout(() => { if (!unlocked) tryUnlock(); }, 160);
  }

  /* ---------- 被抓（偷偷破解） ----------
     25% 概率被逮到；没逮到则随机猜中或猜错，猜中直接解锁桌面 */
  const HACK_CAUGHT_RATE = 0.25;
  function showCaught() {
    const el = document.getElementById("pc-caught");
    if (!el) return;
    el.hidden = false;
    setTimeout(() => {
      el.hidden = true;
      code = "";
      renderDots();
      setHint("请输入四位数字密码", false);
    }, 2200);
  }
  function tryHack() {
    ensurePasscode();
    if (Math.random() < HACK_CAUGHT_RATE) { showCaught(); return; }
    if (Math.random() < 0.5) {
      setHint("瞎猜居然猜对了…", false);
      setTimeout(doUnlock, 400);
    } else {
      shakeDots();
      setHint("破解失败，什么都没试出来", true);
      setTimeout(() => { renderDots(); }, 260);
    }
  }
  /* ---------- 向 Ta 索要密码：不再只弹 Toast，而是真的回主聊天开口 ----------
     1) 收起查手机（锁屏 + 桌面 + 弹窗）
     2) 往主聊天写入一条用户消息，并打开聊天页让人看见
     3) 让 Ta 带着完整人设 + 世界书上下文回复；失败只写一条系统消息，绝不卡死
     4) Ta 一旦报出四位数字，本机密码就改成那四位（见 syncPasscodeFromTa） */
  const ASK_TEXT = "（系统提示：我偷看了你的手机，但是被锁住了。你能告诉我密码吗？）";
  const ASK_FALLBACK = [
    "密码？你想得美。\n……不过是四位数字，你自己猜去吧。",
    "0000。\n骗你的。",
    "手机你也敢翻。\n先说说，是谁给你的胆子。"
  ];
  function askPasscode() {
    const c = activeContact();
    if (!c || !window.ChatKit || !window.ChatKit.pushToContact) {
      // 没有联系人 / 聊天模块没就绪：退回本地提示，不报错
      setHint("先在主聊天里认识 Ta，才能要密码", true);
      toast("先添加一个聊天对象");
      return;
    }
    close();
    let pushed = null;
    try {
      pushed = window.ChatKit.pushToContact(c.id, { role: "me", kind: "text", text: ASK_TEXT });
    } catch (e) { pushed = null; }
    if (!pushed) { toast("主聊天还没准备好"); return; }
    try { A().openApp("chat"); } catch (e) { /* 打不开聊天页也不影响消息已写入 */ }
    try { A().openChat && A().openChat(c.id); } catch (e) { /* 没有这个入口就算了 */ }
    askReply(c);
  }
  // 让 Ta 回复这条索要密码的消息：复用主聊天的 generateReply（人设卡 + 世界书 + 会话历史全带上）
  async function askReply(c) {
    const hint = "（系统提示：用户刚偷看了你的手机，被锁屏拦住了，正在问你密码。"
      + "请完全按你的性格回应：可以傲娇拒绝、可以报一个假密码逗 Ta、也可以趁机调情或反问。"
      + "如果你决定告诉 Ta，请明确说出四位数字，例如“密码是 1234”，那四位就是手机真正的解锁密码。"
      + "直接说话，不要解释这是任务，不要输出密码以外的说明。）";
    let text = "";
    try {
      if (window.AI && window.AI.generateReply && !(window.AI.apiBlockReason && window.AI.apiBlockReason(A().state))) {
        const res = await window.AI.generateReply(hint, { contact: c, messages: c.messages });
        // 只清洗文本（去掉双语分隔符），查手机流程本身不动
        const clean = (window.AI && window.AI.sanitizeReply) ? window.AI.sanitizeReply((res && res.text) || "") : { text: String((res && res.text) || "").trim(), trans: "" };
        text = String(clean.text || "").trim();
        if (!text && clean.trans) text = String(clean.trans).trim();
      }
    } catch (e) { text = ""; }
    if (!text) text = ASK_FALLBACK[Math.floor(Math.random() * ASK_FALLBACK.length)];
    try {
      window.ChatKit.pushToContact(c.id, { role: "ta", kind: "text", text });
    } catch (e) { /* 写不进去不影响主流程 */ }
    // Ta 报了密码 → 本机密码立刻改成那四位
    syncPasscodeFromTa(text);
  }

  /* ---------- 密码以 Ta 的原话为准 ----------
     索要密码后、以及平时聊天里 Ta 说出密码时，都拿这句话同步一次。 */
  function syncPasscodeFromTa(text) {
    const got = extractPasscode(text);
    if (!got) return "";
    const changed = got !== passcode;
    setPasscode(got);
    if (changed) toast("Ta 好像说了密码…（" + got + "）");
    return got;
  }
  /* ---------- 锁屏上现要现扫：Ta 刚在聊天里改了密码，不用重开模块 ----------
     输入前扫一遍会话，避免“聊天里刚报了码，这边还是旧码” */
  function resyncBeforeTry() {
    const got = syncFromMessages();
    if (got) return got;
    return ensurePasscode();
  }
  // 扫会话里 Ta 最后说出的密码：主聊天里聊到的密码，回到锁屏也能直接用
  // 只看最近 40 条，避免把很久以前随口说的数字当成本机密码
  // 原文没抓到（例如双语气泡原文是英文、中文在译文里）时再扫一遍译文
  function scanMessagesForPasscode(msgs) {
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (!m || m.role !== "ta") continue;
      const got = extractPasscode(m.text) || (m.trans ? extractPasscode(m.trans) : "");
      if (got) return got;
    }
    return "";
  }
  function syncFromMessages() {
    const c = activeContact();
    const all = (c && Array.isArray(c.messages)) ? c.messages : [];
    const got = scanMessagesForPasscode(all.slice(-40));
    if (got) { setPasscode(got); return got; }
    return "";
  }

  /* ---------- 内容渲染：把纯文本解析成原生 APP 风卡片 ----------
     AI 按 APP_SHAPE 约定输出，这里按行首特征识别结构；认不出的行退回普通段落，
     整体认不出时 fillContent 直接回退纯文本，保证任何输出都不白屏。 */
  const TIME_HEAD_RE = /^\s*(?:\d{1,2}:\d{2}|\d{1,2}月\d{1,2}日|周[一二三四五六日天]|昨天|前天|今天|明天|上周|上个月|最近)/;
  const PRICE_RE = /¥\s*\d/;
  const STATUS_WORDS = "已送达|配送中|已取消|已完成|已签收|运输中|待发货|待取货|退款成功";
  const STATUS_RE = new RegExp("(?:" + STATUS_WORDS + ")");
  const STATUS_TONE = { "已取消": "off", "退款成功": "off", "配送中": "on", "运输中": "on", "待发货": "on", "待取货": "on" };
  function statusTone(s) { return STATUS_TONE[s] || ""; }
  function statusSpan(line) {
    const m = line.match(STATUS_RE);
    if (!m) return esc(line);
    const i = m.index;
    return esc(line.slice(0, i)) +
      '<span class="pcx-status ' + statusTone(m[0]) + '">' + esc(m[0]) + "</span>" +
      esc(line.slice(i + m[0].length));
  }
  // 行内高亮：时间、金额、@消息、状态词
  function inlineHL(line) {
    let out = statusSpan(line);
    out = out.replace(/(\d{1,2}:\d{2})/g, '<span class="pcx-time">$1</span>');
    out = out.replace(/(¥\s*\d+(?:\.\d+)?)/g, '<span class="pcx-price">$1</span>');
    out = out.replace(/(@[\u4e00-\u9fa5A-Za-z0-9_-]{1,12})/g, '<span class="pcx-at">$1</span>');
    return out;
  }
  function splitKV(line) {
    const m = line.match(/^(.{1,14}?)\s*[·｜|]\s*(.+)$/);
    return m ? { a: m[1].trim(), b: m[2].trim() } : null;
  }
  function renderChat(blocks) {
    const out = [];
    blocks.forEach((lines, i) => {
      if (!lines.length) return;
      let head = lines[0];
      let rest = lines.slice(1);
      if (!rest.length) { rest = [head]; head = ""; }
      out.push('<div class="pcx-conv' + (i ? " is-gap" : "") + '">');
      if (head) out.push('<div class="pcx-conv-head">' + inlineHL(head) + "</div>");
      rest.forEach(l => {
        if (/^\[撤回\]/.test(l)) { out.push('<div class="pcx-recall">' + esc(l.replace(/^\[撤回\]\s*/, "")) + "</div>"); return; }
        const mine = /^(?:Ta|我|本人)[：:]/.test(l);
        const body = mine ? l.replace(/^(?:Ta|我|本人)[：:]\s*/, "") : l;
        out.push('<div class="pcx-row' + (mine ? " is-me" : "") + '"><div class="pcx-bubble' + (mine ? " is-me" : "") + '">'
          + inlineHL(body) + "</div></div>");
      });
      out.push("</div>");
    });
    return out.join("");
  }
  function renderOrders(lines) {
    const out = [];
    let open = false;
    lines.forEach(l => {
      const isHead = STATUS_RE.test(l) || (PRICE_RE.test(l) && TIME_HEAD_RE.test(l));
      if (isHead && open) out.push("</div>");
      if (isHead || !open) { out.push('<div class="pcx-card">'); open = true; }
      if (/^备注[：:]/.test(l)) out.push('<div class="pcx-note">' + inlineHL(l) + "</div>");
      else if (isHead) out.push('<div class="pcx-card-head">' + inlineHL(l) + "</div>");
      else out.push('<div class="pcx-line">' + inlineHL(l) + "</div>");
    });
    if (open) out.push("</div>");
    return out.join("");
  }
  function renderKV(lines) {
    return lines.map(l => {
      const kv = splitKV(l);
      if (kv) return '<div class="pcx-row-kv"><span class="pcx-k">' + inlineHL(kv.a) + '</span><span class="pcx-v">' + inlineHL(kv.b) + "</span></div>";
      return '<div class="pcx-line">' + inlineHL(l) + "</div>";
    }).join("");
  }
  function renderPlain(lines) {
    return lines.map(l => '<div class="pcx-plain">' + inlineHL(l) + "</div>").join("");
  }
  function renderAppHTML(appName, raw) {
    const lines = String(raw == null ? "" : raw).replace(/\r\n?/g, "\n").split("\n")
      .map(l => l.replace(/^\s*(?:[-*•]\s+|\d{1,2}[.)、]\s*)/, "").trim())
      .filter(l => l && !/^[=\uFF1D]{2,}/.test(l));
    if (!lines.length) return "";
    if (appName === "微信" || appName === "绿泡泡") {
      const blocks = [[]];
      lines.forEach(l => {
        const cur = blocks[blocks.length - 1];
        const prev = cur[cur.length - 1];
        // 新会话段：上一段已有消息且本行像备注名（短、无冒号、非时间开头）
        if (prev && cur.length > 1 && !TIME_HEAD_RE.test(l) && !/[：:]/.test(l) && l.length <= 16) blocks.push([]);
        blocks[blocks.length - 1].push(l);
      });
      return renderChat(blocks);
    }
    if (appName === "外卖" || appName === "购物") return renderOrders(lines);
    if (appName === "相册" || appName === "相机" || appName === "时钟" || appName === "日历" || appName === "浏览器") return renderKV(lines);
    if (appName === "音乐") {
      return '<div class="pcx-card">' + lines.map((l, i) =>
        (i === 0 ? '<div class="pcx-card-head">' + inlineHL(l) + "</div>" : '<div class="pcx-line">' + inlineHL(l) + "</div>")).join("") + "</div>";
    }
    if (appName === "备忘录") {
      const blocks = [[]];
      lines.forEach(l => {
        const cur = blocks[blocks.length - 1];
        if (cur.length && !cur[0].startsWith("#") && l.startsWith("#")) blocks.push([]);
        blocks[blocks.length - 1].push(l);
      });
      return blocks.map(blk => '<div class="pcx-card">' + blk.map((l, i) =>
        (i === 0 ? '<div class="pcx-card-head">' + inlineHL(l.replace(/^#\s*/, "")) + "</div>" : '<div class="pcx-line">' + inlineHL(l) + "</div>")).join("") + "</div>").join("");
    }
    return renderPlain(lines);
  }

  /* ---------- 弹窗 ---------- */
  function openModal(appName) {
    const m = modalEl();
    if (!m) return;
    curApp = appName;
    if (titleEl()) titleEl().textContent = appName;
    if (tagEl()) tagEl().textContent = "来自 " + whoName() + " 的手机";
    const body = bodyEl();
    if (body) {
      body.className = "pam-body is-loading";
      body.textContent = "正在加载...";
    }
    m.style.display = "flex";
    m.setAttribute("aria-hidden", "false");
  }
  function closeModal() {
    reqSeq++;   // 让在途请求的结果作废
    const m = modalEl();
    if (!m) return;
    m.style.display = "none";
    m.setAttribute("aria-hidden", "true");
  }
  function fillContent(text, isError) {
    const body = bodyEl();
    if (!body) return;
    body.className = "pam-body" + (isError ? " is-error" : "");
    const html = renderAppHTML(curApp, String(text == null ? "" : text));
    if (html) { body.innerHTML = html; return; }
    body.textContent = text;
  }

  /* ---------- AI：复用主聊天的 buildMessages（人设卡 + 世界书 + 长期记忆 + 会话历史） ----------
     每种 APP 的生成方向；只作为任务附加说明，人设与世界观由主聊天的组装逻辑提供 */
  const APP_SHAPE = {
    "微信": "（2~4 段微信聊天，段与段之间空一行。每段第一行是对方在微信里的备注名，可带时间，例如“阿哲”或“妈妈（昨天 20:40）”；之后每行一条消息，“Ta：”开头是你自己发的，其余行是对方发的。也可以写一条“[撤回] 你撤回了一条消息”）",
    "相册": "（3 行照片描述，每行一张，格式：时间 · 一句话描述，例如“昨天 18:20 · 江边日落，天是橘色的”）",
    "备忘录": "（1~2 条备忘录，每条第一行是标题，后面是正文短句）",
    "浏览器": "（3~5 条搜索记录，每行一条搜索词，可带相对时间，例如“昨天 · 她随口说想看的那部电影叫什么”）",
    "外卖": "（2 条订单。每条第一行：店名 · 时间 · 状态（已送达/配送中/已取消）；第二行起每行一个商品，格式：商品名 x数量 ¥价格；最后一行：备注：真实简短的备注）",
    "日历": "（3 条日程，每行一条，格式：周几 时间 事项）",
    "音乐": "（一行歌名 - 歌手，一行“最近 30 天播放 N 次”，可再加一行一句听歌心情）",
    "购物": "（2 条订单。每条第一行：商品名 x数量 ¥价格；第二行：状态（已签收/运输中/待发货）和一句真实细节）",
    "相机": "（3 行照片描述，每行一张，格式：时间 · 一句话描述，例如“上周六 · 你睡着时随手拍的，只拍到一点头发”）",
    "时钟": "（2~3 个闹钟，每行一个，格式：时间 · 标签 · 周几，例如“06:40 · 接她 · 周六”）"
  };
  function buildTask(appName) {
    const shape = APP_SHAPE[appName] || "（请生成这个APP里最有代表性的几条内容）";
    return "【任务】：你现在的手机被用户偷看了，Ta点开了你的【" + appName + "】。"
      + "请结合你的核心人设、世界观背景，生成你手机里这个APP的真实内容。"
      + "要求：字里行间必须透出你的性格，以及你对用户的态度。\n"
      + "【真实感硬性要求】\n"
      + "1. 全部用简体中文输出。只有人设卡里明确给出的外文原名（外文人名、外文专有名词、口癖原词）才保留原文，其余一律中文。\n"
      + "2. 这就是普通人手机里的APP：店名、商品名、金额、时间都要像真实订单和聊天记录，金额用 ¥ 和常见价位。\n"
      + "3. 严禁写成小说、剧本或旁白：不要“Order 1:”“Items:”“Delivery Note:”这类标签腔，不要解释性长句，不要括号动作。\n"
      + "4. 严格按下面的格式输出，不要标题、不要Markdown、不要任何解释。\n"
      + shape;
  }
  // 返回 { messages, task }：优先走主聊天同一套组装；拿不到就退回自带人设 + 世界书的最小上下文
  function buildAppMessages(appName) {
    const task = buildTask(appName);
    const s = A().state;
    const c = activeContact();
    try {
      if (window.AI && typeof window.AI.buildMessages === "function") {
        const msgs = window.AI.buildMessages(s, task, c, (c && Array.isArray(c.messages)) ? c.messages : null);
        if (Array.isArray(msgs) && msgs.length) return { messages: msgs, task };
      }
    } catch (e) { /* 组装失败退回最小上下文 */ }
    const alt = [{ role: "system", content: "你是「" + whoName() + "」，正在扮演一个真实的人。" + task },
                 { role: "user", content: "打开" + appName }];
    return { messages: alt, task };
  }

  /* ---------- 本地假数据兜底：接口未就绪 / 请求失败 / 返回空时随机取一条 ---------- */
  const FALLBACK = {
    "微信": [
      "你\n在吗\n[撤回] 你撤回了一条消息\n\n阿哲\n她最近心情不好，我该怎么办\nTa：明天早点下班，去买她爱喝的那家豆浆\n阿哲：可以啊你\nTa：别告诉她是我说的",
      "妈妈（昨天 20:40）\n这周回来吃饭吗\nTa：周六回，给您带点水果\n妈妈：别破费\nTa：知道了\n\n项目小群\n组长：方案今晚能出吗\nTa：可以，十点前发你\n[撤回] 你撤回了一条消息"
    ],
    "绿泡泡": [
      "阿哲\n她最近心情不好，我该怎么办\nTa：明天早点下班，去买她爱喝的那家豆浆",
      "你\n在忙，二十分钟后打给你\n冰箱第二层有给你留的汤"
    ],
    "相册": [
      "昨天 18:20 · 江边日落，天是橘色的\n上周六 · 你偷偷拍的我的背影，有点糊\n前天 · 一张外卖单据，日期是上周六",
      "深夜 23:41 · 办公桌，旁边是半杯凉掉的咖啡\n上周 · 你落在我这儿的发圈\n昨晚 · 模糊的月亮，拍了七八张里最清楚的一张"
    ],
    "相机": [
      "傍晚 18:30 · 天台风景，天边是橘色的\n上周六 · 你偷偷拍的我的背影，有点糊\n深夜 23:10 · 街道，路灯下没什么人",
      "上周 · 你睡着时随手拍的，只拍到一点头发\n前天 · 菜单，圈了两个菜\n昨天 · 车票，日期是下个月"
    ],
    "备忘录": [
      "# 记住\n不要在她难过的时候讲道理，先抱一下。\n\n# 周六\n修水龙头 / 买猫粮 / 记得早点回家",
      "# 她说过的事\n喜欢桂花味的东西。不吃香菜。\n\n# 最近\n总走神，得把活提前做完。"
    ],
    "浏览器": [
      "昨天 · 如何给女生制造惊喜\n前天 · 失眠怎么办 快速入睡\n上周 · 她不喜欢吃香菜 还有什么忌口",
      "今天 · 胃胀气怎么调理\n昨天 · 异地恋怎么维持感情\n上周 · 生日礼物 女生 200 左右"
    ],
    "外卖": [
      "老王家炸鸡 · 昨天 21:12 · 已送达\n双人套餐 x1 ¥78\n甜辣酱 x2 ¥0\n备注：多放两份甜辣酱\n\n一碗牛肉面 · 前天 12:30 · 已送达\n牛肉面（少辣）x1 ¥22",
      "张记早点 · 周一 07:05 · 已送达\n豆浆 x2 ¥6\n油条 x2 ¥6\n备注：一份不要糖\n\n甜心烘焙 · 上周五 16:40 · 已送达\n草莓蛋糕 6 寸 x1 ¥128\n备注：送到她楼下，到了打电话"
    ],
    "购物": [
      "护手霜（桂花味）x1 ¥69\n已签收 · 藏在了柜子第二层\n\n猫粮 2kg x1 ¥158\n运输中 · 预计后天到",
      "保温杯 x1 ¥89\n已签收 · 挑了她说过好看的雾蓝色\n\n电影票 x2 ¥76\n待取货 · 周六 19:40 的场"
    ],
    "音乐": [
      "慢慢喜欢你 - 莫文蔚\n最近 30 天播放 47 次\n她应该会喜欢那句“慢慢”",
      "晴天 - 周杰伦\n最近 30 天播放 31 次\n昨晚睡前又放了一遍"
    ],
    "日历": [
      "周六 10:00 陪她去看那家猫咖\n周日 19:30 电影（别忘取票）\n周三 20:00 交方案初稿",
      "今天 18:30 顺路买豆浆\n后天 妈妈生日 · 记得订花\n下周一 08:00 体检（空腹）"
    ],
    "时钟": [
      "06:40 · 接她 · 周二到周五\n07:10 · 再睡十分钟 · 每天\n22:30 · 发晚安 · 每天",
      "08:15 · 打卡前买咖啡 · 工作日\n12:30 · 记得吃饭 · 工作日\n23:20 · 别熬了 · 周日到周四"
    ]
  };
  const FALLBACK_DEFAULT = [
    "没有新内容。\nTa 刚刚才把这个 APP 的图标挪到第二屏。",
    "内容好像被 Ta 清掉了，只剩一条草稿：记得早点回来。"
  ];
  function pickFallback(appName) {
    let list = FALLBACK[appName];
    if (!list || !list.length) list = FALLBACK["微信"];
    if (!list || !list.length) list = FALLBACK_DEFAULT;
    return list[Math.floor(Math.random() * list.length)];
  }

  async function loadAppContent(appName) {
    const seq = ++reqSeq;
    openModal(appName);
    // 兜底红线：接口未就绪不报错，直接展示本地假数据
    let blocked = "AI 通道未就绪";
    try {
      blocked = (window.AI && window.AI.apiBlockReason) ? window.AI.apiBlockReason(A().state) : blocked;
    } catch (e) { /* 取状态失败也走兜底 */ }
    if (blocked) {
      if (seq !== reqSeq) return;
      fillContent(pickFallback(appName), false);
      return;
    }
    try {
      // 关键：不在这里写“你是谁”的精简提问，而是复用主聊天的上下文组装
      const built = buildAppMessages(appName);
      const raw = await window.AI.generateNoteReply(built.task, built.messages);
      if (seq !== reqSeq) return;   // 弹窗已关闭或已切到别的 APP
      const text = String(raw || "").trim();
      // 空返回同样兜底，绝不留白屏
      fillContent(text || pickFallback(appName), false);
    } catch (e) {
      if (seq !== reqSeq) return;
      fillContent(pickFallback(appName), false);
    }
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    const keypad = document.getElementById("pc-keypad");
    if (keypad) {
      keypad.addEventListener("click", e => {
        const btn = e.target.closest ? e.target.closest(".pc-key") : null;
        if (!btn || !keypad.contains(btn)) return;
        pressKey(String(btn.dataset.key || ""));
      });
    }
    const actions = document.querySelector("#page-phone-check .pc-actions");
    if (actions) {
      actions.addEventListener("click", e => {
        const btn = e.target.closest ? e.target.closest("[data-action]") : null;
        if (!btn || !actions.contains(btn)) return;
        if (btn.dataset.action === "ask") askPasscode();
        else if (btn.dataset.action === "hack") tryHack();
      });
    }
    const fold = document.getElementById("pc-fold-head");
    if (fold) fold.addEventListener("click", toggleFold);

    const exit = document.getElementById("pcd-exit");
    if (exit) exit.addEventListener("click", close);

    // 锁屏左上角返回键：直接退出整个查手机模块
    const back = document.getElementById("pc-back");
    if (back) back.addEventListener("click", close);

    // 底部 Home 键：弹窗开着就收起，否则什么都不做（已在桌面）
    const home = document.getElementById("pcd-home");
    if (home) home.addEventListener("click", closeModal);

    const grid = document.getElementById("pcd-grid");
    if (grid) {
      grid.addEventListener("click", e => {
        const btn = e.target.closest ? e.target.closest(".pcd-app") : null;
        if (!btn || !grid.contains(btn)) return;
        loadAppContent(String(btn.dataset.app || "相册"));
      });
    }
    const m = modalEl();
    if (m) {
      // 点遮罩空白处也能关
      m.addEventListener("click", e => { if (e.target === m) closeModal(); });
    }
    const closeBtn = document.getElementById("phone-app-close");
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    const closeX = document.getElementById("phone-app-close-x");
    if (closeX) closeX.addEventListener("click", closeModal);
  }

  /* ---------- 模块入口 / 出口 ---------- */
  function open() {
    unlocked = false;
    code = "";
    // 先按当前联系人取已保存的密码，再扫一遍会话里 Ta 报过的密码，都没有才随机生成
    ensurePasscode();
    syncFromMessages();
    ensurePasscode();
    reqSeq++;
    const caught = document.getElementById("pc-caught");
    if (caught) caught.hidden = true;
    renderDots();
    setHint("请输入四位数字密码", false);
    // 每次重新进入锁屏都把折叠收起，避免一眼看到密码
    foldOpen = false;
    const f = foldEl();
    if (f) f.classList.remove("is-open");
    const fb = document.querySelector("#pc-pass-fold .pc-fold-head");
    if (fb) fb.setAttribute("aria-expanded", "false");
    showLock();
    renderOwner();
    startClock();
  }
  function close() {
    closeModal();
    const l = lockEl(), d = deskEl();
    if (l) { l.style.display = "none"; l.setAttribute("aria-hidden", "true"); }
    if (d) { d.style.display = "none"; d.setAttribute("aria-hidden", "true"); }
    stopClock();
    unlocked = false;
    code = "";
  }

  function init() {
    bind();
    renderDots();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.PhoneCheck = {
    open, close,
    // 调试与自动化用：直接解锁到桌面（真实用户仍走密码）
    forceUnlock() { ensurePasscode(); unlocked = true; showDesktop(); startClock(); return true; },
    passcode() { return passcode || ensurePasscode(); },
    // 其他模块（主聊天）发现 Ta 说出密码时调用：本机密码立刻改成那四位
    setPasscode(v) { return setPasscode(v); },
    // 按指定联系人同步：Ta 在谁的主聊天里报了码，就改谁的手机
    syncPasscodeFor(contactId) {
      const s = (A() && A().state) || {};
      const arr = Array.isArray(s.contacts) ? s.contacts : [];
      const c = arr.filter(x => x && String(x.id) === String(contactId))[0];
      const all = (c && Array.isArray(c.messages)) ? c.messages : [];
      const got = scanMessagesForPasscode(all.slice(-40));
      if (!got) return "";
      const key = (c && c.id != null) ? String(c.id) : ownerKey();
      const changed = readSavedPasscode(key) !== got;
      try {
        const st = passStore();
        if (st) { st[key] = got; if (A() && A().save) A().save(); }
      } catch (e) { /* 存不下就只在本次运行内生效 */ }
      // 正在看这个人的锁屏时才覆盖当前输入值
      if (key === ownerKey()) { passOwner = key; passcode = got; }
      if (changed) toast("Ta 好像说了密码…（" + got + "）");
      return got;
    },
    extractPasscode(text) { return extractPasscode(text); },
    // 调试与自动化用：按 APP 类型把文本渲染成卡片 HTML（与弹窗内部同一套解析）
    renderForTest(appName, text) { return renderAppHTML(String(appName || ""), text); }
  };
})();
