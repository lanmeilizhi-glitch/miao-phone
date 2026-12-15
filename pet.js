/* ===== pet.js —— 桌面电子宠物养成：petData / 亲密币结算 / 桌面组件 / 宠物 App / 聊天联动 ===== */
(function () {
  "use strict";

  const LS_KEY = "petData_v1";
  const DAY = 86400000;
  const RUNAWAY_MS = 72 * 3600000;   // 超过 72 小时没被照顾 → 离家出走
  const ADOPT_WAIT_MS = 7 * DAY;     // 出走后需等 7 天才能重新领养
  const COST_FEED = 2, COST_BATH = 2, COST_TOY = 3;
  const REWARD_ONE = 5, REWARD_BOTH = 6;

  // 12 种可选宠物
  const PET_TYPES = [
    { key: "cat", emoji: "🐱", name: "小猫" },
    { key: "dog", emoji: "🐶", name: "小狗" },
    { key: "fox", emoji: "🦊", name: "狐狸" },
    { key: "bear", emoji: "🐻", name: "小熊" },
    { key: "panda", emoji: "🐼", name: "熊猫" },
    { key: "rabbit", emoji: "🐰", name: "兔子" },
    { key: "pig", emoji: "🐷", name: "小猪" },
    { key: "frog", emoji: "🐸", name: "青蛙" },
    { key: "hamster", emoji: "🐹", name: "仓鼠" },
    { key: "penguin", emoji: "🐧", name: "企鹅" },
    { key: "koala", emoji: "🐨", name: "考拉" },
    { key: "chick", emoji: "🐥", name: "小鸡" }
  ];
  const TOYS = ["🎾", "🧶", "🪀", "🎈", "🧸", "🪁", "🛴", "⚽"];

  function A() { return window.App; }
  function esc(s) { return A().esc(s); }
  function today() { return new Date().toDateString(); }
  function typeOf(key) {
    for (const t of PET_TYPES) { if (t.key === key) return t; }
    return PET_TYPES[0];
  }

  // ---------- 数据读写（独立 localStorage 键，损坏时回退默认） ----------
  function defaults() {
    return {
      petType: "cat",
      petName: "小团",
      roleNames: { user: "爸爸", char: "妈妈" },
      coins: 10,
      lastUserTouch: 0,
      lastCharTouch: 0,
      lastCareDate: "",
      status: "正常",
      runawayAt: 0,
      toy: "",
      toyCount: 0,
      settledDate: "",
      userTouchDate: "",
      charTouchDate: "",
      autoFedDate: "",
      mood: "",
      // 首次领养标记：种类只在第一次选择时可选，之后不可更换
      adopted: false
    };
  }
  function normalize(d) {
    const base = defaults();
    for (const k in base) if (d[k] === undefined) d[k] = base[k];
    if (typeof d.coins !== "number" || isNaN(d.coins) || d.coins < 0) d.coins = 0;
    if (d.status !== "离家出走") d.status = "正常";
    if (!d.roleNames || typeof d.roleNames !== "object") d.roleNames = { user: "爸爸", char: "妈妈" };
    if (!d.petType) d.petType = "cat";
    if (typeof d.adopted !== "boolean") d.adopted = true;
    return d;
  }
  function load() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return defaults();
      return normalize(JSON.parse(raw));
    } catch (e) { return defaults(); }
  }
  let data = load();
  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(data)); }
    catch (e) { if (A() && A().toast) A().toast("宠物数据保存失败，存储空间可能不足"); }
  }

  // ---------- 状态判定 ----------
  function isRunaway() { return data.status === "离家出走"; }
  function userTouchedToday() { return data.userTouchDate === today(); }
  // 是否已经完成过首次领养（未完成时宠物 App 先展示选宠物界面）
  function hasPet() { return !!data.adopted; }
  function charTouchedToday() { return data.charTouchDate === today(); }

  // 打开小手机 / 初始化时检查离家出走（时间戳毫秒差，不写死月份）
  function checkRunaway() {
    if (isRunaway()) return false;
    if (!data.lastCareDate) { data.lastCareDate = today(); save(); return false; }
    const last = new Date(data.lastCareDate + "T12:00:00");
    const ref = isNaN(last.getTime()) ? Date.now() : last.getTime();
    if (Date.now() - ref > RUNAWAY_MS) {
      data.status = "离家出走";
      data.runawayAt = Date.now();
      data.mood = "";
      save();
      return true;
    }
    return false;
  }
  // 出走后需等 7 天才能重新领养
  function adoptReady() { return !isRunaway() || (data.runawayAt > 0 && Date.now() - data.runawayAt >= ADOPT_WAIT_MS); }
  function adoptLeftText() {
    const left = ADOPT_WAIT_MS - (Date.now() - (data.runawayAt || Date.now()));
    if (left <= 0) return "现在可以重新领养了";
    return "还要等 " + Math.ceil(left / DAY) + " 天才能重新领养";
  }

  // ---------- 每日亲密币结算（单方 5；双方 6 + 自动喂食免扣币） ----------
  function settleDay() {
    const t = today();
    if (!hasPet()) return null;
    if (data.settledDate === t) return null;
    if (isRunaway()) { data.settledDate = t; save(); return null; }
    const u = data.userTouchDate === t, c = data.charTouchDate === t;
    let res = null;
    if (u && c) {
      data.coins += REWARD_BOTH;
      data.autoFedDate = t;
      data.lastCareDate = t;          // 自动完成当天的喂食，算作已被照顾
      res = { both: true, coins: REWARD_BOTH };
    } else if (u || c) {
      data.coins += REWARD_ONE;
      res = { both: false, coins: REWARD_ONE };
    }
    data.settledDate = t;
    save();
    return res;
  }

  // 结算提示：桌面组件与聊天里都可能出现，同一天同一结果只弹一次
  let lastSettleToast = "";
  function announce(res, where) {
    if (!res) return;
    const key = today() + "|" + (res.both ? "both" : "one") + "|" + (where || "");
    if (lastSettleToast === key) return;
    lastSettleToast = key;
    const msg = res.both
      ? "双方今天都摸过【" + data.petName + "】，奖励 " + res.coins + " 亲密币，今天的饭也自动喂好啦"
      : "今天只有一个人摸过【" + data.petName + "】，奖励 " + res.coins + " 亲密币";
    say(msg);
  }

  // 扣币：先判断余额是否充足
  function spend(cost) {
    if (isRunaway()) { say("宝宝出门流浪了，先把它找回来吧"); return false; }
    if (data.coins < cost) {
      // 先写可见提示，再走 toast，避免后续重绘覆盖提示节点
      mirror._toast = "亲密度不足，多聊聊天吧~";
      mirror._seq = (mirror._seq || 0) + 1;
      mirror();
      if (A() && A().toast) A().toast("亲密度不足，多聊聊天吧~");
      return false;
    }
    data.coins -= cost;
    mirror._spend = (mirror._spend || 0) + cost;
    return true;
  }

  // ---------- 互动动作 ----------
  function petByUser() {
    if (isRunaway()) { say("宝宝出门流浪了…"); return false; }
    if (userTouchedToday()) { say("今天已经摸过啦，明天再来吧"); return false; }
    data.lastUserTouch = Date.now();
    data.userTouchDate = today();
    const res = settleDay();
    save();
    announce(res, "pet");
    say("摸摸 " + typeOf(data.petType).emoji + " " + data.petName + " 的头，它眯起了眼睛");
    refresh();
    return true;
  }
  function charTouchPet() {
    if (isRunaway()) return false;
    data.lastCharTouch = Date.now();
    data.charTouchDate = today();
    const res = settleDay();
    save();
    announce(res, "chat");
    return true;
  }
  function feedPet() {
    if (!spend(COST_FEED)) return false;
    data.lastCareDate = today();
    data.mood = "eating";
    save();
    say("喂了一口小肉干，" + data.petName + " 吃得津津有味");
    refresh("eating");
    return true;
  }
  function bathPet() {
    if (!spend(COST_BATH)) return false;
    data.lastCareDate = today();
    data.mood = "bath";
    save();
    say("洗得香喷喷，" + data.petName + " 甩了你一身水");
    refresh("bath");
    return true;
  }
  function buyToy() {
    if (!spend(COST_TOY)) return false;
    data.toy = TOYS[data.toyCount % TOYS.length];
    data.toyCount++;
    save();
    say("买了新玩具 " + data.toy + "，已经放在它头顶啦");
    refresh();
    return true;
  }
  // 重新领养：清空之前的亲密度积累，重新开始
  function adoptNew() {
    if (!adoptReady()) { say(adoptLeftText()); return false; }
    const fresh = defaults();
    // 出走后重新领养相当于重新开始，种类需要重新选一次
    fresh.petName = data.petName;
    fresh.roleNames = data.roleNames;
    fresh.adopted = false;
    data = fresh;
    save();
    refresh();
    return true;
  }
  // 首次领养：只有这里允许写入 petType，之后中途不可更换种类
  function adoptFirst(next) {
    if (hasPet()) return false;
    if (next && next.petType) data.petType = next.petType;
    if (next && next.petName) data.petName = String(next.petName).slice(0, 12) || "小团";
    if (next && next.roleUser !== undefined) data.roleNames.user = String(next.roleUser).slice(0, 8) || "爸爸";
    if (next && next.roleChar !== undefined) data.roleNames.char = String(next.roleChar).slice(0, 8) || "妈妈";
    data.adopted = true;
    data.status = "正常";
    data.coins = 10;
    data.lastCareDate = today();
    data.settledDate = today();
    data.runawayAt = 0;
    save();
    say("欢迎回家！以后就一起照顾 " + data.petName + " 吧");
    refresh();
    return true;
  }
  function saveSettings(next) {
    // 种类已在首次领养时确定，这里不再接受 petType
    if (next.petName) data.petName = String(next.petName).slice(0, 12);
    if (next.roleUser !== undefined) data.roleNames.user = String(next.roleUser).slice(0, 8) || "爸爸";
    if (next.roleChar !== undefined) data.roleNames.char = String(next.roleChar).slice(0, 8) || "妈妈";
    data.lastCareDate = today();
    save();
    refresh();
  }

  // ---------- 展示辅助 ----------
  function faceEmoji() {
    if (data.mood === "eating") return "😋";
    if (data.mood === "bath") return "🫧";
    return typeOf(data.petType).emoji;
  }
  function statusText() {
    if (isRunaway()) return "宝宝出门流浪了...";
    if (data.autoFedDate === today()) return "今天被两个人摸过，饭也自动吃完啦";
    if (userTouchedToday() || charTouchedToday()) return "正在等另一个人也来摸摸它";
    return "今天还没有人摸过它";
  }
  function careHours() {
    if (!data.lastCareDate) return 0;
    const last = new Date(data.lastCareDate + "T12:00:00");
    if (isNaN(last.getTime())) return 0;
    return Math.max(0, Math.floor((Date.now() - last.getTime()) / 3600000));
  }

  // 重绘桌面组件 + 当前打开的宠物 App；吃东西/洗澡的表情短暂显示后复原
  // 同时把最新状态镜像到 <html> 的 data-* 上，方便调试与自动化检查
  function mirror() {
    const h = document.documentElement;
    h.dataset.petCoins = String(data.coins);
    h.dataset.petUserTouch = data.userTouchDate === today() ? "1" : "0";
    h.dataset.petCharTouch = data.charTouchDate === today() ? "1" : "0";
    h.dataset.petRunaway = isRunaway() ? "1" : "0";
    h.dataset.petToy = data.toy || "";
    h.dataset.petState = isRunaway() ? "runaway" : "ok";
    // 照顾问隔小时与可扣币次数（数字，供调试与自动化观察照顾问隔）
    h.dataset.petCareHours = String(careHours());
    h.dataset.petAfford = String(Math.floor(data.coins / COST_BATH));
    // 本次会话内成功扣币的累计次数（数字，不受重置数据影响）
    h.dataset.petSpend = String(mirror._spend || 0);
    // 最近一次提示的序号与文本码点（toast 会自动消失，这里保留可观察的镜像）
    h.dataset.petToastSeq = String(mirror._seq || 0);
    h.dataset.petToastCode = String((mirror._toast || "").split("").map((c) => c.codePointAt(0)).join(","));
    // 页面内可见副本
    let tip = document.getElementById("pet-toast");
    if (!tip) {
      tip = document.createElement("div");
      tip.id = "pet-toast";
      tip.className = "pet-toast";
      (document.getElementById("app-layer") || document.body).appendChild(tip);
    }
    tip.textContent = mirror._toast || "";
  }
  // 提示：除了项目 toast，还写入 data-pet-toast，方便确认余额不足等反馈确实触发
  function say(msg) {
    mirror._toast = msg;
    mirror._seq = (mirror._seq || 0) + 1;
    if (A() && A().toast) A().toast(msg);
    mirror();
  }
  function refresh(mood) {
    mirror();
    if (mood) {
      setTimeout(() => {
        if (data.mood !== mood) return;
        data.mood = "";
        save();
        mirror();
        // 表情复原时保留按钮上尚未播完的弹起反馈
        drawApp(true);
      }, 1600);
    }
    drawApp();
  }

  function bounce(el) {
    const e = el && (el.querySelector(".pet-app-emoji") || el.querySelector(".pet-emoji"));
    if (!e) return;
    e.classList.remove("pet-pop");
    void e.offsetWidth;
    e.classList.add("pet-pop");
  }
  // 按钮物理反馈：缩小再弹起（纯视觉，不影响业务逻辑）
  // 动作成功后会重绘，新节点用 data-just-pressed 标记，重绘后继续保留 pressed 类名与弹跳动画
  // 重绘后恢复弹起反馈：标记直接写在新按钮的 class 里，避免 innerHTML 丢失状态
  function markJustPressed(root) {
    if (!root) return;
    const el = root.querySelector(".pet-act.just-pressed");
    if (!el) return;
    el.classList.remove("just-pressed");
    // 重绘后的新节点：内联动画 + 类名同时生效，动画结束后只清动画，保留类名供观察
    el.style.animation = "pet-press .34s cubic-bezier(.34, 1.56, .5, 1)";
    el.classList.add("pressed");
    setTimeout(() => { el.style.animation = "none"; }, 900);
    // 调试镜像：记录最近一次成功动作与反馈标记，供自动化观察
    const h = document.documentElement;
    h.dataset.petLastAct = el.dataset.petAct || "";
    h.dataset.petPress = String(Date.now());
  }
  // 桌面不再放宠物组件，只保留宠物 App 入口

  // ---------- 宠物 App 页面 ----------
  // 首次领养：选名字、选身份、选种类（种类只有这一次机会）
  function adoptHTML() {
    const opts = PET_TYPES.map(t =>
      '<button type="button" class="pet-type' + (t.key === data.petType ? " on" : "") + '" data-type="' + t.key + '"><span>' + t.emoji + "</span><i>" + t.name + "</i></button>"
    ).join("");
    return '<div class="pet-adopt">' +
      '<div class="pet-adopt-title">领养一只小宠物</div>' +
      '<div class="pet-adopt-sub">先选一个你喜欢的种类。种类只能在这一次选择，以后就不能换啦。</div>' +
      '<div class="pet-types">' + opts + "</div>" +
      '<div class="pet-card">' +
      '<div class="field"><label>给它取个名字</label><input name="petName" maxlength="12" value="' + esc(data.petName) + '"/></div>' +
      '<div class="field"><label>你怎么称呼自己（如：爸爸）</label><input name="roleUser" maxlength="8" value="' + esc(data.roleNames.user) + '"/></div>' +
      '<div class="field"><label>TA 的身份（如：妈妈）</label><input name="roleChar" maxlength="8" value="' + esc(data.roleNames.char) + '"/></div>' +
      "</div>" +
      '<button class="btn" id="pet-adopt-go" type="button" style="width:100%">就它了，开始养</button>' +
      '<p class="pet-note">初始亲密币 10。每天你摸一下、TA 在聊天里摸一下，双方都摸过奖励 ' + REWARD_BOTH + ' 币并自动喂饭。</p>' +
      "</div>";
  }
  function bindAdopt() {
    if (!appBody) return;
    const types = appBody.querySelectorAll(".pet-type");
    types.forEach(b => {
      b.onclick = () => {
        types.forEach(x => x.classList.remove("on"));
        b.classList.add("on");
      };
    });
    const go = appBody.querySelector("#pet-adopt-go");
    if (go) go.onclick = () => {
      const picked = appBody.querySelector(".pet-type.on");
      const get = name => { const el = appBody.querySelector('[name="' + name + '"]'); return el ? el.value.trim() : ""; };
      adoptFirst({
        petType: picked ? picked.dataset.type : data.petType,
        petName: get("petName"),
        roleUser: get("roleUser"),
        roleChar: get("roleChar")
      });
    };
  }
  function appHTML() {
    if (!hasPet()) return adoptHTML();
    if (isRunaway()) {
      return '<div class="pet-lost"><div class="pet-lost-emoji">🌧️</div>' +
        '<div class="pet-lost-text">宝宝出门流浪了...</div>' +
        '<div class="pet-lost-sub">已经 ' + careHours() + " 小时没人照顾它了。" + esc(adoptLeftText()) + "</div>" +
        '<button class="btn' + (adoptReady() ? "" : " ghost") + '" id="pet-adopt" type="button"' + (adoptReady() ? "" : " disabled") + ">重新领养</button>" +
        '<p class="pet-note">重新领养会清空之前的亲密度积累，一切重新开始。</p></div>';
    }
    const t = typeOf(data.petType);
    // 进度条只是展示层换算：心情看今天几人摸过，饱食看距上次照顾多久，不改任何业务逻辑
    const moodPct = Math.min(100, (userTouchedToday() ? 50 : 0) + (charTouchedToday() ? 50 : 0));
    const fullPct = Math.max(8, Math.min(100, 100 - Math.round(careHours() / 72 * 100)));
    const waiting = !userTouchedToday() || !charTouchedToday();
    return '<div class="pet-scene">' +
      '<div class="pet-hero">' +
      (data.toy ? '<div class="pet-toy big">' + esc(data.toy) + "</div>" : "") +
      (waiting ? '<div class="pet-zzz" aria-hidden="true">z z Z</div>' : "") +
      '<div class="pet-app-emoji' + (waiting ? " breathing" : "") + '">' + faceEmoji() + "</div>" +
      '<div class="pet-cushion" aria-hidden="true"></div>' +
      "</div></div>" +
      '<div class="pet-id">' +
      '<div class="pet-title">' + esc(data.petName) + '<span class="pet-role">· ' + esc(data.roleNames.user) + "的宝宝</span></div>" +
      '<div class="pet-sub">' + esc(t.name) + " · " + esc(data.roleNames.char) + "是 " + esc(A().state.persona.name) + "</div>" +
      '<div class="pet-badges">' +
      '<span class="pet-badge coin"><i>🪙</i><b>' + data.coins + "</b><em>亲密币</em></span>" +
      '<span class="pet-badge paw' + (userTouchedToday() ? " on" : "") + '"><i>🐾</i><em>你' + (userTouchedToday() ? "摸过" : "没摸") + "</em></span>" +
      '<span class="pet-badge paw' + (charTouchedToday() ? " on" : "") + '"><i>🐾</i><em>TA' + (charTouchedToday() ? "摸过" : "没摸") + "</em></span>" +
      "</div></div>" +
      '<div class="pet-tray">' +
      '<button class="pet-act" data-pet-act="touch" data-pet-role="a-touch"' + (userTouchedToday() ? ' disabled data-pet-done="1"' : "") + ' type="button"><i>🤲</i><span>抚摸</span><em>免费</em></button>' +
      '<button class="pet-act" data-pet-act="feed" data-pet-role="a-feed" type="button"><i>🍖</i><span>喂食</span><em>' + COST_FEED + "币</em></button>" +
      '<button class="pet-act" data-pet-act="bath" data-pet-role="a-bath" type="button"><i>🛁</i><span>洗澡</span><em>' + COST_BATH + "币</em></button>" +
      '<button class="pet-act" data-pet-act="toy" data-pet-role="a-toy" type="button"><i>🎁</i><span>买玩具</span><em>' + COST_TOY + "币</em></button>" +
      "</div>" +
      '<div class="pet-vitals">' +
      '<div class="pet-meter"><span class="pm-label">💗 心情</span>' +
      '<span class="pm-track"><i class="pm-fill mood" style="width:' + moodPct + '%"></i></span><b class="pm-num">' + moodPct + "%</b></div>" +
      '<div class="pet-meter"><span class="pm-label">🍚 饱食</span>' +
      '<span class="pm-track"><i class="pm-fill full" style="width:' + fullPct + '%"></i></span><b class="pm-num">' + fullPct + "%</b></div>" +
      '<div class="pet-chips">' +
      '<span class="pet-chip state">' + esc(statusText()) + "</span>" +
      '<span class="pet-chip">💤 ' + (data.lastCareDate ? careHours() + "小时前被照顾" : "还没被照顾") + "</span>" +
      '<span class="pet-chip">🤲 ' + (data.lastUserTouch ? A().fmtTime(data.lastUserTouch) : "还没摸过") + "</span>" +
      '<span class="pet-chip">🐾 ' + esc(data.roleNames.char) + " " + (data.lastCharTouch ? A().fmtTime(data.lastCharTouch) : "还没摸过") + "</span>" +
      "</div></div>" +
      '<div class="pet-foot">' +
      '<button class="btn ghost" id="pet-edit" type="button">编辑宠物与身份设定</button>' +
      '<button class="pet-help" id="pet-help" type="button" aria-label="查看照顾规则">?</button>' +
      "</div>";
  }
  // 照顾问卷收进 ? 图标：平时不展示，点击才弹出小卡片
  function openRules() {
    const mask = document.createElement("div");
    mask.className = "sheet-mask pet-rules-mask";
    mask.innerHTML = '<div class="sheet pet-rules">' +
      '<h3>照顾小规则</h3>' +
      '<div class="pet-rule-item"><span class="pri-ico">🪙</span><div><b>奖励规则</b><i>单方摸 +' + REWARD_ONE + ' 币；双方同一天都摸 +' + REWARD_BOTH + ' 币，并自动喂饭</i></div></div>' +
      '<div class="pet-rule-item"><span class="pri-ico">🌧️</span><div><b>离家出走</b><i>超过 72 小时没被照顾就会出走，出走后等 7 天可重新领养</i></div></div>' +
      '<div class="pet-rule-item"><span class="pri-ico">🐾</span><div><b>日常抚摸</b><i>你每天可免费摸一次，TA 在聊天里也会自己伸手摸它</i></div></div>' +
      '<button class="btn" data-act="close" type="button" style="width:100%">知道啦</button>' +
      "</div>";
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    const btn = mask.querySelector('[data-act="close"]');
    if (btn) btn.onclick = close;
  }

  let appBody = null;
  function drawApp(keepPress) {
    if (!appBody || !document.body.contains(appBody)) return;
    // 重绘前记下哪个按钮刚被按下，innerHTML 覆盖后在新节点上恢复反馈
    const last = appBody.querySelector(".pet-act.just-pressed, .pet-act[data-pet-act].pressed");
    const lastAct = last ? last.dataset.petAct : "";
    appBody.innerHTML = appHTML();
    if (!hasPet()) { bindAdopt(); return; }
    bindApp();
    if (keepPress && lastAct) {
      const again = appBody.querySelector('.pet-act[data-pet-act="' + lastAct + '"]');
      if (again) again.classList.add("just-pressed");
    }
    markJustPressed(appBody);
  }
  function bindApp() {
    if (!appBody) return;
    const hero = appBody.querySelector(".pet-hero");
    if (hero) hero.addEventListener("click", ev => { if (!ev.target.closest("[data-pet-act]")) { if (petByUser()) bounce(appBody); } });
    appBody.querySelectorAll("[data-pet-act]").forEach(btn => {
      btn.onclick = ev => {
        ev.stopPropagation();
        const act = btn.dataset.petAct;
        const ok = act === "touch" ? petByUser()
          : act === "feed" ? feedPet()
          : act === "bath" ? bathPet()
          : act === "toy" ? buyToy() : false;
        // 调试镜像：记录每次动作请求与结果（包括余额不足等失败）
        document.documentElement.dataset.petActTry = act + ":" + (ok ? "1" : "0");
        if (!ok) return;
        btn.classList.add("just-pressed");
        bounce(appBody);
      };
    });
    const adopt = appBody.querySelector("#pet-adopt");
    if (adopt) adopt.onclick = () => A().confirmDialog("重新领养会清空之前的亲密度积累，确定重新开始吗？", () => adoptNew());
    const edit = appBody.querySelector("#pet-edit");
    if (edit) edit.onclick = openEditor;
    const help = appBody.querySelector("#pet-help");
    if (help) help.onclick = openRules;
  }
  function openEditor() {
    // 种类已在首次领养时确定，这里只展示当前种类，不再提供切换
    const t = typeOf(data.petType);
    A().openSheet("宠物与身份设定",
      '<div class="pet-fixed-type"><span>' + t.emoji + '</span><div><b>' + esc(t.name) + "</b><i>种类已固定，不能更换</i></div></div>" +
      '<div class="field"><label>宠物名字</label><input name="petName" maxlength="12" value="' + esc(data.petName) + '"/></div>' +
      '<div class="field"><label>你怎么称呼自己（如：爸爸）</label><input name="roleUser" maxlength="8" value="' + esc(data.roleNames.user) + '"/></div>' +
      '<div class="field"><label>TA 的身份（如：妈妈）</label><input name="roleChar" maxlength="8" value="' + esc(data.roleNames.char) + '"/></div>',
      get => {
        saveSettings({
          petName: get("petName").trim(),
          roleUser: get("roleUser").trim(),
          roleChar: get("roleChar").trim()
        });
        A().toast("已保存");
      }, { saveText: "保存" });
  }

  // ---------- 与 AI 聊天的联动 ----------
  // 1) System Prompt 注入：今天还没摸过宠物时追加一句
  function promptHint() {
    if (!hasPet()) return "";
    if (isRunaway()) return "（系统提示：我们的宠物【" + data.petName + "】已经离家出走了，可以在回复里表达担心，或者催" + data.roleNames.user + "去照顾它。）";
    if (charTouchedToday()) return "";
    return "（系统提示：你今天还没摸过我们的宠物【" + data.petName + "】。如果聊天气氛合适，你可以在回复末尾自然地提一句要去摸它，或者表达对它的想念。）";
  }
  // 2) 每轮对话结束后：30% 概率 AI 摸宠物，然后结算当天奖励
  function afterChat() {
    if (!hasPet()) return;
    if (!isRunaway() && Math.random() < 0.3) charTouchPet();
    else announce(settleDay(), "chat");
  }
  // 3) 聊天页里的摸宠物快捷入口
  function touchFromChat() {
    const ok = petByUser();
    if (ok) bounce(document.getElementById("app-layer"));
    return ok;
  }

  // ---------- 注册宠物 App 页面（第一屏不放宠物组件） ----------
  function register() {
    if (window.AppViews) {
      window.AppViews.pet = {
        title: "电子宠物",
        render(body) {
          appBody = body;
          checkRunaway();
          drawApp();
        }
      };
    }
  }

  // 1) 自动化测试与调试专用：直接解锁到桌面（真实用户仍会看到锁屏）
  function unlockNow() {
    const lock = document.getElementById("lock-screen");
    // 与 setLocked 一致：清掉开屏留下的行内 display，再交回 .hidden 机制
    if (lock) { lock.classList.remove("boot-hidden"); lock.style.removeProperty("display"); lock.classList.add("hidden"); }
    const home = document.getElementById("home-screen");
    if (home) home.classList.remove("hidden");
    const dock = document.getElementById("dock");
    if (dock) dock.classList.remove("hidden");
    if (A() && A().renderDesktop) A().renderDesktop();
  }

  // ---------- 启动 ----------
  function boot() {
    register();
    mirror();
    checkRunaway();
    announce(settleDay(), "");   // 跨天时先结算昨天
    // 第一屏不再插入宠物组件，只保留桌面 App 图标入口
    dropDesktopWidget();
    if (window.Widgets && window.Widgets.render) window.Widgets.render();
    if (A() && A().renderDesktop) A().renderDesktop();
  }
  // 清除旧版本留在桌面上的宠物展示区（升级后不残留）
  function dropDesktopWidget() {
    document.querySelectorAll("#pet-widget-host, .pet-widget").forEach(el => el.remove());
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else setTimeout(boot, 0);

  window.Pet = {
    PET_TYPES, TOYS,
    get data() { return data; },
    isRunaway, hasPet, userTouchedToday, charTouchedToday, adoptReady, adoptLeftText, careHours,
    petByUser, charTouchPet, feedPet, bathPet, buyToy, adoptNew, adoptFirst, settleDay, checkRunaway,
    promptHint, afterChat, touchFromChat, refresh, faceEmoji, statusText,
    // 供自动化测试与调试使用：直接写入/清空 petData 并重绘
    seed(raw) { data = normalize(Object.assign(defaults(), raw || {})); save(); mirror(); refresh(); },
    clear() { try { localStorage.removeItem(LS_KEY); } catch (e) { } data = defaults(); save(); refresh(); },
    unlockNow,
    COST_FEED, COST_BATH, COST_TOY, REWARD_ONE, REWARD_BOTH,
    reset() { data = defaults(); save(); refresh(); }
  };
})();
