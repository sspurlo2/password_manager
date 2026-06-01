// vault/vault.js
// UI logic for the vault page. Communicates with background.js via sendMessage.

import { loadEntries as dbLoad, addEntry as dbAdd, updateEntry as dbUpdate, deleteEntry as dbDelete } from "./vaultStorage.js";

const $ = (id) => document.getElementById(id);

// Screens
const lockScreen  = $("lockScreen");
const setupScreen = $("setupScreen");
const sqScreen    = $("sqScreen");
const vaultScreen = $("vaultScreen");

function showScreen(screen) {
  [lockScreen, setupScreen, sqScreen, vaultScreen].forEach((s) => s.classList.add("hidden"));
  screen.classList.remove("hidden");
}

// Predefined security questions
const SQ_QUESTIONS = [
  "What is your mother's maiden name?",
  "What was the name of your first pet?",
  "What city were you born in?",
  "What was the name of your elementary school?",
  "What is your oldest sibling's middle name?",
  "What was the make of your first car?",
  "What is your favorite childhood movie?",
  "What street did you grow up on?",
  "What was your childhood nickname?",
  "What was your childhood best friend's name?",
];

// Messaging helper
async function msg(type, payload = {}) {
  return chrome.runtime.sendMessage({ type, payload });
}

// Init: decide which screen to show
async function init() {
  const { hasPassword } = await msg("VAULT_HAS_PASSWORD");
  if (!hasPassword) {
    showScreen(setupScreen);
    return;
  }
  const { unlocked } = await msg("VAULT_IS_UNLOCKED");
  if (unlocked) {
    showScreen(vaultScreen);
    await loadEntries();
    await refresh2FAStatus();
    await checkPendingPassword();
  } else {
    showScreen(lockScreen);
  }
}

//Setup (first time)
$("setupBtn").addEventListener("click", async () => {
  const pw  = $("setupInput").value;
  const pw2 = $("setupConfirm").value;
  const err = $("setupError");

  if (pw !== pw2) { showError(err, "Passwords do not match."); return; }
  if (pw.length < 8) { showError(err, "Minimum 8 characters."); return; }

  const res = await msg("VAULT_SETUP", { masterPassword: pw });
  if (res.success) {
    showScreen(vaultScreen);
    await loadEntries();
    await refresh2FAStatus();
    await checkPendingPassword();
  } else {
    showError(err, res.error);
  }
});

// Unlock
let _sqQuestionIndex  = null;
let _sqMasterPassword = null;

$("unlockBtn").addEventListener("click", async () => {
  const pw  = $("masterInput").value;
  const err = $("lockError");
  const res = await msg("VAULT_UNLOCK", { masterPassword: pw });
  if (res.requiresSQ) {
    $("masterInput").value   = "";
    _sqQuestionIndex         = res.questionIndex;
    _sqMasterPassword        = pw;
    $("sqQuestion").textContent = res.question;
    $("sqAnswer").value      = "";
    $("sqError").classList.add("hidden");
    showScreen(sqScreen);
    $("sqAnswer").focus();
  } else if (res.success) {
    $("masterInput").value = "";
    showScreen(vaultScreen);
    await loadEntries();
    await refresh2FAStatus();
    await checkPendingPassword();
  } else {
    showError(err, res.error);
  }
});

// ── Security Question Screen ──────────────────────────────────────────────────

$("sqBtn").addEventListener("click", async () => {
  const answer = $("sqAnswer").value.trim();
  const err    = $("sqError");
  if (!answer) { showError(err, "Enter your answer."); return; }
  const res = await msg("VAULT_SQ_COMPLETE", {
    masterPassword: _sqMasterPassword,
    questionIndex:  _sqQuestionIndex,
    answer,
  });
  _sqMasterPassword = null;
  if (res.success) {
    showScreen(vaultScreen);
    await loadEntries();
    await refresh2FAStatus();
    await checkPendingPassword();
  } else {
    showError(err, res.error);
  }
});

