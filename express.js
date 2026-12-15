/* ===== express.js —— 咪嗷物流（虚拟物流互动，完全不接真实快递接口）
   · 数据：localStorage 键 miaoExpress_v1（包裹）+ miaoExpress_cfg_v1（驿站尾号配置），刷新不丢
   · AI 调用：全部走设置里的 API 接口（window.AI.chatApi / generateNoteReply），
     每一次调用都包在 try-catch 里；接口没设置、网络失败或 JSON 乱了就本地随机兜底，绝不白屏
   · 玩法：首次进入先填 4 位驿站尾号 → Ta 的件要先问 Ta 要尾号，输对尾号才能帮 Ta 代取
           我寄的件要把自己的尾号告诉 Ta，Ta 报尾号才能代取 → 已签收详情“拆开看看”→ AI 消息进主聊天
           顶部“我也寄个件”→ 生成物流卡片丢进聊天 → AI 扮演 Ta 回一句
*/
(function () {
  "use strict";

  const LS_KEY = "miaoExpress_v1";
  const CFG_KEY = "miaoExpress_cfg_v1"; // 驿站尾号配置（我的尾号 / 是否告诉过 Ta）
  const MAX_PACKAGES = 40;      // 包裹上限，超出删最旧
  const MAX_PUSH = 3;           // 一次最多生成几个待取包裹
  const NOTIFY_KEY = "miaoExpress_notify_v1";

  function A() { return window.App; }
  function esc(s) { return A().esc(s); }
  function toast(msg) { if (A() && A().toast) A().toast(msg); }
  function personaName() {
    const s = A().state || {};
    return (s.persona && s.persona.name) || "TA";
  }

  /* ---------- 定时器登记：退出页面统一清理 ---------- */
  const timers = new Set();
  function later(fn, ms) {
    const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
    return id;
  }
  function clearTimers() { timers.forEach(id => clearTimeout(id)); timers.clear(); }

  /* ---------- 本地兜底素材（AI 不可用时用，保证永远有包裹可玩） ---------- */
  const FALLBACK_GOODS = [
    "神秘小礼物", "保温杯（星空蓝）", "毛绒猫咪抱枕", "挂耳咖啡礼盒", "蒸汽眼罩×10 片",
    "复古胶片相机", "香薰蜡烛（雪松）", "手账本套装", "冰丝凉席三件套", "芝士味薯片×3",
    "无线蓝牙耳机 耳机", "多肉盆栽组合", "猫咪冻干零食", "夏日防晒冰袖", "手作曲奇礼盒"
  ];
  const FALLBACK_CP = ["顺丰速运", "中通快递", "圆通速递", "韵达快递", "京东物流", "邮政 EMS", "极兔速递"];

  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function randCode() {
    // 取件码形如 8-2-4021：货架-层-尾号，纯随机数字
    return (1 + Math.floor(Math.random() * 9)) + "-" + (1 + Math.floor(Math.random() * 9)) +
      "-" + randTail();
  }
  // 四位数尾号（1000-9999），取件必须报这个号
  function randTail() { return String(1000 + Math.floor(Math.random() * 9000)); }
  // 从取件码里取末段尾号；没有末段就现补一个
  function tailOf(code) {
    const s = String(code || "");
    const m = s.match(/(\d{4})\s*$/);
    return m ? m[1] : randTail();
  }
  function randWaybill() {
    let s = "MY";
    for (let i = 0; i < 11; i++) s += Math.floor(Math.random() * 10);
    return s;
  }
  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  function fmtTime(ts) {
    const d = new Date(ts || Date.now());
    return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  /* ---------- 数据层 ---------- */
  let packages = [];
  let root = null;
  let sheetEl = null;
  let busy = false;

  // 驿站配置：myTail = 我在驿站的四位手机尾号；taTailShared = 是否已把尾号告诉 Ta
  let cfg = { myTail: "", taTailShared: false };

  function loadCfg() {
    try {
      const o = JSON.parse(localStorage.getItem(CFG_KEY) || "{}");
      cfg = {
        myTail: /^\d{4}$/.test(String(o.myTail || "")) ? String(o.myTail) : "",
        taTailShared: !!o.taTailShared
      };
    } catch (e) { cfg = { myTail: "", taTailShared: false }; }
    return cfg;
  }
  function saveCfg() {
    try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); return true; } catch (e) { return false; }
  }
  function hasTail() { return /^\d{4}$/.test(String(cfg.myTail || "")); }

  // Ta 目前在驿站占用的尾号（未签收的 Ta 的件）：两个号必须能区分开
  function taTails(exceptId) {
    const set = [];
    packages.forEach(p => {
      if (p.from === "ta" && p.id !== exceptId && /^\d{4}$/.test(String(p.tail || ""))) set.push(p.tail);
    });
    return set;
  }
  // 我的尾号不能和 Ta 的任何一个尾号相同（同一驿站里报号要能认人）
  function clashWithTa(v) {
    const s = String(v || "");
    return /^\d{4}$/.test(s) && taTails().indexOf(s) >= 0;
  }
  // 现编一个不撞号的尾号：既避开我的，也避开 Ta 已占用的
  function freeTail() {
    for (let i = 0; i < 40; i++) {
      const t = randTail();
      if (t !== cfg.myTail && taTails().indexOf(t) < 0) return t;
    }
    return randTail();
  }
  // 取件码末段必须与尾号一致，避免列表上两个号对不上
  function codeWithTail(code, tail) {
    const parts = String(code || randCode()).split("-");
    return (parts.length >= 2 ? parts[0] + "-" + parts[1] : "1-1") + "-" + tail;
  }
  // 取件码去掉末段尾号：没拿到号之前只能告诉用户货在哪个货架
  function shelfOf(code) {
    const parts = String(code || "").split("-");
    return parts.length >= 2 ? parts[0] + "-" + parts[1] : "—";
  }

  function normalize(p) {
    const src = p || {};
    const st = src.status === "signed" ? "signed" : "waiting";
    return {
      id: String(src.id || A().uid()),
      goods: String(src.goods || "神秘小礼物").slice(0, 40),
      company: String(src.company || "顺丰速运").slice(0, 20),
      code: String(src.code || randCode()).slice(0, 16),
      waybill: String(src.waybill || randWaybill()).slice(0, 24),
      status: st,
      from: src.from === "me" ? "me" : "ta",
      source: src.source === "ai" ? "ai" : "local",
      note: typeof src.note === "string" ? src.note.slice(0, 200) : "",
      createdAt: Number(src.createdAt) || Date.now(),
      signedAt: Number(src.signedAt) || (st === "signed" ? Date.now() : 0),
      // pickedBy：谁去取的件（"" 未取 / "me" 我取的 / "ta" Ta 代取），pickupNote：Ta 代取时说的话
      pickedBy: src.pickedBy === "me" || src.pickedBy === "ta" ? src.pickedBy : "",
      pickupNote: typeof src.pickupNote === "string" ? src.pickupNote.slice(0, 300) : "",
      // 尾号门槛：Ta 的件要等 Ta 把尾号发过来（codeSent）；我寄的件要我把尾号告诉 Ta（tailShared）
      // 取件码末段就是尾号：没拿到号之前不能拿 code 当尾号，否则等于把号直接告诉用户
      tail: /^\d{4}$/.test(String(src.tail || "")) ? String(src.tail) : "",
      codeSent: !!src.codeSent,
      tailShared: !!src.tailShared,
      opened: !!src.opened,
      reaction: typeof src.reaction === "string" ? src.reaction.slice(0, 300) : ""
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      packages = (Array.isArray(arr) ? arr : []).map(normalize);
    } catch (e) { packages = []; }
    return packages;
  }
  function save() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(packages.slice(-MAX_PACKAGES)));
      return true;
    } catch (e) {
      toast("本地空间不足，先删几个包裹吧");
      return false;
    }
  }
  function sortDesc() { packages.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); }
  function waiting() { return packages.filter(p => p.status === "waiting"); }
  function signed() { return packages.filter(p => p.status === "signed"); }

  /* ---------- AI 层：全部 try-catch，失败就本地兜底 ---------- */
  function aiAvailable() {
    return !!(window.AI && window.AI.apiReady && window.AI.apiReady(A().state));
  }
  // 没在设置里填 API 接口时，页面顶部给一个提醒（仍可玩，但走本地兜底）
  function aiConfigured() {
    try {
      // 真实配置在 App.state.api（endpoint + model），与 ai.js 的 apiReady 保持同一口径
      const a = (A().state && A().state.api) || {};
      if (!String(a.endpoint || "").trim() || !String(a.model || "").trim()) return false;
      return aiAvailable();
    } catch (e) { return false; }
  }
  // 从模型回复里抠出第一个 JSON 对象（模型常会带 ```json 或多余解释）
  function extractJSON(text) {
    const s = String(text || "");
    const start = s.indexOf("{");
    if (start < 0) return null;
    for (let i = s.length - 1; i > start; i--) {
      if (s[i] !== "}") continue;
      const chunk = s.slice(start, i + 1);
      try {
        const obj = JSON.parse(chunk);
        if (obj && typeof obj === "object") return obj;
      } catch (e) { /* 继续往前找闭合括号 */ }
    }
    return null;
  }

  function aiPickupPrompt() {
    return "你现在是【" + personaName() + "】。请根据你的性格和人设，随便买 1 件网购商品。" +
      "返回 JSON 格式，包含：商品名字、快递公司（比如顺丰、中通）、取件码（纯随机数字）。" +
      "不要解释，只返回 JSON。";
  }

  // 生成一个新包裹：AI 成功用 AI 的，任何异常都退回本地随机商品
  async function generatePackage() {
    let pkg = null;
    try {
      if (aiAvailable()) {
        const text = await window.AI.generateNoteReply(aiPickupPrompt(), [
          { role: "system", content: aiPickupPrompt() },
          { role: "user", content: "就按人设买一件，只返回 JSON。" }
        ]);
        const obj = extractJSON(text);
        if (obj) {
          const goods = String(obj["商品名字"] || obj["商品名称"] || obj.goods || obj.name || "").trim().slice(0, 40);
          const company = String(obj["快递公司"] || obj.company || "").trim().slice(0, 20);
          const code = String(obj["取件码"] || obj.code || "").trim().slice(0, 16);
          if (goods) {
            pkg = normalize({
              goods,
              company: company || pick(FALLBACK_CP),
              code: /^[0-9-]{3,16}$/.test(code) ? code : randCode(),
              source: "ai", status: "waiting", from: "ta"
            });
          }
        }
      }
    } catch (e) {
      pkg = null;   // 接口没设置 / 网络失败 / JSON 乱了：一律走本地兜底
    }
    if (!pkg) {
      pkg = normalize({
        goods: pick(FALLBACK_GOODS), company: pick(FALLBACK_CP), code: randCode(),
        source: "local", status: "waiting", from: "ta"
      });
    }
    pkg.waybill = randWaybill();
    pkg.createdAt = Date.now();
    // Ta 的件：生成时就占好尾号，但先藏起来，必须让 Ta 在聊天里发过来才能报号代取
    pkg.tail = freeTail();
    pkg.code = codeWithTail(pkg.code, pkg.tail);
    // 取件码末段就是尾号，没发号之前列表上只先露货架号
    pkg.codeSent = false;
    packages.unshift(pkg);
    sortDesc();
    save();
    return pkg;
  }

  /* ---------- 聊天投递：物流消息丢进主聊天 ---------- */
  function firstContactId() {
    const arr = (A().state && A().state.contacts) || [];
    return arr.length ? arr[0].id : "";
  }
  function pushExpressCard(pkg) {
    if (!window.ChatKit || !window.ChatKit.pushToContact) { toast("聊天模块还没就绪"); return null; }
    const c = window.ChatKit.pushToContact(firstContactId(), {
      role: "me", kind: "express", goods: pkg.goods, company: pkg.company,
      code: pkg.code, waybill: pkg.waybill, note: pkg.note || ""
    });
    syncProbe();
    return c;
  }
  function pushText(role, text) {
    if (!window.ChatKit || !window.ChatKit.pushToContact) return null;
    const c = window.ChatKit.pushToContact(firstContactId(), { role, kind: "text", text });
    syncProbe();
    return c;
  }

  // 首次填尾号后：让 Ta 应一声（接口失败也不影响流程）
  async function requestTailAck(tail) {
    const prompt = "用户刚在驿站登记了自己的取件手机尾号（四位数字，具体号码不用重复）。" +
      "请你结合人设，回一句知道了、以后帮 Ta 取件会报这个尾号的话。直接说话，禁止动作描写。";
    let text = "";
    try {
      if (aiAvailable()) {
        text = (await window.AI.generateNoteReply(prompt, [
          { role: "system", content: prompt },
          { role: "user", content: "我的驿站尾号登记好了，以后我的件你可以帮我取。" }
        ])).slice(0, 300);
      }
    } catch (e) { text = ""; }
    if (!text) text = "尾号我记下啦，以后你的件我去取就报这个号。";
    pushText("ta", text);
    return text;
  }

  // 问 Ta 要尾号：让 Ta 回 JSON（say + tail），尾号合法就用 Ta 给的号
  async function requestTailCode(pkg) {
    const prompt = "用户想帮你取驿站里的快递（【" + pkg.goods + "】，" + pkg.company + "）。" +
      "你需要把取件要报的四位数手机尾号告诉 Ta。返回 JSON：" +
      '{"say":"对用户说的话，提到尾号，直接说话禁止动作描写","tail":"四位数字尾号"}。只返回 JSON。';
    let say = "", tail = "";
    try {
      if (aiAvailable()) {
        const obj = extractJSON(await window.AI.generateNoteReply(prompt, [
          { role: "system", content: prompt },
          { role: "user", content: "你的件到驿站啦，取件要报的尾号是多少？我帮你去取。" }
        ]));
        if (obj) {
          say = String(obj.say || obj["说的话"] || obj.text || "").trim().slice(0, 300);
          const t = String(obj.tail || obj["尾号"] || obj.code || "").match(/\d{4}/);
          tail = t ? t[1] : "";
        }
      }
    } catch (e) { say = ""; tail = ""; }
    // 尾号非法（接口没设置 / 格式乱了）：用本地预先占好的尾号兜底，保证能取件
    if (!/^\d{4}$/.test(tail)) tail = pkg.tail || freeTail();
    // Ta 给的号不能撞上我自己的尾号，否则报号分不清是谁的件
    if (tail === cfg.myTail) tail = freeTail();
    pkg.tail = tail;
    // 取件码末段与尾号保持一致，避免列表上两个号对不上
    pkg.code = codeWithTail(pkg.code, tail);
    pkg.codeSent = true;
    save();
    if (!say) say = "尾号是 " + tail + "，报这个号就能取啦，辛苦你跑一趟～";
    pushText("ta", say);
    return { say, tail };
  }

  // 拆包裹后：让 Ta 发一条带情绪的消息（失败时用本地文案，保证有反馈）
  async function requestReaction(pkg) {
    const prompt = "用户帮你代取了快递并拆开，发现里面是【" + pkg.goods + "】。" +
      "请你结合人设，发一条消息到聊天框，要求带有惊喜、感谢或者害羞的情绪。直接说话，禁止动作描写。";
    let text = "";
    try {
      if (aiAvailable()) {
        text = (await window.AI.generateNoteReply(prompt, [
          { role: "system", content: prompt },
          { role: "user", content: "我已经帮你把快递拆开啦，里面是" + pkg.goods + "。" }
        ])).slice(0, 300);
      }
    } catch (e) { text = ""; }
    if (!text) {
      text = pick([
        "哇！居然是" + pkg.goods + "，你也太懂我了吧～",
        "居然帮我拿快递还拆开了…" + pkg.goods + "我超喜欢的，谢谢啦！",
        "唔…" + pkg.goods + "！你怎么知道我想要这个，害羞了。"
      ]);
    }
    pkg.reaction = text;
    pkg.opened = true;
    save();
    pushText("ta", text);
    return text;
  }

  // 反向寄件后：Ta 的回应（失败时用兜底白话）
  async function requestShipReply(pkg) {
    const prompt = "用户给你寄了一个快递，里面是【" + pkg.goods + "】（" + pkg.company + "，单号 " + pkg.waybill + "）。" +
      "请你结合人设，回一句要帮用户去驿站取件的话，语气自然亲昵，直接说话，禁止动作描写。";
    let text = "";
    try {
      if (aiAvailable()) {
        text = (await window.AI.generateNoteReply(prompt, [
          { role: "system", content: prompt },
          { role: "user", content: "我给你寄了个件，里面是" + pkg.goods + "，你去驿站拿一下呀。" }
        ])).slice(0, 300);
      }
    } catch (e) { text = ""; }
    if (!text) text = "哎呀，让我帮你去拿吗？这就去。";
    pushText("ta", text);
    return text;
  }

  // 我寄的件：Ta 去驿站报尾号代取时说的话（失败时用兜底白话，保证有反馈）
  async function requestPickupNote(pkg) {
    const prompt = "用户给你寄的快递（【" + pkg.goods + "】，" + pkg.company + "）到驿站了，" +
      "用户已把取件尾号（" + (pkg.tail || cfg.myTail || "") + "）告诉你。请你结合人设，" +
      "去驿站报了这个尾号帮用户把件取回来了，发一条消息告诉用户取好了。" +
      "语气自然亲昵，可以带点邀功或关心，直接说话，禁止动作描写。";
    let text = "";
    try {
      if (aiAvailable()) {
        text = (await window.AI.generateNoteReply(prompt, [
          { role: "system", content: prompt },
          { role: "user", content: "你寄的件我报尾号帮你取回来啦。" }
        ])).slice(0, 300);
      }
    } catch (e) { text = ""; }
    if (!text) {
      text = pick([
        "尾号 " + (pkg.tail || cfg.myTail || "") + " 报上了，你的" + pkg.goods + "我帮你取回来啦，快夸我！",
        "你的快递我拿到咯～" + pkg.goods + "已经抱进怀里了。",
        "驿站说有个" + pkg.goods + "，我报尾号帮你取啦，签收好了。"
      ]);
    }
    pkg.pickupNote = text;
    pushText("ta", text);
    return text;
  }

  // 我报对尾号帮 Ta 取回后：让 Ta 应一句（接口失败用兜底文案）
  async function requestPickupAck(pkg) {
    const prompt = "用户刚在驿站报对了你的取件尾号（" + pkg.tail + "），帮你把【" + pkg.goods +
      "】（" + pkg.company + "）取回来了。请你结合人设，发一条消息感谢或夸 Ta，可以带惊喜或害羞。" +
      "直接说话，禁止动作描写。";
    let text = "";
    try {
      if (aiAvailable()) {
        text = (await window.AI.generateNoteReply(prompt, [
          { role: "system", content: prompt },
          { role: "user", content: "我报了尾号 " + pkg.tail + "，把你的件取回来啦。" }
        ])).slice(0, 300);
      }
    } catch (e) { text = ""; }
    if (!text) {
      text = pick([
        "尾号都对上了，你也太用心了吧！件我收到啦，谢谢你跑一趟～",
        "居然真是 " + pkg.tail + "…你连我的尾号都记下了，感动。",
        "驿站小哥都笑我了，取个件还被人这么上心。"
      ]);
    }
    pkg.pickupNote = text;
    save();
    pushText("ta", text);
    return text;
  }

  // 我寄的件：把尾号告诉 Ta（聊天里发一条），Ta 才能报号代取
  async function requestShareTail(pkg) {
    pushText("me", "我驿站的取件尾号是 " + pkg.tail + "，那个【" + pkg.goods + "】麻烦你帮我拿一下呀。");
    const prompt = "用户把自己的驿站取件尾号（" + pkg.tail + "）告诉你了，让你帮 Ta 取【" + pkg.goods + "】。" +
      "请你结合人设，回一句记住了尾号、会报这个号去取件的话。直接说话，禁止动作描写。";
    let text = "";
    try {
      if (aiAvailable()) {
        text = (await window.AI.generateNoteReply(prompt, [
          { role: "system", content: prompt },
          { role: "user", content: "尾号是 " + pkg.tail + "，你报这个号就能取。" }
        ])).slice(0, 300);
      }
    } catch (e) { text = ""; }
    if (!text) text = "尾号 " + pkg.tail + " 我记下了，这就去驿站报号帮你取。";
    pushText("ta", text);
    return text;
  }

  /* ---------- 通知：Ta 的包裹到驿站了（微信风横幅） ---------- */
  function notify(text) {
    const el = document.createElement("div");
    el.className = "ex-notify";
    el.innerHTML =
      '<span class="exn-ico"><svg class="ico"><use href="#i-express"/></svg></span>' +
      '<span class="exn-main"><b>咪嗷物流</b><i>' + esc(text) + "</i></span>" +
      '<span class="exn-time">现在</span>';
    document.body.appendChild(el);
    const close = () => { if (el.isConnected) { el.classList.add("gone"); later(() => el.remove(), 320); } };
    el.onclick = close;
    later(close, 4200);
  }

  /* ---------- 动画：包裹飞入怀里 ---------- */
  function flyToHug(fromEl, onDone) {
    let rect = { left: window.innerWidth / 2 - 60, top: window.innerHeight / 2, width: 120, height: 90 };
    try { if (fromEl && fromEl.getBoundingClientRect) rect = fromEl.getBoundingClientRect(); } catch (e) { }
    const layer = document.createElement("div");
    layer.className = "ex-fly-layer";
    const box = document.createElement("div");
    box.className = "ex-fly-box";
    box.innerHTML = '<svg class="ico"><use href="#i-express"/></svg>';
    // 先按原尺寸定位，下一帧再飞向屏幕中心（屏幕中心靠下，像抱进怀里）
    box.style.left = rect.left + "px";
    box.style.top = rect.top + "px";
    box.style.width = Math.max(72, rect.width) + "px";
    box.style.height = Math.max(56, Math.min(110, rect.height)) + "px";
    layer.appendChild(box);
    document.body.appendChild(layer);
    const heart = document.createElement("div");
    heart.className = "ex-fly-heart";
    heart.innerHTML = '<svg class="ico"><use href="#i-heart"/></svg>';
    layer.appendChild(heart);
    const tx = Math.round(window.innerWidth / 2 - (rect.left + box.offsetWidth / 2));
    const ty = Math.round(window.innerHeight * 0.62 - (rect.top + box.offsetHeight / 2));
    box.style.setProperty("--tx", tx + "px");
    box.style.setProperty("--ty", ty + "px");
    later(() => box.classList.add("fly"), 20);
    later(() => heart.classList.add("pop"), 520);
    later(() => { layer.remove(); if (onDone) onDone(); }, 820);
  }

  /* ---------- 视图：物流主页 ---------- */
  function tabHTML() {
    const w = waiting().length, g = signed().length;
    return '<div class="ex-tabs">' +
      '<button type="button" class="ex-tab on" data-tab="waiting">待取件<i>' + w + "</i></button>" +
      '<button type="button" class="ex-tab" data-tab="signed">已签收<i>' + g + "</i></button>" +
      "</div>";
  }

  function cardHTML(p) {
    const waitingItem = p.status === "waiting";
    const mine = p.from === "me";
    // 尾号就是取件钥匙：Ta 的件要等 Ta 发过来，我寄的件自己看得到
    const showCode = mine || p.codeSent;
    return '<div class="ex-card' + (waitingItem ? "" : " done") + '" data-id="' + esc(p.id) + '">' +
      '<div class="ex-box"><svg class="ico"><use href="#i-express"/></svg></div>' +
      '<div class="ex-main">' +
      '<div class="ex-goods">' + esc(p.goods) + "</div>" +
      '<div class="ex-meta">' + esc(p.company) + " · " + esc(p.waybill) + "</div>" +
      '<div class="ex-code">取件码 <b' + (showCode ? "" : ' class="locked"') + '>' +
      esc(showCode ? p.code : shelfOf(p.code) + "-****") + "</b>" +
      (mine ? '<span class="ex-tag me">我寄的</span>' : "") +
      (p.opened ? '<span class="ex-tag open">已拆</span>' : "") + "</div>" +
      '<div class="ex-time">' + esc(fmtTime(waitingItem ? p.createdAt : p.signedAt || p.createdAt)) +
      (p.status === "signed" && mine && p.pickedBy === "ta" ? " · " + esc(personaName()) + "报尾号帮你取到了" : "") +
      "</div>" +
      "</div>" +
      '<div class="ex-act">' + actHTML(p) + "</div></div>";
  }

  // 待取件区按“尾号门槛”分成三种可点状态
  function actHTML(p) {
    if (p.status !== "waiting") return '<button type="button" class="ex-btn ghost" data-act="detail">查看详情</button>';
    if (p.from === "me") {
      // 我寄的件：得先把我的尾号告诉 Ta，Ta 报了号才能取
      if (!p.tailShared) return '<button type="button" class="ex-btn" data-act="share">告诉Ta尾号</button>';
      return '<span class="ex-wait-pill">等' + esc(personaName()) + "报尾号来取…</span>";
    }
    // Ta 的件：没拿到尾号只能先问 Ta 要
    if (!p.codeSent) return '<button type="button" class="ex-btn" data-act="ask">问Ta要尾号</button>';
    return '<button type="button" class="ex-btn" data-act="pickup">报尾号代取</button>';
  }

  function listHTML(tab) {
    const arr = tab === "signed" ? signed() : waiting();
    if (!arr.length) {
      return '<div class="ex-empty"><svg class="ico"><use href="#i-express"/></svg><div>' +
        (tab === "signed" ? "还没有签收的包裹" : "驿站暂时空空的") +
        "<i>点右上角刷新，让 " + esc(personaName()) + " 下一单</i></div></div>";
    }
    return arr.map(cardHTML).join("");
  }

  let curTab = "waiting";

  function draw() {
    if (!root || !root.isConnected) return;
    const list = root.querySelector("#ex-list");
    if (list) list.innerHTML = listHTML(curTab);
    const tabs = root.querySelectorAll(".ex-tab");
    tabs.forEach(t => t.classList.toggle("on", t.dataset.tab === curTab));
    const counts = { waiting: waiting().length, signed: signed().length };
    tabs.forEach(t => { const i = t.querySelector("i"); if (i) i.textContent = counts[t.dataset.tab] || 0; });
    bindCards();
    try {
      window.__expressState = {
        count: packages.length, waiting: counts.waiting, signed: counts.signed,
        tab: curTab, busy: busy, storage: "localStorage", last: packages.length ? packages[0].id : ""
      };
    } catch (e) { }
    syncProbe();
  }

  /* ---------- 只读状态探针：把包裹 / 拆包 / 寄件状态写成 data-*，方便调试与自动检查 ---------- */
  function syncProbe() {
    try {
      let p = document.getElementById("ex-probe");
      if (!p) {
        p = document.createElement("div");
        p.id = "ex-probe";
        p.className = "ex-probe hidden";
        document.body.appendChild(p);
      }
      const c = ((A().state && A().state.contacts) || [])[0];
      const msgs = (c && Array.isArray(c.messages)) ? c.messages : [];
      p.dataset.count = String(packages.length);
      p.dataset.waiting = String(waiting().length);
      p.dataset.signed = String(signed().length);
      p.dataset.opened = String(packages.filter(x => x.opened && x.reaction).length);
      p.dataset.mine = String(packages.filter(x => x.from === "me").length);
      p.dataset.taPicked = String(packages.filter(x => x.from === "me" && x.pickedBy === "ta").length);
      p.dataset.myTail = String(cfg.myTail || "");
      p.dataset.needTail = hasTail() ? "0" : "1";
      // Ta 当前占用的尾号（已发给我的那些）：供自动检查比对“两个号不得相同”
      p.dataset.taTails = taTails().join(",");
      p.dataset.tailClash = clashWithTa(cfg.myTail) ? "1" : "0";
      p.dataset.awaitCode = String(packages.filter(x => x.status === "waiting" && x.from === "ta" && !x.codeSent).length);
      p.dataset.awaitShare = String(packages.filter(x => x.status === "waiting" && x.from === "me" && !x.tailShared).length);
      p.dataset.expressMsgs = String(msgs.filter(m => m.kind === "express").length);
      p.dataset.taMsgs = String(msgs.filter(m => m.role === "ta" && m.text).length);
      p.dataset.busy = busy ? "1" : "0";
      // 最近一个包裹的商品名与取件码（未发号的 Ta 的件只报货架号，与屏幕显示一致）
      const newest = packages[0] || null;
      p.dataset.lastGoods = newest ? newest.goods : "";
      p.dataset.lastCode = newest
        ? (newest.from === "me" || newest.codeSent ? newest.code : shelfOf(newest.code) + "-****")
        : "";
    } catch (e) { }
  }

  function bindCards() {
    if (!root) return;
    root.querySelectorAll(".ex-card").forEach(card => {
      const p = packages.find(x => x.id === card.dataset.id);
      if (!p) return;
      const btn = card.querySelector(".ex-act [data-act]");
      if (btn) {
        btn.onclick = ev => {
          ev.stopPropagation();
          const act = btn.dataset.act;
          if (act === "pickup") openTailSheet(p, card, btn);
          else if (act === "ask") doAskTail(p, btn);
          else if (act === "share") doShareTail(p, btn);
          else openDetail(p);
        };
      }
      card.onclick = () => openDetail(p);
    });
  }

  /* ---------- 向 Ta 要尾号（AI 接口调用，失败也有兜底尾号） ---------- */
  async function doAskTail(p, btn) {
    if (busy) return;
    busy = true;
    if (btn) { btn.disabled = true; btn.textContent = "正在问 Ta…"; }
    try {
      const r = await requestTailCode(p);
      toast("Ta 把尾号发过来了");
      if (r && r.tail) { window.__lastTail = r.tail; }
    } catch (e) {
      toast("问尾号失败，再试一次");
    }
    busy = false;
    draw();
    syncProbe();
  }

  /* ---------- 把我的尾号告诉 Ta，Ta 才能报号代取 ---------- */
  async function doShareTail(p, btn) {
    if (busy) return;
    if (!hasTail()) { openTailGate(); return; }
    busy = true;
    if (btn) { btn.disabled = true; btn.textContent = "发送中…"; }
    try {
      await requestShareTail(p);
      p.tailShared = true;
      save();
      scheduleTaPickup(p);
      toast("尾号已经告诉 " + personaName());
    } catch (e) {
      toast("发送失败，再试一次");
    }
    busy = false;
    draw();
    syncProbe();
  }

  /* ---------- 报尾号代取：输对四位数才能把 Ta 的件取回来 ---------- */
  function openTailSheet(p, card, btn) {
    if (p.status !== "waiting") { openDetail(p); return; }
    if (p.from === "me") { toast("这是你寄给 " + personaName() + " 的件，只能等 Ta 报尾号来取"); return; }
    if (!p.codeSent) { toast("还不知道尾号，先点“问Ta要尾号”"); return; }
    if (sheetEl && sheetEl.isConnected) return;
    const mask = document.createElement("div");
    mask.className = "ex-sheet-mask";
    mask.innerHTML =
      '<div class="ex-sheet">' +
      '<div class="ex-sheet-head"><h3>驿站取件验证</h3><button type="button" class="ex-sheet-close" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></button></div>' +
      '<div class="ex-tail">' +
      '<p class="ext-tip">驿站小哥说：报上取件尾号才能拿件。<br>尾号是 ' + esc(personaName()) + " 发给你的四位数。没拿到号就先回聊天问 Ta。</p>" +
      // 这里只报货架号：完整取件码末段就是尾号，提前显示等于把答案摄在验证框上
      '<div class="ext-code">货架位置 <b>' + esc(shelfOf(p.code)) + "</b></div>" +
      tailBoxesHTML("ex-tail-boxes", "输尾号") +
      '<div class="ext-err" id="ex-tail-err"></div>' +
      '<button type="button" class="ex-send" data-act="ok">报尾号取件</button>' +
      "</div></div>";
    document.body.appendChild(mask);
    sheetEl = mask;
    const close = () => { if (mask.isConnected) mask.remove(); if (sheetEl === mask) sheetEl = null; };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector(".ex-sheet-close").onclick = close;
    const wrap = mask.querySelector("#ex-tail-boxes");
    const err = mask.querySelector("#ex-tail-err");
    bindTailBoxes(wrap);
    wrap.addEventListener("input", () => { if (err) err.textContent = ""; });
    mask.querySelector('[data-act="ok"]').onclick = () => {
      const v = tailBoxValue(wrap);
      if (!/^\d{4}$/.test(v)) {
        if (err) err.textContent = "请输入四位数尾号";
        shakeBoxes(wrap);
        return;
      }
      if (v !== p.tail) {
        if (err) err.textContent = "尾号不对，再看看 " + personaName() + " 发给你的号";
        shakeBoxes(wrap);
        const real = tailBoxInput(wrap);
        if (real) real.value = "";
        paintTailBoxes(wrap);
        return;
      }
      close();
      doPickup(p, card, btn);
    };
  }

  /* ---------- 帮 Ta 代取：飞入怀里 → 已签收 ---------- */
  function doPickup(p, card, btn) {
    if (p.status !== "waiting") { openDetail(p); return; }
    if (p.from === "me") { toast("这是你寄给 " + personaName() + " 的件，只能等 Ta 报尾号来取"); return; }
    if (btn) { btn.disabled = true; btn.textContent = "取件中…"; }
    flyToHug(card && card.querySelector ? card.querySelector(".ex-box") : null, () => {
      p.status = "signed";
      p.signedAt = Date.now();
      p.pickedBy = "me";
      save();
      draw();
      toast("尾号对啦，已签收 → 去详情页拆开看看");
      // 取件成功也算一次 AI 接口调用：让 Ta 应一句（失败不影响已签收）
      requestPickupAck(p).catch(() => { });
    });
  }

  /* ---------- 详情页（看看 ---------- */
  function openDetail(p) {
    const mask = document.createElement("div");
    mask.className = "ex-sheet-mask";
    mask.innerHTML =
      '<div class="ex-sheet">' +
      '<div class="ex-sheet-head"><h3>包裹详情</h3><button type="button" class="ex-sheet-close" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></button></div>' +
      '<div class="ex-detail">' +
      '<div class="exd-box"><svg class="ico"><use href="#i-express"/></svg></div>' +
      '<div class="exd-goods">' + esc(p.opened ? p.goods : "包裹还没拆开") + "</div>" +
      '<div class="exd-rows">' +
      row("快递公司", p.company) + row("运单号", p.waybill) +
      row("取件码", p.from === "me" || p.codeSent ? p.code : shelfOf(p.code) + "-****（尾号等 " + personaName() + " 发给你）") +
      row("取件尾号", p.from === "me" ? (p.tailShared ? (p.tail || cfg.myTail) + "（已告诉 Ta）" : (p.tail || cfg.myTail) + "（还没告诉 Ta）")
        : (p.codeSent ? (p.tail || tailOf(p.code)) : "等 " + personaName() + " 在聊天里发给你")) +
      row("状态", p.status === "signed"
        ? (p.from === "me" && p.pickedBy === "ta" ? "已签收（" + personaName() + " 报尾号代取）" : "已签收（你代取）")
        : (p.from === "me" ? (p.tailShared ? "待取件（等 " + personaName() + " 报尾号）" : "待取件（需先把尾号告诉 Ta）")
          : (p.codeSent ? "待取件（输尾号可取）" : "待取件（还不知道尾号）"))) +
      row("签收时间", p.signedAt ? fmtTime(p.signedAt) : "—") +
      "</div>" +
      (p.pickupNote ? '<div class="exd-reply"><b>' + esc(personaName()) + "（已报尾号代取）</b><span>" + esc(p.pickupNote) + "</span></div>" : "") +
      (p.reaction ? '<div class="exd-reply"><b>' + esc(personaName()) + "</b><span>" + esc(p.reaction) + "</span></div>" : "") +
      '<button type="button" class="ex-open" data-act="open"' + (p.opened ? " disabled" : "") + ">" +
      (p.opened ? "已经拆开过啦" : "拆开看看") + "</button>" +
      "</div></div>";
    document.body.appendChild(mask);
    sheetEl = mask;
    const close = () => { if (mask.isConnected) mask.remove(); if (sheetEl === mask) sheetEl = null; };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector(".ex-sheet-close").onclick = close;
    const openBtn = mask.querySelector('[data-act="open"]');
    openBtn.onclick = async () => {
      if (p.opened || busy) return;
      busy = true;
      openBtn.disabled = true;
      openBtn.textContent = "正在告诉 Ta…";
      const goodsEl = mask.querySelector(".exd-goods");
      if (goodsEl) { goodsEl.textContent = p.goods; goodsEl.classList.add("reveal"); }
      try {
        await requestReaction(p);
        openBtn.textContent = "已经拆开过啦";
        toast("消息已经发到聊天里");
      } catch (e) {
        openBtn.disabled = false;
        openBtn.textContent = "拆开看看";
        toast("发送失败，再试一次");
      }
      busy = false;
      draw();
      syncProbe();
    };
  }
  function row(k, v) {
    return '<div class="exd-row"><span>' + esc(k) + "</span><b>" + esc(v || "—") + "</b></div>";
  }

  /* ---------- 我也寄个件：生成物流卡片丢进聊天 ---------- */
  function openSendSheet() {
    if (sheetEl && sheetEl.isConnected) return;
    const mask = document.createElement("div");
    mask.className = "ex-sheet-mask";
    mask.innerHTML =
      '<div class="ex-sheet">' +
      '<div class="ex-sheet-head"><h3>我也寄个件</h3><button type="button" class="ex-sheet-close" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></button></div>' +
      '<div class="ex-form">' +
      '<label>你寄的东西<input type="text" id="ex-goods" maxlength="30" placeholder="比如：手作曲奇礼盒"/></label>' +
      '<label>快递公司<select id="ex-cp">' + FALLBACK_CP.map(c => '<option value="' + esc(c) + '">' + esc(c) + "</option>").join("") + "</select></label>" +
      '<label>想对 Ta 说（选填）<input type="text" id="ex-note" maxlength="40" placeholder="记得去驿站拿呀"/></label>' +
      '<button type="button" class="ex-send" data-act="send">生成物流卡片并发给 Ta</button>' +
      "</div></div>";
    document.body.appendChild(mask);
    sheetEl = mask;
    const close = () => { if (mask.isConnected) mask.remove(); if (sheetEl === mask) sheetEl = null; };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector(".ex-sheet-close").onclick = close;
    mask.querySelector('[data-act="send"]').onclick = async () => {
      const goods = (mask.querySelector("#ex-goods").value || "").trim().slice(0, 30);
      if (!goods) { toast("先写点你寄的东西"); return; }
      const company = mask.querySelector("#ex-cp").value || pick(FALLBACK_CP);
      const note = (mask.querySelector("#ex-note").value || "").trim().slice(0, 40);
      const pkg = normalize({
        goods, company, code: randCode(), waybill: randWaybill(),
        // 刚寄出的件先算“待取件”（Ta 还没去驿站拿），尾号用我在驿站登记的那个
        status: "waiting", from: "me", source: "local", note,
        tail: hasTail() ? cfg.myTail : randTail(), tailShared: false
      });
      packages.unshift(pkg);
      sortDesc();
      save();
      close();
      curTab = "waiting";
      draw();
      const c = pushExpressCard(pkg);
      if (!c) return;
      toast("物流卡片已发到聊天，再告诉 Ta 尾号才能代取");
      try { await requestShipReply(pkg); } catch (e) { /* 已有卡片，回复失败不打断 */ }
      syncProbe();
    };
  }

  /* ---------- 我寄的件：必须已把尾号告诉 Ta，Ta 隔一会儿报号代取 ---------- */
  function scheduleTaPickup(pkg) {
    // 尾号还没告诉 Ta 就取不了：不启动定时，避免 Ta 凭空取件
    if (!pkg || pkg.from !== "me" || pkg.status !== "waiting" || !pkg.tailShared) return;
    later(async () => {
      if (pkg.status !== "waiting" || !pkg.tailShared) return;
      pkg.status = "signed";
      pkg.signedAt = Date.now();
      pkg.pickedBy = "ta";
      save();
      draw();
      notify(personaName() + "报尾号帮你把「" + pkg.goods + "」取到啦！");
      try { await requestPickupNote(pkg); } catch (e) { /* 列表已更新，消息失败不打断 */ }
      syncProbe();
    }, 8000 + Math.floor(Math.random() * 7000));
  }

  // 上次退出前已共享尾号但还没被 Ta 取走的件，下次进入时补上定时
  function resumeTaPickups() {
    packages.filter(p => p.from === "me" && p.status === "waiting" && p.tailShared)
      .forEach(p => scheduleTaPickup(p));
  }

  /* ---------- 刷新：让 AI 再买 1～N 件 ---------- */
  async function refresh(count) {
    if (busy) return null;
    busy = true;
    const btn = root && root.querySelector("#ex-refresh");
    if (btn) { btn.disabled = true; btn.classList.add("spin"); }
    const n = Math.max(1, Math.min(MAX_PUSH, count || 1));
    let last = null;
    for (let i = 0; i < n; i++) last = await generatePackage();
    if (btn) { btn.disabled = false; btn.classList.remove("spin"); }
    busy = false;
    curTab = "waiting";
    draw();
    if (last) notify(personaName() + "给你买的东西到驿站啦！");
    return last;
  }

  /* ---------- 主页外壳 ---------- */
  function aiNoticeHTML() {
    if (aiConfigured()) return "";
    return '<button type="button" class="ex-ai-notice" id="ex-ai-notice">' +
      '<svg class="ico"><use href="#i-api"/></svg>' +
      '<span>还没设置 AI 接口，商品与回复会走本地兜底 · 去设置</span></button>';
  }

  function myTailHTML() {
    return '<div class="ex-mytail" id="ex-mytail">我的驿站尾号 <b>' +
      (hasTail() ? esc(cfg.myTail) : "未登记") + '</b><i>改</i></div>';
  }

  function shellHTML() {
    return '<div class="ex-root">' +
      aiNoticeHTML() +
      '<div class="ex-top">' +
      '<div class="ex-hello">' + esc(personaName()) + " 的驿站<i>共 " + packages.length + " 个包裹</i></div>" +
      '<div class="ex-tools">' +
      '<button type="button" class="ex-tool primary" id="ex-send">我也寄个件</button>' +
      '<button type="button" class="ex-tool" id="ex-refresh" aria-label="刷新包裹"><svg class="ico"><use href="#i-refresh"/></svg></button>' +
      "</div></div>" +
      myTailHTML() +
      tabHTML() +
      '<div class="ex-list" id="ex-list"></div>' +
      "</div>";
  }

  /* ---------- 四格尾号输入：一个真输入框控制四个显示格 ---------- */
  function tailBoxInput(wrap) { return wrap ? wrap.querySelector(".extb-real") : null; }

  function paintTailBoxes(wrap) {
    const input = tailBoxInput(wrap);
    if (!input) return;
    const v = String(input.value || "");
    wrap.querySelectorAll(".extb-slot").forEach((el, i) => {
      el.textContent = v[i] || "";
      el.classList.toggle("on", i === v.length);
    });
    wrap.classList.toggle("has-val", v.length > 0);
  }

  function tailBoxValue(wrap) {
    const input = tailBoxInput(wrap);
    return String(input ? input.value : "").replace(/\D/g, "").slice(0, 4);
  }

  function shakeBoxes(wrap) {
    if (!wrap) return;
    wrap.classList.add("shake");
    later(() => wrap.classList.remove("shake"), 420);
  }

  // 报错后清空重输：四格同时回到待输状态，不留残留数字
  function clearTailBoxes(wrap) {
    const input = tailBoxInput(wrap);
    if (input) input.value = "";
    paintTailBoxes(wrap);
    shakeBoxes(wrap);
    try { if (input) input.focus(); } catch (e) { }
  }

  function bindTailBoxes(wrap, init) {
    const input = tailBoxInput(wrap);
    if (!input) return;
    input.addEventListener("input", () => {
      input.value = String(input.value || "").replace(/\D/g, "").slice(0, 4);
      paintTailBoxes(wrap);
    });
    wrap.addEventListener("click", () => { try { input.focus(); } catch (e) { } });
    if (init) input.value = String(init).replace(/\D/g, "").slice(0, 4);
    paintTailBoxes(wrap);
    try { input.focus(); } catch (e) { }
  }

  /* ---------- 首次使用：先填四位数驿站尾号（不填不能进入驿站） ---------- */
  function tailBoxesHTML(id, ph) {
    const hint = String(ph || "4021").replace(/\D/g, "").slice(0, 4);
    let boxes = '';
    for (let i = 0; i < 4; i++) {
      boxes += '<i class="extb-slot" data-i="' + i + '" data-hint="' + (hint[i] || "") + '"></i>';
    }
    return '<div class="ext-boxes" id="' + id + '">' + boxes +
      '<input class="extb-real" type="text" inputmode="numeric" autocomplete="off"' +
      ' maxlength="4" aria-label="四位数取件尾号"/></div>';
  }

  function tailGateHTML() {
    return '<div class="ex-gate">' +
      '<div class="exg-card">' +
      '<div class="exg-ico"><svg class="ico"><use href="#i-express"/></svg></div>' +
      '<h3>第一次来咪嗷驿站</h3>' +
      '<p>先登记你在驿站的<b>四位数取件尾号</b>，以后 ' + esc(personaName()) + ' 帮你取件要先报对这个号。</p>' +
      tailBoxesHTML('ex-gate-boxes') +
      '<div class="ext-err" id="ex-gate-err"></div>' +
      '<button type="button" class="ex-send exg-btn" data-act="save-tail">登记尾号</button>' +
      '<div class="exg-rules">' +
      '<span><b>1</b>你帮 ' + esc(personaName()) + ' 取件，先问 Ta 要一个四位数尾号</span>' +
      '<span><b>2</b>Ta 帮你取件，也得先报上你这个号</span>' +
      '<span><b>3</b>你的号不能和 ' + esc(personaName()) + ' 的尾号一样，撞了会让你重填</span>' +
      '</div>' +
      "</div></div>";
  }

  function mountTailGate(body) {
    body.innerHTML = '<div class="ex-wrap"><div class="ex-root ex-root-gate">' + tailGateHTML() + "</div></div>";
    root = body.querySelector(".ex-root");
    bindTailBoxes(root.querySelector("#ex-gate-boxes"));
    const err = root.querySelector("#ex-gate-err");
    root.querySelector("#ex-gate-boxes").addEventListener("input", () => { if (err) err.textContent = ""; });
    root.querySelector('[data-act="save-tail"]').onclick = async () => {
      const v = tailBoxValue(root.querySelector("#ex-gate-boxes"));
      if (!/^\d{4}$/.test(v)) {
        if (err) err.textContent = "请输入四位数尾号";
        shakeBoxes(root.querySelector("#ex-gate-boxes"));
        return;
      }
      // 两个号不能一样，不然报号时分不清是谁的件
      if (clashWithTa(v)) {
        if (err) err.textContent = "这个号 " + personaName() + " 已经在用了，换一个四位数";
        clearTailBoxes(root.querySelector("#ex-gate-boxes"));
        return;
      }
      cfg.myTail = v;
      saveCfg();
      toast("尾号登记成功：" + v);
      // 让 Ta 应一声（接口失败也不阻塞）
      requestTailAck(v).catch(() => { });
      await mount(body);
    };
    syncProbe();
  }

  /* ---------- 改尾号（小弹层） ---------- */
  function openTailGate() {
    if (sheetEl && sheetEl.isConnected) return;
    const mask = document.createElement("div");
    mask.className = "ex-sheet-mask";
    mask.innerHTML =
      '<div class="ex-sheet">' +
      '<div class="ex-sheet-head"><h3>我的驿站尾号</h3><button type="button" class="ex-sheet-close" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></button></div>' +
      '<div class="ex-tail">' +
      '<p class="ext-tip">' + esc(personaName()) + ' 帮你代取时要报这个四位数。<br>不能和 Ta 自己的尾号相同。</p>' +
      tailBoxesHTML("ex-edit-boxes") +
      '<div class="ext-err" id="ex-gate-err"></div>' +
      '<button type="button" class="ex-send" data-act="save-tail">保存尾号</button>' +
      "</div></div>";
    document.body.appendChild(mask);
    sheetEl = mask;
    const close = () => { if (mask.isConnected) mask.remove(); if (sheetEl === mask) sheetEl = null; };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector(".ex-sheet-close").onclick = close;
    const wrap = mask.querySelector("#ex-edit-boxes");
    const err = mask.querySelector("#ex-gate-err");
    bindTailBoxes(wrap, cfg.myTail);
    wrap.addEventListener("input", () => { if (err) err.textContent = ""; });
    mask.querySelector('[data-act="save-tail"]').onclick = () => {
      const v = tailBoxValue(wrap);
      if (!/^\d{4}$/.test(v)) { if (err) err.textContent = "请输入四位数尾号"; shakeBoxes(wrap); return; }
      if (clashWithTa(v)) {
        if (err) err.textContent = "这个号 " + personaName() + " 已经在用了，换一个四位数";
        clearTailBoxes(wrap);
        return;
      }
      cfg.myTail = v;
      saveCfg();
      close();
      toast("尾号已保存");
      draw();
    };
  }

  async function mount(body) {
    loadCfg();
    load();
    // 首次进入先卡尾号登记页，没填四位数不进驿站
    if (!hasTail()) { mountTailGate(body); return; }
    root = document.createElement("div");
    root.className = "ex-wrap";
    body.innerHTML = "";
    body.appendChild(root);
    root.innerHTML = shellHTML();
    root.querySelector("#ex-send").onclick = openSendSheet;
    root.querySelector("#ex-refresh").onclick = () => refresh(1);
    const mt = root.querySelector("#ex-mytail");
    if (mt) mt.onclick = openTailGate;
    const notice = root.querySelector("#ex-ai-notice");
    if (notice) notice.onclick = () => { if (A().openApp) A().openApp("settings"); };
    root.querySelectorAll(".ex-tab").forEach(t => {
      t.onclick = () => { curTab = t.dataset.tab === "signed" ? "signed" : "waiting"; draw(); };
    });
    draw();
    resumeTaPickups();
    // 首次进入且驿站空着：先给 Ta 下一单，避免空页面
    if (!packages.length) { await refresh(1); return; }
    // 有新到的包裹：弹一次微信风提示
    try {
      const seen = Number(localStorage.getItem(NOTIFY_KEY) || 0);
      const newest = packages[0] && packages[0].status === "waiting" ? Number(packages[0].createdAt) || 0 : 0;
      if (newest && newest > seen) {
        localStorage.setItem(NOTIFY_KEY, String(newest));
        later(() => notify(personaName() + "给你买的东西到驿站啦！"), 500);
      }
    } catch (e) { }
  }

  /* ---------- 生命周期 ---------- */
  function teardown() {
    clearTimers();
    if (sheetEl) { try { sheetEl.remove(); } catch (e) { } sheetEl = null; }
    document.querySelectorAll(".ex-fly-layer").forEach(el => el.remove());
    const probe = document.getElementById("ex-probe");
    if (probe) { try { probe.remove(); } catch (e) { } }
    busy = false;
    root = null;
  }

  function register() {
    if (!window.AppViews) return;
    window.AppViews.express = {
      title: "咪嗷物流",
      render(body) {
        body.className = "app-body ex-body";
        body.style.padding = "0";
        teardown();
        mount(body);
      }
    };
  }

  function boot() {
    register();
    if (window.App && window.App.renderDesktop) { try { window.App.renderDesktop(); } catch (e) { } }
    const layer = document.getElementById("app-layer");
    if (layer && typeof MutationObserver !== "undefined") {
      const obs = new MutationObserver(() => {
        if (!layer.querySelector(".ex-wrap")) { teardown(); obs.disconnect(); }
      });
      obs.observe(layer, { childList: true, subtree: true });
    }
    window.addEventListener("pagehide", teardown);
  }
  boot();

  /* ---------- 导出（供调试与自动化观察） ---------- */
  window.Express = {
    LS_KEY, CFG_KEY, MAX_PACKAGES,
    get packages() { return packages; },
    get cfg() { return cfg; },
    get busy() { return busy; },
    load, save, sortDesc, waiting, signed, draw, teardown, notify,
    generatePackage, refresh, openDetail, openSendSheet,
    extractJSON, aiPickupPrompt, loadCfg, saveCfg, hasTail,
    requestTailCode, requestShareTail, requestPickupAck, openTailSheet, openTailGate,
    // 自动化：直接塞一个包裹（跳过 AI），arr 为空时生成一个本地兜底包裹
    seed(arr) {
      if (Array.isArray(arr) && arr.length) packages = arr.map(normalize);
      else packages.unshift(normalize({ goods: pick(FALLBACK_GOODS), company: pick(FALLBACK_CP), code: randCode() }));
      sortDesc();
      return save();
    },
    clear() {
      packages = [];
      try { localStorage.removeItem(LS_KEY); } catch (e) { }
      return true;
    }
  };
})();
