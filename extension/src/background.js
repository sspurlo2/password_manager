// src/background.js (MV3 service worker)

import {
  hasMasterPassword,
  setupVault,
  unlockVault,
  lockVault,
  isUnlocked,
  getSessionKey,
} from "./masterAuth.js";

import {
  loadVault,
  addVaultEntry,
  updateVaultEntry,
  deleteVaultEntry,
  findEntriesForSite,
} from "./vault.js";

chrome.runtime.onInstalled.addListener(() => {
  console.log("Password extension installed.");
});

// ── Message Router ────────────────────────────────────────────────────────────
// All vault operations go through here so the CryptoKey never leaves
// the service worker context.

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message).then(sendResponse).catch((e) => {
    sendResponse({ success: false, error: e.message });
  });
  return true; // keep message channel open for async response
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

    // ── CRUD ──────────────────────────────────────────────────────────────────

    case "VAULT_LOAD": {
      const key = getSessionKey();
      if (!key) return { success: false, error: "Vault is locked." };
      const entries = await loadVault(key);
      return { success: true, entries };
    }

    case "VAULT_ADD": {
      const key = getSessionKey();
      if (!key) return { success: false, error: "Vault is locked." };
      const id = await addVaultEntry(payload.credential, key);
      return { success: true, id };
    }

    case "VAULT_UPDATE": {
      const key = getSessionKey();
      if (!key) return { success: false, error: "Vault is locked." };
      await updateVaultEntry(payload.id, payload.updates, key);
      return { success: true };
    }

    case "VAULT_DELETE": {
      const key = getSessionKey();
      if (!key) return { success: false, error: "Vault is locked." };
      await deleteVaultEntry(payload.id);
      return { success: true };
    }

    // ── Autofill ──────────────────────────────────────────────────────────────

    case "VAULT_FIND_FOR_SITE": {
      const key = getSessionKey();
      if (!key) return { success: false, error: "Vault is locked." };
      const matches = await findEntriesForSite(payload.hostname, key);
      return { success: true, matches };
    }

    default:
      return { success: false, error: `Unknown message type: ${type}` };
  }
}