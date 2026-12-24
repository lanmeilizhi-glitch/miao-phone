/* ===== 双人名片 · 编辑与持久化 =====
   数据只存 localStorage（key: custom_profile_card），图片走 Canvas 压缩后的 Base64：
   头像裁正方形压到 200x200、背景按宽 800 等比缩放，避免原图直接塞爆 5MB 配额。
   结构：{ a:{name,loc,avatar}, b:{name,loc,avatar}, sign, bg }；
   读到旧版单人数据（顶层 name/loc/avatar）时自动升级，不丢原有内容。
   选图 / 解码 / 写入全部包在 try-catch 里，任何一步失败只提示，不阻塞页面。 */
(function () {
  "use strict";

  const KEY = "custom_profile_card";
  const DEFAULTS = {
    a: { name: "咪咪", loc: "猫窝", avatar: "" },
    b: { name: "嗷嗷", loc: "你的怀里", avatar: "" },
    sign: "喜欢是藏不住的喵~",
    bg: ""
  };

  // 弹窗期间的临时图片：点“保存”才落盘，取消则丢弃
  const temp = { a: "", b: "", bg: "" };
  let saving = false;

  const $ = (id) => document.getElementById(id);

  function toast(msg) {
    if (window.App && typeof window.App.toast === "function") {
      try { window.App.toast(msg); return; } catch (e) { }
    }
  }

  // ---------- 数据读写 ----------
  // 逐层拷贝：取回的 a/b 是新对象，写入时不会污染全局 DEFAULTS
  function blankProfile() {
    return {
      a: Object.assign({}, DEFAULTS.a),
      b: Object.assign({}, DEFAULTS.b),
      sign: DEFAULTS.sign,
      bg: ""
    };
  }

  function loadProfile() {
    const data = blankProfile();
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return data;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== "object") return data;

      if (typeof obj.sign === "string") data.sign = obj.sign;
      if (typeof obj.bg === "string") data.bg = obj.bg;
      // 新版双人字段
      ["a", "b"].forEach((side) => {
        const p = obj[side];
        if (!p || typeof p !== "object") return;
        if (typeof p.name === "string") data[side].name = p.name;
        if (typeof p.loc === "string") data[side].loc = p.loc;
        if (typeof p.avatar === "string") data[side].avatar = p.avatar;
      });
      // 旧版单人数据升级：原有内容归左边，右边用默认值，个签 / 背景原封不动
      if (!obj.a && !obj.b) {
        if (typeof obj.name === "string" && obj.name) data.a.name = obj.name;
        if (typeof obj.loc === "string" && obj.loc) data.a.loc = obj.loc;
        if (typeof obj.avatar === "string" && obj.avatar) data.a.avatar = obj.avatar;
      }
    } catch (e) {
      // 数据损坏 / JSON 异常：退回默认值，不打断渲染
    }
    return data;
  }

  function saveProfile(data) {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
      return true;
    } catch (e) {
      // 最常见的是 QuotaExceededError：Base64 太大
      toast("保存失败：图片过大，换一张小一点的试试");
      return false;
    }
  }

  // ---------- 渲染 ----------
  // 占位图只在 HTML 里（两张猫脸 SVG）；自定义图被清除时要恢复它，而不是插一个单人占位
  const placeholderSVG = new WeakMap();

  function setText(el, text) {
    if (!el) return;
    el.textContent = text || "";
  }

  // ---------- 关系等级：只读 app.js 的亲密度系统，名片自己不存任何等级数据 ----------
  // 名片是双人的，取当前人设（或第一个联系人）对应的那份档案
  function levelCharId() {
    const s = window.App && window.App.state;
    if (!s) return "";
    if (s.persona && s.persona.id) return String(s.persona.id);
    const list = Array.isArray(s.contacts) ? s.contacts : [];
    return list.length && list[0] && list[0].id ? String(list[0].id) : "";
  }

  // 等级 / 阶段称号 / 本级进度 / 距下一级；没数据时直接隐掉，不留空块
  function renderLevel(card) {
    let host = card.querySelector(".pc-level");
    let info = null;
    const id = levelCharId();
    try { info = (id && window.App && window.App.intimacy) ? window.App.intimacy.get(id) : null; } catch (e) { info = null; }
    if (!info) { if (host) host.remove(); return; }
    if (!host) {
      host = document.createElement("div");
      host.className = "lv-progress pc-level";
      host.innerHTML =
        '<div class="lvp-head"><span><b class="lvp-lv"></b><span class="lvp-stage"></span></span>' +
        '<span class="lvp-total"></span></div>' +
        '<div class="lvp-bar"><i></i></div>' +
        '<div class="lvp-foot"><span class="lvp-in"></span><span class="lvp-next"></span></div>';
      const locs = card.querySelector(".pc-locs");
      if (locs && locs.parentNode) locs.parentNode.insertBefore(host, locs.nextSibling);
      else card.querySelector(".pc-info").appendChild(host);
    }
    const esc2 = s => String(s == null ? "" : s).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    host.querySelector(".lvp-lv").textContent = "Lv." + info.level;
    host.querySelector(".lvp-stage").textContent = info.stage;
    host.querySelector(".lvp-total").textContent = info.intimacy + " 亲密";
    host.querySelector(".lvp-bar i").style.width = info.percent + "%";
    host.querySelector(".lvp-in").textContent = info.maxLevel ? "已经到顶了" : "本级 " + info.intoLevel + " / " + window.App.intimacy.perLevel;
    host.querySelector(".lvp-next").textContent = info.maxLevel ? esc2(info.stage) : "距下一级还差 " + info.needNext;
  }

  function renderProfileCard() {
    const card = $("profile-card");
    if (!card) return;
    const stage = card.closest(".pc-stage") || card;
    const d = loadProfile();

    // 名字 / 坐标：按列序对应左喵 / 右喵（.pc-name 与 .pc-loc 各两个）
    const names = card.querySelectorAll(".pc-name");
    const locs = card.querySelectorAll(".pc-loc");
    ["a", "b"].forEach((side, i) => {
      setText(names[i], d[side].name || DEFAULTS[side].name);
      const locEl = locs[i] ? locs[i].querySelector(".pc-pill > span") : null;
      setText(locEl, d[side].loc);
      if (locs[i]) locs[i].style.display = d[side].loc ? "" : "none";
    });

    const bioEl = card.querySelector(".pc-bio");
    if (bioEl) {
      bioEl.textContent = d.sign || "";
      bioEl.style.display = d.sign ? "" : "none";
    }

    // 关系等级：名片名字与个签下面补一行等级与进度，不改动名片原有字段
    renderLevel(card);

    // 头像：两个相框各填各的图；没图时恢复 HTML 自带的占位 SVG
    // 头像层在卡片外（避开 overflow 裁切），所以从 .pc-stage 范围内取相框
    const frames = stage.querySelectorAll(".pc-polaroid");
    ["a", "b"].forEach((side, i) => {
      const holder = frames[i];
      if (!holder) return;
      if (!placeholderSVG.has(holder)) {
        const svg = holder.querySelector("svg");
        if (svg) placeholderSVG.set(holder, svg.outerHTML);
      }
      const want = temp[side] || d[side].avatar;
      const cur = holder.firstElementChild;
      if (want) {
        if (!cur || cur.tagName !== "IMG") {
          const img = document.createElement("img");
          img.className = "pc-avatar-img";
          img.alt = "头像";
          img.addEventListener("error", function () {
            // 图数据损坏时退回占位图，不留破图
            const ph = placeholderSVG.get(holder);
            if (ph) holder.innerHTML = ph;
          });
          holder.replaceChildren(img);
        }
        const img = holder.firstElementChild;
        if (img && img.tagName === "IMG" && img.getAttribute("src") !== want) img.setAttribute("src", want);
      } else if (cur && cur.tagName !== "svg") {
        const ph = placeholderSVG.get(holder);
        if (ph) holder.innerHTML = ph;
      }
    });

    // 背景：只改容器 background-image，不动名片的 CSS 结构
    if (d.bg) {
      card.classList.add("has-bg");
      card.style.backgroundImage = 'url("' + d.bg + '")';
    } else {
      card.classList.remove("has-bg");
      card.style.backgroundImage = "";
    }
  }

  // ---------- 图片读取 + Canvas 压缩 ----------
  // mode: "square" 居中裁成正方形（头像）；"width" 按宽度等比缩放（背景）
  function compressImage(file, mode, size) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type || "")) { reject(new Error("不是图片文件")); return; }
      // 兜底：超过 12MB 直接拒绝，避免解码时卡住主线程
      if (file.size > 12 * 1024 * 1024) { reject(new Error("图片太大（上限 12MB）")); return; }

      const reader = new FileReader();
      reader.onerror = () => reject(new Error("读取失败"));
      reader.onload = () => {
        try {
          const dataURL = reader.result;
          if (typeof dataURL !== "string" || !dataURL) { reject(new Error("空文件")); return; }
          const img = new Image();
          img.onerror = () => reject(new Error("图片解码失败"));
          img.onload = () => {
            try {
              const iw = img.naturalWidth || img.width;
              const ih = img.naturalHeight || img.height;
              if (!iw || !ih) { reject(new Error("图片尺寸异常")); return; }

              let dw, dh, sx, sy, sw, sh;
              if (mode === "square") {
                const side = Math.min(iw, ih);
                sx = (iw - side) / 2; sy = (ih - side) / 2; sw = sh = side;
                dw = dh = size;
              } else {
                dw = Math.min(iw, size);
                dh = Math.max(1, Math.round((ih / iw) * dw));
                sx = sy = 0; sw = iw; sh = ih;
              }

              const canvas = document.createElement("canvas");
              canvas.width = dw; canvas.height = dh;
              const ctx = canvas.getContext("2d");
              if (!ctx) { reject(new Error("画布不可用")); return; }
              // 先铺白底，PNG 透明图压成 JPEG 时不会变黑
              ctx.fillStyle = "#FFFFFF";
              ctx.fillRect(0, 0, dw, dh);
              ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
              const out = canvas.toDataURL("image/jpeg", 0.82);
              img.src = ""; // 主动释放引用，帮助大图尽快回收
              if (!out || out.length < 100) { reject(new Error("压缩失败")); return; }
              resolve(out);
            } catch (err) {
              reject(new Error(err && err.message ? err.message : "压缩异常"));
            }
          };
          img.src = dataURL;
        } catch (err) {
          reject(new Error(err && err.message ? err.message : "读取异常"));
        }
      };
      try {
        reader.readAsDataURL(file);
      } catch (err) {
        reject(new Error(err && err.message ? err.message : "读取异常"));
      }
    });
  }

  function setBusy(on) {
    saving = !!on;
    const save = $("pem-save");
    if (save) {
      save.disabled = saving;
      save.textContent = saving ? "处理中…" : "保存";
    }
  }

  async function handlePick(input, mode, size, apply) {
    const file = input.files && input.files[0];
    // 先清空 value，保证连续选同一张文件也会触发 change
    try { input.value = ""; } catch (e) { }
    if (!file) return;
    setBusy(true);
    try {
      const dataURL = await compressImage(file, mode, size);
      apply(dataURL);
      toast("图片已就绪，点保存生效");
    } catch (err) {
      toast("图片处理失败：" + (err && err.message ? err.message : "未知错误"));
    } finally {
      setBusy(false);
    }
  }

  // ---------- 弹窗开关 ----------
  // 刷新一个头像预览圆：优先用本次选的图，其次用已存图，都没有就回到 CSS 占位
  function syncAvatarPreview(side) {
    const ring = $("preview-" + side);
    const btn = $("btn-avatar-" + side);
    if (!ring) return;
    const src = temp[side] || loadProfile()[side].avatar || "";
    if (src) {
      ring.style.backgroundImage = 'url("' + src + '")';
      ring.classList.add("has-img");
    } else {
      ring.style.backgroundImage = "";
      ring.classList.remove("has-img");
    }
    if (btn) btn.classList.toggle("picked", !!temp[side]);
  }

  function syncStates() {
    const saved = loadProfile();
    const sb = $("state-bg");
    if (sb) {
      sb.textContent = temp.bg ? "已选新图" : (saved.bg ? "沿用当前背景" : "默认奶油底");
      sb.classList.toggle("on", !!temp.bg);
    }
    ["a", "b"].forEach(syncAvatarPreview);
  }

  function openModal() {
    const modal = $("profile-edit-modal");
    if (!modal) return;
    const d = loadProfile();
    // 临时态从已存数据起步，取消时直接丢弃
    temp.a = d.a.avatar || "";
    temp.b = d.b.avatar || "";
    temp.bg = d.bg || "";

    const map = {
      "edit-name-a": d.a.name, "edit-loc-a": d.a.loc,
      "edit-name-b": d.b.name, "edit-loc-b": d.b.loc,
      "edit-sign": d.sign
    };
    Object.keys(map).forEach((id) => {
      const el = $(id);
      if (el) el.value = map[id] || "";
    });
    syncStates();

    modal.style.display = "flex";
    modal.setAttribute("aria-hidden", "false");
  }

  function closeModal() {
    const modal = $("profile-edit-modal");
    if (!modal) return;
    modal.style.display = "none";
    modal.setAttribute("aria-hidden", "true");
    temp.a = ""; temp.b = ""; temp.bg = "";
    setBusy(false);
  }

  // ---------- 保存 ----------
  function doSave() {
    if (saving) return;
    const clean = (v, max) => (v || "").replace(/\s+/g, " ").trim().slice(0, max);
    const saved = loadProfile();
    const val = (id) => ($(id) || {}).value;
    const data = {
      a: {
        name: clean(val("edit-name-a"), 12) || DEFAULTS.a.name,
        loc: clean(val("edit-loc-a"), 12),
        avatar: temp.a || saved.a.avatar || ""
      },
      b: {
        name: clean(val("edit-name-b"), 12) || DEFAULTS.b.name,
        loc: clean(val("edit-loc-b"), 12),
        avatar: temp.b || saved.b.avatar || ""
      },
      sign: clean(val("edit-sign"), 30),
      bg: temp.bg || saved.bg || ""
    };
    if (!saveProfile(data)) return;
    closeModal();
    renderProfileCard();
    toast("名片已更新");
  }

  // ---------- 绑定 ----------
  function bind() {
    const card = $("profile-card");
    if (card) {
      card.style.cursor = "pointer";
      card.addEventListener("click", openModal);
    }

    ["pem-close-x", "pem-cancel"].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener("click", closeModal);
    });
    const save = $("pem-save");
    if (save) save.addEventListener("click", doSave);

    // 点遮罩空白处关闭（点卡片内部不关）
    const modal = $("profile-edit-modal");
    if (modal) modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });

    // 两个头像：点圆框选图，压缩后存进 temp，点保存才落盘
    ["a", "b"].forEach((side) => {
      const btn = $("btn-avatar-" + side), input = $("upload-avatar-" + side);
      if (!btn || !input) return;
      btn.addEventListener("click", () => input.click());
      input.addEventListener("change", () => {
        handlePick(input, "square", 200, (url) => { temp[side] = url; syncStates(); });
      });
    });

    const btnB = $("btn-bg"), upB = $("upload-bg");
    if (btnB && upB) {
      btnB.addEventListener("click", () => upB.click());
      upB.addEventListener("change", () => {
        handlePick(upB, "width", 800, (url) => { temp.bg = url; syncStates(); });
      });
    }

    // 清除自定义图片：立即落盘并刷新，避免“点了没反应”
    const reset = $("pem-reset");
    if (reset) reset.addEventListener("click", () => {
      temp.a = ""; temp.b = ""; temp.bg = "";
      const d = loadProfile();
      d.a.avatar = ""; d.b.avatar = ""; d.bg = "";
      if (!saveProfile(d)) return;
      renderProfileCard();
      // 弹窗还开着时同步预览圆，不然里面还挂着旧图
      const modal = $("profile-edit-modal");
      if (modal && modal.style.display !== "none") syncStates();
      toast("已清除自定义头像与背景");
    });
  }

  function init() {
    renderProfileCard();
    bind();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  // 供其他模块（主题重置等）主动刷新
  window.ProfileCard = { render: renderProfileCard, load: loadProfile, open: openModal, close: closeModal };
})();