$("sqAnswer").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("sqBtn").click();
});

$("sqBackLink").addEventListener("click", (e) => {
  e.preventDefault();
  _sqMasterPassword = null;
  showScreen(lockScreen);
});

$("masterInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("unlockBtn").click();
});

// Lock
$("lockBtn").addEventListener("click", async () => {
  await msg("VAULT_LOCK");
  showScreen(lockScreen);
});

// Load & Render Entries
let allEntries = [];

let _activeCategory = "All";

async function loadEntries() {
  let raw;
  try { raw = await dbLoad(); } catch (e) { console.error("Storage error:", e); return; }
  if (!raw.length) { allEntries = []; _buildFilterPills(); renderEntries([]); return; }
  const res = await msg("VAULT_DECRYPT_BATCH", { items: raw.map((e) => e.encryptedPassword) });
  if (!res.success) { console.error(res.error); return; }
  allEntries = raw.map((e, i) => ({ ...e, password: res.plaintexts[i] }));
  _buildFilterPills();
  _applyFilter();
}

function _buildFilterPills() {
  const cats = ["All", ...new Set(allEntries.map(e => e.category).filter(Boolean))];
  // If the active category no longer exists in the data, reset to All
  if (_activeCategory !== "All" && !cats.includes(_activeCategory)) _activeCategory = "All";
  const container = $("filterPills");
  container.innerHTML = cats.map(cat =>
    // Use data-index to avoid HTML-escaping issues with special chars in category names
    `<button class="pill${cat === _activeCategory ? " active" : ""}" data-index="${cats.indexOf(cat)}">${escHtml(cat)}</button>`
  ).join("");
  container.querySelectorAll(".pill").forEach((btn, i) => {
    btn.addEventListener("click", () => {
      _activeCategory = cats[i];
      _buildFilterPills();
      _applyFilter();
    });
  });
}

function _applyFilter() {
  const q = $("searchInput").value.toLowerCase();
  let entries = _activeCategory === "All"
    ? allEntries
    : allEntries.filter(e => e.category === _activeCategory);
  if (q) entries = entries.filter(e =>
    e.site.toLowerCase().includes(q) || e.username.toLowerCase().includes(q)
  );
  renderEntries(entries);
}

function renderEntries(entries) {
  const list  = $("entriesList");
  const empty = $("emptyMsg");
  list.innerHTML = "";

  if (!entries.length) {
    empty.classList.remove("hidden");
    return;
  }
  empty.classList.add("hidden");

  entries.forEach((entry) => {
    const card = document.createElement("div");
    card.className = "entry-card";
    const age     = _formatAge(entry.createdAt);
    const ageOld  = entry.createdAt && (Date.now() - entry.createdAt) > 90 * 86_400_000;
    card.innerHTML = `
      <div class="entry-info">
        <div class="entry-site">${escHtml(entry.site)}</div>
        <div class="entry-username">${escHtml(entry.username)}</div>
        ${entry.category ? `<div class="entry-category">${escHtml(entry.category)}</div>` : ""}
        ${age ? `<div class="entry-age ${ageOld ? "age-warn" : "age-ok"}">${age}${ageOld ? " — consider updating" : ""}</div>` : ""}
        ${entry.notes ? `<div class="entry-note-preview">${escHtml(entry.notes)}</div>` : ""}
      </div>
      <div class="entry-btns">
        <button class="copy-btn secondary" data-id="${entry.id}" title="Copy password">Copy</button>
        <button class="edit-btn secondary" data-id="${entry.id}">Edit</button>
        <button class="del-btn danger" data-id="${entry.id}">Delete</button>
      </div>
    `;
    list.appendChild(card);
  });

  list.querySelectorAll(".copy-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const entry = allEntries.find((e) => e.id === btn.dataset.id);
      if (!entry) return;
      await navigator.clipboard.writeText(entry.password);
      btn.textContent = "Copied";
      setTimeout(() => (btn.textContent = "Copy"), 1200);
    });
  });

  list.querySelectorAll(".edit-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const entry = allEntries.find((e) => e.id === btn.dataset.id);
      if (entry) openForm(entry);
    });
  });

  list.querySelectorAll(".del-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Delete this entry?")) return;
      await dbDelete(btn.dataset.id);
      await loadEntries();
    });
  });
}

