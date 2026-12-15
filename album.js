/* ============================================================
   情侣空间 · 相册（cp-album）
   ------------------------------------------------------------
   路由：由 coupleSpace.js 的内部子页机制挂载，window.CpAlbum.render(root)
   存储：照片二进制走 app.js 的 IndexedDB（mediaPut/mediaGet/mediaDelete），
         轻量元数据（备注 / 时间）走 localStorage（loadJSON/saveJSON）
   压缩：Canvas 统一压到 800px 宽，输出 JPEG Blob，避免原图撑爆本地存储
   AI 联动：备注写进 window.CpContext.recentPhotos()，
            由 ai.js 的 buildCpContext() 追加到主聊天 System Prompt
   红线：无 emoji，图标全部用内联 SVG；不触碰底部 Dock 与主导航
   ============================================================ */
(function () {
  "use strict";

  const MAX_W = 800;          // 统一压缩到 800px 宽
  const QUALITY = 0.82;       // JPEG 质量
  const KEY_META = "cp_album_meta_v1";
  const POOL = "cp_album";    // IndexedDB 中该模块的独立对象池

  const SVG = {
    plus: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    close: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    trash: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M10 4h4M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>',
    photo: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="8.5" cy="10" r="1.6"/><path d="M4 17l4.6-4.4a2 2 0 0 1 2.7 0L20 17"/></svg>',
    note: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 5h14v10l-4 4H5z"/><path d="M15 19v-4h4"/></svg>'
  };

  // ---------- 本地数据 ----------
  function meta() {
    const list = loadJSON(KEY_META, []);
    return Array.isArray(list) ? list.filter(p => p && p.key) : [];
  }
  function saveMeta(list) { saveJSON(KEY_META, list); }

  function fmtDay(ts) {
    const d = new Date(ts);
    return (d.getMonth() + 1) + "月" + d.getDate() + "日";
  }

  // ---------- 图片压缩：Canvas 缩到 800px 宽 ----------
  function readAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ""));
      fr.onerror = () => reject(new Error("读取失败"));
      fr.readAsDataURL(file);
    });
  }
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("图片解码失败"));
      img.src = src;
    });
  }
  async function compressToBlob(file) {
    const dataUrl = await readAsDataURL(file);
    const img = await loadImage(dataUrl);
    const iw = img.naturalWidth || img.width || MAX_W;
    const ih = img.naturalHeight || img.height || MAX_W;
    // 只降不放：比 800 窄的图保持原尺寸，避免放大糊掉
    const w = Math.min(iw, MAX_W);
    const h = Math.max(1, Math.round(ih * (w / iw)));
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d");
    if (!ctx) throw new Error("画布不可用");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise(res => cv.toBlob(res, "image/jpeg", QUALITY));
    if (!blob) throw new Error("压缩失败");
    return blob;
  }

  // ---------- 渲染 ----------
  async function render(root) {
    root.innerHTML =
      '<div class="cp-album">' +
        '<div class="cp-alb-head">' +
          '<div class="cp-alb-title"><b>情侣相册</b><i id="cpAlbCount">加载中</i></div>' +
          '<button class="cp-alb-add" id="cpAlbAdd" title="上传照片">' + SVG.plus + "</button>" +
        "</div>" +
        '<div class="cp-alb-grid" id="cpAlbGrid"></div>' +
        '<div class="cp-alb-empty hidden" id="cpAlbEmpty">' + SVG.photo +
          "<p>还没有照片</p><i>点右上角的加号，把你们的瞬间存进来</i></div>" +
      "</div>";

    const file = document.createElement("input");
    file.type = "file";
    file.accept = "image/*";
    file.multiple = true;
    file.className = "hidden";
    root.appendChild(file);

    const grid = root.querySelector("#cpAlbGrid");
    const count = root.querySelector("#cpAlbCount");
    const empty = root.querySelector("#cpAlbEmpty");

    root.querySelector("#cpAlbAdd").onclick = () => file.click();
    file.onchange = async () => {
      const files = Array.from(file.files || []).filter(f => f && /^image\//.test(f.type || ""));
      file.value = "";
      if (!files.length) return;
      toast("正在压缩照片…");
      for (const f of files) {
        try {
          const blob = await compressToBlob(f);
          const key = POOL + ":" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
          await mediaPut(key, blob);
          const note = await askNote(f.name);
          const list = meta();
          list.unshift({ key, note: note || "", size: blob.size, ts: Date.now() });
          saveMeta(list);
        } catch (e) {
          toast("这张没存进去：" + (e && e.message ? e.message : "未知错误"));
        }
      }
      toast("已存入情侣相册");
      await paint();
    };

    // 备注弹层：选填，取消则不写备注（照片仍然保留）
    function askNote(fileName) {
      return new Promise(resolve => {
        const mask = document.createElement("div");
        mask.className = "cp-sheet-mask";
        mask.innerHTML =
          '<div class="cp-sheet">' +
            '<h3>给这张照片写句话</h3>' +
            '<div class="cp-alb-file">' + esc(String(fileName || "").slice(0, 40)) + "</div>" +
            '<textarea id="cpAlbNote" maxlength="60" rows="3" placeholder="选填。写点什么，Ta 聊天时会提到它"></textarea>' +
            '<div class="cp-sheet-actions">' +
              '<button class="btn ghost" id="cpAlbSkip">跳过</button>' +
              '<button class="btn" id="cpAlbSave">保存</button>' +
            "</div>" +
          "</div>";
        document.body.appendChild(mask);
        const ta = mask.querySelector("#cpAlbNote");
        const done = val => { mask.remove(); resolve(val); };
        mask.querySelector("#cpAlbSkip").onclick = () => done("");
        mask.querySelector("#cpAlbSave").onclick = () => done((ta.value || "").trim());
        mask.onclick = ev => { if (ev.target === mask) done(""); };
        setTimeout(() => { try { ta.focus(); } catch (e) {} }, 60);
      });
    }

    async function paint() {
      const list = meta();
      count.textContent = list.length ? list.length + " 张" : "还没有照片";
      empty.classList.toggle("hidden", list.length > 0);
      grid.innerHTML = "";
      for (const p of list) {
        const cell = document.createElement("div");
        cell.className = "cp-alb-cell";
        cell.innerHTML = '<div class="cp-alb-ph"></div>' +
          (p.note ? '<span class="cp-alb-note">' + SVG.note + esc(p.note.slice(0, 24)) + "</span>" : "");
        cell.onclick = () => openViewer(p);
        grid.appendChild(cell);
        try {
          const blob = await mediaGet(p.key);
          if (!blob) { cell.remove(); continue; }
          const url = await blobToDataURL(blob);
          const ph = cell.querySelector(".cp-alb-ph");
          ph.style.backgroundImage = "url(" + url + ")";
          cell.dataset.ready = "1";
        } catch (e) { cell.remove(); }
      }
    }

    // 大图查看：备注 + 删除
    function openViewer(p) {
      const mask = document.createElement("div");
      mask.className = "cp-viewer";
      mask.innerHTML =
        '<button class="cp-viewer-close" id="cpVwClose">' + SVG.close + "</button>" +
        '<div class="cp-viewer-img" id="cpVwImg"></div>' +
        '<div class="cp-viewer-bar">' +
          '<div class="cp-viewer-meta"><b>' + esc(p.note || "没有备注") + "</b><i>" + fmtDay(p.ts) + "</i></div>" +
          '<button class="cp-viewer-del" id="cpVwDel">' + SVG.trash + "</button>" +
        "</div>";
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.querySelector("#cpVwClose").onclick = close;
      mask.onclick = ev => { if (ev.target === mask) close(); };
      mediaGet(p.key).then(blob => {
        if (!blob) { close(); return; }
        return blobToDataURL(blob).then(url => {
          mask.querySelector("#cpVwImg").style.backgroundImage = "url(" + url + ")";
        });
      }).catch(() => close());
      mask.querySelector("#cpVwDel").onclick = async () => {
        const ok = await confirmDialog({ title: "删除这张照片？", message: "删除后无法恢复。", confirmText: "删除", danger: true });
        if (!ok) return;
        try { await mediaDelete(p.key); } catch (e) {}
        saveMeta(meta().filter(x => x.key !== p.key));
        close();
        toast("已删除");
        paint();
      };
    }

    await paint();
  }

  // ---------- AI 联动：把最近备注交给主聊天 ----------
  function recentPhotos(n) {
    const out = [];
    try {
      const list = meta().slice(0, Math.max(1, n | 0));
      for (const p of list) out.push({ note: String(p.note || "").slice(0, 40), when: fmtDay(p.ts) });
    } catch (e) { /* 相册异常不影响聊天 */ }
    return out;
  }

  window.CpAlbum = { render, recentPhotos };
})();
