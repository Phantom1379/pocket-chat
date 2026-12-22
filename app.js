import * as webllm from "https://esm.run/@mlc-ai/web-llm";

const $ = (id) => document.getElementById(id);
const els = {
  side: $("side"), scrim: $("scrim"), menubtn: $("menubtn"), newchat: $("newchat"),
  chatlist: $("chatlist"), openmodel: $("openmodel"), openset: $("openset"),
  msgs: $("msgs"), composer: $("composer"), input: $("input"), send: $("send"),
  modelbtn: $("modelbtn"), modelsheet: $("modelsheet"), modelsel: $("modelsel"),
  closemodel: $("closemodel"), loadmodel: $("loadmodel"), status: $("status"),
  bar: $("bar"), barin: $("bar").firstElementChild, gpuwarn: $("gpuwarn"),
  setbase: $("setbase"), setomodel: $("setomodel"), setkey: $("setkey"), saveonline: $("saveonline"),
  setsheet: $("setsheet"), setsys: $("setsys"), settemp: $("settemp"), tempval: $("tempval"),
  setmode: $("setmode"), closeset: $("closeset"), saveset: $("saveset"),
  setsync: $("setsync"), setsynctoken: $("setsynctoken"), syncstat: $("syncstat"),
  hint: $("hint"), hintx: $("hintx")
};

const DEFAULTS = {
  modelId: "Hermes-3-Llama-3.2-3B-q4f16_1-MLC",
  systemPrompt: "",
  temperature: 0.7,
  mode: "auto",
  onlineBase: "https://api.openai.com/v1",
  onlineModel: "gpt-4o-mini",
  onlineKey: "",
  syncRepo: "Phantom1379/pocket-chat-data",
  syncToken: ""
};
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem("pocketchat.settings") || "{}")) }; } catch (e) {}

let engine = null, loadedModelId = null, loadingModel = false;
let chats = [], currentId = null, generating = false, abortCtl = null;

