/* =====================================================================
   咪嗷机 · Supabase 登录门禁（邮箱 + 密码）
   ---------------------------------------------------------------------
   职责：
   1) 初始化 supabaseClient（挂到 window.supabaseClient）
   2) 页面加载时检查会话：已登录 -> 放行；未登录 -> 盖住 #auth-screen
   3) 登录 / 注册；注册被后台关闭时提示“当前内测已结束，暂停新用户注册”
   4) 退出登录（设置页调用 window.MiaoAuth.signOut()）
   红线：不读写任何本地业务数据，只做登录门禁；所有网络请求 try-catch。
   ===================================================================== */
(function () {
  "use strict";

  const SUPABASE_URL = "https://yzfcbtmmundegsjczidi.supabase.co";
  // TODO: 把 Supabase 后台复制的 sb_publishable_ 那一长串粘贴到这里
  const SUPABASE_ANON_KEY = "sb_publishable_Hz1arbsXCH8Zvu5SVzLYfQ_3Rr0DUdy";

  /* ---------- 客户端初始化（全局唯一实例） ---------- */
  // 已有可用实例时直接复用，绝不在同一页面重复 createClient；
  // 多实例会争抢 sb- 存储 key，导致旧会话冲突、signInWithPassword 挂起。
  let client = null;
  try {
    if (window.supabaseClient) {
      client = window.supabaseClient;
    } else if (window.supabase && typeof window.supabase.createClient === "function") {
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    }
  } catch (e) {
    console.warn("[MiaoAuth] Supabase 初始化失败", e);
    client = null;
  }
  window.supabaseClient = client;

  /* ---------- 旧会话残留清理 ---------- */
  // 登录前先清掉 sb- 开头的本地会话，避免旧 token 损坏/冲突时 Promise 永久挂起。
  // 只清存储键，不重建 client，保证全局仍只有一个 supabase 实例。
  function clearStaleSession() {
    try {
      const kill = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf("sb-") === 0) kill.push(k);
      }
      kill.forEach(k => localStorage.removeItem(k));
      const sk = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k && k.indexOf("sb-") === 0) sk.push(k);
      }
      sk.forEach(k => sessionStorage.removeItem(k));
      if (kill.length || sk.length) console.log("[MiaoAuth] 已清理旧会话残留：", kill.concat(sk));
    } catch (e) { /* 存储不可用时不阻断登录 */ }
  }

  /* ---------- DOM 帮助 ---------- */
  const $ = id => document.getElementById(id);

  function showError(msg) {
    const box = $("auth-error");
    if (!box) return;
    box.textContent = msg || "";
    box.hidden = !msg;
  }

  function showNote(msg) {
    const box = $("auth-note");
    if (!box) return;
    box.textContent = msg || "";
    box.hidden = !msg;
  }

  function setBusy(busy) {
    const login = $("auth-login");
    const signup = $("auth-signup");
    [login, signup].forEach(b => { if (b) { b.disabled = !!busy; b.classList.toggle("is-busy", !!busy); } });
  }

  /* ---------- 可见状态提示（不用开控制台也能看出卡在哪一步） ----------
     登录按钮上直接写“登录中…”，同时在卡片里显示带耗时的阶段提示：
     连接中 → 已发出请求 → 成功/失败/超时，并区分“网络不通”还是“密码错”。 */
  function setLoginLabel(text) {
    const login = $("auth-login");
    if (login) login.textContent = text || "登录";
  }
  function showStatus(msg) {
    const box = $("auth-note");
    if (!box) return;
    box.textContent = msg || "";
    box.hidden = !msg;
  }
  // 计时器：记录点下登录到当前时刻的毫秒数，提示里带上它就能区分“慢”和“死”
  let _loginT0 = 0;
  function elapsed() { return _loginT0 ? Math.round((Date.now() - _loginT0) / 1000) : 0; }
  // 环境体检：区分“SDK 没加载”与“网络不通”，给屏幕上能看懂的结论
  function diagnoseEnv() {
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      return "Supabase 脚本未加载（CDN 没拉到），请检查网络后刷新";
    }
    if (!client) return "登录组件初始化失败，请刷新重试";
    return "";
  }

  /* ---------- 门禁开关 ---------- */
  function hideAuthScreen() {
    const el = $("auth-screen");
    if (!el) return;
    el.classList.add("auth-out");
    // 淡出后再彻底移出交互层，避免残留点击
    setTimeout(function () { el.style.display = "none"; }, 380);
  }

  function showAuthScreen() {
    const el = $("auth-screen");
    if (!el) return;
    el.style.display = "";
    el.classList.remove("auth-out");
  }

  /* ---------- 表单校验 ---------- */
  function readForm() {
    const emailEl = $("auth-email");
    const passEl = $("auth-password");
    const email = (emailEl && emailEl.value ? emailEl.value : "").trim();
    const password = passEl && passEl.value ? passEl.value : "";
    if (!email || email.indexOf("@") < 1) { showError("请输入正确的邮箱地址"); return null; }
    if (password.length < 6) { showError("密码至少 6 位"); return null; }
    return { email, password };
  }

  /* ---------- 注册关闭识别 ---------- */
  // Supabase 后台关闭注册时，错误码/文案不唯一，这里做兼容匹配。
  const SIGNUP_CLOSED = [
    "Signups not allowed",
    "signups not allowed",
    "not allowed for this instance",
    "Signup is not allowed",
    "signup is not allowed"
  ];

  function isSignupClosed(err) {
    if (!err) return false;
    const code = String(err.code || "");
    const msg = String(err.message || "");
    if (code === "42242" || code === "over_admin_protection_limit") return true;
    for (let i = 0; i < SIGNUP_CLOSED.length; i++) {
      if (msg.indexOf(SIGNUP_CLOSED[i]) !== -1) return true;
    }
    return false;
  }

  /* ---------- 登录 ---------- */
  async function signIn() {
    console.log("login clicked");
    showError("");
    showNote("");
    const form = readForm();
    if (!form) return;
    if (!client) {
      const why = diagnoseEnv();
      showError(why || "网络组件未加载，请检查网络后重试");
      return;
    }
    _loginT0 = Date.now();
    setBusy(true);
    setLoginLabel("登录中…");
    showStatus("正在连接服务器…");
    try {
      // 先清旧会话再登录，避免残留 token 让 signInWithPassword 挂起
      clearStaleSession();
      // 静默退出旧会话（失败不影响本次登录）
      try { await Promise.race([client.auth.signOut(), new Promise(r => setTimeout(r, 2000))]); } catch (_) {}
      showStatus("已发送登录请求，等待服务器回应…");
      // 15 秒超时兜底：接口挂起时不让按钮永久卡死，超时后检查会话是否已建立
      const res = await Promise.race([
        client.auth.signInWithPassword({ email: form.email, password: form.password }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("__LOGIN_TIMEOUT__")), 15000))
      ]);
      if (res.error) {
        const msg = String(res.error.message || "");
        if (/invalid login credentials/i.test(msg)) showError("邮箱或密码不正确（服务器已回应，是账号问题）");
        else if (/email not confirmed/i.test(msg)) showError("邮箱尚未验证，请先到邮箱确认");
        else showError(msg || "登录失败，请稍后再试");
        return;
      }
      showStatus("");
      hideAuthScreen();
      if (window.App && window.App.toast) window.App.toast("欢迎回来喵~");
    } catch (e) {
      console.warn("[MiaoAuth] 登录异常", e);
      // 超时不等于失败：会话可能已经建立，手动关遮罩进入主界面
      if (e && String(e.message || "").indexOf("__LOGIN_TIMEOUT__") >= 0) {
        try {
          const chk = await Promise.race([
            client.auth.getSession(),
            new Promise(r => setTimeout(() => r(null), 3000))
          ]);
          const session = chk && chk.data ? chk.data.session : null;
          if (session) {
            console.log("[MiaoAuth] 登录超时但会话已建立，直接放行");
            showStatus("");
            hideAuthScreen();
            if (window.App && window.App.toast) window.App.toast("欢迎回来喵~");
            return;
          }
        } catch (_) {}
        showError("登录超时（已等待 " + elapsed() + " 秒）：请求发不出去，多半是网络到服务器不通，请换网络或刷新重试");
      } else {
        const em = String((e && e.message) || "");
        if (/failed to fetch|networkerror|load failed|aborted|timeout/i.test(em)) {
          showError("网络不通，登录请求发不出去（已等待 " + elapsed() + " 秒），请检查网络后重试");
        } else {
          showError("登录失败：" + (em || "未知错误，请重试"));
        }
      }
    } finally {
      setBusy(false);
      setLoginLabel("登录");
      _loginT0 = 0;
    }
  }

  /* ---------- 注册 ---------- */
  async function signUp() {
    showError("");
    showNote("");
    const form = readForm();
    if (!form) return;
    if (!client) { showError("网络组件未加载，请检查网络后重试"); return; }
    setBusy(true);
    try {
      clearStaleSession();
      const res = await Promise.race([
        client.auth.signUp({ email: form.email, password: form.password }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("__SIGNUP_TIMEOUT__")), 15000))
      ]);
      // 【重要】后台关闭注册：统一提示内测已结束
      if (res.error) {
        if (isSignupClosed(res.error)) {
          showError("当前内测已结束，暂停新用户注册");
        } else {
          const msg = String(res.error.message || "");
          if (/already registered|already exists/i.test(msg)) showError("该邮箱已注册，请直接登录");
          else if (/rate limit/i.test(msg)) showError("操作太频繁，请稍后再试");
          else showError(msg || "注册失败，请稍后再试");
        }
        return;
      }
      // 成功：若后台关闭了邮箱验证，会直接带回 session，可立即进入
      if (res.data && res.data.session) {
        hideAuthScreen();
        if (window.App && window.App.toast) window.App.toast("注册成功喵~");
      } else {
        showNote("注册成功，请查收验证邮件后登录");
      }
    } catch (e) {
      console.warn("[MiaoAuth] 注册异常", e);
      // 少数环境把“禁止注册”以异常抛出，这里同样兜底
      if (isSignupClosed(e)) showError("当前内测已结束，暂停新用户注册");
      else if (e && String(e.message || "").indexOf("__SIGNUP_TIMEOUT__") >= 0) showError("注册超时，请检查网络后重试");
      else showError("网络异常，注册失败，请检查网络后重试");
    } finally {
      setBusy(false);
    }
  }

  /* ---------- 退出登录 ---------- */
  async function signOut() {
    if (!client) { location.reload(); return; }
    try {
      await client.auth.signOut();
    } catch (e) {
      console.warn("[MiaoAuth] 退出异常", e);
    }
    location.reload();
  }

  /* ---------- 会话检查（门禁） ---------- */
  async function checkSession() {
    if (!client) {
      // CDN 没加载成功时不能把用户永久锁死，放行并提示
      console.warn("[MiaoAuth] supabaseClient 不可用，跳过门禁");
      hideAuthScreen();
      return;
    }
    try {
      const res = await client.auth.getSession();
      const session = res && res.data ? res.data.session : null;
      if (session) hideAuthScreen();
      else showAuthScreen();
    } catch (e) {
      console.warn("[MiaoAuth] 会话检查失败", e);
      showAuthScreen();
    }
  }

  /* ---------- 绑定 ---------- */
  function bind() {
    const login = $("auth-login");
    const signup = $("auth-signup");
    // 用 addEventListener 叠加，不覆盖也不被后续脚本覆盖；_bound 防重复绑定
    if (login && !login._bound) { login._bound = true; login.addEventListener("click", signIn); }
    if (signup && !signup._bound) { signup._bound = true; signup.addEventListener("click", signUp); }
    const pass = $("auth-password");
    if (pass && !pass._bound) {
      pass._bound = true;
      pass.addEventListener("keydown", function (e) { if (e.key === "Enter") signIn(); });
    }
    // 兜底自检：DOM 就绪后按钮不存在或被后续脚本替换时，重新查找并补绑一次
    if (!login || !signup) {
      console.warn("[MiaoAuth] 首次绑定未找到登录/注册按钮，300ms 后重试", { login: !!login, signup: !!signup });
      setTimeout(bind, 300);
    }
  }

  window.MiaoAuth = {
    get client() { return client; },
    signIn, signUp, signOut, checkSession,
    show: showAuthScreen,
    hide: hideAuthScreen
  };

  function start() {
    bind();
    checkSession();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
