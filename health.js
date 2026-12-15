/* ===== health.js —— 咪嗷健康 / 体重管理：体重进度 + 一日三餐热量 + 8 杯水打卡 + 主聊天 AI 深度联动
   · 数据：localStorage 键 miaoHealth_v1（目标设定 + 按日期存每日记录），刷新不丢
   · 红线：所有体重 / 热量都用 Number() 转换，NaN / 负数 / 超限一律拦下，绝不参与计算
   · 食物：不接任何食物数据库，全部由用户手动输入名称 + 估算热量
   · AI 联动：① buildSystem 时把今天健康数据注入 System Prompt（window.Health.promptHint）
             ② 热量超标 / 晚上没喝水时，让 Ta 主动往主聊天发一条关怀消息（ChatKit.pushToContact）
*/
(function () {
  "use strict";

  const LS_KEY = "miaoHealth_v1";
  const CUP_ML = 250;            // 一杯 250ml
  const CUP_GOAL = 8;            // 每天 8 杯达标
  const GOAL_KCAL = 1800;        // 每日推荐摄入（可改）
  const MAX_FOOD_PER_MEAL = 20;  // 单餐最多条数
  const MAX_DAYS = 60;           // 最多保留 60 天记录
  const PUSH_GAP_MS = 3 * 3600000; // 主动关怀最少间隔 3 小时
  const NIGHT_HOUR = 19;         // 19 点后算“晚上”

  const MEALS = [
    { key: "breakfast", name: "早餐", emoji: "🌅" },
    { key: "lunch", name: "午餐", emoji: "🍚" },
    { key: "dinner", name: "晚餐", emoji: "🌇" },
    { key: "snack", name: "加餐", emoji: "🍪" }
  ];

  function A() { return window.App; }
  function esc(s) { return A().esc(s); }
  function toast(msg) { if (A() && A().toast) A().toast(msg); }
  function today() { return new Date().toDateString(); }
  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  function nowHM() { const d = new Date(); return pad2(d.getHours()) + ":" + pad2(d.getMinutes()); }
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

  /* ---------- 数值安全：一律 Number() 转换，非法就返回 null ---------- */
  function num(v) {
    const n = Number(String(v == null ? "" : v).trim());
    return Number.isFinite(n) ? n : null;
  }
  // 体重：20~400kg 之间，保留一位小数
  function numWeight(v) {
    const n = num(v);
    if (n === null || n < 20 || n > 400) return null;
    return Math.round(n * 10) / 10;
  }
  // 热量：0~5000 大卡之间的整数
  function numKcal(v) {
    const n = num(v);
    if (n === null || n < 0 || n > 5000) return null;
    return Math.round(n);
  }
  function kg(n) { return (Math.round(Number(n) * 10) / 10).toFixed(1); }

  /* ---------- 数据层 ---------- */
  let data = null;
  let root = null;
  let sheetEl = null;
  let busy = false;

  function defaults() {
    return {
      startWeight: 0, currentWeight: 0, targetWeight: 0, goalKcal: GOAL_KCAL,
      days: {}, lastPushAt: 0, waterDoneDate: ""
    };
  }
  function normalize(d) {
    const base = defaults();
    const src = (d && typeof d === "object") ? d : {};
    base.startWeight = numWeight(src.startWeight) || 0;
    base.currentWeight = numWeight(src.currentWeight) || 0;
    base.targetWeight = numWeight(src.targetWeight) || 0;
    const gk = numKcal(src.goalKcal);
    base.goalKcal = (gk && gk >= 800 && gk <= 4000) ? gk : GOAL_KCAL;
    base.days = (src.days && typeof src.days === "object") ? src.days : {};
    base.lastPushAt = num(src.lastPushAt) || 0;
    base.waterDoneDate = typeof src.waterDoneDate === "string" ? src.waterDoneDate : "";
    Object.keys(base.days).forEach(k => { base.days[k] = normalizeDay(k, base.days[k]); });
    return base;
  }
  function normalizeDay(date, day) {
    const src = (day && typeof day === "object") ? day : {};
    const out = { date, weight: numWeight(src.weight) || 0, water: 0, foods: {}, kcal: 0 };
    const w = num(src.water);
    out.water = (w === null) ? 0 : Math.max(0, Math.min(CUP_GOAL, Math.floor(w)));
    MEALS.forEach(m => {
      const arr = Array.isArray(src.foods && src.foods[m.key]) ? src.foods[m.key] : [];
      out.foods[m.key] = arr.slice(0, MAX_FOOD_PER_MEAL).map(f => {
        const src2 = f || {};
        const kcal = numKcal(src2.kcal);
        return {
          id: String(src2.id || A().uid()),
          name: String(src2.name || "食物").slice(0, 20),
          kcal: kcal === null ? 0 : kcal,
          ts: num(src2.ts) || Date.now()
        };
      });
    });
    out.kcal = dayKcal(out);
    return out;
  }
  function dayKcal(day) {
    let sum = 0;
    MEALS.forEach(m => {
      const arr = (day && day.foods && day.foods[m.key]) || [];
      arr.forEach(f => {
        const k = num(f && f.kcal);
        if (k !== null && k > 0) sum += k;   // 只有合法数字才参与求和
      });
    });
    return Math.round(sum);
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
      const keys = Object.keys(data.days);
      if (keys.length > MAX_DAYS) {
        keys.sort().slice(0, keys.length - MAX_DAYS).forEach(k => delete data.days[k]);
      }
      localStorage.setItem(LS_KEY, JSON.stringify(data));
      return true;
    } catch (e) {
      toast("本地空间不足，健康数据没保存上");
      return false;
    }
  }
  function day() {
    const t = today();
    if (!data.days[t]) data.days[t] = normalizeDay(t, {});
    return data.days[t];
  }
  // 最近一次记了体重的数值：今天没记就用设定里的当前体重
  function latestWeight() {
    const d = day();
    if (d.weight > 0) return d.weight;
    return data.currentWeight || 0;
  }
  // 进度：初始 → 理想，现在走完了多少（减重与增重都算得通）
  function progress() {
    const start = Number(data.startWeight) || 0;
    const target = Number(data.targetWeight) || 0;
    const cur = Number(latestWeight()) || 0;
    const total = start - target;
    let pct = 0;
    if (cur > 0 && target > 0 && Math.abs(total) >= 0.1) {
      pct = ((start - cur) / total) * 100;
      pct = Math.max(0, Math.min(100, pct));
    } else if (cur > 0 && target > 0 && Math.abs(cur - target) < 0.1) {
      pct = 100;
    }
    return {
      pct: Math.round(pct),
      gap: cur > 0 && target > 0 ? Math.round((cur - target) * 10) / 10 : 0,
      start, target, cur
    };
  }

  /* ---------- 顶部体重展示区（居中大数字 + 右上角铅笔） ---------- */
  function weightCardHTML() {
    const p = progress();
    const has = p.cur > 0 && p.target > 0;
    const gapText = !has ? "先去设定一下体重目标"
      : p.gap > 0 ? "离理想体重还差 <b>" + kg(p.gap) + "</b> kg"
        : p.gap < 0 ? "比理想体重轻 <b>" + kg(Math.abs(p.gap)) + "</b> kg"
          : "正好在理想体重上，太棒了";
    return '<div class="hl-card hl-weight">' +
      '<div class="hl-edit" id="hl-edit" role="button" tabindex="0" aria-label="更新体重；长按可改目标设定">' +
      '<svg class="ico"><use href="#i-edit"/></svg>' +
      '<div class="hl-edit-menu" id="hl-edit-menu" role="menu">' +
      '<div class="hl-edit-item" data-act="update" role="menuitem" tabindex="0">更新今天体重</div>' +
      '<div class="hl-edit-item" data-act="settings" role="menuitem" tabindex="0">体重与目标设定</div>' +
      "</div></div>" +
      '<p class="hl-eyebrow">今日体重手账</p>' +
      '<div class="hl-nums">' +
      '<div class="hl-num"><b id="hl-cur">' + (p.cur > 0 ? kg(p.cur) : "--") + '</b><i>kg · 当前</i></div>' +
      '<svg class="hl-arrow" viewBox="0 0 26 14" aria-hidden="true"><path d="M1 7h21M17 2l5 5-5 5"/></svg>' +
      '<div class="hl-num goal"><b id="hl-goal">' + (p.target > 0 ? kg(p.target) : "--") + '</b><i>kg · 目标</i></div>' +
      "</div>" +
      '<div class="hl-bar" role="progressbar" aria-label="减重进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + p.pct + '">' +
      '<i class="hl-bar-fill" id="hl-bar-fill" style="width:' + p.pct + '%"></i></div>' +
      '<div class="hl-wmeta"><span id="hl-gap">' + gapText + "</span>" +
      '<span>已完成 <b id="hl-pct">' + p.pct + "</b>%</span></div>" +
      '<div class="hl-wsub">初始 ' + (p.start > 0 ? kg(p.start) : "--") + " kg · 每天最多降 0.5 kg 更健康</div>" +
      "</div>";
  }

  /* ---------- 今日总热量 ---------- */
  function kcalBarHTML() {
    const d = day();
    const goal = Number(data.goalKcal) || GOAL_KCAL;
    const total = Number(d.kcal) || 0;
    const pct = Math.max(0, Math.min(100, goal > 0 ? Math.round(total / goal * 100) : 0));
    const over = total > goal;
    return '<div class="hl-card hl-kcal">' +
      '<div class="hl-krow"><span class="hl-klabel">今日总摄入</span>' +
      '<span class="hl-knum"><b id="hl-kcal">' + total + "</b> / " + goal + " 大卡</span></div>" +
      '<div class="hl-kbar"><i id="hl-kcal-fill" class="' + (over ? "over" : "") + '" style="width:' + pct + '%"></i></div>' +
      '<div class="hl-ktip" id="hl-ktip">' +
      (total <= 0 ? "今天还没记吃的" : over ? "已超出 " + (total - goal) + " 大卡，晚上稍微动一动" : "还能吃 " + (goal - total) + " 大卡，省着点用") +
      "</div></div>";
  }

  /* ---------- 四餐：整张卡片可点，右侧精致圆形渐变加号 ---------- */
  function mealHTML(m) {
    const d = day();
    const arr = d.foods[m.key] || [];
    const sum = arr.reduce((s, f) => s + (Number(f.kcal) || 0), 0);
    return '<div class="hl-meal" data-meal="' + m.key + '" role="button" tabindex="0" aria-label="记一笔' + m.name + '">' +
      '<div class="hl-mhead"><span class="hl-mname">' + m.emoji + " " + m.name + "</span>" +
      '<span class="hl-mkcal">' + sum + ' 大卡</span>' +
      '<div class="hl-add" data-act="add" aria-hidden="true"><svg class="ico"><use href="#i-plus"/></svg></div></div>' +
      (arr.length
        ? '<div class="hl-foods">' + arr.map(f =>
          '<span class="hl-food"><span>' + esc(f.name) + "</span><b>" + (Number(f.kcal) || 0) + "</b>" +
          '<div class="hl-fdel" data-del="' + esc(f.id) + '" role="button" tabindex="0" aria-label="删除"><svg class="ico"><use href="#i-close"/></svg></div></span>'
        ).join("") + "</div>"
        : '<div class="hl-mempty">未记录</div>') +
      "</div>";
  }

  /* ---------- 8 个水杯：无框线框 + 水波填充 ---------- */
  function cupsHTML() {
    const d = day();
    const w = Math.max(0, Math.min(CUP_GOAL, Number(d.water) || 0));
    let cups = "";
    for (let i = 0; i < CUP_GOAL; i++) {
      cups += '<div class="hl-cup' + (i < w ? " on" : "") + '" data-cup="' + i + '" role="button" tabindex="0" aria-label="第' + (i + 1) + '杯水">' +
        '<i class="hl-cup-wave"></i><svg class="ico"><use href="#i-cup"/></svg></div>';
    }
    return '<div class="hl-card hl-water">' +
      '<div class="hl-wcount"><span class="drop">\ud83d\udca7</span>' +
      '<b id="hl-water">' + w + "</b><i>/ " + CUP_GOAL + " 杯 · " + (w * CUP_ML) + " ml</i></div>" +
      '<div class="hl-cups" id="hl-cups">' + cups + "</div>" +
      '<div class="hl-wtip" id="hl-wtip">' +
      (w >= CUP_GOAL ? "今日喝水达标啦！" : "点一下点亮一个杯子，长按可以取消") +
      "</div></div>";
  }

  function shellHTML() {
    return '<div class="hl-root">' + weightCardHTML() + kcalBarHTML() +
      '<div class="hl-meals" id="hl-meals">' + MEALS.map(mealHTML).join("") + "</div>" +
      cupsHTML() +
      '<div class="hl-note" id="hl-note">热量全部自己填，系统不联网查食物库；Ta 会在聊天里看到今天这些数据。</div>' +
      '<div class="hl-fab" id="hl-fab" role="button" tabindex="0" aria-label="玩法说明">?</div>' +
      "</div>";
  }

  /* ---------- 局部刷新（不整页重绘，避免弹层丢失） ---------- */
  function patchTop() {
    if (!root) return;
    const p = progress();
    const cur = root.querySelector("#hl-cur");
    if (cur) cur.textContent = p.cur > 0 ? kg(p.cur) : "--";
    const goal = root.querySelector("#hl-goal");
    if (goal) goal.textContent = p.target > 0 ? kg(p.target) : "--";
    const fill = root.querySelector("#hl-bar-fill");
    if (fill) fill.style.width = p.pct + "%";
    const bar = root.querySelector(".hl-bar");
    if (bar) bar.setAttribute("aria-valuenow", String(p.pct));
    const pctEl = root.querySelector("#hl-pct");
    if (pctEl) pctEl.textContent = String(p.pct);
    const gap = root.querySelector("#hl-gap");
    if (gap) {
      gap.innerHTML = p.gap > 0 ? "离理想体重还差 <b>" + kg(p.gap) + "</b> kg"
        : p.gap < 0 ? "比理想体重轻 <b>" + kg(Math.abs(p.gap)) + "</b> kg"
          : (p.cur > 0 && p.target > 0 ? "正好在理想体重上，太棒了" : "先去设定一下体重目标");
    }
  }
  function patchKcal() {
    if (!root) return;
    const d = day();
    const goal = Number(data.goalKcal) || GOAL_KCAL;
    const total = Number(d.kcal) || 0;
    const pct = Math.max(0, Math.min(100, goal > 0 ? Math.round(total / goal * 100) : 0));
    const numEl = root.querySelector("#hl-kcal");
    if (numEl) numEl.textContent = String(total);
    const fill = root.querySelector("#hl-kcal-fill");
    if (fill) { fill.style.width = pct + "%"; fill.classList.toggle("over", total > goal); }
    const tip = root.querySelector("#hl-ktip");
    if (tip) {
      tip.textContent = total <= 0 ? "今天还没记吃的"
        : total > goal ? "已超出 " + (total - goal) + " 大卡，晚上稍微动一动"
          : "还能吃 " + (goal - total) + " 大卡，省着点用";
    }
  }
  function patchMeals() {
    if (!root) return;
    const box = root.querySelector("#hl-meals");
    if (!box) return;
    box.innerHTML = MEALS.map(mealHTML).join("");
    bindMeals();
  }
  function patchWater() {
    if (!root) return;
    const d = day();
    const w = Math.max(0, Math.min(CUP_GOAL, Number(d.water) || 0));
    root.querySelectorAll(".hl-cup").forEach((el, i) => el.classList.toggle("on", i < w));
    const numEl = root.querySelector("#hl-water");
    if (numEl) numEl.textContent = String(w);
    const unit = root.querySelector(".hl-wcount i");
    if (unit) unit.textContent = "/ " + CUP_GOAL + " 杯 · " + (w * CUP_ML) + " ml";
    const tip = root.querySelector("#hl-wtip");
    if (tip) tip.textContent = w >= CUP_GOAL ? "今日喝水达标啦！" : "点一下点亮一个杯子，长按可以取消";
  }
  function draw() {
    if (!root || !root.isConnected) return;
    patchTop();
    patchKcal();
    patchMeals();
    patchWater();
    syncProbe();
  }

  /* ---------- 设置：初始 / 当前 / 理想体重 + 每日热量目标 ---------- */
  function openSettings() {
    if (sheetEl && sheetEl.isConnected) return;
    const mask = document.createElement("div");
    mask.className = "hl-sheet-mask";
    mask.innerHTML =
      '<div class="hl-sheet">' +
      '<div class="hl-sheet-head"><h3>健康小设定</h3><div class="hl-sheet-close" role="button" tabindex="0" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></div></div>' +
      '<div class="hl-form">' +
      '<label>初始体重（kg）<input type="number" inputmode="decimal" id="hl-start" step="0.1" min="20" max="400" placeholder="例如：65.5" value="' + (data.startWeight > 0 ? kg(data.startWeight) : "") + '"/></label>' +
      '<label>当前体重（kg）<input type="number" inputmode="decimal" id="hl-now" step="0.1" min="20" max="400" placeholder="例如：62.0" value="' + (data.currentWeight > 0 ? kg(data.currentWeight) : "") + '"/></label>' +
      '<label>理想体重（kg）<input type="number" inputmode="decimal" id="hl-target" step="0.1" min="20" max="400" placeholder="例如：55.0" value="' + (data.targetWeight > 0 ? kg(data.targetWeight) : "") + '"/></label>' +
      '<label>每日热量目标（大卡）<input type="number" inputmode="numeric" id="hl-goal" step="50" min="800" max="4000" placeholder="例如：1800" value="' + (Number(data.goalKcal) || GOAL_KCAL) + '"/></label>' +
      '<p class="hl-tip">只填数字，填字母会提示你重填。进度按（初始 → 理想）算，减重增重都支持。</p>' +
      '<div class="hl-send" data-act="save" role="button" tabindex="0">保存设定</div>' +
      "</div></div>";
    document.body.appendChild(mask);
    sheetEl = mask;
    const close = () => { if (mask.isConnected) mask.remove(); if (sheetEl === mask) sheetEl = null; };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector(".hl-sheet-close").onclick = close;
    mask.querySelector('[data-act="save"]').onclick = () => {
      const start = numWeight(mask.querySelector("#hl-start").value);
      const now = numWeight(mask.querySelector("#hl-now").value);
      const target = numWeight(mask.querySelector("#hl-target").value);
      const goal = numKcal(mask.querySelector("#hl-goal").value);
      if (start === null) { toast("初始体重要填 20~400 之间的数字"); return; }
      if (now === null) { toast("当前体重要填数字 20~400 之间的数字"); return; }
      if (target === null) { toast("理想体重要填数字 20~400 之间的数字"); return; }
      if (goal === null || goal < 800 || goal > 4000) { toast("每日热量目标填 800~4000 大卡"); return; }
      if (Math.abs(start - target) < 0.1) { toast("初始和理想体重一样，进度就没得算啦"); return; }
      data.startWeight = start;
      data.currentWeight = now;
      data.targetWeight = target;
      data.goalKcal = goal;
      const d = day();
      d.weight = now;
      save();
      close();
      draw();
      toast("设定已保存");
    };
  }

  /* ---------- 更新今天的体重 ---------- */
  function openWeightSheet() {
    if (sheetEl && sheetEl.isConnected) return;
    const d = day();
    const mask = document.createElement("div");
    mask.className = "hl-sheet-mask";
    mask.innerHTML =
      '<div class="hl-sheet">' +
      '<div class="hl-sheet-head"><h3>更新今天的体重</h3><div class="hl-sheet-close" role="button" tabindex="0" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></div></div>' +
      '<div class="hl-form">' +
      '<label>今天早上的真实体重（kg）<input type="number" inputmode="decimal" id="hl-w-in" step="0.1" min="20" max="400" placeholder="例如：61.8" value="' + (d.weight > 0 ? kg(d.weight) : (data.currentWeight > 0 ? kg(data.currentWeight) : "")) + '"/></label>' +
      '<p class="hl-tip">现在 <b>' + (latestWeight() > 0 ? kg(latestWeight()) : "--") + "</b> kg · 理想 <b>" +
      (data.targetWeight > 0 ? kg(data.targetWeight) : "--") + "</b> kg。每天同一时间称最准。</p>" +
      '<div class="hl-send" data-act="ok" role="button" tabindex="0">更新体重</div>' +
      "</div></div>";
    document.body.appendChild(mask);
    sheetEl = mask;
    const close = () => { if (mask.isConnected) mask.remove(); if (sheetEl === mask) sheetEl = null; };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector(".hl-sheet-close").onclick = close;
    const input = mask.querySelector("#hl-w-in");
    mask.querySelector('[data-act="ok"]').onclick = () => {
      const v = numWeight(input.value);
      if (v === null) { toast("体重得是 20~400 之间的数字哦"); return; }
      const prev = latestWeight();
      if (prev > 0 && v - prev > 1.5) { toast("一下子重了 " + kg(v - prev) + " kg，确认没填错？"); }
      const d2 = day();
      d2.weight = v;
      data.currentWeight = v;
      // 目标还没定：顺手把初始体重补上，否则进度条永远算不出来
      if (!(data.startWeight > 0)) data.startWeight = v;
      save();
      close();
      draw();
      toast("体重已更新到 " + kg(v) + " kg");
      maybeCare("weight");
    };
    later(() => { try { input.focus(); } catch (e) { } }, 80);
  }

  /* ---------- 添加食物（名称 + 估算热量，不查任何数据库） ---------- */
  function openFoodSheet(mealKey) {
    const meal = MEALS.find(m => m.key === mealKey) || MEALS[0];
    if (sheetEl && sheetEl.isConnected) return;
    const mask = document.createElement("div");
    mask.className = "hl-sheet-mask";
    mask.innerHTML =
      '<div class="hl-sheet">' +
      '<div class="hl-sheet-head"><h3>记一笔' + meal.name + "</h3>" +
      '<div class="hl-sheet-close" role="button" tabindex="0" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></div></div>' +
      '<div class="hl-form">' +
      '<label>食物名称<input type="text" id="hl-f-name" maxlength="20" placeholder="例如：鸡蛋灌饼"/></label>' +
      '<label>估算热量（大卡）<input type="number" inputmode="numeric" id="hl-f-kcal" step="10" min="0" max="5000" placeholder="例如：350"/></label>' +
      '<div class="hl-chips">' +
      ["鸡蛋", "牛奶", "豆浆", "米饭", "炸鸡", "麻辣烫", "沙拉", "奶茶", "苹果", "鸡胸肉"].map(n =>
        '<div class="hl-chip" data-name="' + n + '" role="button" tabindex="0">' + n + "</div>").join("") +
      "</div>" +
      '<p class="hl-tip">热量自己估个大概就行，不用精确；系统不联网查食物库。</p>' +
      '<div class="hl-send" data-act="ok" role="button" tabindex="0">记到' + meal.name + "</div>" +
      "</div></div>";
    document.body.appendChild(mask);
    sheetEl = mask;
    const close = () => { if (mask.isConnected) mask.remove(); if (sheetEl === mask) sheetEl = null; };
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector(".hl-sheet-close").onclick = close;
    const nameEl = mask.querySelector("#hl-f-name");
    mask.querySelectorAll(".hl-chip").forEach(ch => {
      ch.onclick = () => { nameEl.value = ch.dataset.name; try { nameEl.focus(); } catch (e) { } };
    });
    mask.querySelector('[data-act="ok"]').onclick = () => {
      const name = String(nameEl.value || "").trim().slice(0, 20);
      const kcal = numKcal(mask.querySelector("#hl-f-kcal").value);
      if (!name) { toast("先写个食物名称"); return; }
      if (kcal === null) { toast("热量要填 0~5000 之间的数字"); return; }
      const d = day();
      if (!Array.isArray(d.foods[meal.key])) d.foods[meal.key] = [];
      if (d.foods[meal.key].length >= MAX_FOOD_PER_MEAL) { toast("这一餐记太多了，先删几样"); return; }
      d.foods[meal.key].push({ id: A().uid(), name, kcal, ts: Date.now() });
      d.kcal = dayKcal(d);
      save();
      close();
      draw();
      toast("已记下：" + name + " " + kcal + " 大卡");
      maybeCare("food");
    };
  }

  function delFood(mealKey, id) {
    const d = day();
    const arr = d.foods[mealKey];
    if (!Array.isArray(arr)) return;
    const hit = arr.find(f => f.id === id);
    d.foods[mealKey] = arr.filter(f => f.id !== id);
    d.kcal = dayKcal(d);
    save();
    draw();
    toast(hit ? "已删掉" + hit.name : "已删除");
  }

  /* ---------- 喝水：点一个亮一个，长按取消 ---------- */
  function addWater() {
    const d = day();
    const w = Math.max(0, Math.min(CUP_GOAL, Number(d.water) || 0));
    if (w >= CUP_GOAL) { toast("今天 " + CUP_GOAL + " 杯已经喝满啦"); return; }
    d.water = w + 1;
    save();
    patchWater();
    syncProbe();
    if (d.water >= CUP_GOAL) {
      toast("今日喝水达标啦！");
      if (data.waterDoneDate !== today()) { data.waterDoneDate = today(); save(); }
      bounceCups();
      maybeCare("water");
    } else {
      toast("喝了一杯（" + CUP_ML + "ml），已点亮 " + d.water + " 个杯子");
    }
  }
  function cancelWater(idx) {
    const d = day();
    const w = Math.max(0, Math.min(CUP_GOAL, Number(d.water) || 0));
    if (w <= 0) { toast("今天还没喝水呢"); return; }
    // 长按任意杯子都取消最后一杯：倒序取消，符合“喝到第几杯”的直觉
    d.water = Math.max(0, Math.min(w, idx + 1) - 1);
    save();
    patchWater();
    syncProbe();
    toast("已取消一杯，现在 " + d.water + " 杯");
  }
  function bounceCups() {
    if (!root) return;
    root.querySelectorAll(".hl-cup.on").forEach((el, i) => {
      el.classList.remove("pop");
      void el.offsetWidth;
      later(() => { el.classList.add("pop"); }, i * 60);
    });
  }
  function bindCups() {
    if (!root) return;
    root.querySelectorAll(".hl-cup").forEach(el => {
      const idx = Number(el.dataset.cup) || 0;
      let press = null, longFired = false;
      const down = () => {
        longFired = false;
        press = later(() => { longFired = true; cancelWater(idx); }, 550);
      };
      const up = () => {
        if (press) { clearTimeout(press); press = null; }
        // 短按交给随后的 click 处理，避免 pointerup + click 重复计数
        if (longFired) { longFired = false; }
      };
      const cancel = () => { if (press) { clearTimeout(press); press = null; } };
      el.addEventListener("pointerdown", down);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", cancel);
      el.addEventListener("pointerleave", cancel);
      // 自动化环境只派发 click：由 click 自己完成“点一杯”，避免与 pointerup 重复计数
      el.addEventListener("click", () => { if (longFired) { longFired = false; return; } addWater(); });
    });
  }

  /* ---------- 餐次绑定：整张卡片可点，删除按钮单独处理 ---------- */
  function bindMeals() {
    if (!root) return;
    root.querySelectorAll(".hl-meal").forEach(card => {
      const key = card.dataset.meal;
      card.onclick = () => openFoodSheet(key);
      card.querySelectorAll(".hl-fdel").forEach(btn => {
        btn.onclick = ev => { ev.stopPropagation(); delFood(key, btn.dataset.del); };
      });
    });
  }

  /* ---------- 悬浮 ? 提示：展开 / 收起底部说明 ---------- */
  function bindNote() {
    if (!root) return;
    const fab = root.querySelector("#hl-fab");
    const note = root.querySelector("#hl-note");
    if (!fab || !note) return;
    fab.onclick = () => { note.classList.toggle("on"); };
    note.onclick = () => { note.classList.remove("on"); };
  }

  /* ---------- 主页 ---------- */
  function mount(body) {
    load();
    root = document.createElement("div");
    root.className = "hl-wrap";
    body.innerHTML = "";
    body.appendChild(root);
    root.innerHTML = shellHTML();
    const edit = root.querySelector("#hl-edit");
    const menu = root.querySelector("#hl-edit-menu");
    if (edit && menu) {
      const closeMenu = () => menu.classList.remove("on");
      edit.onclick = () => menu.classList.toggle("on");
      menu.querySelectorAll("[data-act]").forEach(item => {
        item.onclick = ev => {
          ev.stopPropagation();
          closeMenu();
          if (item.dataset.act === "settings") openSettings(); else openWeightSheet();
        };
      });
      // 点其地方就收起小菜单
      root.addEventListener("click", ev => { if (!edit.contains(ev.target)) closeMenu(); });
    }
    bindMeals();
    bindCups();
    bindNote();
    syncProbe();
    // 首次进来还没设定目标：直接弹设置，别让用户对着空进度条发呆
    if (!(data.startWeight > 0 && data.targetWeight > 0)) later(openSettings, 260);
  }

  /* ---------- 只读探针 探针，方便调试与自动检查 ---------- */
  function syncProbe() {
    try {
      let p = document.getElementById("hl-probe");
      if (!p) {
        p = document.createElement("div");
        p.id = "hl-probe";
        p.className = "hl-probe hidden";
        document.body.appendChild(p);
      }
      const d = day();
      const pr = progress();
      p.dataset.weight = String(latestWeight());
      p.dataset.target = String(Number(data.targetWeight) || 0);
      p.dataset.start = String(Number(data.startWeight) || 0);
      p.dataset.pct = String(pr.pct);
      p.dataset.gap = String(pr.gap);
      p.dataset.kcal = String(Number(d.kcal) || 0);
      p.dataset.goalKcal = String(Number(data.goalKcal) || GOAL_KCAL);
      p.dataset.over = String((Number(d.kcal) || 0) > (Number(data.goalKcal) || GOAL_KCAL) ? 1 : 0);
      p.dataset.water = String(Number(d.water) || 0);
      p.dataset.foods = String(MEALS.reduce((s, m) => s + ((d.foods[m.key] || []).length), 0));
      p.dataset.prompt = promptHint() ? "1" : "0";
      p.dataset.pushed = String((A().state && A().state.contacts || []).length ? 1 : 0);
    } catch (e) { }
  }

  /* ---------- AI 联动 ①：注入主聊天 System Prompt ---------- */
  function mealText(d) {
    const parts = [];
    MEALS.forEach(m => {
      const arr = d.foods[m.key] || [];
      if (!arr.length) return;
      const sum = arr.reduce((s, f) => s + (Number(f.kcal) || 0), 0);
      parts.push(m.name + "（" + arr.slice(0, 4).map(f => f.name + (Number(f.kcal) || 0) + "大卡").join("、") +
        (arr.length > 4 ? "等" + arr.length + "样" : "") + "，共" + sum + "大卡）");
    });
    return parts.length ? parts.join("；") : "还没记吃的";
  }
  function promptHint() {
    if (!data) load();
    const d = day();
    const w = latestWeight();
    if (!(w > 0)) return "";
    const target = Number(data.targetWeight) || 0;
    const goal = Number(data.goalKcal) || GOAL_KCAL;
    const total = Number(d.kcal) || 0;
    const water = Math.max(0, Math.min(CUP_GOAL, Number(d.water) || 0));
    const gap = target > 0 ? Math.round((w - target) * 10) / 10 : 0;
    const pr = progress();
    return "【系统提示：用户今天的健康打卡数据（咪嗷健康模块实时同步）】\n" +
      "用户今天的体重是" + kg(w) + "kg，理想目标是" + (target > 0 ? kg(target) + "kg" : "还没设定") +
      "，还差" + (gap > 0 ? kg(gap) + "kg" : gap < 0 ? "比目标轻" + kg(Math.abs(gap)) + "kg" : "正好达标") +
      "，减重进度已完成" + pr.pct + "%。" +
      "今天已经吃了：" + mealText(d) + "。今日总热量" + total + "大卡（推荐" + goal + "大卡，" +
      (total > goal ? "已超出" + (total - goal) + "大卡" : "还剩" + Math.max(0, goal - total) + "大卡额度") + "），喝了" + water + "杯水（目标" + CUP_GOAL + "杯）。" +
      "如果聊天中用户提到了饿、渴、嘴馋、吃东西、体重、减肥、运动，或者你觉得气氛合适，请结合这些数据对" + callUser() +
      "进行关心、督促或心疼（这里写出称呼只是告诉你对面是谁，绝对不要因此每句都叫名字）。不要像机器一样报数据，要像真人伴侣一样自然地提一句，禁止动作描写，不要自称AI。";
  }

  /* ---------- AI 联动 ②：主动关怀（热量超标 / 晚上没喝水） ---------- */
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
  function careReason() {
    const d = day();
    const goal = Number(data.goalKcal) || GOAL_KCAL;
    const total = Number(d.kcal) || 0;
    const water = Math.max(0, Math.min(CUP_GOAL, Number(d.water) || 0));
    const hour = new Date().getHours();
    if (total > goal) {
      return "今天摄入" + total + "大卡，已经超过推荐" + goal + "大卡（超出" + (total - goal) + "大卡）";
    }
    if (hour >= NIGHT_HOUR && water < CUP_GOAL) {
      return "现在已经是晚上" + nowHM() + "，今天只喝了" + water + "杯水（目标" + CUP_GOAL + "杯）";
    }
    return "";
  }
  function fallbackCare(reason) {
    if (/超过推荐/.test(reason)) {
      return "今天吃的好多哦，要不要下楼散散步？我陪你。";
    }
    if (/只喝了/.test(reason)) {
      return "都这个点才喝了" + Math.max(0, Math.min(CUP_GOAL, Number(day().water) || 0)) + "杯水，去倒一杯嘛，我看着你喝。";
    }
    return "今天有没有好好吃饭呀，别亏待自己的胃。";
  }
  async function requestCare(reason) {
    const prompt = "你是【" + personaName() + "】。用户今天的健康打卡情况：" + reason + "。" +
      "请主动发一条消息关心、督促或心疼" + callUser() + "，可以提议一起散步、少喝一杯奶茶、早点睡。" +
      "要求：像真人伴侣一样口语化，30 字以内，绝对不要照抄数字报表，不要动作描写，不要自称AI。";
    let text = "";
    try {
      if (aiAvailable()) {
        text = String(await window.AI.generateNoteReply(prompt, [
          { role: "system", content: prompt },
          { role: "user", content: "主动关心一下我今天的饮食和喝水吧。" }
        ])).slice(0, 120);
      }
    } catch (e) { text = ""; }
    if (!text) text = fallbackCare(reason);
    pushText("ta", text);
    return text;
  }
  // 触发主动关怀：同一原因一天最多一次，两次之间至少隔 3 小时
  async function maybeCare(kind) {
    if (busy) return "";
    const reason = careReason();
    if (!reason) return "";
    const t = today();
    const key = "hl_care_" + t;
    let fired = [];
    try { fired = JSON.parse(localStorage.getItem(key) || "[]"); } catch (e) { fired = []; }
    if (!Array.isArray(fired)) fired = [];
    if (fired.indexOf(reason) >= 0) return "";
    if (Date.now() - (Number(data.lastPushAt) || 0) < PUSH_GAP_MS) return "";
    busy = true;
    fired.push(reason);
    try { localStorage.setItem(key, JSON.stringify(fired.slice(-6))); } catch (e) { }
    data.lastPushAt = Date.now();
    save();
    try {
      const text = await requestCare(reason);
      try { window.__healthCare = { kind: kind || "", reason, text, ts: Date.now() }; } catch (e) { }
      busy = false;
      return text;
    } catch (e) { busy = false; return ""; }
  }

  /* ---------- 生命周期 ---------- */
  function teardown() {
    clearTimers();
    if (sheetEl) { try { sheetEl.remove(); } catch (e) { } sheetEl = null; }
    const probe = document.getElementById("hl-probe");
    if (probe) { try { probe.remove(); } catch (e) { } }
    busy = false;
    root = null;
  }
  function register() {
    if (!window.AppViews) return;
    window.AppViews.health = {
      title: "咪嗷健康",
      render(body) {
        body.className = "app-body hl-body";
        body.style.padding = "0";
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
        if (!layer.querySelector(".hl-wrap")) { teardown(); obs.disconnect(); }
      });
      obs.observe(layer, { childList: true, subtree: true });
    }
    window.addEventListener("pagehide", teardown);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else setTimeout(boot, 0);

  /* ---------- 导出（供 ai.js 注入与调试自动化） ---------- */
  window.Health = {
    LS_KEY, CUP_ML, CUP_GOAL, GOAL_KCAL, MEALS,
    get data() { return data; },
    get busy() { return busy; },
    load, save, day, dayKcal, latestWeight, progress, num, numWeight, numKcal,
    promptHint, careReason, maybeCare, requestCare, draw, teardown,
    addWater, cancelWater, openSettings, openWeightSheet, openFoodSheet,
    seed(raw) { data = normalize(Object.assign(defaults(), raw || {})); save(); draw(); return true; },
    clear() {
      try { localStorage.removeItem(LS_KEY); } catch (e) { }
      data = defaults();
      save();
      return true;
    }
  };
})();