// Search
$("searchInput").addEventListener("input", _applyFilter);

// Add / Edit Form
let editingId = null;

$("addBtn").addEventListener("click", () => openForm());

function openForm(entry = null) {
  editingId = entry?.id || null;
  $("formTitle").textContent    = entry ? "Edit Entry" : "New Entry";
  $("formSite").value           = entry?.site     || "";
  $("formUsername").value       = entry?.username || "";
  $("formPassword").value       = entry?.password || "";
  $("formNotes").value          = entry?.notes    || "";
  $("formCategory").value       = entry?.category || "";
  $("formPassword").type        = "password";
  $("toggleFormPw").textContent = "Show";
  $("formError").classList.add("hidden");
  $("entryForm").classList.remove("hidden");
  $("formSite").focus();
}

$("cancelEntryBtn").addEventListener("click", closeForm);

function closeForm() {
  $("entryForm").classList.add("hidden");
  editingId = null;
}

$("toggleFormPw").addEventListener("click", () => {
  const inp = $("formPassword");
  const isHidden = inp.type === "password";
  inp.type = isHidden ? "text" : "password";
  $("toggleFormPw").textContent = isHidden ? "Hide" : "Show";
});

$("saveEntryBtn").addEventListener("click", async () => {
  const site     = $("formSite").value.trim();
  const username = $("formUsername").value.trim();
  const password = $("formPassword").value;
  const err      = $("formError");

  if (!site || !username || !password) {
    showError(err, "All fields are required.");
    return;
  }

  const notes    = $("formNotes").value.trim();
  const category = $("formCategory").value.trim();
  const encRes = await msg("VAULT_ENCRYPT", { plaintext: password });
  if (!encRes.success) { showError(err, encRes.error); return; }

  try {
    if (editingId) {
      await dbUpdate(editingId, { site, username, encryptedPassword: encRes.encrypted, notes, category });
    } else {
      await dbAdd({ id: crypto.randomUUID(), site, username, encryptedPassword: encRes.encrypted, notes, category, createdAt: Date.now() });
    }
    closeForm();
    await loadEntries();
  } catch (e) {
    showError(err, e.message);
  }
});

function _formatAge(createdAt) {
  if (!createdAt) return null;
  const days = Math.floor((Date.now() - createdAt) / 86_400_000);
  if (days < 1)   return "Added today";
  if (days === 1) return "1 day old";
  if (days < 30)  return `${days} days old`;
  if (days < 365) return `${Math.floor(days / 30)} mo old`;
  return `${Math.floor(days / 365)}yr old`;
}

// Utilities
function showError(el, message) {
  el.textContent = message;
  el.classList.remove("hidden");
}

