var WISH_KEY = "couple_wishes";

function wishDate(ts) {
  var d = new Date(ts || Date.now());
  return (d.getMonth() + 1) + "月" + d.getDate() + "日";
}

function getWishes() {
  try {
	var arr = JSON.parse(localStorage.getItem(WISH_KEY) || "[]");
	return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}

function saveWishes(list) {
  try { localStorage.setItem(WISH_KEY, JSON.stringify(list)); } catch (e) {}
}

function escapeHtml(s) {
  return String(s == null ? "" : s)
	.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
	.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function renderWishes() {
  var list = getWishes();
  var box = document.getElementById("wishList");
  var empty = document.getElementById("wishEmpty");
  var count = document.getElementById("wishCount");
  if (!box) return;

  if (count) count.textContent = String(list.filter(function (w) { return !w.done; }).length);

  if (!list.length) {
	box.innerHTML = "";
	if (empty) empty.style.display = "flex";
	return;
  }
  if (empty) empty.style.display = "none";

  box.innerHTML = list.map(function (w) {
	return '<li class="pw-item' + (w.done ? " done" : "") + '" data-id="' + w.id + '">' +
	  '<span class="pw-check" data-act="toggle" data-id="' + w.id + '">' +
		'<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' +
	  "</span>" +
	  '<span class="pw-text">' + escapeHtml(w.text) + "</span>" +
	  '<span class="pw-date">' + (w.date || wishDate(w.id)) + "</span>" +
	"</li>";
  }).join("");
}function addWish() {
  var input = document.getElementById("wishInput");
  if (!input) return;
  var text = (input.value || "").trim();
  if (!text) { input.value = ""; return; }

  var list = getWishes();
  var item = { id: Date.now(), text: text, done: false, date: wishDate() };
  list.unshift(item);
  saveWishes(list);
  input.value = "";
  input.blur();
  renderWishes();
  if (typeof wishNotify === 'function') wishNotify("add", item);
}

function toggleWish(id) {
  var list = getWishes();
  var hit = null;
  for (var i = 0; i < list.length; i++) {
	if (String(list[i].id) === String(id)) { list[i].done = !list[i].done; hit = list[i]; break; }
  }
  if (!hit) return;
  saveWishes(list);
  renderWishes();
  if (hit.done && typeof wishNotify === 'function') wishNotify("done", hit);
}

function removeWish(id) {
  var list = getWishes();
  var hit = null;
  for (var i = 0; i < list.length; i++) { if (String(list[i].id) === String(id)) { hit = list[i]; break; } }
  if (!hit) return;
  if (!window.confirm("删除这条愿望？")) return;
  saveWishes(list.filter(function (w) { return String(w.id) !== String(id); }));
  renderWishes();
}var _wishTimer = null;
function bindWishEvents() {
  var box = document.getElementById("wishList");
  if (!box || box.dataset.bound === "1") return;
  box.dataset.bound = "1";

  function itemOf(target) {
	var n = target;
	while (n && n !== box && !n.classList.contains("pw-item")) n = n.parentNode;
	return n && n !== box ? n : null;
  }

  function start(e) {
	var li = itemOf(e.target); if (!li) return;
	var id = li.getAttribute("data-id");
	if (e.target.closest && e.target.closest('[data-act="toggle"]')) return; 
	_wishTimer = setTimeout(function () {
	  _wishTimer = null;
	  if (navigator.vibrate) navigator.vibrate(12);
	  removeWish(id);
	}, 800);
  }

  function cancel() { if (_wishTimer) { clearTimeout(_wishTimer); _wishTimer = null; } }

  box.addEventListener("touchstart", start, { passive: true });
  box.addEventListener("touchend", cancel);
  box.addEventListener("touchmove", cancel);
  box.addEventListener("touchcancel", cancel);
  box.addEventListener("mousedown", start);
  box.addEventListener("mouseup", cancel);
  box.addEventListener("mouseleave", cancel);

  box.addEventListener("click", function (e) {
	var ck = e.target.closest && e.target.closest('[data-act="toggle"]');
	if (ck) { toggleWish(ck.getAttribute("data-id")); return; }
	if (_wishTimer) return;
	var li = itemOf(e.target);
	if (li) toggleWish(li.getAttribute("data-id"));
  });
}

function initWishes() {
  bindWishEvents();
  var add = document.getElementById("wishAdd");
  var input = document.getElementById("wishInput");
  if (add && add.dataset.bound !== "1") { add.dataset.bound = "1"; add.addEventListener("click", addWish); }
  if (input && input.dataset.bound !== "1") {
	input.dataset.bound = "1";
	input.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); addWish(); } });
  }
  renderWishes();
}function wishPromptToAdd() {
  var pending = getWishes().filter(function (w) { return !w.done; }).slice(0, 3);
  if (pending.length === 0) return "";
  var textList = pending.map(function(w) { return w.text; }).join("；");
  return `\n【系统提示】：用户最近在情侣空间的愿望清单里写了：${textList}。如果聊天中提到相关话题，你可以主动提出来说'咱们找个时间一起去完成吧'。`;
}

function wishNotify(action, wishObj) {
  if (action === "done") {
	console.log("愿望达成！", wishObj.text);
  }
}// 修复返回按钮
document.addEventListener('DOMContentLoaded', function() {
	var backBtn = document.getElementById('wishBack');
	if (backBtn) {
		backBtn.onclick = function() {
			// 直接把愿望页藏起来
			document.getElementById('page-wish').style.display = 'none';
			// 如果你有主界面的容器（比如 #page-couple），你可以把它重新显示出来
			// 假设你是在情侣空间里点进来的，那退出来应该回到情侣空间
			// 如果退出来白屏，那就把情侣空间的 id 填在这里：
			// var couplePage = document.getElementById('page-couple'); 
			// if(couplePage) couplePage.style.display = 'flex';
		};
	}
});