/* ---------- storage ---------- */
function idbOpen() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("pocketchat", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("chats", { keyPath: "id" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
let saveTimer = null;
function queueSave() { clearTimeout(saveTimer); saveTimer = setTimeout(saveChats, 300); setTimeout(queueSync, 500); }
async function saveChats() {
  try {
    const db = await idbOpen();
    const tx = db.transaction("chats", "readwrite"), st = tx.objectStore("chats");
    st.clear(); for (const c of chats) st.put(c);
  } catch (e) { console.warn(e); }
}
async function loadChats() {
  try {
    const db = await idbOpen();
    return await new Promise((res) => {
      const rq = db.transaction("chats").objectStore("chats").getAll();
      rq.onsuccess = () => res(rq.result || []);
      rq.onerror = () => res([]);
    });
  } catch (e) { return []; }
}
function saveSettings() { localStorage.setItem("pocketchat.settings", JSON.stringify(settings)); }

/* ---------- helpers ---------- */
function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function md(s) {
  let out = esc(s);
  const blocks = [];
  out = out.replace(/```([\s\S]*?)```/g, (m, code) => { blocks.push(code.replace(/^\w*\n/, "")); return "\u0000B" + (blocks.length - 1) + "\u0000"; });
  out = out.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
  out = out.replace(/\u0000B(\d+)\u0000/g, (m, i) => "<pre><code>" + esc(blocks[i]) + "</code></pre>");
  return out;
}
function newChatObj() { return { id: Date.now() + "" + Math.floor(Math.random() * 1e4), title: "New chat", messages: [], created: Date.now(), updated: Date.now() }; }
function currentChat() {
  let c = chats.find(x => x.id === currentId);
  if (!c) { c = newChatObj(); chats.unshift(c); currentId = c.id; }
  return c;
}
function chatTitle(text) { return text.length > 34 ? text.slice(0, 34) + "…" : (text || "New chat"); }

/* ---------- rendering ---------- */
function renderChatList() {
  els.chatlist.innerHTML = "";
  for (const c of chats) {
    const row = document.createElement("div");
    row.className = "chatrow" + (c.id === currentId ? " active" : "");
    row.innerHTML = '<span class="t"></span><button class="x" aria-label="Delete">✕</button>';
    row.querySelector(".t").textContent = c.title;
    row.onclick = () => { currentId = c.id; renderAll(); closeSide(); };
    row.querySelector(".x").onclick = (e) => {
      e.stopPropagation();
      if (confirm("Delete this chat?")) {
        chats = chats.filter(x => x.id !== c.id);
        if (currentId === c.id) currentId = chats[0] ? chats[0].id : null;
        saveChats(); renderAll();
      }
    };
    els.chatlist.appendChild(row);
  }
}
function renderMsgs() {
  const c = currentChat();
  els.msgs.innerHTML = "";
  for (const m of c.messages) addMsgEl(m.role, m.content, false);
  els.msgs.scrollTop = els.msgs.scrollHeight;
}
function addMsgEl(role, content, scroll = true) {
  const d = document.createElement("div");
  d.className = "msg " + (role === "user" ? "user" : "bot");
  if (role === "user") d.textContent = content; else d.innerHTML = md(content);
  els.msgs.appendChild(d);
  if (scroll) els.msgs.scrollTop = els.msgs.scrollHeight;
  return d;
}
function renderAll() { renderChatList(); renderMsgs(); }
function setStatus(t) { els.modelbtn.textContent = t; }

/* ---------- model ---------- */
function fillModelList() {
  const list = webllm.prebuiltAppConfig.modelList
    .filter(m => !/embed/i.test(m.model_id) && m.vram_required_MB)
    .sort((a, b) => a.vram_required_MB - b.vram_required_MB);
  els.modelsel.innerHTML = "";
  for (const m of list) {
    const o = document.createElement("option");
    o.value = m.model_id;
    o.textContent = m.model_id.replace(/-q4f16_1|-q4f32_1|-q0f16|-q0f32/g, "").replace(/-MLC.*$/, "") +
      "  (~" + (m.vram_required_MB >= 1024 ? (m.vram_required_MB / 1024).toFixed(1) + " GB" : Math.round(m.vram_required_MB) + " MB") + ")";
    els.modelsel.appendChild(o);
  }
  els.modelsel.value = list.some(m => m.model_id === settings.modelId) ? settings.modelId : (list.find(m => m.model_id === DEFAULTS.modelId) ? DEFAULTS.modelId : list[0].model_id);
}
async function loadModel() {
  if (loadingModel) return;
  const id = els.modelsel.value;
  if (!navigator.gpu && !confirm("This browser doesn't show WebGPU support. The model may fail to load. Try anyway?")) return;
  loadingModel = true;
  els.loadmodel.disabled = true;
  els.bar.style.display = "block";
  setStatus("Loading " + id + "…");
  try {
    engine?.unload?.();
    engine = null;
    engine = await webllm.CreateMLCEngine(id, {
      initProgressCallback: (p) => {
        els.status.textContent = p.text || "";
        els.barin.style.width = Math.round((p.progress ?? 0) * 100) + "%";
      }
    });
    loadedModelId = id;
    settings.modelId = id; saveSettings();
    els.bar.style.display = "none";
    els.status.textContent = "Ready.";
    setStatus("On-device: " + id.replace(/-q4f16_1|-q4f32_1|-MLC.*$/g, ""));
    els.loadmodel.disabled = false;
    loadingModel = false;
    return true;
  } catch (err) {
    els.bar.style.display = "none";
    els.status.textContent = "Load failed: " + (err && err.message ? err.message : String(err));
    setStatus("Model: not loaded");
    engine = null; loadedModelId = null;
    els.loadmodel.disabled = false;
    loadingModel = false;
    return false;
  }
}

/* ---------- cloud sync (private GitHub repo) ---------- */
function setSync(t) { if (els.syncstat) els.syncstat.textContent = t; }
function ghParts() {
  const p = (settings.syncRepo || "").trim().split("/");
  return (p.length === 2 && p[0] && p[1] && settings.syncToken) ? p : null;
}
function b64e(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64d(b64) {
  const bin = atob(b64.replace(/\s/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
async function ghApi(path, opts = {}) {
  const [owner, repo] = ghParts();
  const r = await fetch("https://api.github.com/repos/" + owner + "/" + repo + "/" + path, {
    ...opts,
    headers: { "Authorization": "Bearer " + settings.syncToken, "Accept": "application/vnd.github+json", ...(opts.headers || {}) }
  });
  if (!r.ok) throw new Error("GitHub " + r.status);
  return r;
}
let syncTimer = null;
function queueSync() { clearTimeout(syncTimer); syncTimer = setTimeout(syncPush, 4000); }
async function syncPush() {
  if (!ghParts()) return;
  try {
    const payload = JSON.stringify({ v: 1, chats });
    let sha = null;
    try { const j = await (await ghApi("contents/chats.json")).json(); sha = j.sha; } catch (e) { if (!/404/.test(e.message)) throw e; }
    await ghApi("contents/chats.json", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "sync chats", content: b64e(payload), sha })
    });
    setSync("Synced to cloud ✓ " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  } catch (e) { setSync("Sync failed: " + (e && e.message ? e.message : e)); }
}
async function syncPull() {
  if (!ghParts()) return;
  try {
    const j = await (await ghApi("contents/chats.json")).json();
    const remote = JSON.parse(b64d(j.content));
    mergeChats(remote.chats || []);
    renderAll(); queueSave();
    setSync("Loaded chats from cloud ✓");
  } catch (e) {
    if (!/404/.test(e && e.message ? e.message : "")) setSync("Sync: " + (e && e.message ? e.message : e));
  }
}
function mergeChats(remote) {
  const byId = new Map(chats.map(c => [c.id, c]));
  for (const rc of remote) {
    const lc = byId.get(rc.id);
    if (!lc) { chats.push(rc); byId.set(rc.id, rc); }
    else if ((rc.messages || []).length > (lc.messages || []).length) {
      lc.messages = rc.messages; lc.title = rc.title || lc.title; lc.updated = rc.updated || lc.updated;
    }
  }
  chats.sort((a, b) => (b.created || 0) - (a.created || 0));
}

/* ---------- generation ---------- */
function route() {
  if (settings.mode === "offline") return "offline";
  if (settings.mode === "online") return "online";
  if (loadedModelId) return "offline";
  if (settings.onlineKey && navigator.onLine) return "online";
  return "offline";
}
function buildMessages(chat) {
  const msgs = [];
  if (settings.systemPrompt.trim()) msgs.push({ role: "system", content: settings.systemPrompt.trim() });
  for (const m of chat.messages.slice(-24)) msgs.push({ role: m.role, content: m.content });
  return msgs;
}
async function genOffline(msgs, onDelta) {
  if (!engine) { const ok = await loadModel(); if (!ok) throw new Error("model not loaded"); }
  const stream = await engine.chat.completions.create({
    messages: msgs, stream: true, temperature: settings.temperature
  });
  let reply = "";
  for await (const chunk of stream) {
    const d = chunk.choices?.[0]?.delta?.content || "";
    if (d) { reply += d; onDelta(reply); }
  }
  return reply;
}
async function genOnline(msgs, onDelta) {
  if (!settings.onlineKey) throw new Error("no online API key set (Model sheet → Online fallback)");
  abortCtl = new AbortController();
  const base = settings.onlineBase.replace(/\/+$/, "");
  const r = await fetch(base + "/chat/completions", {
    method: "POST",
    signal: abortCtl.signal,
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + settings.onlineKey },
    body: JSON.stringify({ model: settings.onlineModel, messages: msgs, stream: true, temperature: settings.temperature })
  });
  if (!r.ok) throw new Error("online request failed (" + r.status + ")");
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = "", reply = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return reply;
      try {
        const j = JSON.parse(data);
        const d = j.choices?.[0]?.delta?.content || "";
        if (d) { reply += d; onDelta(reply); }
      } catch (e) {}
    }
  }
  return reply;
}

async function send() {
  const text = els.input.value.trim();
  if (!text || generating) return;
  els.input.value = ""; autoGrow();
  const chat = currentChat();
  chat.messages.push({ role: "user", content: text });
  if (chat.title === "New chat") chat.title = chatTitle(text);
  chat.updated = Date.now();
  addMsgEl("user", text); renderChatList(); queueSave();

  generating = true;
  els.send.classList.add("stop"); els.send.textContent = "■";
  const holder = addMsgEl("assistant", "…");
  const live = (t) => { holder.textContent = t; els.msgs.scrollTop = els.msgs.scrollHeight; };

  let reply = "";
  let usedRoute = route();
  try {
    if (usedRoute === "offline") {
      if (!engine) { holder.textContent = "Loading model on the phone (first time needs wifi)…"; els.msgs.scrollTop = els.msgs.scrollHeight; }
      reply = await genOffline(buildMessages(chat), live);
    } else {
      reply = await genOnline(buildMessages(chat), live);
    }
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    if (msg === "aborted" || err.name === "AbortError") {
      reply = reply || "(stopped)";
    } else if (usedRoute === "offline" && settings.onlineKey && navigator.onLine) {
      try {
        holder.textContent = "On-device failed (" + msg + "). Trying online…";
        reply = await genOnline(buildMessages(chat), live);
      } catch (e2) {
        reply = "⚠️ " + (e2 && e2.message ? e2.message : String(e2));
      }
    } else {
      reply = "⚠️ " + msg;
    }
  }
  holder.innerHTML = md(reply);
  chat.messages.push({ role: "assistant", content: reply });
  chat.updated = Date.now();
  await saveChats();
  generating = false; abortCtl = null;
  els.send.classList.remove("stop"); els.send.textContent = "↑";
}

/* ---------- ui wiring ---------- */
function openSide() { els.side.classList.add("open"); els.scrim.classList.add("on"); }
function closeSide() { els.side.classList.remove("open"); els.scrim.classList.remove("on"); }
function autoGrow() { els.input.style.height = "auto"; els.input.style.height = Math.min(els.input.scrollHeight, 120) + "px"; }

els.menubtn.onclick = openSide;
els.scrim.onclick = closeSide;
els.newchat.onclick = () => { currentId = null; renderAll(); closeSide(); els.input.focus(); };
els.openmodel.onclick = () => { closeSide(); fillModelList(); els.modelsheet.classList.add("open"); };
els.closemodel.onclick = () => els.modelsheet.classList.remove("open");
els.openset.onclick = () => { closeSide(); els.setsys.value = settings.systemPrompt; els.settemp.value = settings.temperature; els.tempval.textContent = " " + settings.temperature; els.setmode.value = settings.mode; els.setsync.value = settings.syncRepo; if (settings.syncToken) els.setsynctoken.placeholder = "•••••• (saved)"; els.setsheet.classList.add("open"); };
els.closeset.onclick = () => els.setsheet.classList.remove("open");
els.loadmodel.onclick = loadModel;
els.settemp.oninput = () => els.tempval.textContent = " " + els.settemp.value;
els.saveset.onclick = () => {
  settings.systemPrompt = els.setsys.value;
  settings.temperature = parseFloat(els.settemp.value);
  settings.mode = els.setmode.value;
  const nr = els.setsync.value.trim();
  if (/^[^\/]+\/[^\/]+$/.test(nr)) settings.syncRepo = nr;
  const nt = els.setsynctoken.value.trim();
  if (nt) settings.syncToken = nt;
  saveSettings();
  els.setsheet.classList.remove("open");
};
els.saveonline.onclick = () => {
  settings.onlineBase = els.setbase.value.trim() || DEFAULTS.onlineBase;
  settings.onlineModel = els.setomodel.value.trim() || DEFAULTS.onlineModel;
  settings.onlineKey = els.setkey.value.trim();
  saveSettings();
  els.saveonline.textContent = "Saved ✓";
  setTimeout(() => els.saveonline.textContent = "Save online details", 1500);
};
els.composer.onsubmit = (e) => { e.preventDefault(); send(); };
els.input.oninput = autoGrow;
els.send.onclick = () => {
  if (generating) {
    if (abortCtl) abortCtl.abort();
    try { engine?.interruptGenerate(); } catch (e) {}
  } else send();
};
els.hintx.onclick = () => { els.hint.style.display = "none"; localStorage.setItem("pocketchat.hint", "1"); };

if (navigator.gpu) els.gpuwarn.style.display = "none";
els.setbase.value = settings.onlineBase;
els.setomodel.value = settings.onlineModel;
if (settings.onlineKey) els.setkey.placeholder = "•••••• (saved)";
els.setsync.value = settings.syncRepo;

if (!localStorage.getItem("pocketchat.hint") && !navigator.standalone) {
  els.hint.style.display = "block";
}

(async () => {
  chats = await loadChats();
  chats.sort((a, b) => (b.created || 0) - (a.created || 0));
  currentId = chats[0] ? chats[0].id : null;
  renderAll();
  await syncPull();
  renderAll();
  syncPush();
})();
