/* ===== coupleSpace.js —— 情侣空间（基础 UI + 数据读取）
   · 独立数据：localStorage 键 coupleSpace_v1
     { spaceName, meName, taName, startDate:"YYYY-MM-DD", loveDays, intimacy }
   · 读取顺序：自己的键 → 主 state（人设名 / 我的昵称）→ 宠物角色名 → 桌面倒数日组件日期
   · 本次只做基础 UI：顶部双头像 + 相爱天数 + 亲密度等级 + 编辑资料；
     下方 3 张空白功能卡（.cp-slot）只留 class，功能后续再填。
   · 红线：不使用任何 emoji，图标全部走 SVG 或极简文字。 */
(function () {
  "use strict";

  const LS_KEY = "coupleSpace_v1";
  const AV_KEY = "coupleSpace_avatars_v1"; // 只存两张压缩后的 dataURL，与主数据分开，避免 localStorage 撞容量
  const DAY = 86400000;
  // 每级所需天数：Lv.1 起步，每满一级需要更多天
  const LEVEL_STEP = 7;

  function A() { return window.App; }
  function esc(s) { return A() ? A().esc(s) : String(s == null ? "" : s); }

  /* ---------- 数据层 ---------- */
  function defaults() {
    return {
      spaceName: "",
      meName: "",
      taName: "",
      startDate: "",
      loveDays: null,
      intimacy: null
    };
  }

  function readLS(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  // 从主 state 里尽量捞到两人名字（人设 = TA，userProfile = 我）
  function namesFromState() {
    const out = { me: "", ta: "" };
    const s = A() && A().state;
    if (s) {
      if (s.userProfile) out.me = s.userProfile.nickname || s.userProfile.name || "";
      if (s.persona) out.ta = s.persona.name || "";
    }
    if (!out.ta) out.ta = readLS("char_name") || "";
    if (!out.me) {
      try {
        const pet = JSON.parse(readLS("petData_v1") || "{}");
        if (pet && pet.roleNames) { out.me = pet.roleNames.user || out.me; out.ta = pet.roleNames.char || out.ta; }
      } catch (e) { }
    }
    return out;
  }

  // 桌面倒数日组件里可能存过恋爱起始日，作为兜底
  function guessStartDate() {
    const s = A() && A().state;
    const list = (s && Array.isArray(s.widgets)) ? s.widgets : [];
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      if (w && w.type === "countdown" && w.date && /恋爱|在一起|相爱/.test(String(w.text || ""))) return w.date;
    }
    return "";
  }

  function normalize(d) {
    const base = defaults();
    for (const k in base) if (d[k] === undefined || d[k] === null) d[k] = base[k];
    if (typeof d.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.startDate) === false) d.startDate = "";
    if (typeof d.loveDays !== "number" || isNaN(d.loveDays) || d.loveDays < 0) d.loveDays = null;
    if (typeof d.intimacy !== "number" || isNaN(d.intimacy) || d.intimacy < 0) d.intimacy = null;
    return d;
  }

  let data = load();

  function load() {
    let d = defaults();
    try {
      const raw = readLS(LS_KEY);
      if (raw) d = normalize(Object.assign(d, JSON.parse(raw) || {}));
    } catch (e) { d = defaults(); }
    // 首次缺省：用已有数据补齐名字与起始日，保证顶部一进来就有内容
    const nm = namesFromState();
    if (!d.meName) d.meName = nm.me || "咪咪";
    if (!d.taName) d.taName = nm.ta || "嗷嗷";
    if (!d.spaceName) d.spaceName = d.meName + "和" + d.taName + "的家";
    if (!d.startDate && d.loveDays === null) d.startDate = guessStartDate();
    return d;
  }

  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(data)); return true; }
    catch (e) { if (A() && A().toast) A().toast("保存失败，存储空间可能不足"); return false; }
  }

  /* ---------- 派生数据：天数 / 亲密度 / 等级 ---------- */
  function daysFromStart(dateStr) {
    if (!dateStr) return null;
    const t = new Date(dateStr + "T00:00:00");
    if (isNaN(t)) return null;
    const now = new Date(); now.setHours(0, 0, 0, 0);
    return Math.max(0, Math.round((now - t) / DAY));
  }

  function loveDays() {
    const byDate = daysFromStart(data.startDate);
    if (byDate !== null) return byDate;
    if (typeof data.loveDays === "number") return data.loveDays;
    return 0;
  }

  function intimacy() {
    if (typeof data.intimacy === "number") return data.intimacy;
    // 没有显式亲密值时，用相处天数折算（每天 2 点）
    return loveDays() * 2;
  }

  function levelOf(v) { return Math.max(1, Math.floor(v / (LEVEL_STEP * 10)) + 1); }

  /* ---------- 主档等级：沿用 coupleSpace_v1 的亲密值，但展示交给 app.js 的亲密度系统 ----------
     情侣空间没绑定具体角色，取当前人设或第一个联系人；首次把老值并进去，不覆盖已有存档。 */
  function boundCharId() {
    const s = A() && A().state;
    if (!s) return "";
    if (s.persona && s.persona.id) return String(s.persona.id);
    const list = Array.isArray(s.contacts) ? s.contacts : [];
    return list.length && list[0] && list[0].id ? String(list[0].id) : "";
  }

  function mainLevel() {
    const id = boundCharId();
    if (!id || !A() || !A().intimacy) return null;
    try {
      A().intimacy.mergeLegacy(id, intimacy());
      return A().intimacy.get(id);
    } catch (e) { return null; }
  }

  // 等级进度块：等级 + 阶段称号 + 本级进度 + 距下一级（样式在 style.css 的 .lv-progress）
  function levelBarHTML(mi) {
    return '<div class="lv-progress">' +
      '<div class="lvp-head"><span><b class="lvp-lv">Lv.' + mi.level + '</b>' +
      '<span class="lvp-stage">' + esc(mi.stage) + "</span></span>" +
      "<span>" + mi.intimacy + " 亲密</span></div>" +
      '<div class="lvp-bar"><i style="width:' + mi.percent + '%"></i></div>' +
      '<div class="lvp-foot"><span>' + (mi.maxLevel ? "已经到顶了" : "本级 " + mi.intoLevel + " / " + A().intimacy.perLevel) + "</span>" +
      "<span>" + (mi.maxLevel ? esc(mi.stage) : "距下一级还差 " + mi.needNext) + "</span></div>" +
      "</div>";
  }

  function levelInfo() {
    const v = intimacy();
    const lv = levelOf(v);
    const span = LEVEL_STEP * 10;
    const inLevel = v % span;
    return { value: v, level: lv, inLevel: inLevel, span: span, pct: Math.round(inLevel / span * 100) };
  }

  /* ---------- 渲染 ---------- */
  let root = null;

  function initial(name) {
    const s = String(name || "?");
    return esc(s.slice(0, 1).toUpperCase());
  }

  /* ---------- 头像：与主数据分仓存储，避免大 dataURL 撞爆 coupleSpace_v1 ---------- */
  let avatars = { me: "", ta: "" };

  function loadAvatars() {
    try {
      const o = JSON.parse(readLS(AV_KEY) || "{}");
      avatars = { me: String(o.me || ""), ta: String(o.ta || "") };
    } catch (e) { avatars = { me: "", ta: "" }; }
  }

  function saveAvatars() {
    try { localStorage.setItem(AV_KEY, JSON.stringify(avatars)); return true; }
    catch (e) { avatars = { me: "", ta: "" }; try { localStorage.removeItem(AV_KEY); } catch (e2) { }
      if (A() && A().toast) A().toast("头像太大，未能保存"); return false; }
  }

  // 默认头像：极简线条人像（无 emoji）
  function lineAvatarSVG() {
    return '<svg class="cp-avatar-line" viewBox="0 0 24 24" aria-hidden="true">' +
      '<circle cx="12" cy="9" r="3.6"/><path d="M5 20c1.4-3.6 4-5.4 7-5.4s5.6 1.8 7 5.4"/></svg>';
  }

  function avatarHTML(side) {
    const src = avatars[side];
    const inner = src
      ? '<img class="cp-avatar-img" src="' + esc(src) + '" alt=""/>'
      : lineAvatarSVG();
    return '<button class="cp-avatar cp-avatar-' + side + '" type="button" data-side="' + side + '" aria-label="更换头像">' +
      '<span class="cp-avatar-ring"></span>' + inner +
      '<span class="cp-avatar-cam"><svg viewBox="0 0 24 24"><path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.2"/></svg></span>' +
      "</button>";
  }

  // 项目内没有统一的上传工具，这里复用 diary.js 的同一套压缩写法：
  // 隐藏 file input + FileReader + canvas 等比缩小后 toDataURL
  let pickSide = "";

  function compressAvatar(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type || "")) { reject(new Error("请选择图片文件")); return; }
      const reader = new FileReader();
      reader.onerror = function () { reject(new Error("图片读取失败")); };
      reader.onload = function () {
        const img = new Image();
        img.onerror = function () { reject(new Error("图片解码失败")); };
        img.onload = function () {
          try {
            let w = img.naturalWidth || img.width;
            let h = img.naturalHeight || img.height;
            if (!w || !h) { reject(new Error("图片尺寸异常")); return; }
            const MAX = 320;                       // 头像只需要小图，量级可控
            if (w > MAX) { const k = MAX / w; h = Math.max(1, Math.round(h * k)); w = MAX; }
            const canvas = document.createElement("canvas");
            canvas.width = w; canvas.height = h;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#ffffff";             // JPEG 无透明通道，先铺白底
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            const out = canvas.toDataURL("image/jpeg", 0.82);
            canvas.width = canvas.height = 0;
            if (!out || out.length < 64) { reject(new Error("图片压缩失败")); return; }
            resolve(out);
          } catch (e) { reject(new Error("图片压缩失败")); }
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  function ensurePickInput() {
    let input = document.getElementById("cp-file");
    if (input) return input;
    input = document.createElement("input");
    input.type = "file";
    input.id = "cp-file";
    input.accept = "image/*";
    input.className = "hidden";
    document.body.appendChild(input);
    return input;
  }

  function bindAvatarPick() {
    const input = ensurePickInput();
    if (input.dataset.cpBound === "1") return;
    input.addEventListener("change", function () {
      const file = input.files && input.files[0];
      input.value = "";
      if (!file || !pickSide) return;
      const side = pickSide;
      pickSide = "";
      compressAvatar(file).then(function (url) {
        avatars[side] = url;
        if (saveAvatars()) { render(); if (A() && A().toast) A().toast("头像已更新"); }
      }).catch(function (err) {
        if (A() && A().toast) A().toast((err && err.message) || "头像读取失败");
      });
    });
  }

  function onAvatarClick(side) {
    const input = ensurePickInput();
    pickSide = side;
    input.accept = "image/*";
    input.click();
  }

  function slotHTML() {
    // 三张毛玻璃小方块：极简 SVG 线条图标 + 12px 高级灰文字，不再带“+”与啰嗦说明
    const slots = [
      { cls: "cp-slot-album", label: "相册", ico: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.6"/><path d="M4 17l4.5-4.5 3.5 3 3-2.5L20 17"/>' },
      { cls: "cp-slot-diary", label: "日记", ico: '<path d="M20.5 4.5c-7 0-12 3.5-13.5 9.5l-2 4.5"/><path d="M4 19.5c3.5.5 7-.5 9-3 2.4-2.9 3-7 2.5-12"/><path d="M9.5 14.5c2.5-.4 4.5-1.6 6-3.5"/>' },
      { cls: "cp-slot-wish", label: "愿望", ico: '<path d="M12 3.6l2.5 5.3 5.8.8-4.2 4 1 5.7-5.1-2.8-5.1 2.8 1-5.7-4.2-4 5.8-.8z"/>' }
    ];
    return '<div class="cp-slots">' + slots.map(function (s) {
      return '<div class="cp-slot ' + s.cls + '" data-slot="' + s.cls + '">' +
        '<span class="cp-slot-ico"><svg viewBox="0 0 24 24">' + s.ico + "</svg></span>" +
        '<b class="cp-slot-label">' + s.label + "</b>" +
        "</div>";
    }).join("") + "</div>";
  }

  function render() {
    if (!root) return;
    const d = loveDays(), li = levelInfo(), mi = mainLevel();
    // 名字优先用用户自定义；没有时用默认 咪咪 / 嗷嗷
    const meName = data.meName || "咪咪";
    const taName = data.taName || "嗷嗷";
    // 头像下方只放名字，不重复“我 / TA”这两个字
    const meLabel = data.meName ? "我" : meName;
    const taLabel = data.taName ? "TA" : taName;
    const startTxt = data.startDate ? data.startDate.replace(/-/g, ".") + " 起" : "设定起始日";

    root.innerHTML =
      '<section class="cp-hero">' +
      '<div class="cp-hero-top">' +
      '<h2 class="cp-space-name">' + esc(data.spaceName || (meName + "和" + taName + "的家")) + "</h2>" +
      '<button class="cp-edit-btn" type="button" aria-label="编辑资料">' +
      '<svg class="ico"><use href="#i-edit"/></svg></button>' +
      "</div>" +

      // 左右对称双头像 + 中间微光 SVG 爱心
      '<div class="cp-couple">' +
      '<div class="cp-side">' + avatarHTML("me") +
      '<span class="cp-side-name">' + esc(meLabel) + "</span></div>" +
      '<span class="cp-knot"><svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M12 20.4C7.2 16.9 4 14 4 10.6A4.6 4.6 0 0 1 12 7.4a4.6 4.6 0 0 1 8 3.2c0 3.4-3.2 6.3-8 9.8z"/></svg></span>' +
      '<div class="cp-side">' + avatarHTML("ta") +
      '<span class="cp-side-name">' + esc(taLabel) + "</span></div>" +
      "</div>" +

      // iOS 风数据看板：左天数 / 中细分割线 / 右亲密度
      '<div class="cp-board">' +
      '<div class="cp-board-cell"><b class="cp-board-num" id="cp-days-num">' + d + "</b>" +
      '<i class="cp-board-cap">相爱天数</i></div>' +
      '<span class="cp-board-div"></span>' +
      '<div class="cp-board-cell"><b class="cp-board-num">Lv.' + li.level + "</b>" +
      '<i class="cp-board-cap">亲密度</i></div>' +
      "</div>" +

      // 进度条：卡片下方，8px 高，粉→紫渐变，圆角拉满
      '<div class="cp-bar"><i style="width:' + li.pct + '%"></i></div>' +
      '<p class="cp-meta" id="cp-meta">' + li.value + " / " + li.span + " · " + startTxt + "</p>" +
      // 主档等级进度：等级 / 阶段称号 / 本级进度 / 距下一级
      (mi ? levelBarHTML(mi) : "") +
      "</section>" +

      '<div class="cp-section-head"><b>我们的空间</b></div>' +
      slotHTML() +
      // 秘密基地入口：精致的金色线条锁 + 极弱发光边框
      '<button class="sbv-entry" type="button" aria-label="进入绝密档案">' +
      '<span class="sbv-entry-ico"><svg viewBox="0 0 24 24">' +
      '<rect x="5.5" y="11" width="13" height="8.6" rx="2.2"/>' +
      '<path d="M8.4 11V8.2a3.6 3.6 0 0 1 7.2 0V11"/>' +
      '<path d="M12 14.3v2.4"/></svg></span>' +
      '<span class="sbv-entry-txt"><b>进入绝密档案</b><i>只有我们两个人看得到的地方</i></span>' +
      '<span class="sbv-entry-arrow"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></span>' +
      "</button>";

    root.querySelector(".cp-edit-btn").onclick = openEditor;
    root.querySelectorAll(".cp-avatar").forEach(function (el) {
      el.onclick = function () { onAvatarClick(el.dataset.side === "ta" ? "ta" : "me"); };
    });
    const entry = root.querySelector(".sbv-entry");
    if (entry) entry.onclick = openSecretBase;
    root.querySelectorAll(".cp-slot").forEach(function (el) {
	el.onclick = function () {
		// 1. 如果点的是日记，用原来的逻辑
		if (el.dataset.slot === "cp-slot-diary") { 
			openDiary(); 
			return; 
		}
		
		// 2. 如果点的是愿望，暴力召唤！
		if (el.dataset.slot === "cp-slot-wish") { 
			// 先把屏幕上所有其他页面都藏起来
			document.querySelectorAll('section.page, section[id^="page-"]').forEach(p => {
				p.style.display = 'none';
			});
			// 强行把愿望页面亮出来
			var wishPage = document.getElementById('page-wish');
			if (wishPage) {
				wishPage.style.display = 'flex'; 
			}
			// 启动愿望本的数据
			if (typeof initWishes === 'function') {
				initWishes(); 
			}
			return; 
		}

		// 3. 剩下的是相册，保留提示
		if (A() && A().toast) A().toast("这个位置留给后续功能");
	};
});
  }

  /* ---------- 共享日记子页（只路由，具体渲染在 diary.js） ---------- */
  function openDiary() {
    if (!window.CpDiary || !window.CpDiary.open) { if (A() && A().toast) A().toast("日记还没就绪"); return; }
    const body = root ? root.parentNode : null;
    if (!body) return;
    window.CpDiary.open(body);
  }

  /* ---------- 编辑资料（空间名 / 两人称呼 / 起始日 / 亲密度） ---------- */
  function openEditor() {
    if (!A() || !A().openSheet) return;
    const fields =
      '<div class="field"><label>空间名字</label><input name="spaceName" maxlength="20" value="' + esc(data.spaceName) + '" placeholder="例如：咪咪和嗷嗷的家"/></div>' +
      '<div class="field"><label>我的称呼</label><input name="meName" maxlength="10" value="' + esc(data.meName) + '"/></div>' +
      '<div class="field"><label>TA的称呼</label><input name="taName" maxlength="10" value="' + esc(data.taName) + '"/></div>' +
      '<div class="field"><label>在一起的日子</label><input name="startDate" type="date" value="' + esc(data.startDate) + '"/></div>' +
      '<div class="field"><label>亲密度（可留空，留空按天数折算）</label><input name="intimacy" type="number" min="0" step="1" value="' + (typeof data.intimacy === "number" ? data.intimacy : "") + '"/></div>';

    A().openSheet("编辑资料", fields, function (get) {
      const space = String(get("spaceName") || "").trim();
      const me = String(get("meName") || "").trim();
      const ta = String(get("taName") || "").trim();
      const start = String(get("startDate") || "").trim();
      const rawInt = String(get("intimacy") || "").trim();

      data.spaceName = space || ((me || data.meName) + "和" + (ta || data.taName) + "的家");
      if (me) data.meName = me;
      if (ta) data.taName = ta;
      if (/^\d{4}-\d{2}-\d{2}$/.test(start)) { data.startDate = start; data.loveDays = daysFromStart(start); }
      if (rawInt !== "") {
        const v = parseInt(rawInt, 10);
        if (!isNaN(v) && v >= 0) data.intimacy = v;
      }
      if (save()) { render(); if (A().toast) A().toast("资料已更新"); }
      return true;
    }, { saveText: "保存" });
  }

  /* ---------- 秘密基地（机密档案室）入口 ---------- */
  function openSecretBase() {
    if (!window.SecretBase || !window.SecretBase.open) { if (A() && A().toast) A().toast("秘密基地还没就绪"); return; }
    const body = root ? root.parentNode : null;
    if (!body) return;
    window.SecretBase.open(body);
  }

  /* ---------- 生命周期 ---------- */
  function teardown() { root = null; }

  // 从秘密基地返回时重绘页面（覆盖层已移除，body 仍是同一个）
  function refresh(body) {
    if (body) root = body.querySelector(".cp-wrap") || root;
    data = load();
    loadAvatars();
    render();
  }

  function register() {
    if (!window.AppViews) return;
    window.AppViews.couple = {
      title: "情侣空间",
      render(body) {
        body.className = "app-body cp-body";
        body.style.padding = "0";
        teardown();
        data = load();
        loadAvatars();
        bindAvatarPick();
        const wrap = document.createElement("div");
        wrap.className = "cp-wrap";
        root = wrap;
        body.appendChild(wrap);
        render();
      },
      refresh
    };
  }

  function boot() {
    register();
    loadAvatars();
    bindAvatarPick();
    // 退出页面时释放引用，避免定时器/节点泄漏（本页无定时器）
    const layer = document.getElementById("app-layer");
    if (layer && typeof MutationObserver !== "undefined") {
      const obs = new MutationObserver(function () {
        if (!layer.querySelector(".cp-wrap")) { teardown(); obs.disconnect(); }
      });
      obs.observe(layer, { childList: true, subtree: true });
    }
  }

  window.CoupleSpace = {
    get data() { return data; },
    loveDays, intimacy, levelInfo, save, load, teardown, refresh
  };

  // 保留 initial 作为名字首字母兜底（默认头像已改为线条图形）
  void initial;

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
