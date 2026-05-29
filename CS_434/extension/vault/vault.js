// vault/vault.js
// UI logic for the vault page. Communicates with background.js via sendMessage.

const $ = (id) => document.getElementById(id);

// Screens
const lockScreen      = $("lockScreen");
const setupScreen     = $("setupScreen");
const webAuthnScreen  = $("webAuthnScreen");
const vaultScreen     = $("vaultScreen");

function showScreen(screen) {
  [lockScreen, setupScreen, webAuthnScreen, vaultScreen].forEach((s) => s.classList.add("hidden"));
  screen.classList.remove("hidden");
}

// ── WebAuthn helpers (page context only — navigator.credentials not in SW) ────

function _bufToB64(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf)));
}

function _b64ToBuf(b64) {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
}

async function _webAuthnAuthenticate(challengeB64, credentialIdB64) {
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge:        _b64ToBuf(challengeB64),
      allowCredentials: [{ type: "public-key", id: _b64ToBuf(credentialIdB64) }],
      userVerification: "required",
      timeout:          60000,
    },
  });
  return {
    authenticatorData: _bufToB64(assertion.response.authenticatorData),
    clientDataJSON:    _bufToB64(assertion.response.clientDataJSON),
    signature:         _bufToB64(assertion.response.signature),
  };
}

async function _webAuthnRegister() {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge:   crypto.getRandomValues(new Uint8Array(32)),
      rp:          { name: "Password Vault" },
      user:        { id: crypto.getRandomValues(new Uint8Array(16)), name: "vault-user", displayName: "Vault User" },
      pubKeyCredParams:       [{ type: "public-key", alg: -7 }], // ES256
      authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
      timeout: 60000,
    },
  });
  return {
    credentialId: _bufToB64(cred.rawId),
    publicKey:    _bufToB64(cred.response.getPublicKey()),
  };
}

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
    await refreshWebAuthnStatus();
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
    await refreshWebAuthnStatus();
  } else {
    showError(err, res.error);
  }
});

// Unlock
let _webAuthnChallenge    = null;
let _webAuthnCredentialId = null;

$("unlockBtn").addEventListener("click", async () => {
  const pw  = $("masterInput").value;
  const err = $("lockError");
  const res = await msg("VAULT_UNLOCK", { masterPassword: pw });
  if (res.requiresWebAuthn) {
    $("masterInput").value = "";
    _webAuthnChallenge    = res.challenge;
    _webAuthnCredentialId = res.credentialId;
    $("webAuthnError").classList.add("hidden");
    showScreen(webAuthnScreen);
  } else if (res.success) {
    $("masterInput").value = "";
    showScreen(vaultScreen);
    await loadEntries();
    await refreshWebAuthnStatus();
  } else {
    showError(err, res.error);
  }
});

// ── WebAuthn Screen ───────────────────────────────────────────────────────────

$("webAuthnBtn").addEventListener("click", async () => {
  const err = $("webAuthnError");
  try {
    const assertion = await _webAuthnAuthenticate(_webAuthnChallenge, _webAuthnCredentialId);
    const res = await msg("VAULT_WEBAUTHN_COMPLETE", assertion);
    if (res.success) {
      showScreen(vaultScreen);
      await loadEntries();
      await refreshWebAuthnStatus();
    } else {
      showError(err, res.error);
    }
  } catch {
    showError(err, "Verification cancelled or failed. Try again.");
  }
});

$("webAuthnBackLink").addEventListener("click", (e) => {
  e.preventDefault();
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

async function loadEntries() {
  const res = await msg("VAULT_LOAD");
  if (!res.success) { console.error(res.error); return; }
  allEntries = res.entries;
  renderEntries(allEntries);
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
    card.innerHTML = `
      <div class="entry-info">
        <div class="entry-site">${escHtml(entry.site)}</div>
        <div class="entry-username">${escHtml(entry.username)}</div>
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
      await msg("VAULT_DELETE", { id: btn.dataset.id });
      await loadEntries();
    });
  });
}

// Search
$("searchInput").addEventListener("input", (e) => {
  const q = e.target.value.toLowerCase();
  const filtered = allEntries.filter(
    (en) => en.site.toLowerCase().includes(q) || en.username.toLowerCase().includes(q)
  );
  renderEntries(filtered);
});

// Add / Edit Form
let editingId = null;

$("addBtn").addEventListener("click", () => openForm());

function openForm(entry = null) {
  editingId = entry?.id || null;
  $("formTitle").textContent    = entry ? "Edit Entry" : "New Entry";
  $("formSite").value           = entry?.site     || "";
  $("formUsername").value       = entry?.username || "";
  $("formPassword").value       = entry?.password || "";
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

  let res;
  if (editingId) {
    res = await msg("VAULT_UPDATE", { id: editingId, updates: { site, username, password } });
  } else {
    res = await msg("VAULT_ADD", { credential: { site, username, password } });
  }

  if (res.success) {
    closeForm();
    await loadEntries();
  } else {
    showError(err, res.error);
  }
});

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

// ADD THIS RIGHT HERE:
$("goToLockLink")?.addEventListener("click", (e) => {
  e.preventDefault();
  showScreen(lockScreen);
});

// Auto-lock
const AUTO_LOCK_MS = 10_000; // 10 seconds — change to e.g. 5 * 60 * 1000 for 5 min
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

// ── WebAuthn 2FA Setup ────────────────────────────────────────────────────────

async function refreshWebAuthnStatus() {
  const { enabled } = await msg("VAULT_WEBAUTHN_STATUS");
  $("webAuthnDisabledView").classList.toggle("hidden",  enabled);
  $("webAuthnEnabledView").classList.toggle("hidden",  !enabled);
}

$("enableWebAuthnBtn").addEventListener("click", async () => {
  const err = $("webAuthnSetupError");
  err.classList.add("hidden");
  try {
    const { credentialId, publicKey } = await _webAuthnRegister();
    const res = await msg("VAULT_WEBAUTHN_REGISTER", { credentialId, publicKey });
    if (res.success) {
      await refreshWebAuthnStatus();
    } else {
      showError(err, res.error);
    }
  } catch {
    showError(err, "Registration cancelled or failed. Try again.");
  }
});

$("disableWebAuthnBtn").addEventListener("click", async () => {
  if (!confirm("Disable two-factor authentication?")) return;
  const res = await msg("VAULT_WEBAUTHN_DISABLE");
  if (res.success) await refreshWebAuthnStatus();
});

// Boot
init();