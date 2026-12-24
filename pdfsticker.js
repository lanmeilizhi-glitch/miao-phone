/* ===== pdfsticker.js —— 从 PDF 里抽表情包链接，批量下载入库 =====
   适用场景：PDF 是一份 Markdown 导出的表情包清单，长这样——
     1. 正在大量流失水分
     `https://xxx.cn/stickers/zhengzai-daliang-liushi-shuifen.png`
   做法：pdf.js 只读文本层（不渲染页面），按 y 坐标把 span 重组成行，
        再用正则抓出图片直链，名字取链接上面那一行（去掉"1. "这种序号）。

   两个必须知道的前提：
   1) pdf.js 是懒加载的（用到才从 CDN 拉），失败时给出可读提示，不拖慢启动；
   2) 下载图片走 fetch，受 CORS 限制。对方服务器没开跨域就会被浏览器拦，
      纯前端绕不过去——这里逐条标出失败原因，不会静默吞掉。
*/
(function () {
  "use strict";

  // pdf.js 版本钉死，避免上游改版把 API 换掉；worker 用同版本同目录
  const PDFJS_VERSION = "3.11.174";
  const PDFJS_SCRIPT = "https://cdn.jsdelivr.net/npm/pdfjs-dist@" + PDFJS_VERSION + "/build/pdf.min.js";
  const PDFJS_WORKER = "https://cdn.jsdelivr.net/npm/pdfjs-dist@" + PDFJS_VERSION + "/build/pdf.worker.min.js";

  // 认成表情包的图片后缀（允许带 ?query 或 #hash）
  const IMG_EXT = /\.(png|jpe?g|gif|webp|bmp|avif)(?:[?#][^\s`"'）)】\]]*)?/i;

  let loading = null; // 同一个脚本只注入一次

  /* ---------- pdf.js 懒加载 ---------- */
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = PDFJS_SCRIPT;
      s.async = true;
      s.onload = () => {
        const lib = window.pdfjsLib;
        if (!lib) { loading = null; reject(new Error("PDF 解析库加载异常")); return; }
        try { lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; } catch (e) { /* 拿不到 worker 时下面走主线程兜底 */ }
        resolve(lib);
      };
      s.onerror = () => {
        // 注入失败要清掉缓存，否则下次点按钮永远拿到同一个 rejected Promise
        loading = null;
        reject(new Error("PDF 解析库下载失败，请检查网络后重试"));
      };
      document.head.appendChild(s);
    });
    return loading;
  }

  // 解析 PDF：worker 起不来（file:// 或 CSP 限制）时退回主线程再试一次
  async function parsePdfData(data) {
    const lib = await loadPdfJs();
    const base = { data: data, verbosity: 0 };
    try {
      return await lib.getDocument(base).promise;
    } catch (e) {
      try {
        return await lib.getDocument(Object.assign({}, base, { disableWorker: true })).promise;
      } catch (e2) {
        throw new Error("PDF 打不开，可能已损坏或是扫描件（没有文字层）");
      }
    }
  }

  /* ---------- 文本层 → 行 ----------
     getTextContent 按 span 返回，一行可能被拆成好几段。这里按 y 坐标分桶，
     同桶内按 x 排序拼接，并且只在真正断开处补空格，避免把 URL 中间插空格。 */
  function spansToLines(items) {
    const rows = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const str = String(it.str || "");
      if (!str.replace(/\s+/g, "")) continue;
      const y = it.transform ? it.transform[5] : 0;
      const x = it.transform ? it.transform[4] : 0;
      // 宽度与字号用来判断两段之间到底有没有真的空开
      const w = (typeof it.width === "number" ? it.width : 0);
      const fs = (it.height || Math.abs(it.transform ? it.transform[3] : 0) || 10);
      // 行高的一半作为容差：同一行的 span 的 y 基本相同，但会有零点几的误差
      const h = (it.height || 10) * 0.6 || 6;
      let row = null;
      for (let r = 0; r < rows.length; r++) {
        if (Math.abs(rows[r].y - y) <= h) { row = rows[r]; break; }
      }
      if (!row) { row = { y: y, parts: [] }; rows.push(row); }
      row.parts.push({ x: x, w: w, s: str, fs: fs });
    }
    rows.sort((a, b) => b.y - a.y); // PDF 坐标从下往上，大的在上面
    return rows.map(r => {
      r.parts.sort((a, b) => a.x - b.x);
      let line = "";
      for (let i = 0; i < r.parts.length; i++) {
        const p = r.parts[i].s;
        // 首段前面没有前一段，不能去读 parts[-1]；只有从第二段起才算间距
        // 两段之间有明显水平间距才补空格；直接相接的（比如被拆开的 URL）不能插空格
        if (i > 0) {
          const prev = r.parts[i - 1];
          const gap = r.parts[i].x - (prev.x + prev.w);
          if (line && gap > (r.parts[i].fs || 10) * 0.25 && !/\s/.test(line.slice(-1)) && !/^\s/.test(p)) line += " ";
        }
        line += p;
      }
      return line.replace(/\s+/g, " ").trim();
    }).filter(Boolean);
  }

  /* ---------- 行 → 表情包条目 ---------- */
  // 从一行里清出干净的 URL：去掉反引号、引号、书名号等包裹
  function cleanUrl(raw) {
    let u = String(raw || "").trim();
    u = u.replace(/^[`'"“”‘’（(【[<]+/, "");
    u = u.replace(/[`'"“”‘’）)】\]>，,。;；]+$/, "");
    return u;
  }
  // 名字行：去掉"1. "「12、」「(3) 」这类序号前缀和 Markdown 加粗
  function cleanName(raw) {
    let n = String(raw || "").trim();
    n = n.replace(/^#+\s*/, "");
    n = n.replace(/\*\*/g, "").replace(/^#+/, "").replace(/#+$/, "");
    n = n.replace(/^\(?\d{1,4}\s*[.、．)）]\s*/, "");
    n = n.replace(/^[-—•·>]+\s*/, "");
    return n.trim();
  }
  // 一行里是不是"纯链接行"（去掉链接和标点后基本不剩东西）
  function isLinkOnlyLine(line) {
    return String(line).replace(/https?:\/\/\S+/gi, "").replace(/[`'"“”‘’（）()【】\s\-—·]/g, "").length === 0;
  }
  // 用 URL 的最后一段做兜底名字：拼音 slug 本身就可读
  function nameFromUrl(url) {
    let stem = "";
    try { stem = decodeURIComponent(String(url).split("/").pop().split(/[?#]/)[0]); }
    catch (e) { stem = String(url).split("/").pop().split(/[?#]/)[0]; }
    stem = stem.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
    return stem.slice(0, 16);
  }

  /* ---------- docx 支持：解 zip 取 word/document.xml ----------
     docx 就是个 zip，正文在 word/document.xml。这里不引入 JSZip，
     自己扫中央目录拿偏移与压缩方式，再交给浏览器原生 DecompressionStream。 */
  function readU16(dv, o) { return dv.getUint16(o, true); }
  function readU32(dv, o) { return dv.getUint32(o, true); }

  // 找 EOCD（结尾在文件末尾 64KB 内），拿中央目录的位置与大小
  function findEocd(dv) {
    const min = Math.max(0, dv.byteLength - 22 - 65536);
    for (let i = dv.byteLength - 22; i >= min; i--) {
      if (readU32(dv, i) === 0x06054b50) {
        return { count: readU16(dv, i + 10), size: readU32(dv, i + 12), offset: readU32(dv, i + 16) };
      }
    }
    return null;
  }

  // 从中央目录里拿指定条目的本地头偏移与压缩方式
  function zipEntryInfo(dv, want) {
    const eocd = findEocd(dv);
    if (!eocd) throw new Error("不是有效的 docx（没找到 zip 结尾）");
    let p = eocd.offset;
    for (let i = 0; i < eocd.count; i++) {
      if (p + 46 > dv.byteLength || readU32(dv, p) !== 0x02014b50) break;
      const method = readU16(dv, p + 10);
      const compSize = readU32(dv, p + 20);
      const nameLen = readU16(dv, p + 28);
      const extraLen = readU16(dv, p + 30);
      const commentLen = readU16(dv, p + 32);
      const localOff = readU32(dv, p + 42);
      const name = new TextDecoder("utf-8").decode(dv.buffer.slice(p + 46, p + 46 + nameLen));
      if (name === want) return { method, compSize, localOff };
      p += 46 + nameLen + extraLen + commentLen;
    }
    return null;
  }

  // 本地文件头后面才是真数据（本地头的名字/额外字段长度与中央目录不同）
  function zipRawData(dv, info) {
    const lh = info.localOff;
    if (readU32(dv, lh) !== 0x04034b50) throw new Error("docx 内部结构异常");
    const nameLen = readU16(dv, lh + 26);
    const extraLen = readU16(dv, lh + 28);
    const start = lh + 30 + nameLen + extraLen;
    return dv.buffer.slice(start, start + info.compSize);
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === "function") {
      const ds = new DecompressionStream("deflate-raw");
      const stream = new Blob([bytes]).stream().pipeThrough(ds);
      const buf = await new Response(stream).arrayBuffer();
      return new TextDecoder("utf-8").decode(buf);
    }
    // 旧 WebView 没有 DecompressionStream：试原生 inflate，再不行就报错
    if (typeof Decompression === "function") {
      try {
        const buf = await new Decompression("deflate-raw").decompress(bytes);
        return new TextDecoder("utf-8").decode(buf);
      } catch (e) { /* 落到下面统一提示 */ }
    }
    throw new Error("当前浏览器不支持解压 docx，请改用 PDF 或升级浏览器");
  }

  // XML 实体还原；链接里的 & 会被写成 &amp;，不还原会下错地址
  function decodeXml(s) {
    return String(s)
      .replace(/&#x([0-9a-fA-F]+);/g, (m, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&");
  }

  /* ---------- docx 主入口：返回 [{url, name, page}] ---------- */
  async function extractFromDocx(file) {
    const buf = await file.arrayBuffer();
    const dv = new DataView(buf);
    if (readU32(dv, 0) !== 0x04034b50) throw new Error("这个文件不是 docx");
    const info = zipEntryInfo(dv, "word/document.xml");
    if (!info) throw new Error("docx 里没有正文文件，可能已损坏");
    const raw = zipRawData(dv, info);
    let xml;
    if (info.method === 0) xml = new TextDecoder("utf-8").decode(raw);
    else if (info.method === 8) xml = await inflateRaw(raw);
    else throw new Error("docx 用了不支持的压缩方式");

    // 按段落切，一段就是一行；段落里的 <w:t> 拼成文字
    const paras = xml.split(/<w:p[\s>]/);
    const out = [];
    const seen = Object.create(null);
    let lastText = "";
    for (let i = 0; i < paras.length; i++) {
      let line = "";
      const t = paras[i].matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g);
      for (const m of t) line += decodeXml(m[1]);
      // 超链接里的 URL 也可能不在 <w:t> 里，从 r:id 对应关系拿不到就靠正文
      line = line.replace(/\s+/g, " ").trim();
      if (!line) continue;
      const hits = line.match(/https?:\/\/[^\s`"'）)】\]]+/gi) || [];
      let matched = false;
      for (let k = 0; k < hits.length; k++) {
        const url = cleanUrl(hits[k]);
        if (!IMG_EXT.test(url) || seen[url]) continue;
        matched = true;
        seen[url] = 1;
        let name = (lastText && !isLinkOnlyLine(lastText)) ? cleanName(lastText) : "";
        if (!name) name = nameFromUrl(url);
        out.push({ url: url, name: (name || "表情").slice(0, 16), page: 0 });
      }
      if (!matched) {
        if (line.length <= 40 && !/^[=—\-_·]+$/.test(line)) lastText = line;
      } else if (isLinkOnlyLine(line)) {
        lastText = "";
      }
    }
    return out;
  }

  /* ---------- 主入口：解析 PDF 文件，返回 [{url, name, page}] ---------- */
  async function extractFromPdf(file, onProgress) {
    const buf = await file.arrayBuffer();
    const doc = await parsePdfData(new Uint8Array(buf));
    const out = [];
    const seen = Object.create(null);
    let lastText = ""; // 最近一条非链接文字行，当作名字候选

    const total = doc.numPages || 1;
    for (let p = 1; p <= total; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const lines = spansToLines(content.items || []);

      // 链接也可能藏在超链接注释里（显示"点我"，URL 在 annotation 上）
      const annoUrls = [];
      try {
        const annos = await page.getAnnotations();
        for (let i = 0; i < annos.length; i++) {
          const a = annos[i];
          if (a && a.subtype === "Link" && a.url) annoUrls.push(cleanUrl(a.url));
        }
      } catch (e) { /* 没有注释层就跳过 */ }

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const hits = line.match(/https?:\/\/[^\s`"'）)】\]]+/gi) || [];
        let matched = false;
        for (let k = 0; k < hits.length; k++) {
          const url = cleanUrl(hits[k]);
          if (!IMG_EXT.test(url) || seen[url]) continue;
          matched = true;
          seen[url] = 1;
          // 名字优先用上一行；上一行也是纯链接时用 URL 的 slug 兜底
          let name = (lastText && !isLinkOnlyLine(lastText)) ? cleanName(lastText) : "";
          if (!name) name = nameFromUrl(url);
          out.push({ url: url, name: (name || "表情").slice(0, 16), page: p });
        }
        if (!matched) {
          // 标题、分割线不要当名字，只留短的正文行
          if (line.length <= 40 && !/^[=—\-_]+$/.test(line)) lastText = line;
        } else if (isLinkOnlyLine(line)) {
          // 一条链接吃完后清掉名字，避免下一条链接复用同名
          lastText = "";
        }
      }

      // 注释层里捞到、正文没出现过的图片链接，也收进来
      for (let i = 0; i < annoUrls.length; i++) {
        const url = annoUrls[i];
        if (!IMG_EXT.test(url) || seen[url]) continue;
        seen[url] = 1;
        out.push({ url: url, name: nameFromUrl(url) || "表情", page: p });
      }

      try { page.cleanup(); } catch (e) { /* 释放失败不影响已抽到的结果 */ }
      if (typeof onProgress === "function") onProgress(p, total);
    }
    try { doc.destroy(); } catch (e) { /* 同上 */ }
    return out;
  }

  /* ---------- 下载一张图：返回 Blob，失败时带上可读原因 ---------- */
  // 公共 CORS 中转：对方没开跨域时，由中转服务器取图并补上 CORS 头。
  // 都是第三方服务，会限流也会挂，所以列几个依次试，不是依赖单一一家。
  // {v} 会被替换成 encodeURIComponent(原链接)，{u} 是原链接原样。
  const RELAYS = [
    { name: "corsproxy.io", build: u => "https://corsproxy.io/?" + encodeURIComponent(u) },
    { name: "codetabs", build: u => "https://api.codetabs.com/v1/proxy/?quest=" + encodeURIComponent(u) },
    { name: "allorigins", build: u => "https://api.allorigins.win/raw?url=" + encodeURIComponent(u) }
  ];

  // 取回一个 URL 并验它确实是图片；失败时抛可读原因
  async function fetchAsImage(url) {
    let res;
    try {
      res = await fetch(url, { mode: "cors", credentials: "omit" });
    } catch (e) {
      // fetch 直接 reject 基本就是 CORS 拦截或域名解析失败
      throw new Error("跨域被拦或无法访问");
    }
    if (!res.ok) throw new Error("HTTP " + res.status);
    const blob = await res.blob();
    if (!blob || !blob.size) throw new Error("返回内容为空");
    // 有些站点 404 也回 200，但给的是 HTML；中转服务报错也是 HTML，一并挡掉
    if (/^text\//i.test(blob.type || "")) throw new Error("拿到的不是图片");
    return blob;
  }

  // mode=direct 只直连；mode=auto 先直连，失败再依次走中转
  async function downloadImage(url, mode, delayMs) {
    const wait = ms => new Promise(r => setTimeout(r, ms || 0));
    if (mode !== "auto") return await fetchAsImage(url);
    let lastErr = null;
    try {
      return await fetchAsImage(url);
    } catch (e) {
      lastErr = e;
    }
    // 直连不行就换中转，一家不行换下一家
    for (let i = 0; i < RELAYS.length; i++) {
      try {
        const blob = await fetchAsImage(RELAYS[i].build(url));
        return blob;
      } catch (e) {
        lastErr = e;
        // 中转服务对频率很敏感，换下一家前喘一下
        await wait(delayMs || 300);
      }
    }
    throw new Error((lastErr && lastErr.message) || "中转也拉不到");
  }

  // 并发下载：一次开几路，避免几十张图串行等太久，也不至于把对方打爆
  // opts: { mode: "direct"|"auto", concurrency, delayMs }
  async function downloadAll(list, onEach, opts) {
    const o = opts || {};
    const limit = o.concurrency || 4;
    const results = list.map(x => Object.assign({ ok: false, blob: null, err: "" }, x));
    let cursor = 0;
    async function worker() {
      while (cursor < results.length) {
        const i = cursor++;
        try {
          results[i].blob = await downloadImage(results[i].url, o.mode, o.delayMs);
          results[i].ok = true;
        } catch (e) {
          results[i].err = (e && e.message) || "下载失败";
        }
        if (typeof onEach === "function") onEach(results[i], i);
      }
    }
    const workers = [];
    for (let i = 0; i < Math.min(limit, results.length); i++) workers.push(worker());
    await Promise.all(workers);
    return results;
  }

  window.PdfSticker = {
    extractFromPdf: extractFromPdf,
    extractFromDocx: extractFromDocx,
    downloadImage: downloadImage,
    downloadAll: downloadAll,
    loadPdfJs: loadPdfJs
  };
})();
