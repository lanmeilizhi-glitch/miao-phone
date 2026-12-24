/* ===== splash.js —— 开屏动画（猫头描线版）=====
   对外只暴露 window.BootSplash.start()，app.js 在 boot 里调用一次。
   没有任何位移动画，只有一条自左向右描出来的猫头轮廓。JS 只做四件事：
   1) 建 DOM（猫头轮廓 + 耳内/鼻/嘴/胡须细节 + 文字 + 爪印）
   2) 用 getTotalLength() 把真实路径长度交给 CSS，由 stroke-dashoffset 描线
   3) 描线期间用 setInterval 生成爪印，每个 2s 后 remove()，定时器统一清理
   4) 字母按水平位置随描线进度逐字浮现 */
(function () {
  "use strict";

  var TEXT = "Mi'ao Phone";
  // 时间轴（ms）：描线 3s（linear）→ 字母跟着描线进度逐字浮现 → 4.5s 整层淡出
  var DRAW_MS = 3000, TOTAL = 4500, FADE_MS = 600;
  // 爪印在猫头下方水平推进的节奏（与描线同起同停）
  var PAW_FROM = 14, PAW_TO = 86, PAW_EVERY = 320, PAW_LIFE = 2000;

  var root = null, pawTimer = 0, timers = [], running = false, done = false;

  function later(fn, ms) { var id = setTimeout(fn, ms); timers.push(id); return id; }
  function clearAll() {
    for (var i = 0; i < timers.length; i++) { clearTimeout(timers[i]); }
    timers = [];
    if (pawTimer) { clearInterval(pawTimer); pawTimer = 0; }
  }

  // —— 猫头轮廓：自左向右一笔描出 ——
  // 起点在左脸颊，先上左耳、过额头、上右耳，再沿右脸颊绕到下巴回到起点。
  // 控制点不手写，由 Catmull-Rom 样条（buildSmooth）算出，所以不会出折角。
  // 耳朵不再标 corner：耳尖两侧切线都交给样条计算，出来是圆钝的猫耳而不是尖角。
  // 耳尖抬到 y=11、脸颊外扩到 x=8/92、下巴收到 y=88，整张脸更接近圆角椭圆。
  // 萌系比例：耳朵改小改矮（耳尖 y=17.5）并往外侧挪，额头饱满上拱，
  // 脸横向拉宽到 x=6/94、下巴收到 y=90，整张头接近正圆，耳朵只占一小截。
  var HEAD_PTS = [
    { x: 6, y: 56 }, { x: 9, y: 40 },
    { x: 14, y: 27 }, { x: 22, y: 17.5 },           // 左耳：外侧圆上到矮耳尖
    { x: 31, y: 25 }, { x: 36, y: 32 },             // 左耳内侧下来到额角
    { x: 43, y: 27.5 }, { x: 50, y: 26.5 }, { x: 57, y: 27.5 },  // 额头饱满上拱
    { x: 64, y: 32 }, { x: 69, y: 25 },             // 额角上到右耳内侧
    { x: 78, y: 17.5 }, { x: 86, y: 27 },           // 右耳：矮耳尖圆下来
    { x: 91, y: 40 }, { x: 94, y: 56 },             // 右耳外侧接到脸
    { x: 90, y: 74 }, { x: 76, y: 87 },
    { x: 50, y: 90 }, { x: 24, y: 87 },             // 圆下巴
    { x: 10, y: 74 }                                // 左脸回到起点
  ];

  function buildCatHead() {
    return buildSmooth(HEAD_PTS, true);
  }

  // Catmull-Rom → 三次贝塞尔：每段两端控制点取自相邻点连线，
  // 所以普通点处入切线与出切线完全重合（C1 连续）；corner 点两侧切线分开，保尖角。
  function buildSmooth(pts, closed) {
    var n = pts.length, d = "M" + pts[0].x + " " + pts[0].y, i;
    var at = function (k) {
      if (closed) { return pts[(k % n + n) % n]; }
      return pts[Math.max(0, Math.min(n - 1, k))];
    };
    var last = closed ? n : n - 1;
    for (i = 0; i < last; i++) {
      var p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
      var a, b;                                     // 段内两个控制点
      if (p1.corner) {
        a = { x: p1.x, y: p1.y };                   // 尖角：从该点直接出发
      } else {
        a = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
      }
      if (p2.corner) {
        b = { x: p2.x, y: p2.y };                   // 尖角：直接抵达该点
      } else {
        b = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
      }
      d += "C" + r2(a.x) + " " + r2(a.y) + " " + r2(b.x) + " " + r2(b.y) +
           " " + r2(p2.x) + " " + r2(p2.y);
    }
    return closed ? d + "Z" : d;
  }

  function r2(v) { return Math.round(v * 100) / 100; }

  // 五官：logo 风——只用纯线条（外加一个实心小鼻），左右严格镜像，
  // 所有曲线由下面的 catmull 现算，保证弧度一致、不靠手写控制点碰运气。
  // 坐标以 x=50 为对称轴：左半算完取 100-x 就是右半。

  // Catmull-Rom → 三次贝塞尔（开放版）：与轮廓用同一套样条，五官与外轮廓弧度同源。
  function catmull(pts) {
    var open = pts.slice();
    open.unshift(pts[0]);                 // 首尾各重复一次，让端点切线不跑飞
    open.push(pts[pts.length - 1]);
    return buildSmooth(open, false);
  }

  // 左半五官（右半由 mirror 取 100-x 得到）
  // 不画眼睛也不画内耳线：只留鼻/嘴/胡须，五官整体往上靠，留出额头空白
  var HALF = {
    whiskTop: [{ x: 39, y: 53.6 }, { x: 31, y: 52.2 }, { x: 23, y: 52.4 }, { x: 16, y: 54 }],
    whiskLow: [{ x: 39.5, y: 57.6 }, { x: 32, y: 58.4 }, { x: 25, y: 60.4 }, { x: 18.5, y: 63.4 }],
    // 嘴：从鼻子正下方开始向右下画一条小弧（左半由镜像得到，两弧拼成微笑）
    mouthHalf: [{ x: 50, y: 58.6 }, { x: 52.4, y: 61.6 }, { x: 55.8, y: 61.4 }, { x: 57.6, y: 59 }]
  };

  // 绕 x=50 的镜像：把一侧路径翻成另一侧，两边弧度完全一致。
  // 只处理成对的数字，所以命令字母（M/C/L/Z）不受影响。
  function mirror(d) {
    return d.replace(/(-?\d+(?:\.\d+)?)(\s+)(-?\d+(?:\.\d+)?)/g, function (m, x, sp, y) {
      return r2(100 - parseFloat(x)) + sp + y;
    });
  }

  // 多段路径拼接：两段之间必须留分隔符，否则上一段末尾数字会和下一段起点粘成一个（如 63.8 50 → 63.850）。
  // 下一段的 M 必须保留：C 是三次贝塞尔，每组吃 3 个坐标，少了 M 就会把下一段起点当成多余控制点。
  function joinPath(a, b) { return a + " " + b; }

  var FACE = {
    // 小圆角倒三角鼻（logo 里唯一的实心块，上宽下尖）
    nose: "M46.8 54.6H53.2C54.2 54.6 54.6 55.7 53.9 56.3L51 59C50.5 59.5 49.5 59.5 49 59L46.1 56.3C45.4 55.7 45.8 54.6 46.8 54.6Z",
    mouth: "",                                     // 下面由 mouthHalf + 镜像拼成
    whiskL: "", whiskR: ""
  };

  // 胡须两条、嘴左右两半：同一节点里接成一条 path
  FACE.whiskL = joinPath(catmull(HALF.whiskTop), catmull(HALF.whiskLow));
  FACE.whiskR = mirror(FACE.whiskL);
  FACE.mouth = joinPath(catmull(HALF.mouthHalf), mirror(catmull(HALF.mouthHalf)));

  // SVG 子节点不用 innerHTML 拼：部分 Android WebView 的 HTML 解析器在 innerHTML
  // 上会丢掉 <svg> 内部的子节点（外层在、path 全空）。改用 DOM 命名空间建。
  var SVG_NS = "http://www.w3.org/2000/svg";

  function svgEl(name, attrs) {
    var el = document.createElementNS(SVG_NS, name), k;
    for (k in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, k)) {
        el.setAttribute(k, attrs[k]);
      }
    }
    return el;
  }

  // 猫头轮廓 + 五官细节：主轮廓参与描线，五官只靠 .bs-face 淡入
  function lineSVG() {
    var svg = svgEl("svg", {
      class: "bs-line", id: "bs-line",
      viewBox: "0 0 100 96", width: "210", "aria-hidden": "true"
    });
    // 主线：猫头轮廓，自左向右一笔描出
    svg.appendChild(svgEl("path", {
      class: "bs-line-path", id: "bs-line-path", d: buildCatHead()
    }));
    // 细节：只有鼻（实心）、嘴、胡须三组，左右镜像
    var face = svgEl("g", { class: "bs-face" });
    face.appendChild(svgEl("path", { class: "bs-nose", d: FACE.nose }));
    face.appendChild(svgEl("path", { class: "bs-mouth", d: FACE.mouth }));
    face.appendChild(svgEl("path", { class: "bs-whisker", d: FACE.whiskL }));
    face.appendChild(svgEl("path", { class: "bs-whisker", d: FACE.whiskR }));
    svg.appendChild(face);
    return svg;
  }

  // 极小灰色猫爪：掌垫 + 四个趾垫，颜色由 .bs-paw 的 currentColor 控制
  function pawSVG() {
    var svg = svgEl("svg", { viewBox: "0 0 24 24", width: "100%", height: "100%", "aria-hidden": "true" });
    var g = svgEl("g", { fill: "currentColor" });
    g.appendChild(svgEl("ellipse", { cx: "12", cy: "16.5", rx: "6", ry: "4.8" }));
    g.appendChild(svgEl("ellipse", { cx: "5", cy: "9", rx: "2.3", ry: "3.1" }));
    g.appendChild(svgEl("ellipse", { cx: "10", cy: "6", rx: "2.3", ry: "3.3" }));
    g.appendChild(svgEl("ellipse", { cx: "14.6", cy: "6.4", rx: "2.3", ry: "3.3" }));
    g.appendChild(svgEl("ellipse", { cx: "19", cy: "10", rx: "2.3", ry: "3.1" }));
    svg.appendChild(g);
    return svg;
  }

  function build() {
    // 开屏层已在 index.html 里作为 <body> 第一个子节点静态存在（解析期就能盖住锁屏），
    // 这里只复用那个节点填内容；节点缺失时退回旧逻辑建一个并插到 body 最前。
    var el = document.getElementById("boot-splash");
    if (!el) {
      el = document.createElement("div");
      el.id = "boot-splash";
      document.body.insertBefore(el, document.body.firstChild);
    }
    el.setAttribute("aria-hidden", "true");
    // 重开时清掉上一次结束状态，避免带着 is-out/is-gone 播放
    el.classList.remove("is-out", "is-gone");
    el.style.display = "";
    el.style.opacity = "";
    // 文字先拆成单字母（空格用 .bs-brand-space 占位），后面才能逐字浮现
    var chars = "", i, ch;
    for (i = 0; i < TEXT.length; i++) {
      ch = TEXT.charAt(i);
      chars += ch === " "
        ? '<span class="bs-brand-space" aria-hidden="true"></span>'
        : '<span class="bs-brand-char">' + ch + '</span>';
    }
    el.innerHTML =
      '<div class="bs-stage" id="bs-stage"></div>' +
      '<div class="bs-brand" id="bs-brand">' + chars + '</div>' +
      '<p class="bs-sub">M I A O</p>';
    // SVG 子节点走 DOM 接口，不依赖 innerHTML 对 SVG 的解析行为
    el.querySelector("#bs-stage").appendChild(lineSVG());
    return el;
  }

  // —— 开屏结束后才点亮锁屏 ——
  // 顺序很关键：先把锁屏 display 出来，再让开屏层淡出，
  // 这样淡出过程中底下已经有内容，不会露出未初始化的桌面，也不会提前闪锁屏。
  // 只动锁屏的显隐，不碰桌面 / 聊天这些其它页面。
  function revealLockScreen() {
    var lock = document.getElementById("lock-screen");
    if (!lock) { return; }
    lock.classList.remove("boot-hidden");
    // 已经解锁（桌面可见）时不要把锁屏强行拉回来
    if (lock.classList.contains("hidden")) { return; }
    lock.style.display = "flex";
  }

  // —— 描线准备：把真实路径长度交给 CSS（stroke-dasharray/offset）——
  // 只处理主轮廓；五官细节靠 .bs-face 的淡入出现，不参与描线。
  function primeLine(line) {
    var path = line.querySelector("#bs-line-path");
    if (!path) { return; }
    var len = 0;
    try { len = path.getTotalLength(); } catch (e) { len = 0; }
    if (!len || !isFinite(len)) { len = 400; }     // 兜底：取不到长度也不能卡住
    path.style.strokeDasharray = len.toFixed(1);
    path.style.strokeDashoffset = len.toFixed(1);
  }

  // —— 逐字浮现：字母按自身水平位置，映射到描线后半段的时间上 ——
  // 猫头不是水平推进的线，所以不再用“笔尖水平位置 = 时刻”，
  // 而是把字母均匀排在 [START, 1] 这段进度里，仍然是自左往右依次出现。
  // 字母位置依赖布局，所以必须等布局稳定（rAF）后再量，否则量到 0 宽会全堆在 0ms。
  var CHAR_FROM = 0.45;                             // 描到 45% 时第一个字母出现
  function revealChars(brand) {
    var chars = brand.querySelectorAll(".bs-brand-char");
    var n = chars.length, last = 0, i, frac, at;
    for (i = 0; i < n; i++) {
      frac = CHAR_FROM + (n > 1 ? i / (n - 1) : 0) * (1 - CHAR_FROM);
      at = Math.round(frac * DRAW_MS);
      last = at;
      later(function (el) { return function () { el.setAttribute("data-on", "1"); }; }(chars[i]), at);
    }
    // 最后一个字母浮现后再亮副标题
    later(function () { brand.classList.add("is-complete"); }, last + 260);
  }

  // 布局就绪后再量字母位置；rAF 不可用时退回短延时，不能因此不浮现
  function whenLayoutReady(fn) {
    if (typeof requestAnimationFrame === "function") { requestAnimationFrame(fn); }
    else { later(fn, 30); }
  }

  // —— 爪印：在猫头下方从左往右一路走出来，每生成一个就定时真 remove ——
  var pawSide = 0, pawAt = PAW_FROM;
  function spawnPaw(stage) {
    var paw = document.createElement("i");
    paw.className = "bs-paw";
    paw.appendChild(pawSVG());
    // 左右脚交替：垂直错开一点、角度相反，看起来像一路走出来
    pawSide = pawSide ? 0 : 1;
    paw.style.left = pawAt.toFixed(2) + "%";
    paw.style.bottom = (pawSide ? 30 : 14) + "px";
    paw.style.setProperty("--rot", (pawSide ? 10 : -10) + "deg");
    stage.appendChild(paw);
    // 红线：必须定时从 DOM 清理，不能靠动画无限堆积
    later(function () { if (paw.parentNode) { paw.parentNode.removeChild(paw); } }, PAW_LIFE);
    // 下一步：沿线条往前推一格
    pawAt += (PAW_TO - PAW_FROM) / (DRAW_MS / PAW_EVERY);
  }

  function stopPaws() { if (pawTimer) { clearInterval(pawTimer); pawTimer = 0; } }

  function finish(removeNode) {
    if (done) return;
    done = true;
    running = false;
    clearAll();
    if (!root) return;
    // 1) 先把锁屏亮出来（此时开屏层还盖在上面，用户看不到这一帧的切换）
    revealLockScreen();
    // 2) 再整层 opacity 0，过渡结束后移出布局，真正露出锁屏
    root.classList.add("is-out");
    if (removeNode) {
      later(function () {
        if (root && root.parentNode) { root.parentNode.removeChild(root); }
        root = null;
      }, FADE_MS + 60);
    } else {
      root.classList.add("is-gone");
    }
  }

  function play() {
    var stage = root.querySelector("#bs-stage");
    var line = root.querySelector("#bs-line");
    var brand = root.querySelector("#bs-brand");

    // 1) 描线：先量好路径长度，再交给 CSS 的 stroke-dashoffset 动画
    primeLine(line);
    line.style.setProperty("--bs-draw", DRAW_MS + "ms");
    // 2) 字母：布局就绪后排好逐字浮现时间，再开始描线
    whenLayoutReady(function () {
      if (done) { return; }
      revealChars(brand);
      line.classList.add("is-drawing");
    });

    // 3) 爪印：描线期间沿线定时生成，到点就停掉定时器
    pawTimer = setInterval(function () {
      if (done) { stopPaws(); return; }
      spawnPaw(stage);
    }, PAW_EVERY);
    later(stopPaws, DRAW_MS);

    // 4) 4.5s 整层淡出
    later(function () { finish(true); }, TOTAL);
  }

  function start() {
    if (running || done) return false;
    root = build();
    running = true;
    // 点任意处跳过整段动画
    root.addEventListener("click", function () { finish(true); });
    play();
    return true;
  }

  window.BootSplash = {
    start: start,
    // 自动化验证用：当前是否还在播放（只读状态，由 start/finish 维护）
    isRunning: function () { return running && !done; }
  };
})();
