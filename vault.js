/* ===== vault.js —— 咪嗷金库 / 极简记账：毛玻璃看板 + 大号 + 号快捷记账 + 时间轴账单 + 存钱目标撒花
   · 数据：localStorage 键 miaoVault_v1（账单 + 存钱目标），刷新不丢
   · 红线：所有金额一律 Number() 转换并保留两位小数（Math.round(n*100)/100），
           空值 / 非数字 / 负数 / 零 / 超限一律拦下并提示，绝不写入、绝不参与求和
   · AI 联动：① buildSystem 时把最近 3 天账单注入 System Prompt（window.Vault.promptHint）
             ② 存钱目标存够时全屏撒花，并让 Ta 主动往主聊天发一条祝贺（ChatKit.pushToContact）
*/
(function () {
  "use strict";

  const LS_KEY = "miaoVault_v1";
  const MAX_BILLS = 400;          // 最多保留 400 笔
  const MAX_AMOUNT = 1000000;     // 单笔上限 100 万
  const RECENT_DAYS = 3;          // AI 联动：最近 3 天
  const PUSH_GAP_MS = 6 * 3600000; // 主动吐槽最少间隔 6 小时
  const BLOW_GAP_MS = 12 * 3600000; // 疯狂购物提醒最少间隔 12 小时

  // 分类：type=out 支出 / in 收入
  const CATS = [
    { key: "food", name: "餐饮", icon: "🍔", type: "out" },
    { key: "shop", name: "购物", icon: "🛍️", type: "out" },
    { key: "fun", name: "娱乐", icon: "🎮", type: "out" },
    { key: "traffic", name: "交通", icon: "🚌", type: "out" },
    { key: "home", name: "居家", icon: "🏠", type: "out" },
    { key: "cat", name: "猫粮", icon: "🐱", type: "out" },
    { key: "medi", name: "医疗", icon: "💊", type: "out" },
    { key: "study", name: "学习", icon: "📚", type: "out" },
    { key: "salary", name: "工资", icon: "💰", type: "in" },
    { key: "redpack", name: "红包", icon: "🧧", type: "in" },
    { key: "parttime", name: "兼职", icon: "💼", type: "in" },
    { key: "other", name: "其他", icon: "🌟", type: "out" }
  ];
  const CAT_MAP = {};
  CATS.forEach(c => { CAT_MAP[c.key] = c; });

  function A() { return window.App; }
  function esc(s) { return A().esc(s); }
  function toast(msg) { if (A() && A().toast) A().toast(msg); }
  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  function dayKey(ts) {
    const d = new Date(ts);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function todayKey() { return dayKey(Date.now()); }
  function monthKey(ts) {
    const d = new Date(ts);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1);
  }
  function personaName() {
    const s = (A() && A().state) || {};
    return (s.persona && s.persona.name) || "TA";
  }
  function callUser() {
    const s = (A() && A().state) || {};
    return (s.persona && s.persona.callUser) || "你";
  }

  /* ---------- 定时器登记：离开页面统一清理 ---------- */
  const timers = new Set();
  function later(fn, ms) {
    const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
    return id;
  }
  function clearTimers() { timers.forEach(id => clearTimeout(id)); timers.clear(); }

  /* ---------- 金额安全：一律 Number() 转换 + 两位小数，非法返回 null ---------- */
  function money(v) {
    const raw = String(v == null ? "" : v).trim().replace(/[¥￥,，\s]/g, "");
    if (!raw) return null;
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    const r = Math.round(n * 100) / 100;   // 干掉 0.1+0.2 这类浮点尾巴
    if (!Number.isFinite(r)) return null;
    return r;
  }
  // 记账金额：必须 > 0 且不超过上限
  function amountOf(v) {
    const n = money(v);
    if (n === null) return null;
    if (n <= 0) return null;
    if (n > MAX_AMOUNT) return null;
    return n;
  }
  function fmt(n) { return (Math.round(Number(n) * 100) / 100).toFixed(2); }
  // 求和：只累加合法数字，结果保留两位小数
  function sum(list) {
    let s = 0;
    (list || []).forEach(b => {
      const n = money(b && b.amount);
      if (n !== null) s += n;
    });
    return Math.round(s * 100) / 100;
  }

  /* ---------- 数据层 ---------- */
  let data = null;
  let root = null;
  let sheetEl = null;
  let goalEl = null;
  let confettiEl = null;
  let busy = false;

  function defaults() {
    return {
      bills: [],
      goal: { name: "和 Ta 的旅行基金", target: 2000, saved: 0, celebrated: false },
      lastPushAt: 0, lastBlowAt: 0
    };
  }
  function normalizeBill(b) {
    const src = (b && typeof b === "object") ? b : {};
    const amount = money(src.amount);
    if (amount === null || amount <= 0) return null;
    const type = src.type === "in" ? "in" : "out";
    const cat = CAT_MAP[src.cat] ? src.cat : (type === "in" ? "salary" : "other");
    return {
      id: String(src.id || A().uid()),
      type,
      cat,
      amount,
      note: String(src.note || "").slice(0, 40),
      ts: Number(src.ts) || Date.now()
    };
  }
  function normalize(d) {
    const base = defaults();
    const src = (d && typeof d === "object") ? d : {};
    const bills = Array.isArray(src.bills) ? src.bills : [];
    base.bills = bills.map(normalizeBill).filter(Boolean)
      .sort((a, b) => b.ts - a.ts).slice(0, MAX_BILLS);
    const g = (src.goal && typeof src.goal === "object") ? src.goal : {};
    const target = money(g.target);
    const saved = money(g.saved);
    base.goal = {
      name: String(g.name || base.goal.name).slice(0, 16) || "存钱目标",
      target: (target === null || target <= 0) ? base.goal.target : Math.min(target, MAX_AMOUNT),
      saved: (saved === null || saved < 0) ? 0 : Math.min(saved, MAX_AMOUNT),
      celebrated: !!g.celebrated
    };
    base.lastPushAt = Number(src.lastPushAt) || 0;
    base.lastBlowAt = Number(src.lastBlowAt) || 0;
    return base;
  }
  function load() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      data = normalize(raw ? JSON.parse(raw) : null);
    } catch (e) { data = defaults(); }
    return data;
  }
  function save() {
    try {
      if (data.bills.length > MAX_BILLS) data.bills = data.bills.slice(0, MAX_BILLS);
      localStorage.setItem(LS_KEY, JSON.stringify(data));
      return true;
    } catch (e) {
      toast("本地空间不足，账单没保存上");
      return false;
    }
  }

  /* ---------- 统计 ---------- */
  function monthBills() {
    const mk = monthKey(Date.now());
    return data.bills.filter(b => monthKey(b.ts) === mk);
  }
  function monthStat() {
    const list = monthBills();
    const income = sum(list.filter(b => b.type === "in"));
    const expense = sum(list.filter(b => b.type === "out"));
    return { income, expense, balance: Math.round((income - expense) * 100) / 100, count: list.length };
  }
  function recentBills(days) {
    const n = days || RECENT_DAYS;
    const cutoff = Date.now() - n * 86400000;
    return data.bills.filter(b => b.ts >= cutoff);
  }
  function goalPct() {
    const target = money(data.goal.target) || 0;
    const saved = money(data.goal.saved) || 0;
    if (target <= 0) return { pct: 0, target: 0, saved, gap: 0 };
    const pct = Math.max(0, Math.min(100, Math.round(saved / target * 100)));
    return { pct, target, saved, gap: Math.round(Math.max(0, target - saved) * 100) / 100 };
  }

  /* ---------- 顶部看板：巨大渐变毛玻璃卡片 + 两个小圆角标签 ---------- */
  function boardHTML() {
    const s = monthStat();
    const bal = s.balance;
    const balText = (bal < 0 ? "-" : "") + fmt(Math.abs(bal));
    return '<div class="vf-board">' +
      '<p class="vf-eyebrow">' + (new Date().getMonth() + 1) + " 月 · 结余</p>" +
      '<div class="vf-balance" id="vf-balance">' +
      '<i class="vf-cny">¥</i><span id="vf-balance-num">' + balText + "</span></div>" +
      '<div class="vf-tags">' +
      '<span class="vf-tag in"><i>本月收入</i><b id="vf-income">+' + fmt(s.income) + "</b></span>" +
      '<span class="vf-tag out"><i>本月支出</i><b id="vf-expense">-' + fmt(s.expense) + "</b></span>" +
      "</div></div>";
  }

  /* ---------- 存钱目标小彩蛋：进度条 + 点击设定 ---------- */
  function goalHTML() {
    const g = goalPct();
    return '<div class="vf-goal" id="vf-goal" role="button" tabindex="0" aria-label="存钱目标">' +
      '<div class="vf-ghead"><span class="vf-gico">🎯</span>' +
      '<span class="vf-gname" id="vf-goal-name">' + esc(data.goal.name) + "</span>" +
      '<span class="vf-gpct" id="vf-goal-pct">' + g.pct + "%</span></div>" +
      '<div class="vf-gbar"><i id="vf-goal-fill" style="width:' + g.pct + '%"></i></div>' +
      '<div class="vf-gmeta"><span id="vf-goal-saved">已存 ¥' + fmt(g.saved) + "</span>" +
      '<span id="vf-goal-target">目标 ¥' + fmt(g.target) + (g.gap > 0 ? " · 还差 ¥" + fmt(g.gap) : " · 已存够啦") + "</span></div>" +
      "</div>";
  }

  /* ---------- 超大圆润 + 号（呼吸发光） ---------- */
  function fabHTML() {
    return '<div class="vf-fab-row">' +
      '<div class="vf-fab" id="vf-fab" role="button" tabindex="0" aria-label="记一笔">' +
      '<svg class="ico"><use href="#i-plus"/></svg></div></div>' +
      '<p class="vf-fab-tip">点一下记一笔，Ta 会在聊天里念叨你</p>';
  }

  /* ---------- 时间轴账单列表 ---------- */
  function dayLabel(ts) {
    const k = dayKey(ts), t = todayKey();
    if (k === t) return "今天";
    if (k === dayKey(Date.now() - 86400000)) return "昨天";
    const d = new Date(ts);
    return (d.getMonth() + 1) + "月" + d.getDate() + "日";
  }
  function billHTML(b) {
    const c = CAT_MAP[b.cat] || CAT_MAP.other;
    const sign = b.type === "in" ? "+" : "-";
    return '<div class="vf-item" data-id="' + esc(b.id) + '">' +
      '<span class="vf-ico">' + c.icon + "</span>" +
      '<span class="vf-mid"><b>' + esc(b.note || c.name) + "</b>" +
      '<i>' + c.name + " · " + pad2(new Date(b.ts).getHours()) + ":" + pad2(new Date(b.ts).getMinutes()) + "</i></span>" +
      '<span class="vf-amt ' + (b.type === "in" ? "in" : "out") + '">' + sign + fmt(b.amount) + "</span>" +
      '<span class="vf-del" data-del="' + esc(b.id) + '" role="button" tabindex="0" aria-label="删除这笔">' +
      '<svg class="ico"><use href="#i-close"/></svg></span></div>';
  }
  function listHTML() {
    const bills = data.bills;
    if (!bills.length) {
      return '<div class="vf-card vf-empty">' +
        '<span class="vf-empty-ico">🐾</span>' +
        "<b>还没有一笔账</b>" +
        "<i>点上面那个发光的 + 号，记下第一笔（比如：给猫猫买罐头）</i></div>";
    }
    const groups = [];
    const index = {};
    bills.forEach(b => {
      const k = dayKey(b.ts);
      if (!index[k]) { index[k] = { key: k, ts: b.ts, items: [] }; groups.push(index[k]); }
      index[k].items.push(b);
    });
    return '<div class="vf-card vf-list">' +
      '<div class="vf-lhead"><b>账单时间轴</b><i id="vf-count">共 ' + bills.length + " 笔</i></div>" +
      groups.map(g => {
        const dayOut = sum(g.items.filter(b => b.type === "out"));
        return '<div class="vf-group">' +
          '<div class="vf-day"><span class="vf-dot"></span><b>' + dayLabel(g.ts) + "</b>" +
          '<i>支出 ¥' + fmt(dayOut) + "</i></div>" +
          '<div class="vf-day-items">' + g.items.map(billHTML).join("") + "</div></div>";
      }).join("") + "</div>";
  }

  function shellHTML() {
    return '<div class="vf-wrap">' +
      '<div class="vf-top">' + boardHTML() + goalHTML() + "</div>" +
      fabHTML() + listHTML() +
      '<div class="vf-probe hidden" id="vf-probe"></div>' +
      "</div>";
  }

  /* ---------- 局部刷新 ---------- */
  function patchBoard() {
    if (!root) return;
    const s = monthStat();
    const bal = root.querySelector("#vf-balance-num");
    if (bal) bal.textContent = (s.balance < 0 ? "-" : "") + fmt(Math.abs(s.balance));
    const box = root.querySelector("#vf-balance");
    if (box) box.classList.toggle("neg", s.balance < 0);
    const inc = root.querySelector("#vf-income");
    if (inc) inc.textContent = "+" + fmt(s.income);
    const exp = root.querySelector("#vf-expense");
    if (exp) exp.textContent = "-" + fmt(s.expense);
  }
  function patchGoal() {
    if (!root) return;
    const g = goalPct();
    const fill = root.querySelector("#vf-goal-fill");
    if (fill) fill.style.width = g.pct + "%";
    const pct = root.querySelector("#vf-goal-pct");
    if (pct) pct.textContent = g.pct + "%";
    const sv = root.querySelector("#vf-goal-saved");
    if (sv) sv.textContent = "已存 ¥" + fmt(g.saved);
    const tg = root.querySelector("#vf-goal-target");
    if (tg) tg.textContent = "目标 ¥" + fmt(g.target) + (g.gap > 0 ? " · 还差 ¥" + fmt(g.gap) : " · 已存够啦");
    const nm = root.querySelector("#vf-goal-name");
    if (nm) nm.textContent = data.goal.name;
    const card = root.querySelector("#vf-goal");
    if (card) card.classList.toggle("done", g.pct >= 100);
  }
  function patchList() {
    if (!root) return;
    const old = root.querySelector(".vf-list, .vf-empty");
    if (!old) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = listHTML();
    const fresh = tmp.firstChild;
    old.parentNode.replaceChild(fresh, old);
    bindList();
  }
  function draw() {
    if (!root || !root.isConnected) return;
    patchBoard();
    patchGoal();
    patchList();
    syncProbe();
  }

  /* ---------- 记账弹层：金额 + 分类 + 一句话备注 ---------- */
  function openBillSheet() {
    if (sheetEl && sheetEl.isConnected) return;
    const mask = document.createElement("div");
    mask.className = "vf-sheet-mask";
    mask.innerHTML =
      '<div class="vf-sheet">' +
      '<div class="vf-grab"></div>' +
      '<div class="vf-sheet-head"><h3>记一笔</h3>' +
      '<div class="vf-sheet-close" role="button" tabindex="0" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></div></div>' +
      '<div class="vf-seg" id="vf-seg">' +
      '<div class="vf-seg-item out on" data-type="out" role="button" tabindex="0">支出</div>' +
      '<div class="vf-seg-item in" data-type="in" role="button" tabindex="0">收入</div></div>' +
      '<div class="vf-amount"><i>¥</i><input type="text" inputmode="decimal" id="vf-amount" placeholder="0.00" autocomplete="off"/></div>' +
      '<div class="vf-cats" id="vf-cats"></div>' +
      '<input type="text" class="vf-note" id="vf-note" maxlength="40" placeholder="写一句话备注，比如：给猫猫买罐头" autocomplete="off"/>' +
      '<p class="vf-tip" id="vf-tip">金额必须是大于 0 的数字，最多两位小数。</p>' +
      '<div class="vf-save" id="vf-save" role="button" tabindex="0">保存这笔</div>' +
      "</div>";
    document.body.appendChild(mask);
    sheetEl = mask;
    let type = "out";
    let cat = "food";

    function catsHTML() {
      return CATS.filter(c => c.type === type).map(c =>
        '<div class="vf-cat' + (c.key === cat ? " on" : "") + '" data-cat="' + c.key + '" role="button" tabindex="0">' +
        '<span>' + c.icon + "</span><i>" + c.name + "</i></div>").join("");
    }
    function syncCats() {
      const box = mask.querySelector("#vf-cats");
      box.innerHTML = catsHTML();
      box.querySelectorAll(".vf-cat").forEach(el => {
        el.onclick = () => { cat = el.dataset.cat; syncCats(); };
      });
    }
    function setType(t) {
      type = t;
      cat = (CATS.find(c => c.type === t) || CATS[0]).key;
      mask.querySelectorAll(".vf-seg-item").forEach(el => el.classList.toggle("on", el.dataset.type === t));
      mask.querySelector(".vf-sheet").classList.toggle("income", t === "in");
      syncCats();
    }
    function tip(msg, bad) {
      const el = mask.querySelector("#vf-tip");
      el.textContent = msg;
      el.classList.toggle("bad", !!bad);
    }

    syncCats();
    mask.querySelectorAll(".vf-seg-item").forEach(el => { el.onclick = () => setType(el.dataset.type); });
    const close = () => { if (mask.isConnected) mask.remove(); if (sheetEl === mask) sheetEl = null; };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector(".vf-sheet-close").onclick = close;

    const amountEl = mask.querySelector("#vf-amount");
    // 只留数字和一个小数点，最多两位小数：从输入端就挡住非法字符
    amountEl.addEventListener("input", () => {
      let v = String(amountEl.value || "").replace(/[^\d.]/g, "");
      const first = v.indexOf(".");
      if (first >= 0) {
        v = v.slice(0, first + 1) + v.slice(first + 1).replace(/\./g, "");
        const parts = v.split(".");
        if (parts[1] && parts[1].length > 2) v = parts[0] + "." + parts[1].slice(0, 2);
      }
      if (v !== amountEl.value) amountEl.value = v;
    });
    later(() => { try { amountEl.focus(); } catch (e) { } }, 120);

    mask.querySelector("#vf-save").onclick = () => {
      const raw = amountEl.value;
      const n = amountOf(raw);
      if (!String(raw).trim()) { tip("先填金额，不能空着哦", true); return; }
      if (n === null) {
        const probe = money(raw);
        if (probe !== null && probe <= 0) tip("金额必须大于 0，不能是负数或 0", true);
        else if (probe !== null && probe > MAX_AMOUNT) tip("单笔最多 " + fmt(MAX_AMOUNT) + " 元，是不是多打了一个 0", true);
        else tip("金额得是数字，比如 12.50", true);
        return;
      }
      const note = String(mask.querySelector("#vf-note").value || "").trim().slice(0, 40);
      const bill = { id: A().uid(), type, cat, amount: n, note, ts: Date.now() };
      data.bills.unshift(bill);
      data.bills.sort((a, b) => b.ts - a.ts);
      if (!save()) return;
      close();
      draw();
      const c = CAT_MAP[cat];
      toast("已记下：" + c.icon + " " + (type === "in" ? "+" : "-") + "¥" + fmt(n) + (note ? " " + note : ""));
      if (navigator.vibrate) { try { navigator.vibrate(12); } catch (e) { } }
      maybeBlow();
    };
  }

  /* ---------- 删除一笔 ---------- */
  function delBill(id) {
    const hit = data.bills.find(b => b.id === id);
    if (!hit) return;
    A().confirmDialog("删掉这笔「" + (hit.note || CAT_MAP[hit.cat].name) + " ¥" + fmt(hit.amount) + "」？", () => {
      data.bills = data.bills.filter(b => b.id !== id);
      save();
      draw();
      toast("已删掉这笔");
    });
  }
  function bindList() {
    if (!root) return;
    root.querySelectorAll(".vf-del").forEach(el => {
      el.onclick = ev => { ev.stopPropagation(); delBill(el.dataset.del); };
    });
  }

  /* ---------- 存钱目标设定 + 存一笔 ---------- */
  function openGoalSheet() {
    if (goalEl && goalEl.isConnected) return;
    const g = goalPct();
    const mask = document.createElement("div");
    mask.className = "vf-sheet-mask";
    mask.innerHTML =
      '<div class="vf-sheet">' +
      '<div class="vf-grab"></div>' +
      '<div class="vf-sheet-head"><h3>存钱目标</h3>' +
      '<div class="vf-sheet-close" role="button" tabindex="0" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></div></div>' +
      '<div class="vf-gnow"><span>当前进度</span><b id="vf-g-now">' + fmt(g.saved) + " / " + fmt(g.target) + "</b><i id=\"vf-g-now-pct\">" + g.pct + "%</i></div>" +
      '<label class="vf-field">目标名字<input type="text" id="vf-g-name" maxlength="16" value="' + esc(data.goal.name) + '" placeholder="例如：和 Ta 的旅行基金"/></label>' +
      '<label class="vf-field">目标金额（元）<input type="text" inputmode="decimal" id="vf-g-target" value="' + (g.target > 0 ? fmt(g.target) : "") + '" placeholder="例如：3000"/></label>' +
      '<label class="vf-field">再存一笔（可留空）<input type="text" inputmode="decimal" id="vf-g-add" placeholder="例如：200"/></label>' +
      '<p class="vf-tip" id="vf-g-tip">目标金额必须是大于 0 的数字；存够会有全屏撒花，Ta 还会在聊天里恭喜你。</p>' +
      '<div class="vf-save" id="vf-g-save" role="button" tabindex="0">保存目标</div>' +
      "</div>";
    document.body.appendChild(mask);
    goalEl = mask;
    const close = () => { if (mask.isConnected) mask.remove(); if (goalEl === mask) goalEl = null; };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector(".vf-sheet-close").onclick = close;
    function tip(msg, bad) {
      const el = mask.querySelector("#vf-g-tip");
      el.textContent = msg;
      el.classList.toggle("bad", !!bad);
    }
    mask.querySelector("#vf-g-save").onclick = () => {
      const name = String(mask.querySelector("#vf-g-name").value || "").trim().slice(0, 16) || "存钱目标";
      const rawTarget = mask.querySelector("#vf-g-target").value;
      const target = amountOf(rawTarget);
      if (target === null) {
        const p = money(rawTarget);
        if (p !== null && p <= 0) tip("目标金额必须大于 0，不能是负数或 0", true);
        else tip("目标金额得是数字，比如 3000", true);
        return;
      }
      const rawAdd = String(mask.querySelector("#vf-g-add").value || "").trim();
      let add = 0;
      if (rawAdd) {
        const a = amountOf(rawAdd);
        if (a === null) { tip("存进来的金额得是大于 0 的数字", true); return; }
        add = a;
      }
      data.goal.name = name;
      data.goal.target = target;
      const before = money(data.goal.saved) || 0;
      const saved = Math.round((before + add) * 100) / 100;
      data.goal.saved = Math.min(saved, MAX_AMOUNT);
      // 目标调低了或存够了：达标庆祝一次；之后又没达标则允许再次庆祝
      const reached = data.goal.saved >= data.goal.target;
      if (!reached) data.goal.celebrated = false;
      if (!save()) return;
      close();
      draw();
      if (add > 0) toast("已存进 ¥" + fmt(add) + "，离「" + name + "」更近一步");
      else toast("目标已更新");
      if (reached && !data.goal.celebrated) {
        data.goal.celebrated = true;
        save();
        later(() => celebrate(), 260);
      }
    };
  }

  /* ---------- 全屏撒花 ---------- */
  function celebrate() {
    if (confettiEl && confettiEl.isConnected) return;
    const layer = document.createElement("div");
    layer.className = "vf-confetti";
    layer.id = "vf-confetti";
    const colors = ["#ffd76e", "#ffb3c8", "#a8e6cf", "#9fd6f2", "#ffc9a8", "#d9c2ff"];
    let bits = "";
    for (let i = 0; i < 70; i++) {
      const left = Math.round(Math.random() * 100);
      const delay = (Math.random() * 0.9).toFixed(2);
      const dur = (1.9 + Math.random() * 1.6).toFixed(2);
      const size = (7 + Math.random() * 9).toFixed(0);
      const color = colors[i % colors.length];
      const rot = Math.round(Math.random() * 360);
      bits += '<i style="left:' + left + "%;width:" + size + "px;height:" + Math.round(size * 0.55) +
        "px;background:" + color + ";animation-delay:" + delay + "s;animation-duration:" + dur +
        "s;--rot:" + rot + 'deg"></i>';
    }
    layer.innerHTML = bits +
      '<div class="vf-con-card"><span>🎉</span><b>存够啦！</b>' +
      '<i>「' + esc(data.goal.name) + "」目标达成 ¥" + fmt(data.goal.target) + "</i>" +
      '<div class="vf-con-btn" id="vf-con-btn" role="button" tabindex="0">开心收下</div></div>';
    document.body.appendChild(layer);
    confettiEl = layer;
    requestAnimationFrame(() => layer.classList.add("on"));
    if (navigator.vibrate) { try { navigator.vibrate([18, 60, 18]); } catch (e) { } }
    const dismiss = () => {
      layer.classList.remove("on");
      later(() => { if (layer.isConnected) layer.remove(); if (confettiEl === layer) confettiEl = null; }, 320);
    };
    const btn = layer.querySelector("#vf-con-btn");
    if (btn) btn.onclick = dismiss;
    layer.addEventListener("click", e => { if (e.target === layer) dismiss(); });
    later(dismiss, 5200);
    // AI 联动 ②：让 Ta 主动在聊天里祝贺
    congratulate();
    syncProbe();
  }

  /* ---------- AI 联动 ①：注入主聊天 System Prompt ---------- */
  function recentText(days) {
    const list = recentBills(days || RECENT_DAYS);
    if (!list.length) return "";
    return list.slice(0, 14).map(b => {
      const c = CAT_MAP[b.cat] || CAT_MAP.other;
      return dayLabel(b.ts) + (b.type === "in" ? "收" : "花") + " ¥" + fmt(b.amount) +
        "（" + c.icon + c.name + (b.note ? "：" + b.note : "") + "）";
    }).join("；");
  }
  function promptHint() {
    if (!data) load();
    const list = recentBills(RECENT_DAYS);
    const s = monthStat();
    const g = goalPct();
    const recent = recentText(RECENT_DAYS);
    if (!recent && s.count === 0) return "";
    const out3 = sum(list.filter(b => b.type === "out"));
    const in3 = sum(list.filter(b => b.type === "in"));
    const goalLine = g.target > 0
      ? "存钱目标「" + data.goal.name + "」已存 ¥" + fmt(g.saved) + " / 目标 ¥" + fmt(g.target) + "（" + g.pct + "%）。"
      : "";
    return "【账本提示：用户最近3天的消费记录如下：" + (recent || "最近3天没有记账") + "。】\n" +
      "本月（咪嗷金库实时同步）收入 ¥" + fmt(s.income) + "、支出 ¥" + fmt(s.expense) +
      "、结余 ¥" + fmt(s.balance) + "；最近3天合计支出 ¥" + fmt(out3) + "、收入 ¥" + fmt(in3) + "。" +
      goalLine + "\n" +
      "如果聊天中提到了钱、买东西、吃饭，或者你发现" + callUser() +
      "连续几天疯狂购物/吃土，请结合你的人设，对" + callUser() +
      "的消费行为进行温柔的吐槽、心疼或者夸奖（比如：“怎么又在买谷子啦？这个月快没钱了哦，要不要我养你？”）。" +
      "不要像机器报账，要像操心生活费的伴侣；这里写出称呼只是告诉你对面是谁，绝对不要因此每句都叫名字，禁止动作描写，不要自称AI。";
  }

  /* ---------- AI 联动 ②：主动消息（存够祝贺 / 连续挥霍提醒） ---------- */
  function aiAvailable() {
    try { return !!(window.AI && window.AI.apiReady && window.AI.apiReady(A().state)); }
    catch (e) { return false; }
  }
  function firstContactId() {
    const arr = (A().state && A().state.contacts) || [];
    return arr.length ? arr[0].id : "";
  }
  function pushText(role, text) {
    if (!window.ChatKit || !window.ChatKit.pushToContact) return null;
    return window.ChatKit.pushToContact(firstContactId(), { role, kind: "text", text });
  }
  async function askAI(prompt, userLine) {
    try {
      if (!aiAvailable()) return "";
      return String(await window.AI.generateNoteReply(prompt, [
        { role: "system", content: prompt },
        { role: "user", content: userLine }
      ])).slice(0, 120);
    } catch (e) { return ""; }
  }
  // 存钱目标达成：全屏撒花 + Ta 主动祝贺
  async function congratulate() {
    const g = goalPct();
    const reason = "存钱目标「" + data.goal.name + "」已经存够 ¥" + fmt(g.target) + " 了";
    const prompt = "你是【" + personaName() + "】。" + reason + "，一起存钱的人是" + callUser() +
      "。请主动发一条消息，真心为" + callUser() + "高兴、撒个娇或顺势约一波（比如挑日子出发、先吃顿好的）。" +
      "要求：口语化、30 字以内，不要照抄数字，不要动作描写，不要自称AI。";
    let text = await askAI(prompt, "我们的目标存够啦！");
    if (!text) text = "存够啦存够啦！我们是不是可以出发啦，我请第一顿！";
    pushText("ta", text);
    try { window.__vaultCelebrate = { reason, text, ts: Date.now() }; } catch (e) { }
    return text;
  }
  // 最近 3 天花得比赚得多、且支出笔数密集：Ta 主动念叨一句
  function blowReason() {
    const list = recentBills(RECENT_DAYS);
    if (list.length < 5) return "";
    const out = sum(list.filter(b => b.type === "out"));
    const inc = sum(list.filter(b => b.type === "in"));
    if (out <= 0) return "";
    if (out <= inc) return "";
    const shop = list.filter(b => b.cat === "shop" || b.cat === "fun").length;
    return "最近3天记了 " + list.length + " 笔账，一共花了 ¥" + fmt(out) + "，收入只有 ¥" + fmt(inc) +
      (shop >= 2 ? "，其中 " + shop + " 笔是购物和娱乐" : "");
  }
  function fallbackBlow(reason) {
    if (/购物和娱乐/.test(reason)) return "又买谷子啦？这个月快没钱了哦，要不要我养你。";
    return "这个月花得好快呀，接下来几天我陪你省着点好不好？";
  }
  async function maybeBlow() {
    if (busy) return "";
    const reason = blowReason();
    if (!reason) return "";
    if (Date.now() - (Number(data.lastBlowAt) || 0) < BLOW_GAP_MS) return "";
    busy = true;
    data.lastBlowAt = Date.now();
    save();
    const prompt = "你是【" + personaName() + "】。记账本情况：" + reason + "。" +
      "请主动发一条消息，用伴侣的口吻温柔吐槽或心疼一下" + callUser() +
      "的消费，可以提议一起省钱。要求：口语化、30 字以内，不要报数字清单，不要动作描写，不要自称AI。";
    let text = await askAI(prompt, "帮我看看这几天的账本呗。");
    if (!text) text = fallbackBlow(reason);
    pushText("ta", text);
    try { window.__vaultBlow = { reason, text, ts: Date.now() }; } catch (e) { }
    busy = false;
    return text;
  }

  /* ---------- 只读探针：方便调试与自动检查 ---------- */
  function syncProbe() {
    try {
      let p = document.getElementById("vf-probe");
      if (!p) {
        p = document.createElement("div");
        p.id = "vf-probe";
        p.className = "vf-probe hidden";
        document.body.appendChild(p);
      }
      const s = monthStat();
      const g = goalPct();
      p.dataset.bills = String(data.bills.length);
      p.dataset.income = String(s.income);
      p.dataset.expense = String(s.expense);
      p.dataset.balance = String(s.balance);
      p.dataset.recent = String(recentBills(RECENT_DAYS).length);
      p.dataset.goalName = data.goal.name;
      p.dataset.goalTarget = String(g.target);
      p.dataset.goalSaved = String(g.saved);
      p.dataset.goalPct = String(g.pct);
      p.dataset.prompt = promptHint() ? "1" : "0";
    } catch (e) { }
  }

  /* ---------- 主页 ---------- */
  function mount(body) {
    load();
    root = document.createElement("div");
    root.className = "vf-wrap-root";
    body.innerHTML = "";
    body.appendChild(root);
    root.innerHTML = shellHTML();
    const fab = root.querySelector("#vf-fab");
    if (fab) fab.onclick = openBillSheet;
    const goal = root.querySelector("#vf-goal");
    if (goal) goal.onclick = openGoalSheet;
    bindList();
    syncProbe();
  }

  /* ---------- 生命周期 ---------- */
  function teardown() {
    clearTimers();
    [sheetEl, goalEl].forEach(el => { if (el) { try { el.remove(); } catch (e) { } } });
    sheetEl = null; goalEl = null;
    const conf = document.getElementById("vf-confetti");
    if (conf) { try { conf.remove(); } catch (e) { } }
    confettiEl = null;
    const probe = document.getElementById("vf-probe");
    if (probe) { try { probe.remove(); } catch (e) { } }
    busy = false;
    root = null;
  }
  function register() {
    if (!window.AppViews) return;
    window.AppViews.vault = {
      title: "咪嗷金库",
      render(body) {
        body.className = "app-body vf-body";
        // 注意：不覆盖 body 的 padding，由 .vf-wrap 自己控制内边距
        teardown();
        mount(body);
      }
    };
  }
  function boot() {
    load();
    register();
    if (window.App && window.App.renderDesktop) { try { window.App.renderDesktop(); } catch (e) { } }
    const layer = document.getElementById("app-layer");
    if (layer && typeof MutationObserver !== "undefined") {
      const obs = new MutationObserver(() => {
        if (!layer.querySelector(".vf-wrap-root")) { teardown(); obs.disconnect(); }
      });
      obs.observe(layer, { childList: true, subtree: true });
    }
    window.addEventListener("pagehide", teardown);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else setTimeout(boot, 0);

  /* ---------- 导出（供 ai.js 注入与调试自动化） ---------- */
  window.Vault = {
    LS_KEY, CATS, RECENT_DAYS, MAX_AMOUNT,
    get data() { return data; },
    get busy() { return busy; },
    load, save, money, amountOf, fmt, sum,
    monthStat, recentBills, recentText, goalPct, promptHint,
    blowReason, maybeBlow, congratulate, celebrate, draw, teardown,
    openBillSheet, openGoalSheet, delBill,
    // 直接记一笔（自动化验证与外部模块共用；非法金额返回 null）
    addBill(opt) {
      const src = opt || {};
      const amount = amountOf(src.amount);
      if (amount === null) return null;
      const type = src.type === "in" ? "in" : "out";
      const cat = CAT_MAP[src.cat] ? src.cat : (type === "in" ? "salary" : "other");
      const bill = {
        id: A().uid(), type, cat, amount,
        note: String(src.note || "").slice(0, 40),
        ts: Number(src.ts) || Date.now()
      };
      data.bills.unshift(bill);
      data.bills.sort((a, b) => b.ts - a.ts);
      save();
      draw();
      return bill;
    },
    seed(raw) { data = normalize(Object.assign(defaults(), raw || {})); save(); draw(); return true; },
    clear() {
      try { localStorage.removeItem(LS_KEY); } catch (e) { }
      data = defaults();
      save();
      return true;
    }
  };
})();
