// src/vault.js
// Crypto layer only (AES-GCM + PBKDF2) — safe to import in a MV3 service worker.
// SQL/storage operations live in vault/vaultStorage.js (page context only).

const SALT_KEY         = "vault_salt";
const VERIFY_KEY       = "vault_verify";
const VERIFY_PLAINTEXT = "vault_unlocked";

// Key Derivation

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

// Encrypt / Decrypt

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
  const combined   = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const iv         = combined.slice(0, 12);
  const ciphertext = combined.slice(12);
  const plaintext  = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    cryptoKey,
    ciphertext
  );
  return new TextDecoder().decode(plaintext);
}

//  Master Password Setup & Verification 

export async function setupMasterPassword(masterPassword) {
  const salt        = generateSalt();
  const key         = await deriveKey(masterPassword, salt);
  const saltB64     = btoa(String.fromCharCode(...salt));
  const verifyToken = await encrypt(VERIFY_PLAINTEXT, key);
  await chrome.storage.local.set({ [SALT_KEY]: saltB64, [VERIFY_KEY]: verifyToken });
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

// WebAuthn credential storage (credentialId + publicKey — neither is a secret)

const WEBAUTHN_KEY = "vault_webauthn";

export async function saveWebAuthnCredential({ credentialId, publicKey }) {
  await chrome.storage.local.set({ [WEBAUTHN_KEY]: { credentialId, publicKey } });
}

export async function loadWebAuthnCredential() {
  const r = await chrome.storage.local.get(WEBAUTHN_KEY);
  return r[WEBAUTHN_KEY] ?? null;
}

export async function removeWebAuthnCredential() {
  await chrome.storage.local.remove(WEBAUTHN_KEY);
}

export async function isWebAuthnEnabled() {
  const r = await chrome.storage.local.get(WEBAUTHN_KEY);
  return !!r[WEBAUTHN_KEY];
}