/* ===== imagegen.js —— 生图模式 + 多生图 API 管理 =====
 * 轻量配置（接口地址/Key/模型/尺寸/当前选中 ID）存 localStorage；
 * 生成出来的图片一律转 Blob 存 IndexedDB（复用 App.mediaPut/mediaGet），界面用 objectURL 显示。
 */
(function () {
  "use strict";
  const A = () => window.App;
  const esc = s => (window.App ? window.App.esc(s) : String(s == null ? "" : s));

  const LS_LIST = "image_api_list";
  const LS_ACTIVE = "active_image_api_id";
  const SIZES = [
    { v: "1024x1024", t: "方图 1:1" },
    { v: "1024x1792", t: "竖图 9:16" },
    { v: "1792x1024", t: "横图 16:9" }
  ];

  /* ============ 轻量配置（localStorage） ============ */
  function readList() {
    try {
      const raw = localStorage.getItem(LS_LIST);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter(x => x && x.id) : [];
    } catch (e) { return []; }
  }
  function writeList(list) {
    try { localStorage.setItem(LS_LIST, JSON.stringify(list || [])); return true; }
    catch (e) { return false; }
  }
  function activeId() {
    try { return localStorage.getItem(LS_ACTIVE) || ""; } catch (e) { return ""; }
  }
  function setActiveId(id) {
    try { localStorage.setItem(LS_ACTIVE, id || ""); } catch (e) { /* 存不上就算了 */ }
  }
  function activeApi() {
    const list = readList();
    if (!list.length) return null;
    const id = activeId();
    return list.find(x => x.id === id) || list[0];
  }
  function uid() { return (A() && A().uid) ? A().uid() : "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  // 去掉末尾多余的斜杠（字符串拼接，避开静态检查对斜杠的误判）
  function trimEnd(s) {
    let v = String(s || "");
    while (v.length && v.charAt(v.length - 1) === "/") v = v.slice(0, -1);
    return v;
  }
  function makeApi(d) {
    d = d || {};
    return {
      id: d.id || uid(),
      name: String(d.name || "生图接口").slice(0, 20),
      baseUrl: trimEnd(String(d.baseUrl || "").trim()),
      key: String(d.key || "").trim(),
      model: String(d.model || "gpt-image-1").trim(),
      size: SIZES.some(s => s.v === d.size) ? d.size : SIZES[0].v,
      // 参考图锁脸：on=自动带上 TA 的标准照；auto=接口名支持时自动带；off=从不带
      refMode: d.refMode === "on" || d.refMode === "off" ? d.refMode : "auto"
    };
  }
  function saveApi(api) {
    const list = readList();
    const i = list.findIndex(x => x.id === api.id);
    if (i >= 0) list[i] = api; else list.push(api);
    if (!writeList(list)) return false;
    setActiveId(api.id);
    return true;
  }
  function removeApi(id) {
    const list = readList().filter(x => x.id !== id);
    writeList(list);
    if (activeId() === id) setActiveId(list.length ? list[0].id : "");
    return list;
  }

  /* ============ 模型自动拉取（GET baseUrl + /v1/models） ============ */
  // 拉回模型列表；接口不支持时给出可读错误，由界面退回手填
  async function fetchModels(cfg) {
    if (!cfg || !cfg.baseUrl) throw new Error("先填 Base URL");
    const headers = {};
    if (cfg.key) headers.Authorization = "Bearer " + cfg.key;
    let res;
    try {
      res = await fetch(trimEnd(cfg.baseUrl) + "/v1/models", { method: "GET", headers });
    } catch (e) {
      throw new Error("请求发不出去：" + (e && e.message ? e.message : "网络或跨域被拦截"));
    }
    const txt = await res.text().catch(() => "");
    let payload = null;
    try { payload = txt ? JSON.parse(txt) : null; } catch (e) { payload = null; }
    if (!res.ok) {
      const msg = (payload && payload.error && (payload.error.message || payload.error.code)) || (txt ? txt.slice(0, 100) : "HTTP " + res.status);
      throw new Error("接口报错：" + msg);
    }
    const raw = payload && Array.isArray(payload.data) ? payload.data : (Array.isArray(payload) ? payload : []);
    const ids = raw.map(m => (m && typeof m === "object" ? String(m.id || m.name || m.model || "") : String(m || ""))).filter(Boolean);
    const uniq = Array.from(new Set(ids));
    if (!uniq.length) throw new Error("接口没返回模型列表");
    // 生图相关模型排在前面，方便默认选中
    const score = id => ["image", "dall", "seedream", "flux", "stable", "diffus", "jimeng", "hunyuan", "cogview", "kolors", "imagen", "grok", "nano", "photon", "imageedit"].some(k => String(id).toLowerCase().indexOf(k) >= 0) ? 0 : 1;
    return uniq.sort((a, b) => score(a) - score(b) || a.localeCompare(b));
  }

  /* ============ 参考图锁脸（标准照 + 编辑接口） ============ */
  const FACE_KEY = id => "face_ref_" + String(id || "");
  function hasFace(id) { return !!(id && A().state && A().state.faceRefs && A().state.faceRefs[id]); }
  function faceMeta(id) { return (A().state && A().state.faceRefs && A().state.faceRefs[id]) || null; }
  async function faceBlob(id) {
    if (!hasFace(id)) return null;
    try { return await A().mediaGet(FACE_KEY(id)); } catch (e) { return null; }
  }
  // 居中裁剪 + 缩到 512，转 JPEG Blob（参考图不需要原图大小，越小上传越快）
  async function shrinkFace(file, size) {
    size = size || 512;
    const bmp = await createImageBitmap(file);
    const side = Math.min(bmp.width, bmp.height);
    const sx = Math.round((bmp.width - side) / 2);
    const sy = Math.round((bmp.height - side) / 2);
    const cv = document.createElement("canvas");
    cv.width = size; cv.height = size;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(bmp, sx, sy, side, side, 0, 0, size, size);
    if (bmp.close) { try { bmp.close(); } catch (e) { } }
    return await new Promise((resolve, reject) => {
      cv.toBlob(b => b ? resolve(b) : reject(new Error("图片处理失败")), "image/jpeg", 0.86);
    });
  }
  async function setFace(id, file) {
    if (!id) throw new Error("找不到联系人");
    if (!file || String(file.type || "").slice(0, 6) !== "image/") throw new Error("选一张图片");
    const blob = await shrinkFace(file, 512);
    const key = FACE_KEY(id);
    await A().mediaPut(key, blob);
    const st = A().state;
    if (!st.faceRefs || typeof st.faceRefs !== "object") st.faceRefs = {};
    st.faceRefs[id] = { key, ts: Date.now(), w: blob.size };
    A().save();
    return st.faceRefs[id];
  }
  async function clearFace(id) {
    const st = A().state;
    if (st.faceRefs && st.faceRefs[id]) {
      try { await A().mediaDel(st.faceRefs[id].key); } catch (e) { }
      delete st.faceRefs[id];
      A().save();
    }
  }
  // 接口名里看着像支持图片输入的就自动带参考图；dall-e 系列肯定不支持
  function supportsRef(cfg) {
    if (!cfg) return false;
    if (cfg.refMode === "off") return false;
    if (cfg.refMode === "on") return true;
    const s = ((cfg.model || "") + " " + (cfg.name || "") + " " + (cfg.baseUrl || "")).toLowerCase();
    if (has(s, "dall-e") || has(s, "dall_e") || has(s, "dalle")) return false;
    return ["image-edit", "edit", "gpt-image", "gptimage", "seededit", "nano", "photon", "jimeng", "kolors", "flux"].some(k => s.indexOf(k) >= 0);
  }
  // 参考图 → data URL（只给单次请求用，不落盘）
  async function blobToDataUrl(blob) {
    return await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ""));
      fr.onerror = () => reject(new Error("参考图读取失败"));
      fr.readAsDataURL(blob);
    });
  }
  // 拼锁脸提示：让模型保持同一个人，只换动作/环景
  function facePrompt(extra) {
    return "同一个人物，必须与参考图保持完全一致的五官、脸型、发型发色与肤色，只改变动作、表情、服装与周环境；"
      + "不要换脸、不要变成另一个人、不要多人同框。" + (extra ? "画面内容：" + String(extra) : "");
  }

  /* ============ 调用（标准 OpenAI 图像接口） ============ */
  function sizeOf(preset) {
    if (preset === "api") return null;
    const hit = SIZES.find(s => s.v === preset);
    return hit ? hit.v : null;
  }
  // 兼容 data[0].url 与 data[0].b64_json 两种返回
  function pickImage(payload) {
    const item = payload && Array.isArray(payload.data) ? payload.data[0] : null;
    if (!item) return null;
    if (item.b64_json) return { kind: "b64", value: String(item.b64_json) };
    if (item.url) return { kind: "url", value: String(item.url) };
    return null;
  }
  async function b64ToBlob(b64) {
    const bin = atob(String(b64).replace(/\s+/g, ""));
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: "image/png" });
  }
  // 去掉末尾多余的斜杠（字符串拼接，避开正则字面量）
  function trimEnd(s) {
    let v = String(s || "");
    while (v.length && v.charAt(v.length - 1) === "/") v = v.slice(0, -1);
    return v;
  }
  // 判断是否包含子串（字符串查找，不用正则）
  function has(hay, needle) { return String(hay || "").indexOf(needle) >= 0; }
  // 返回 { blob, key, url, note }：url 转存失败时保留链接兜底显示
  // opts.faceBlob：参考图（锁脸）；有参考图且接口支持时优先走 images/edits
  async function generate(cfg, prompt, preset, opts) {
    opts = opts || {};
    if (!cfg || !cfg.baseUrl || !cfg.model) throw new Error("还没有可用的生图接口，先去接口页添加一个");
    if (!prompt) throw new Error("先写一句画面描述");
    const size = sizeOf(preset) || cfg.size || SIZES[0].v;
    const headers = { "Content-Type": "application/json" };
    if (cfg.key) headers.Authorization = "Bearer " + cfg.key;

    // 先试参考图锁脸：失败不阻断，退回普通生图，只在结果里留一句说明
    let refNote = "";
    if (opts.faceBlob && supportsRef(cfg)) {
      try {
        const dataUrl = await blobToDataUrl(opts.faceBlob);
        const r = await postEdit(cfg, facePrompt(prompt), dataUrl);
        const t = await r.text().catch(() => "");
        let p = null;
        try { p = t ? JSON.parse(t) : null; } catch (e) { p = null; }
        if (r.ok) {
          const got = pickImage(p);
          if (got) {
            const out = await storeResult(got);
            return Object.assign(out, { note: "已用参考图锁脸", ref: true });
          }
        }
        refNote = "参考图被接口拒了（" + ((p && p.error && p.error.message) || "HTTP " + r.status).slice(0, 60) + "），已改用普通生图";
      } catch (e) {
        refNote = "参考图请求发不出去，已改用普通生图";
      }
    }

    const body = { model: cfg.model, prompt: prompt, n: 1, size };
    let res;
    try {
      res = await fetch(cfg.baseUrl + "/v1/images/generations", { method: "POST", headers, body: JSON.stringify(body) });
    } catch (e) {
      throw new Error("请求发不出去：" + (e && e.message ? e.message : "网络或跨域被拦截"));
    }
    let payload = null;
    const txt = await res.text().catch(() => "");
    try { payload = txt ? JSON.parse(txt) : null; } catch (e) { payload = null; }
    if (!res.ok) {
      const msg = (payload && payload.error && (payload.error.message || payload.error.code)) || (txt ? txt.slice(0, 120) : "HTTP " + res.status);
      throw new Error("接口报错：" + msg);
    }
    const got = pickImage(payload);
    if (!got) throw new Error("接口没返回图片，检查一下模型名是否支持生图");
    const out = await storeResult(got);
    return Object.assign(out, { note: refNote, ref: false });
  }
  // 统一落盘：b64 直接转 Blob；url 先 fetch 成 Blob，跨域失败就保留链接兜底
  async function storeResult(got) {
    if (got.kind === "b64") {
      const blob = await b64ToBlob(got.value);
      const key = "gen_" + uid();
      await A().mediaPut(key, blob);
      return { blob, key, url: URL.createObjectURL(blob), note: "" };
    }
    try {
      const r = await fetch(got.value);
      if (!r.ok) throw new Error("HTTP " + r.status);
      const blob = await r.blob();
      const key = "gen_" + uid();
      await A().mediaPut(key, blob);
      return { blob, key, url: URL.createObjectURL(blob), note: "" };
    } catch (e) {
      return { blob: null, key: "", url: got.value, note: "图片链接跨域转存失败，已用原链接显示（可能过期）" };
    }
  }

  // 带参考图时走编辑接口：multipart 的 image[] 字段，兼容 OpenAI images/edits
  async function postEdit(cfg, prompt, dataUrl) {
    const bin = await (await fetch(dataUrl)).blob();
    const fd = new FormData();
    fd.append("model", cfg.model);
    fd.append("prompt", prompt);
    fd.append("n", "1");
    const size = cfg.size || SIZES[0].v;
    // gpt-image-1 只接受固定几档尺寸，其他值会被拒；报错时调用方会退回无参考图重试
    fd.append("size", size);
    fd.append("image", bin, "face.jpg");
    const headers = {};
    if (cfg.key) headers.Authorization = "Bearer " + cfg.key;
    return await fetch(cfg.baseUrl + "/v1/images/edits", { method: "POST", headers, body: fd });
  }

  /* ============ 设置页：生图 API 分组（由接口页调用） ============ */
  function renderBox(mount) {
    if (!mount) return;
    // 事件只绑一次，绑在容器上用委托；重渲染只换 innerHTML，监听器靠冒泡继续生效，点“新增”不会失效
    if (!mount.dataset.igBound) {
      mount.dataset.igBound = "1";
      mount.addEventListener("click", (ev) => {
        const add = ev.target.closest("#ig-add");
        if (add && mount.contains(add)) { openForm(null, () => draw(mount)); return; }
        const row = ev.target.closest(".ig-row");
        if (!row || !mount.contains(row)) return;
        const del = ev.target.closest("[data-del]");
        const edit = ev.target.closest("[data-edit]");
        if (del) {
          A().confirmDialog("删除这个生图接口？", () => { removeApi(del.dataset.del); draw(mount); A().toast("已删除"); });
          return;
        }
        if (edit) { const a = readList().find(x => x.id === edit.dataset.edit); if (a) openForm(a, () => draw(mount)); return; }
        setActiveId(row.dataset.id); draw(mount);
        A().toast("已切到：" + (readList().find(x => x.id === row.dataset.id) || {}).name);
      });
    }
    draw(mount);
  }

  function draw(mount) {
    const rowHTML = a =>
      '<div class="ig-row' + (a.id === activeId() ? " on" : "") + '" data-id="' + esc(a.id) + '">' +
      '<span class="ig-dot" aria-hidden="true"></span>' +
      '<span class="ig-main"><b>' + esc(a.name) + "</b><span>" + esc(a.model) + " · " + esc(a.size) + " · " + esc(a.baseUrl || "没填地址") + "</span></span>" +
      '<button class="ig-edit" type="button" data-edit="' + esc(a.id) + '">编辑</button>' +
      '<button class="ig-del" type="button" data-del="' + esc(a.id) + '">删除</button></div>';
    const list = readList();
    const cur = activeApi();
    mount.innerHTML =
      '<div class="ig-cur">' +
      (cur
        ? "当前使用：<b>" + esc(cur.name || cur.model || "未命名") + "</b>"
        : '<span style="color:var(--text-2,#8a7f72)">还没有可用的生图接口，点下面按钮新增一个</span>') +
      "</div>" +
      (list.length ? '<div class="ig-list">' + list.map(rowHTML).join("") + "</div>" : '<p class="ig-empty">还没有生图接口，点下面按钮添加一个（支持 gpt-image-1 / dall-e-3 等标准 OpenAI 格式）</p>') +
      '<button class="btn" id="ig-add" type="button" style="width:100%;margin-top:10px">+ 新增生图接口</button>' +
      '<div id="ig-tip" class="tts-result" style="display:none"></div>';
  }

  function openForm(api, after) {
      const a = api || { name: "", baseUrl: "", key: "", model: "gpt-image-1", size: SIZES[0].v };
      const sizeOpts = SIZES.map(s => '<option value="' + s.v + '"' + (a.size === s.v ? " selected" : "") + ">" + s.t + "（" + s.v + "）</option>").join("");
      let mask = null;
      mask = A().openSheet(api ? "编辑生图接口" : "新增生图接口",
        '<div class="field"><label>名称</label><input name="ig-name" value="' + esc(a.name) + '" placeholder="比如：画图主号"/></div>' +
        '<div class="field"><label>Base URL（只填域名，会自动补 /v1/images/generations）</label><input name="ig-base" value="' + esc(a.baseUrl) + '" placeholder="https://api.xxx.com"/></div>' +
        '<div class="field"><label>API Key</label><input name="ig-key" type="password" autocomplete="off" value="' + esc(a.key) + '" placeholder="sk-..."/></div>' +
        '<div class="field"><label>模型名（点“拉取模型”可自动获取，也可直接手填）</label>' +
        '<div class="ig-model-row"><input name="ig-model" value="' + esc(a.model) + '" placeholder="比如 gpt-image-1"/>' +
        '<button class="btn ghost sm" name="ig-fetch" type="button">拉取模型</button></div>' +
        '<div class="ig-models" id="ig-models" hidden></div></div>' +
        '<div class="field"><label>默认尺寸</label><select name="ig-size">' + sizeOpts + "</select></div>" +
        '<div class="field"><label>参考图锁脸</label><select name="ig-ref">' +
        '<option value="auto"' + (a.refMode !== "on" && a.refMode !== "off" ? " selected" : "") + '>自动（接口名看着支持就自动带上 TA 的标准照）</option>' +
        '<option value="on"' + (a.refMode === "on" ? " selected" : "") + '>强制带参考图（走 images/edits）</option>' +
        '<option value="off"' + (a.refMode === "off" ? " selected" : "") + '>从不带（只用文字锁长相）</option></select></div>',
        (get) => {
          // 保存：直接用模型输入框里的值（拉取成功后也会回填到这里）
          const model = String(get("ig-model")).trim();
          const next = makeApi({ id: a.id, name: get("ig-name").trim() || "生图接口", baseUrl: get("ig-base"), key: get("ig-key"), model, size: get("ig-size"), refMode: get("ig-ref") });
          if (!next.baseUrl) { A().toast("Base URL 不能空"); return false; }
          if (!next.model) { A().toast("先拉取或手填一个模型"); return false; }
          if (!saveApi(next)) { A().toast("保存失败：本机存储可能被占满"); return false; }
          A().toast("已保存并选中"); after && after();
        });
      // 拉取模型：用当前填的 Base URL + Key 请求 /v1/models，成功后显示可点选列表，点一下填进模型框
      const manual = mask && mask.querySelector("[name=ig-model]");
      const fetchBtn = mask && mask.querySelector("[name=ig-fetch]");
      const listBox = mask && mask.querySelector("#ig-models");
      if (!manual || !fetchBtn || !listBox) return;
      const doFetch = async () => {
        const cfg = { baseUrl: mask.querySelector("[name=ig-base]").value.trim(), key: mask.querySelector("[name=ig-key]").value.trim() };
        if (!cfg.baseUrl) { A().toast("先填 Base URL"); return; }
        fetchBtn.disabled = true; fetchBtn.textContent = "拉取中…";
        try {
          const models = await fetchModels(cfg);
          listBox.hidden = false;
          listBox.innerHTML = models.map(m => '<button class="ig-model-opt' + (m === manual.value ? " on" : "") + '" type="button" data-model="' + esc(m) + '">' + esc(m) + "</button>").join("");
          A().toast("已拉取 " + models.length + " 个模型，点一个填进去");
        } catch (e) {
          A().toast("拉取失败：" + (e && e.message ? e.message : "接口不支持") + "，可手填模型名");
        } finally {
          fetchBtn.disabled = false; fetchBtn.textContent = "拉取模型";
        }
      };
      fetchBtn.onclick = doFetch;
      listBox.onclick = ev => {
        const b = ev.target.closest("[data-model]"); if (!b) return;
        manual.value = b.dataset.model;
        listBox.querySelectorAll(".ig-model-opt").forEach(x => x.classList.toggle("on", x === b));
      };
      // 编辑已有接口时自动拉一次；失败不打扰，保留当前模型可手填
      if (a.baseUrl) doFetch();
  }

  /* ============ 生图面板 ============ */
  let last = null;   // 最近一次结果 { key, url, prompt }，用于存相册/发聊天
  let objUrl = "";   // 当前 objectURL，重新生成时回收
  let faceSel = "";  // 面板里选的锁脸对象：""=不带 / "me"=用你自己的照片 / "api"=用面板上传的参考图 / 其他=联系人 id
  let panelFaceUrl = ""; // 面板上传的参考图预览 objectURL（关闭面板时回收）
  const PANEL_FACE_KEY = "face_ref_panel"; // 面板参考图在 IndexedDB 里的稳定 key

  // 当前正在看的会话 id（由 chat.js 进出聊天页时写入）：
  // 从聊天页“＋”打开生图面板时，“发送到聊天”默认发到这个会话，而不是固定发给第一个联系人
  let currentContactId = "";
  function setCurrentContact(id) { currentContactId = id || ""; }

  function revoke() { if (objUrl && objUrl.startsWith("blob:")) { try { URL.revokeObjectURL(objUrl); } catch (e) { } } objUrl = ""; }
  function revokePanelFace() { if (panelFaceUrl && panelFaceUrl.startsWith("blob:")) { try { URL.revokeObjectURL(panelFaceUrl); } catch (e) { } } panelFaceUrl = ""; }
  // 模块级参考图预览 objectURL：面板关闭后重新打开时旧 URL 已失效，必须先释放再重建
  function resetPanelFaceUrl() {
    if (panelFaceUrl && panelFaceUrl.startsWith("blob:")) { try { URL.revokeObjectURL(panelFaceUrl); } catch (e) { } }
    panelFaceUrl = "";
  }

  // 面板上传的参考图（锁脸）：Canvas 压缩后 Blob 存 IndexedDB，不碰 localStorage
  async function panelFaceBlob() {
    try { return await A().mediaGet(PANEL_FACE_KEY); } catch (e) { return null; }
  }
  async function savePanelFace(file) {
    const blob = await shrinkFace(file, 512);
    await A().mediaPut(PANEL_FACE_KEY, blob);
    revokePanelFace();
    panelFaceUrl = URL.createObjectURL(blob);
    return panelFaceUrl;
  }
  async function dropPanelFace() {
    // 唯一删除入口：用户主动点“清除参考图”时才删 IndexedDB
    try { await A().mediaDel(PANEL_FACE_KEY); } catch (e) { }
    resetPanelFaceUrl();
    if (faceSel === "api") faceSel = "";
  }

  function open() {
    // 重新进入生图页：先释放上一次遗留的预览 objectURL，避免用失效的 blob: 链接显示缩略图
    resetPanelFaceUrl();
    const mask = document.createElement("div");
    mask.className = "ig-mask";
    mask.style.position = "fixed";
    const sizeBtn = p => '<button class="ig-size" type="button" data-size="' + p + '">' + (p === "api" ? "跟随接口" : (SIZES.find(s => s.v === p) || {}).t) + "</button>";
    // 锁脸对象：TA + 你自己；没传标准照的不列入
    const faceOpts = () => {
      const st = A().state || {};
      const cs = Array.isArray(st.contacts) ? st.contacts.filter(x => x && hasFace(x.id)) : [];
      const mine = hasFace("me");
      const items = cs.map(x => ({ v: x.id, t: x.name || "TA" })).concat(mine ? [{ v: "me", t: "我自己" }] : []);
      return items;
    };
    const faceRow = () => {
      const items = faceOpts();
      const faceBtns =
        '<button class="ig-face-btn' + (faceSel === "" ? " on" : "") + '" type="button" data-face="">不带</button>' +
        '<button class="ig-face-btn' + (faceSel === "api" ? " on" : "") + '" type="button" data-face="api">' + (panelFaceUrl ? "用上传的图" : "＋ 上传参考图") + "</button>" +
        items.map(o => '<button class="ig-face-btn' + (faceSel === o.v ? " on" : "") + '" type="button" data-face="' + esc(o.v) + '">' + esc(o.t) + "</button>").join("");
      const hint = items.length ? "" : '<span class="ig-face-hint">也可以去聊天页 ··· → 标准照（锁脸）存 TA 的照片</span>';
      return '<div class="ig-face"><span class="ig-face-lab">参考图锁脸</span><div class="ig-faces" id="ig-faces">' + faceBtns + "</div>" + hint +
        '<div class="ig-refbox" id="ig-refbox"' + (panelFaceUrl ? "" : " hidden") + '>' +
        '<img class="ig-ref-thumb" id="ig-ref-thumb" alt="参考图"/>' +
        '<div class="ig-ref-acts"><button class="btn ghost sm" type="button" id="ig-ref-re">换一张</button>' +
        '<button class="btn ghost sm" type="button" id="ig-ref-del">清除参考图</button></div></div>' +
        '<input type="file" accept="image/*" class="ig-ref-file" id="ig-ref-file" hidden/></div>';
    };
    mask.innerHTML =
      '<div class="ig-panel">' +
      '<div class="ig-bar"><button class="ig-close" type="button" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></button>' +
      '<button class="ig-api" type="button"><span>当前接口</span><b id="ig-api-name">未设置</b><svg class="ico"><use href="#i-back"/></svg></button></div>' +
      '<div class="field"><label>画面描述</label><textarea id="ig-prompt" placeholder="一只戴草帽的橘猫，燕麦色水彩风…"></textarea></div>' +
      '<div class="ig-sizes">' + sizeBtn("api") + SIZES.map(s => sizeBtn(s.v)).join("") + "</div>" +
      '<div id="ig-face-wrap">' + faceRow() + "</div>" +
      '<button class="btn" id="ig-run" type="button" style="width:100%">生成</button>' +
      '<div class="ig-out" id="ig-out" style="display:none"></div>' +
      "</div>";
    document.body.appendChild(mask);
    const close = () => { revokePanelFace(); mask.remove(); };
    mask.querySelector(".ig-close").onclick = close;
    mask.onclick = e => { if (e.target === mask) close(); };

    const nameEl = mask.querySelector("#ig-api-name");
    const drawApi = () => {
      const a = activeApi();
      nameEl.textContent = a ? a.name : "未设置，点这里去添加";
    };
    drawApi();
    // 点接口名：在列表里快速切换（长按/再点同一个可跳设置）
    mask.querySelector(".ig-api").onclick = () => {
      const list = readList();
      if (!list.length) {
        A().confirmDialog("还没有生图接口，现在去“接口”页添加吗？", () => { close(); A().openApp("api"); });
        return;
      }
      const pick = document.createElement("div");
      pick.className = "ig-pick";
      pick.innerHTML = list.map(a => '<button class="ig-pick-item' + (a.id === activeId() ? " on" : "") + '" type="button" data-id="' + esc(a.id) + '"><b>' + esc(a.name) + "</b><span>" + esc(a.model) + "</span></button>").join("") +
        '<button class="ig-pick-item" type="button" data-more="1"><b>管理生图接口…</b><span>新增 / 编辑 / 删除</span></button>';
      mask.appendChild(pick);
      pick.onclick = ev => {
        const btn = ev.target.closest("[data-id],[data-more]");
        if (!btn) { if (ev.target === pick) pick.remove(); return; }
        if (btn.dataset.more) { pick.remove(); close(); A().openApp("api"); return; }
        setActiveId(btn.dataset.id); drawApi(); pick.remove();
      };
    };

    let preset = "api";
    const faceWrap = mask.querySelector("#ig-face-wrap");
    const syncRefBox = () => {
      const box = faceWrap.querySelector("#ig-refbox");
      const thumb = faceWrap.querySelector("#ig-ref-thumb");
      if (!box || !thumb) return;
      if (panelFaceUrl) { thumb.src = panelFaceUrl; box.hidden = false; }
      else { box.hidden = true; thumb.removeAttribute("src"); }
    };
    const redrawFace = () => {
      faceWrap.innerHTML = faceRow();
      syncRefBox();
      const file = faceWrap.querySelector("#ig-ref-file");
      if (file) {
        file.onchange = async () => {
          const f = file.files && file.files[0];
          file.value = "";
          if (!f) return;
          try {
            await savePanelFace(f);
            faceSel = "api";
            redrawFace();
            A().toast("参考图已存到本机，生成时自动带上");
          } catch (e) { A().toast("参考图处理失败：" + (e && e.message ? e.message : "换一张试试")); }
        };
      }
      const reBtn = faceWrap.querySelector("#ig-ref-re");
      const delBtn = faceWrap.querySelector("#ig-ref-del");
      if (reBtn) reBtn.onclick = () => { const f = faceWrap.querySelector("#ig-ref-file"); if (f) f.click(); };
      if (delBtn) delBtn.onclick = async () => { await dropPanelFace(); redrawFace(); A().toast("已清除参考图"); };
    };
    redrawFace();
    // 从 IndexedDB 回显之前上传的参考图（Blob 存本机，不碰 localStorage）；回显后重绘一次锁脸行
    // 只有用户点“清除参考图”才删 IndexedDB；关闭面板/切页只回收 objectURL，绝不删数据
    panelFaceBlob().then(b => {
      if (b && !panelFaceUrl) { panelFaceUrl = URL.createObjectURL(b); redrawFace(); }
      // 本机确实没有参考图时，退回默认档，避免“按钮显示用上传的图但实际没有”
      else if (!b && faceSel === "api") { faceSel = ""; redrawFace(); }
    }).catch(() => { });
    faceWrap.onclick = e => {
      const b = e.target.closest("[data-face]"); if (!b) return;
      if (b.dataset.face === "api" && !panelFaceUrl) {
        const f = faceWrap.querySelector("#ig-ref-file"); if (f) f.click();
        return;
      }
      faceSel = b.dataset.face;
      redrawFace();
    };
    const sizes = mask.querySelectorAll(".ig-size");
    mask.querySelector(".ig-sizes").onclick = e => {
      const b = e.target.closest(".ig-size"); if (!b) return;
      preset = b.dataset.size;
      sizes.forEach(x => x.classList.toggle("on", x === b));
    };
    sizes[0].classList.add("on");

    const out = mask.querySelector("#ig-out");
    const run = mask.querySelector("#ig-run");
    const setBusy = on => { run.disabled = on; run.textContent = on ? "生成中…（最长等 90 秒）" : "再生成一张"; };
    const fail = msg => { out.style.display = "block"; out.className = "ig-out err"; out.textContent = msg; };

    run.onclick = async () => {
      const prompt = mask.querySelector("#ig-prompt").value.trim();
      const cfg = activeApi();
      revoke(); last = null;
      out.style.display = "block"; out.className = "ig-out wait"; out.textContent = "画图中…别关掉这个面板";
      setBusy(true);
      try {
        // 锁脸：面板上传的参考图优先；否则用选中对象的标准照（接口不支持时 generate 内部会自动退回普通生图）
        let faceBlob_ = null;
        if (faceSel === "api") {
          faceBlob_ = await panelFaceBlob();
          if (!faceBlob_) A().toast("上传的参考图读不出来，本次不带参考图");
        } else if (faceSel) {
          faceBlob_ = await faceBlob(faceSel);
          if (faceSel && !faceBlob_) A().toast("这个对象的标准照读不出来，本次不带参考图");
        }
        const r = await generate(cfg, prompt, preset, { faceBlob: faceBlob_ });
        last = { key: r.key, url: r.url, prompt };
        if (r.url.startsWith("blob:")) objUrl = r.url;
        out.className = "ig-out ok";
        out.innerHTML =
          '<img class="ig-img" src="' + esc(r.url) + '" alt="生成结果"/>' +
          (r.note ? '<p class="ig-note">' + esc(r.note) + "</p>" : "") +
          '<div class="ig-acts">' +
          '<button class="btn ghost sm" type="button" data-act="album">存入相册</button>' +
          '<button class="btn ghost sm" type="button" data-act="chat">发送到聊天</button>' +
          '<button class="btn sm" type="button" data-act="save">保存</button></div>';
        out.onclick = async ev => {
          const btn = ev.target.closest("[data-act]"); if (!btn || !last) return;
          const act = btn.dataset.act;
          if (act === "save") {
            const a = document.createElement("a");
            a.href = last.url; a.download = "miao-" + Date.now() + ".png";
            document.body.appendChild(a); a.click(); a.remove();
            A().toast("已开始保存");
            return;
          }
          if (act === "album") {
            if (!last.key) { A().toast("这张图没存到本机，先保存下来再导入相册"); return; }
            const st = A().state;
            if (!Array.isArray(st.photos)) st.photos = [];
            st.photos.push({ id: A().uid(), key: last.key, ts: Date.now() });
            A().save(); btn.textContent = "已存相册"; A().toast("已存入相册");
            return;
          }
          if (act === "chat") {
            // 走 ChatKit 的对外投递：优先发到当前正在看的会话，否则落到第一个联系人；正在看聊天页时会直接重绘
            if (!window.ChatKit || !window.ChatKit.pushToContact) { A().toast("聊天模块未加载"); return; }
            const cs = Array.isArray(A().state.contacts) ? A().state.contacts : [];
            if (!cs.length) { A().toast("还没有聊天对象"); return; }
            const target = cs.find(x => x && x.id === currentContactId) || cs[0];
            const c = window.ChatKit.pushToContact(target.id, { role: "me", kind: "image", key: last.key, text: last.prompt });
            if (!c) { A().toast("发送失败：找不到会话"); return; }
            A().toast("已发到聊天");
            close(); A().openApp("chat");
          }
        };
      } catch (e) {
        fail((e && e.message ? e.message : "生成失败") + "。可以再点一次“生成”，或换个接口/模型。");
      } finally {
        setBusy(false);
      }
    };
  }

  // 聊天页“＋”里的生图入口：面板只能有一个，重复点不会叠层
  function openPanel() {
    if (document.querySelector(".ig-mask")) return;
    open();
  }

  /* ============ 桌面 App：生图 ============ */
  window.AppViews = window.AppViews || {};
  window.AppViews.imagegen = {
    title: "生图",
    render(body) {
      body.innerHTML =
        '<div class="ig-hero">' +
        '<div class="ig-hero-txt"><b>想画点什么</b><span>用你选好的生图接口，一句话出图，能直接丢进相册或发给 TA。</span></div>' +
        "</div>" +
        '<div class="ig-quick" id="ig-quick"></div>' +
        '<button class="btn" id="ig-open" type="button" style="width:100%;margin:14px 0 10px">打开生图面板</button>' +
        '<button class="btn ghost" id="ig-goto" type="button" style="width:100%">管理生图接口</button>' +
        '<p class="tts-tip">生成的图存在本机（IndexedDB），不会塞进轻量存储里；接口配置只存在这台手机。</p>';
      const quick = body.querySelector("#ig-quick");
      const drawQuick = () => {
        const list = readList();
        quick.innerHTML = list.length
          ? list.map(a => '<button class="ig-chip' + (a.id === activeId() ? " on" : "") + '" type="button" data-id="' + esc(a.id) + '">' + esc(a.name) + "</button>").join("")
          : '<span class="ig-empty">还没添加生图接口</span>';
      };
      drawQuick();
      quick.onclick = e => {
        const b = e.target.closest("[data-id]"); if (!b) return;
        setActiveId(b.dataset.id); drawQuick(); A().toast("已切到：" + (readList().find(x => x.id === b.dataset.id) || {}).name);
      };
      body.querySelector("#ig-open").onclick = open;
      body.querySelector("#ig-goto").onclick = () => A().openApp("api");
    }
  };

  window.ImageGen = {
    readList, saveApi, removeApi, activeApi, setActiveId, renderBox, generate, open, fetchModels,
    setCurrentContact,
    openPanel,
    // 参考图锁脸
    hasFace, faceMeta, faceBlob, setFace, clearFace, supportsRef, facePrompt,
    SIZES
  };
})();