function escHtml(str) {
  return str.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

// Setup link on lock screen
$("goToSetupLink")?.addEventListener("click", (e) => {
  e.preventDefault();
  showScreen(setupScreen);
});

$("goToLockLink")?.addEventListener("click", (e) => {
  e.preventDefault();
  showScreen(lockScreen);
});

// Auto-lock
const AUTO_LOCK_MS = 5 * 60 * 1_000; // 5 minutes of inactivity
let lockTimer = null;

function resetLockTimer() {
  clearTimeout(lockTimer);
  lockTimer = setTimeout(autoLock, AUTO_LOCK_MS);
}

async function autoLock() {
  await msg("VAULT_LOCK");
  showScreen(lockScreen);
}

// Lock on idle (no mouse/keyboard activity)
["mousemove", "keydown", "click", "scroll"].forEach((evt) =>
  document.addEventListener(evt, resetLockTimer)
);

// Lock when tab loses focus or user navigates away
document.addEventListener("visibilitychange", () => {
  if (document.hidden) autoLock();
});

// Lock after copying a password — hook into the copy buttons
// (already handled in renderEntries, but we trigger autoLock after copy)
document.addEventListener("click", (e) => {
  if (e.target.classList.contains("copy-btn")) {
    clearTimeout(lockTimer);
    setTimeout(autoLock, 1500); // slight delay so "✅ Copied" shows first
  }
});

// Start the timer
resetLockTimer();

// ── Pending password from popup ───────────────────────────────────────────────

async function checkPendingPassword() {
  const result = await chrome.storage.session.get("pendingPassword");
  if (!result.pendingPassword) return;
  await chrome.storage.session.remove("pendingPassword");
  // Open the add-entry form with the password pre-filled
  openForm({ password: result.pendingPassword });
  // Show it in plaintext so the user can see the generated value
  $("formPassword").type        = "text";
  $("toggleFormPw").textContent = "Hide";
}

// ── 2FA Status + Security Questions Setup ────────────────────────────────────

async function refresh2FAStatus() {
  const { enabled } = await msg("VAULT_SQ_STATUS");
  $("twoFANoneView").classList.toggle("hidden",  enabled);
  $("twoFASQView").classList.toggle("hidden",   !enabled);
  $("sqSetupForm").classList.add("hidden");
}

function _populateSQSelects() {
  ["sqQ1", "sqQ2", "sqQ3"].forEach((id, i) => {
    const sel    = $(id);
    const cqId   = id.replace("sqQ", "sqCQ");
    sel.innerHTML = SQ_QUESTIONS.map((q, j) => `<option value="${j}">${q}</option>`).join("")
      + `<option value="custom">Write my own...</option>`;
    sel.selectedIndex = i;
    sel.addEventListener("change", () => {
      $(cqId).classList.toggle("hidden", sel.value !== "custom");
      if (sel.value === "custom") $(cqId).focus();
    });
  });
}

$("enableSQBtn").addEventListener("click", () => {
  _populateSQSelects();
  ["sqA1", "sqA2", "sqA3", "sqCQ1", "sqCQ2", "sqCQ3"].forEach(id => $(id).value = "");
  ["sqCQ1", "sqCQ2", "sqCQ3"].forEach(id => $(id).classList.add("hidden"));
  $("sqSetupFormError").classList.add("hidden");
  $("twoFANoneView").classList.add("hidden");
  $("sqSetupForm").classList.remove("hidden");
  $("sqA1").focus();
});

$("sqSetupSaveBtn").addEventListener("click", async () => {
  const err = $("sqSetupFormError");
  function _resolveQuestion(selectId, customId) {
    const sel = $(selectId);
    return sel.value === "custom" ? $(customId).value.trim() : SQ_QUESTIONS[+sel.value];
  }

  const questions = [
    { question: _resolveQuestion("sqQ1", "sqCQ1"), answer: $("sqA1").value.trim() },
    { question: _resolveQuestion("sqQ2", "sqCQ2"), answer: $("sqA2").value.trim() },
    { question: _resolveQuestion("sqQ3", "sqCQ3"), answer: $("sqA3").value.trim() },
  ];

  if (questions.some(q => !q.question)) {
    showError(err, "Custom questions cannot be blank."); return;
  }
  if (questions.some(q => !q.answer)) {
    showError(err, "All three answers are required."); return;
  }
  const uniqueQs = new Set(questions.map(q => q.question));
  if (uniqueQs.size !== 3) {
    showError(err, "Please choose 3 different questions."); return;
  }

  const res = await msg("VAULT_SQ_SETUP", { questions });
  if (res.success) {
    await refresh2FAStatus();
  } else {
    showError(err, res.error);
  }
});

$("sqSetupCancelBtn").addEventListener("click", () => refresh2FAStatus());

$("disableSQBtn").addEventListener("click", async () => {
  if (!confirm("Disable two-factor authentication?")) return;
  const res = await msg("VAULT_SQ_DISABLE");
  if (res.success) await refresh2FAStatus();
});

// ── Import / Export ───────────────────────────────────────────────────────────

function _toCSVCell(val) {
  return `"${String(val ?? "").replace(/"/g, '""')}"`;
}

function _parseCSVRow(line) {
  const result = [];
  let cell = "", inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cell += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      result.push(cell); cell = "";
    } else {
      cell += ch;
    }
  }
  result.push(cell);
  return result;
}

