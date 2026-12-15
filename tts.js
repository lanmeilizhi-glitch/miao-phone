/* ===== tts.js —— MiniMax 语音合成（TTS）=====
   · 配置：纯文本存 localStorage（键 minimax_tts_cfg_v1），与主存档分开，避免互相撑爆容量
   · 请求：POST https://api.minimax.chat/v1/t2a_v2，Authorization: Bearer <key>
   · 关键：接口返回的 data.audio 是 Hex 十六进制字符串（不是 base64），必须先 hexToBlob 还原成音频
   · 红线：所有请求与播放都在 try-catch 内；缺配置 / 请求失败只提示，绝不抛出到调用方导致白屏
*/
(function () {
  "use strict";

  const LS_KEY = "minimax_tts_cfg_v1";
  const LS_LANG_KEY = "tts_language"; // 语音语言单独存一个键，方便外部直接读写
  const API_URL = "https://api.minimax.chat/v1/t2a_v2";
  const MODEL = "speech-01-turbo";
  const DEFAULT_VOICE = "male-qn-qingse";
  // MiniMax language_boost 支持的语言白名单；auto = 自动识别
  const LANGS = ["auto", "zh", "en", "ja"];

  /* ---------- 语音语言读写（localStorage: tts_language） ---------- */
  function readLang() {
    let v = "";
    try { v = String(localStorage.getItem(LS_LANG_KEY) || "").trim().toLowerCase(); } catch (e) { v = ""; }
    return LANGS.indexOf(v) >= 0 ? v : "auto";
  }
  function writeLang(v) {
    const val = LANGS.indexOf(String(v || "").trim().toLowerCase()) >= 0 ? String(v).trim().toLowerCase() : "auto";
    try {
      localStorage.setItem(LS_LANG_KEY, val);
      return true;
    } catch (e) {
      console.error("[TTS] 保存语音语言失败", e);
      notify("保存失败：本机存储不可用");
      return false;
    }
  }

  // 轻量提示：优先复用主程序的 toast，取不到就退回 alert，保证任何情况下都有反馈
  function notify(msg) {
    try {
      if (window.App && typeof window.App.toast === "function") { window.App.toast(msg); return; }
    } catch (e) { }
    try { alert(msg); } catch (e) { }
  }

  /* ---------- 配置读写（localStorage） ---------- */
  function readCfg() {
    let cfg = null;
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) cfg = JSON.parse(raw);
    } catch (e) {
      console.error("[TTS] 读取语音合成配置失败", e);
    }
    if (!cfg || typeof cfg !== "object") cfg = {};
    return {
      key: String(cfg.key || "").trim(),
      // 语音 ID 允许留空时使用默认音色，避免老存档没有这个字段就完全不能播
      voiceId: String(cfg.voiceId || "").trim() || DEFAULT_VOICE
    };
  }

  function writeCfg(cfg) {
    const data = {
      key: String((cfg && cfg.key) || "").trim(),
      voiceId: String((cfg && cfg.voiceId) || "").trim() || DEFAULT_VOICE
    };
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(data));
      return true;
    } catch (e) {
      console.error("[TTS] 保存语音合成配置失败", e);
      notify("保存失败：本机存储不可用");
      return false;
    }
  }

  /* ---------- Hex -> Blob ---------- */
  // 接口给的是一段十六进制字符串（"fffb90..."），两个字符一个字节，逐对转成 Uint8Array 再包成 Blob。
  function hexToBlob(hexString) {
    const hex = String(hexString || "").replace(/[^0-9a-fA-F]/g, "");
    if (hex.length < 2) throw new Error("音频数据为空或不是合法的 Hex 字符串");
    const clean = hex.length % 2 ? hex.slice(0, hex.length - 1) : hex;
    const bytes = new Uint8Array(clean.length / 2);
    for (let i = 0; i < clean.length; i += 2) {
      bytes[i / 2] = parseInt(clean.substr(i, 2), 16);
    }
    return new Blob([bytes], { type: "audio/mpeg" });
  }

  /* ---------- 播放器（同一时间只放一条，切走页面时释放 ObjectURL） ---------- */
  const player = { audio: null, url: "", btn: null, busy: false };

  function releaseUrl() {
    if (!player.url) return;
    try { URL.revokeObjectURL(player.url); } catch (e) { }
    player.url = "";
  }
  function setBusy(btn, on) {
    if (player.btn && player.btn !== btn) player.btn.classList.remove("tts-on");
    player.btn = btn || null;
    if (!player.btn) return;
    player.btn.classList.toggle("tts-on", !!on);
  }
  function stop() {
    if (player.audio) { try { player.audio.pause(); } catch (e) { } }
    player.audio = null;
    player.busy = false;
    releaseUrl();
    setBusy(null, false);
  }

  /* ---------- 核心：合成并播放 ---------- */
  async function playTTS(text, btn) {
    const say = String(text == null ? "" : text).trim();
    if (!say) { notify("这条消息没有可朗读的文字"); return false; }

    let cfg;
    try { cfg = readCfg(); } catch (e) { cfg = { key: "", voiceId: "" }; }
    if (!cfg.key) {
      console.error("[TTS] 未配置 MiniMax API Key");
      notify("还没有配置 MiniMax 语音：请到 设置 - 接口设置 - 语音合成(MiniMax) 填写 API Key");
      return false;
    }

    // 再点一次正在播放的气泡 = 停掉，避免叠加多条音频
    if (player.busy && player.btn && player.btn === btn) { stop(); notify("已停止播放"); return true; }
    stop();

    if (btn) setBusy(btn, true);
    player.busy = true;
    try {
      const res = await fetch(API_URL, {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + cfg.key,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: MODEL,
          text: say.slice(0, 2000),
          // 语言增强：读取用户在设置里选的语言（auto/zh/en/ja），告诉接口用什么语言发音
          language_boost: readLang(),
          stream: false,
          voice_setting: { voice_id: cfg.voiceId },
          audio_setting: { format: "mp3" }
        })
      });
      if (!res.ok) throw new Error("接口返回 " + res.status);
      const json = await res.json();
      const base = json && json.base_resp;
      if (base && base.status_code) {
        throw new Error("MiniMax：" + (base.status_msg || "状态码 " + base.status_code));
      }
      const hex = json && json.data && json.data.audio;
      if (!hex) throw new Error("接口没有返回音频数据");
      const blob = hexToBlob(hex);
      const url = URL.createObjectURL(blob);
      player.url = url;
      const audio = new Audio(url);
      player.audio = audio;
      audio.addEventListener("ended", () => { if (player.audio === audio) stop(); });
      audio.addEventListener("error", () => {
        console.error("[TTS] 音频解码失败，可能是 Hex 数据不完整或格式不支持");
        if (player.audio === audio) stop();
        notify("音频播放失败：数据格式异常");
      });
      await audio.play();
      return true;
    } catch (e) {
      // 任何异常（网络、密钥、跨域、解析、解码）都在这里吞掉，只留控制台与轻提示
      console.error("[TTS] 语音合成失败", e);
      notify("语音合成失败：" + ((e && e.message) || "未知错误"));
      stop();
      return false;
    }
  }

  window.TTS = {
    LS_KEY, LS_LANG_KEY, LANGS, DEFAULT_VOICE,
    readCfg, writeCfg, readLang, writeLang, hexToBlob, playTTS, stop,
    notify,
    isBusy() { return !!player.busy; }
  };
})();
