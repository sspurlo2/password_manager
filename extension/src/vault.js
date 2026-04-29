// src/vault.js
// Handles: master password derivation, AES-GCM encrypt/decrypt, chrome.storage CRUD

const SALT_KEY = "vault_salt";
const VERIFY_KEY = "vault_verify";
const VAULT_KEY = "vault_entries";
const VERIFY_PLAINTEXT = "vault_unlocked"; // known plaintext to verify master password

// ── Key Derivation ────────────────────────────────────────────────────────────

/**
 * Derive an AES-GCM CryptoKey from a master password + salt using PBKDF2.
 * The key never gets stored — only kept in memory via background.js.
 */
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
    {
      name: "PBKDF2",
      salt: salt,
      iterations: 310000, // OWASP recommended minimum for PBKDF2-HMAC-SHA256
      hash: "SHA-256",
    },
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

/**
 * Encrypt plaintext with AES-GCM.
 * Returns base64 string: iv (12 bytes) + ciphertext concatenated.
 */
export async function encrypt(plaintext, cryptoKey) {
  const enc = new TextEncoder();
  const iv = crypto.getRandomValues(new Uint8Array(12));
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

/**
 * Decrypt a base64 string produced by encrypt().
 * Throws if the key is wrong (AES-GCM authentication fails).
 */
export async function decrypt(base64, cryptoKey) {
  const combined = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const iv = combined.slice(0, 12);
  const ciphertext = combined.slice(12);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    cryptoKey,
    ciphertext
  );
  return new TextDecoder().decode(plaintext);
}

// ── Master Password Setup & Verification ─────────────────────────────────────

/**
 * First-time setup: generate salt, derive key, store salt + encrypted
 * verification token. Returns the CryptoKey — keep it in memory only.
 */
export async function setupMasterPassword(masterPassword) {
  const salt = generateSalt();
  const key = await deriveKey(masterPassword, salt);
  const saltB64 = btoa(String.fromCharCode(...salt));
  const verifyToken = await encrypt(VERIFY_PLAINTEXT, key);
  await chrome.storage.local.set({ [SALT_KEY]: saltB64, [VERIFY_KEY]: verifyToken });
  return key;
}

/**
 * Attempt to verify a master password.
 * Returns the CryptoKey if correct, null if wrong.
 */
export async function verifyMasterPassword(masterPassword) {
  const result = await chrome.storage.local.get([SALT_KEY, VERIFY_KEY]);
  if (!result[SALT_KEY] || !result[VERIFY_KEY]) return null;

  const salt = Uint8Array.from(atob(result[SALT_KEY]), (c) => c.charCodeAt(0));
  const key = await deriveKey(masterPassword, salt);

  try {
    const decrypted = await decrypt(result[VERIFY_KEY], key);
    return decrypted === VERIFY_PLAINTEXT ? key : null;
  } catch {
    return null; // wrong password → AES-GCM auth tag mismatch
  }
}

export async function isMasterPasswordSet() {
  const result = await chrome.storage.local.get(SALT_KEY);
  return !!result[SALT_KEY];
}

// ── Vault CRUD ────────────────────────────────────────────────────────────────

/**
 * Load and decrypt all vault entries.
 * Returns array of { id, site, username, password }.
 */
export async function loadVault(cryptoKey) {
  const result = await chrome.storage.local.get(VAULT_KEY);
  const encryptedEntries = result[VAULT_KEY] || [];
  return Promise.all(
    encryptedEntries.map(async (entry) => ({
      id: entry.id,
      site: entry.site,
      username: entry.username,
      password: await decrypt(entry.encryptedPassword, cryptoKey),
    }))
  );
}

/**
 * Add a new credential. Returns the new entry's id.
 */
export async function addVaultEntry(credential, cryptoKey) {
  const result = await chrome.storage.local.get(VAULT_KEY);
  const entries = result[VAULT_KEY] || [];
  const encryptedPassword = await encrypt(credential.password, cryptoKey);
  const newEntry = {
    id: crypto.randomUUID(),
    site: credential.site,
    username: credential.username,
    encryptedPassword,
  };
  entries.push(newEntry);
  await chrome.storage.local.set({ [VAULT_KEY]: entries });
  return newEntry.id;
}

/**
 * Update an existing entry by id. Pass { site, username, password } as updates.
 */
export async function updateVaultEntry(id, updates, cryptoKey) {
  const result = await chrome.storage.local.get(VAULT_KEY);
  const entries = result[VAULT_KEY] || [];
  const idx = entries.findIndex((e) => e.id === id);
  if (idx === -1) throw new Error("Entry not found");
  if (updates.password) {
    updates.encryptedPassword = await encrypt(updates.password, cryptoKey);
    delete updates.password;
  }
  entries[idx] = { ...entries[idx], ...updates };
  await chrome.storage.local.set({ [VAULT_KEY]: entries });
}

/**
 * Delete a vault entry by id.
 */
export async function deleteVaultEntry(id) {
  const result = await chrome.storage.local.get(VAULT_KEY);
  const entries = (result[VAULT_KEY] || []).filter((e) => e.id !== id);
  await chrome.storage.local.set({ [VAULT_KEY]: entries });
}

/**
 * Find entries matching a hostname — used by autofill.
 */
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