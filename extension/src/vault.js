// src/vault.js
// Crypto layer (AES-GCM + PBKDF2) + SQL-backed storage via sql.js

const initSqlJs = (await import(chrome.runtime.getURL("src/sql-wasm.js"))).default;


const SALT_KEY   = "vault_salt";
const VERIFY_KEY = "vault_verify";
const DB_KEY     = "vault_db";
const VERIFY_PLAINTEXT = "vault_unlocked";

let _db = null; // in-memory sql.js Database instance

// ── SQL Setup ─────────────────────────────────────────────────────────────────

async function getDb() {
  if (_db) return _db;

  const SQL = await initSqlJs({
    locateFile: (file) => chrome.runtime.getURL(`src/${file}`),
  });

  // Try to load existing DB from storage
  const result = await chrome.storage.local.get(DB_KEY);
  if (result[DB_KEY]) {
    const buf = Uint8Array.from(atob(result[DB_KEY]), (c) => c.charCodeAt(0));
    _db = new SQL.Database(buf);
  } else {
    _db = new SQL.Database();
  }

  // Create table if it doesn't exist
  _db.run(`
    CREATE TABLE IF NOT EXISTS entries (
      id TEXT PRIMARY KEY,
      site TEXT NOT NULL,
      username TEXT NOT NULL,
      encrypted_password TEXT NOT NULL
    )
  `);

  return _db;
}

async function persistDb() {
  const db = await getDb();
  const data = db.export();
  const b64 = btoa(String.fromCharCode(...data));
  await chrome.storage.local.set({ [DB_KEY]: b64 });
}

// ── Key Derivation ────────────────────────────────────────────────────────────

export async function deriveKey(masterPassword, salt) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(masterPassword),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export function generateSalt() {
  return crypto.getRandomValues(new Uint8Array(16));
}

// ── Encrypt / Decrypt ─────────────────────────────────────────────────────────

export async function encrypt(plaintext, cryptoKey) {
  const enc = new TextEncoder();
  const iv  = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    cryptoKey,
    enc.encode(plaintext)
  );
  const combined = new Uint8Array(iv.byteLength + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ciphertext), iv.byteLength);
  return btoa(String.fromCharCode(...combined));
}

export async function decrypt(base64, cryptoKey) {
  const combined = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const iv         = combined.slice(0, 12);
  const ciphertext = combined.slice(12);
  const plaintext  = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    cryptoKey,
    ciphertext
  );
  return new TextDecoder().decode(plaintext);
}

// ── Master Password Setup & Verification ─────────────────────────────────────

export async function setupMasterPassword(masterPassword) {
  const salt    = generateSalt();
  const key     = await deriveKey(masterPassword, salt);
  const saltB64 = btoa(String.fromCharCode(...salt));
  const verifyToken = await encrypt(VERIFY_PLAINTEXT, key);
  await chrome.storage.local.set({ [SALT_KEY]: saltB64, [VERIFY_KEY]: verifyToken });
  await getDb(); // initialise DB
  return key;
}

export async function verifyMasterPassword(masterPassword) {
  const result = await chrome.storage.local.get([SALT_KEY, VERIFY_KEY]);
  if (!result[SALT_KEY] || !result[VERIFY_KEY]) return null;

  const salt = Uint8Array.from(atob(result[SALT_KEY]), (c) => c.charCodeAt(0));
  const key  = await deriveKey(masterPassword, salt);

  try {
    const decrypted = await decrypt(result[VERIFY_KEY], key);
    return decrypted === VERIFY_PLAINTEXT ? key : null;
  } catch {
    return null;
  }
}

export async function isMasterPasswordSet() {
  const result = await chrome.storage.local.get(SALT_KEY);
  return !!result[SALT_KEY];
}

// ── Vault CRUD ────────────────────────────────────────────────────────────────

export async function loadVault(cryptoKey) {
  const db   = await getDb();
  const rows = db.exec("SELECT id, site, username, encrypted_password FROM entries");
  if (!rows.length) return [];

  return Promise.all(
    rows[0].values.map(async ([id, site, username, encrypted_password]) => ({
      id,
      site,
      username,
      password: await decrypt(encrypted_password, cryptoKey),
    }))
  );
}

export async function addVaultEntry(credential, cryptoKey) {
  const db = await getDb();
  const id = crypto.randomUUID();
  const encryptedPassword = await encrypt(credential.password, cryptoKey);

  db.run(
    "INSERT INTO entries (id, site, username, encrypted_password) VALUES (?, ?, ?, ?)",
    [id, credential.site, credential.username, encryptedPassword]
  );

  await persistDb();
  return id;
}

export async function updateVaultEntry(id, updates, cryptoKey) {
  const db = await getDb();

  if (updates.password) {
    updates.encrypted_password = await encrypt(updates.password, cryptoKey);
    delete updates.password;
  }

  const fields = [];
  const values = [];

  if (updates.site)               { fields.push("site = ?");               values.push(updates.site); }
  if (updates.username)           { fields.push("username = ?");           values.push(updates.username); }
  if (updates.encrypted_password) { fields.push("encrypted_password = ?"); values.push(updates.encrypted_password); }

  if (!fields.length) return;

  values.push(id);
  db.run(`UPDATE entries SET ${fields.join(", ")} WHERE id = ?`, values);
  await persistDb();
}

export async function deleteVaultEntry(id) {
  const db = await getDb();
  db.run("DELETE FROM entries WHERE id = ?", [id]);
  await persistDb();
}

export async function findEntriesForSite(hostname, cryptoKey) {
  const all = await loadVault(cryptoKey);
  return all.filter((e) => {
    try {
      const stored = new URL(
        e.site.startsWith("http") ? e.site : `https://${e.site}`
      ).hostname;
      return stored === hostname || stored.endsWith(`.${hostname}`);
    } catch {
      return false;
    }
  });
}