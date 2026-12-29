"use strict";
const REPO = "jeanyoo7-sudo/jeanyoo7-sudo.github.io", BRANCH = "main", FILE = "content.json";
const API = "https://api.github.com/repos/" + REPO + "/git/";
const STORE = "cv-owner-token", ITER = 600000;
const $ = id => document.getElementById(id);
const b64 = u => { let s = ""; for (const x of new Uint8Array(u)) s += String.fromCharCode(x); return btoa(s); };
const un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
let state = null, content = null, busy = false;

async function deriveKey(password, salt, iter) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function seal(text, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await deriveKey(password, salt, ITER), new TextEncoder().encode(text));
  return { iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(data) };
}
async function unseal(box, password) {
  try {
    const key = await deriveKey(password, un64(box.salt), box.iter);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: un64(box.iv) }, key, un64(box.data)));
  } catch { throw new Error("비밀번호가 맞지 않습니다."); }
}

async function gh(token, method, path, body) {
  const r = await fetch(API + path, { method, cache: "no-store", body: body && JSON.stringify(body),
    headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + token } });
  if (r.status === 401) throw new Error("GitHub 토큰이 만료되었거나 올바르지 않습니다.");
  if (r.status === 403 || r.status === 404) throw new Error("이 토큰으로는 저장소를 바꿀 수 없습니다. 저장소와 Contents 쓰기 권한을 확인해 주세요.");
  if (!r.ok) throw new Error("GitHub 저장에 실패했습니다 (" + r.status + "). 잠시 뒤 다시 시도해 주세요.");
  return r.json();
}
// Commits without a parent, so the branch history never keeps an earlier public copy.
async function publish(token, next) {
  const ref = await gh(token, "GET", "ref/heads/" + BRANCH);
  const old = await gh(token, "GET", "commits/" + ref.object.sha);
  const tree = await gh(token, "POST", "trees", { base_tree: old.tree.sha,
    tree: [{ path: FILE, mode: "100644", type: "blob", content: JSON.stringify(next) }] });
  const commit = await gh(token, "POST", "commits", { message: "Update page", tree: tree.sha, parents: [] });
  await gh(token, "PATCH", "refs/heads/" + BRANCH, { sha: commit.sha, force: true });
}

function render() {
  const priv = state.mode === "private";
  $("toggle").hidden = false;
  $("toggle").textContent = priv ? "공개로 전환" : "비공개로 전환";
  $("status").textContent = priv ? "비공개" : "공개 중";
  $("locked").hidden = !!content;
  $("page").hidden = !content;
  if (content) {
    document.title = content.title;
    $("nav").innerHTML = content.nav; $("main").innerHTML = content.main; $("foot").innerHTML = content.foot;
  } else { document.title = "비공개 페이지"; $("nav").textContent = ""; }
}
function openDialog() {
  const priv = state.mode === "private", saved = !!localStorage.getItem(STORE);
  $("dlg-title").textContent = priv ? "페이지를 공개할까요?" : "페이지를 비공개로 바꿀까요?";
  $("dlg-text").textContent = priv
    ? "누구나 이력 전체를 볼 수 있게 됩니다."
    : "내용을 비밀번호로 암호화합니다. 비밀번호를 잊으면 이 페이지에서 내용을 되살릴 수 없습니다.";
  $("token-row").hidden = saved; $("token").required = !saved;
  $("forget").hidden = !saved;
  $("pw").minLength = priv || saved ? 1 : 12;
  $("pw").autocomplete = priv || saved ? "current-password" : "new-password";
  $("pw-hint").textContent = saved ? "이 기기에서 처음 정한 비밀번호입니다." : priv ? "비공개로 바꿀 때 쓴 비밀번호입니다." : "12자 이상으로 새로 정해 주세요.";
  $("again-row").hidden = priv || saved; $("again").required = !(priv || saved);
  $("go").textContent = priv ? "공개하기" : "비공개로 바꾸기";
  $("err").textContent = ""; $("form").reset(); $("dlg").showModal();
}
async function submit(e) {
  e.preventDefault(); if (busy) return;
  const priv = state.mode === "private", saved = localStorage.getItem(STORE), pw = $("pw").value;
  if (!$("again-row").hidden && pw !== $("again").value) { $("err").textContent = "두 비밀번호가 다릅니다."; return; }
  busy = true; $("go").disabled = true; $("err").textContent = "처리하고 있습니다.";
  try {
    const token = saved ? await unseal(JSON.parse(saved), pw) : $("token").value.trim();
    const plain = priv ? JSON.parse(await unseal(state.box, pw)) : content;
    const next = priv ? { mode: "public", content: plain } : { mode: "private", box: await seal(JSON.stringify(plain), pw) };
    await publish(token, next);
    if (!saved) localStorage.setItem(STORE, JSON.stringify(await seal(token, pw)));
    state = next; content = plain; render(); $("dlg").close();
    $("note").textContent = (priv ? "공개로" : "비공개로") + " 바꿨습니다. 다른 사람에게 보이는 페이지에는 몇 분에서 길게는 10분 정도 뒤에 반영됩니다.";
    $("note").hidden = false;
  } catch (x) { $("err").textContent = x instanceof TypeError ? "GitHub에 연결하지 못했습니다." : x.message; }
  finally { busy = false; $("go").disabled = false; }
}
$("toggle").addEventListener("click", openDialog);
$("cancel").addEventListener("click", () => $("dlg").close());
$("form").addEventListener("submit", submit);
$("forget").addEventListener("click", () => { localStorage.removeItem(STORE); openDialog0(); });
function openDialog0() { $("dlg").close(); openDialog(); }
$("unlock").addEventListener("submit", async e => {
  e.preventDefault(); $("unlock-err").textContent = "확인하고 있습니다.";
  try { content = JSON.parse(await unseal(state.box, $("unlock-pw").value)); $("unlock-err").textContent = ""; $("unlock").reset(); render(); }
  catch (x) { $("unlock-err").textContent = x.message; }
});
fetch(FILE + "?t=" + Date.now(), { cache: "no-store" }).then(r => { if (!r.ok) throw 0; return r.json(); })
  .then(s => { state = s; content = s.mode === "public" ? s.content : null; render(); if (content && location.hash) document.querySelector(location.hash)?.scrollIntoView(); })
  .catch(() => { $("note").textContent = "페이지를 불러오지 못했습니다. 새로 고침해 주세요."; $("note").hidden = false; });
