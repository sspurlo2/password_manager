// vault/vaultStorage.js
// ─────────────────────────────────────────────────────────────────────────────
// STORAGE INTERFACE — database-agnostic design.
//
// This file is the only place that knows HOW data is stored.
// Everything else (vault.js UI, background.js) only calls these functions
// and doesn't care whether the backend is SQLite, IndexedDB, PostgreSQL, etc.
//
// To swap databases: replace only this file. The interface stays the same:
//   initStorage()
//   loadEntries()
//   addEntry({ id, site, username, encryptedPassword })
//   updateEntry(id, { site?, username?, encryptedPassword? })
//   deleteEntry(id)
//
// Current implementation: sql.js (SQLite in WebAssembly)
// ─────────────────────────────────────────────────────────────────────────────

const DB_STORAGE_KEY = "vault_db";
let _db = null;

// ── Init ──────────────────────────────────────────────────────────────────────

export async function initStorage() {
  if (_db) return;

  // Load sql.js — runs fine in page/extension page context (not service worker)
  const SQL = await initSqlJs({
    locateFile: () => chrome.runtime.getURL("src/sql-wasm.wasm"),
  });

  // Load existing DB blob from chrome.storage.local if it exists
  const result = await chrome.storage.local.get(DB_STORAGE_KEY);
  if (result[DB_STORAGE_KEY]) {
    const buf = Uint8Array.from(atob(result[DB_STORAGE_KEY]), (c) => c.charCodeAt(0));
    _db = new SQL.Database(buf);
  } else {
    _db = new SQL.Database();
  }

  // Create table if needed
  _db.run(`
    CREATE TABLE IF NOT EXISTS entries (
      id                 TEXT PRIMARY KEY,
      site               TEXT NOT NULL,
      username           TEXT NOT NULL,
      encrypted_password TEXT NOT NULL
    )
  `);
}

async function _persist() {
  const data = _db.export();
  const b64  = btoa(String.fromCharCode(...data));
  await chrome.storage.local.set({ [DB_STORAGE_KEY]: b64 });
}

// ── Interface ─────────────────────────────────────────────────────────────────

export async function loadEntries() {
  await initStorage();
  const rows = _db.exec("SELECT id, site, username, encrypted_password FROM entries");
  if (!rows.length) return [];
  return rows[0].values.map(([id, site, username, encrypted_password]) => ({
    id, site, username, encryptedPassword: encrypted_password,
  }));
}

export async function addEntry({ id, site, username, encryptedPassword }) {
  await initStorage();
  _db.run(
    "INSERT INTO entries (id, site, username, encrypted_password) VALUES (?, ?, ?, ?)",
    [id, site, username, encryptedPassword]
  );
  await _persist();
}

export async function updateEntry(id, updates) {
  await initStorage();
  const fields = [];
  const values = [];
  if (updates.site)              { fields.push("site = ?");               values.push(updates.site); }
  if (updates.username)          { fields.push("username = ?");           values.push(updates.username); }
  if (updates.encryptedPassword) { fields.push("encrypted_password = ?"); values.push(updates.encryptedPassword); }
  if (!fields.length) return;
  values.push(id);
  _db.run(`UPDATE entries SET ${fields.join(", ")} WHERE id = ?`, values);
  await _persist();
}

export async function deleteEntry(id) {
  await initStorage();
  _db.run("DELETE FROM entries WHERE id = ?", [id]);
  await _persist();
}
