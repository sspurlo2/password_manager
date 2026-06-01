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
  completeSQUnlock,
  setupSecurityQuestions,
  disableSecurityQuestions,
  hasSecurityQuestions,
  lockVault,
  isUnlocked,
  getSessionKey,
} from "./masterAuth.js";

chrome.runtime.onInstalled.addListener(() => {
  console.log("Password extension installed.");
});

// ── Message Router ────────────────────────────────────────────────────────────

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

    // ── Security Questions 2FA ────────────────────────────────────────────────
    case "VAULT_SQ_STATUS":
      return { success: true, enabled: await hasSecurityQuestions() };

    case "VAULT_SQ_COMPLETE":
      return completeSQUnlock(payload);

    case "VAULT_SQ_SETUP":
      return setupSecurityQuestions(payload.questions);

    case "VAULT_SQ_DISABLE":
      return disableSecurityQuestions();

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
