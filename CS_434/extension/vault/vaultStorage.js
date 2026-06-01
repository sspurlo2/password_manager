// vault/vaultStorage.js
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
const DB_STORAGE_KEY = "vault_db";
let _db = null;

// Init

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
      encrypted_password TEXT NOT NULL,
      notes              TEXT NOT NULL DEFAULT '',
      created_at         INTEGER NOT NULL DEFAULT 0
    )
  `);
  // Migrate existing tables that predate these columns
  try { _db.run("ALTER TABLE entries ADD COLUMN notes TEXT NOT NULL DEFAULT ''"); } catch {}
  try { _db.run("ALTER TABLE entries ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0"); } catch {}
  try { _db.run("ALTER TABLE entries ADD COLUMN category TEXT NOT NULL DEFAULT ''"); } catch {}
}

async function _persist() {
  const data = _db.export();
  const b64  = btoa(String.fromCharCode(...data));
  await chrome.storage.local.set({ [DB_STORAGE_KEY]: b64 });
}

// Interface

export async function loadEntries() {
  await initStorage();
  const rows = _db.exec("SELECT id, site, username, encrypted_password, notes, created_at, category FROM entries");
  if (!rows.length) return [];
  return rows[0].values.map(([id, site, username, ep, notes, created_at, category]) => ({
    id, site, username, encryptedPassword: ep,
    notes: notes || "", createdAt: created_at || 0, category: category || "",
  }));
}

export async function addEntry({ id, site, username, encryptedPassword, notes = "", createdAt = 0, category = "" }) {
  await initStorage();
  _db.run(
    "INSERT INTO entries (id, site, username, encrypted_password, notes, created_at, category) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [id, site, username, encryptedPassword, notes, createdAt, category]
  );
  await _persist();
}

export async function updateEntry(id, updates) {
  await initStorage();
  const fields = [];
  const values = [];
  if (updates.site              !== undefined) { fields.push("site = ?");               values.push(updates.site); }
  if (updates.username          !== undefined) { fields.push("username = ?");           values.push(updates.username); }
  if (updates.encryptedPassword !== undefined) { fields.push("encrypted_password = ?"); values.push(updates.encryptedPassword); }
  if (updates.notes             !== undefined) { fields.push("notes = ?");              values.push(updates.notes); }
  if (updates.category          !== undefined) { fields.push("category = ?");           values.push(updates.category); }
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
