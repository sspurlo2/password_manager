// src/background.js (MV3 service worker)
// Handles auth and crypto only. SQL operations happen in vault/vault.js (page context).

import {
  setupMasterPassword,
  verifyMasterPassword,
  isMasterPasswordSet,
  encrypt,
  decrypt,
} from "./vault.js";

import {
  hasMasterPassword,
  setupVault,
  unlockVault,
  completeWebAuthnUnlock,
  registerWebAuthn,
  disableWebAuthn,
  hasWebAuthn,
  lockVault,
  isUnlocked,
  getSessionKey,
} from "./masterAuth.js";

chrome.runtime.onInstalled.addListener(() => {
  console.log("Password extension installed.");
});

// ── Message Router ────────────────────────────────────────────────────────────
// The CryptoKey never leaves this service worker.
// SQL CRUD operations are handled directly in vault/vault.js using vaultStorage.js.

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message).then(sendResponse).catch((e) => {
    sendResponse({ success: false, error: e.message });
  });
  return true;
});

async function handleMessage(message) {
  const { type, payload } = message;

  switch (type) {

    // ── Auth ──────────────────────────────────────────────────────────────────
    case "VAULT_HAS_PASSWORD":
      return { success: true, hasPassword: await hasMasterPassword() };

    case "VAULT_SETUP":
      return setupVault(payload.masterPassword);

    case "VAULT_UNLOCK":
      return unlockVault(payload.masterPassword);

    case "VAULT_LOCK":
      return lockVault();

    case "VAULT_IS_UNLOCKED":
      return { success: true, unlocked: isUnlocked() };

    // ── WebAuthn 2FA ──────────────────────────────────────────────────────────
    case "VAULT_WEBAUTHN_STATUS":
      return { success: true, enabled: await hasWebAuthn() };

    case "VAULT_WEBAUTHN_COMPLETE":
      return completeWebAuthnUnlock(payload);

    case "VAULT_WEBAUTHN_REGISTER":
      return registerWebAuthn(payload);

    case "VAULT_WEBAUTHN_DISABLE":
      return disableWebAuthn();

    // ── Crypto helpers (called by vault page for encrypt/decrypt) ─────────────
    case "VAULT_ENCRYPT": {
      const key = getSessionKey();
      if (!key) return { success: false, error: "Vault is locked." };
      const encrypted = await encrypt(payload.plaintext, key);
      return { success: true, encrypted };
    }

    case "VAULT_DECRYPT": {
      const key = getSessionKey();
      if (!key) return { success: false, error: "Vault is locked." };
      try {
        const plaintext = await decrypt(payload.encrypted, key);
        return { success: true, plaintext };
      } catch {
        return { success: false, error: "Decryption failed." };
      }
    }

    case "VAULT_DECRYPT_BATCH": {
      const key = getSessionKey();
      if (!key) return { success: false, error: "Vault is locked." };
      try {
        const plaintexts = await Promise.all(
          payload.items.map((enc) => decrypt(enc, key))
        );
        return { success: true, plaintexts };
      } catch {
        return { success: false, error: "Decryption failed." };
      }
    }

    default:
      return { success: false, error: `Unknown message type: ${type}` };
  }
}