function _extractHostname(raw) {
  try { return new URL(raw).hostname || raw; } catch { return raw; }
}

$("exportBtn").addEventListener("click", () => {
  const msg2 = $("importExportMsg");
  if (!allEntries.length) {
    msg2.textContent = "No entries to export.";
    msg2.classList.remove("hidden");
    return;
  }
  const header = ["site", "username", "password", "notes"].map(_toCSVCell).join(",");
  const rows   = allEntries.map(e =>
    [e.site, e.username, e.password, e.notes || ""].map(_toCSVCell).join(",")
  );
  const csv  = [header, ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href = url; a.download = "vault-export.csv"; a.click();
  URL.revokeObjectURL(url);
  msg2.textContent = `Exported ${allEntries.length} entr${allEntries.length === 1 ? "y" : "ies"}.`;
  msg2.classList.remove("hidden");
});

$("importBtn").addEventListener("click", () => $("importFile").click());

$("importFile").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  const msg2 = $("importExportMsg");
  if (!file) return;

  const text    = await file.text();
  const lines   = text.trim().split(/\r?\n/);
  if (lines.length < 2) { msg2.textContent = "File is empty."; msg2.classList.remove("hidden"); return; }

  const headers     = _parseCSVRow(lines[0]).map(h => h.toLowerCase().trim());
  const siteIdx     = headers.findIndex(h => ["site", "name", "url"].includes(h));
  const usernameIdx = headers.findIndex(h => ["username", "user", "email", "login"].includes(h));
  const passwordIdx = headers.findIndex(h => ["password", "pass"].includes(h));
  const notesIdx    = headers.findIndex(h => ["notes", "note", "comment"].includes(h));

  if (siteIdx === -1 || passwordIdx === -1) {
    msg2.textContent = "Could not find required columns (need 'site'/'url' and 'password').";
    msg2.classList.remove("hidden");
    e.target.value = "";
    return;
  }

  let imported = 0, noSite = 0, noPassword = 0, encFail = 0;
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const cols     = _parseCSVRow(line);
    const site     = _extractHostname(cols[siteIdx]?.trim() || "");
    const username = usernameIdx >= 0 ? cols[usernameIdx]?.trim() || "" : "";
    const password = cols[passwordIdx]?.trim() || "";
    const notes    = notesIdx    >= 0 ? cols[notesIdx]?.trim()    || "" : "";

    if (!site)     { noSite++;     continue; }
    if (!password) { noPassword++; continue; }

    const encRes = await msg("VAULT_ENCRYPT", { plaintext: password });
    if (!encRes.success) {
      if (encRes.error === "Vault is locked.") {
        msg2.textContent = "Import stopped: vault locked mid-import. Unlock and try again.";
        msg2.classList.remove("hidden");
        e.target.value = "";
        return;
      }
      encFail++; continue;
    }

    await dbAdd({ id: crypto.randomUUID(), site, username, encryptedPassword: encRes.encrypted, notes, createdAt: Date.now() });
    imported++;
  }

  await loadEntries();
  const reasons = [];
  if (noSite)     reasons.push(`${noSite} missing site`);
  if (noPassword) reasons.push(`${noPassword} missing password`);
  if (encFail)    reasons.push(`${encFail} encryption error`);
  const skippedNote = reasons.length ? ` (skipped: ${reasons.join(", ")})` : "";
  msg2.textContent = `Imported ${imported} entr${imported === 1 ? "y" : "ies"}${skippedNote}.`;
  msg2.classList.remove("hidden");
  e.target.value = "";
});

// Boot
init();