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

  /* ---------- 客户端初始化 ---------- */
  let client = null;
  try {
    if (window.supabase && typeof window.supabase.createClient === "function") {
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    }
  } catch (e) {
    console.warn("[MiaoAuth] Supabase 初始化失败", e);
  }
  window.supabaseClient = client;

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
    showError("");
    showNote("");
    const form = readForm();
    if (!form) return;
    if (!client) { showError("网络组件未加载，请检查网络后重试"); return; }
    setBusy(true);
    try {
      const res = await client.auth.signInWithPassword({ email: form.email, password: form.password });
      if (res.error) {
        const msg = String(res.error.message || "");
        if (/invalid login credentials/i.test(msg)) showError("邮箱或密码不正确");
        else if (/email not confirmed/i.test(msg)) showError("邮箱尚未验证，请先到邮箱确认");
        else showError(msg || "登录失败，请稍后再试");
        return;
      }
      hideAuthScreen();
      if (window.App && window.App.toast) window.App.toast("欢迎回来喵~");
    } catch (e) {
      console.warn("[MiaoAuth] 登录异常", e);
      showError("网络异常，登录失败，请检查网络后重试");
    } finally {
      setBusy(false);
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
      const res = await client.auth.signUp({ email: form.email, password: form.password });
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
    if (login && !login._bound) { login._bound = true; login.addEventListener("click", signIn); }
    if (signup && !signup._bound) { signup._bound = true; signup.addEventListener("click", signUp); }
    const pass = $("auth-password");
    if (pass && !pass._bound) {
      pass._bound = true;
      pass.addEventListener("keydown", function (e) { if (e.key === "Enter") signIn(); });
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
