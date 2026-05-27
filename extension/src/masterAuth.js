// src/masterAuth.js
// Manages the in-memory vault session: lock, unlock, auto-lock on idle.
// This module runs in the context of background.js (service worker).
// The CryptoKey is NEVER written to storage — it lives here in memory only.

import { setupMasterPassword, verifyMasterPassword, isMasterPasswordSet } from "./vault.js";

const AUTO_LOCK_MS = 10_000; // auto-lock after 5 minutes of inactivity

let _sessionKey = null;      // CryptoKey | null
let _lockTimer = null;       // setTimeout handle

// ── Internal helpers ──────────────────────────────────────────────────────────

function _startLockTimer() {
  _clearLockTimer();
  _lockTimer = setTimeout(() => {
    _sessionKey = null;
    console.log("[vault] Auto-locked due to inactivity.");
  }, AUTO_LOCK_MS);
}

function _clearLockTimer() {
  if (_lockTimer) {
    clearTimeout(_lockTimer);
    _lockTimer = null;
  }
}

// ── Public API (called by background.js message handlers) ─────────────────────

/**
 * Returns true if a master password has been configured.
 */
export async function hasMasterPassword() {
  return isMasterPasswordSet();
}

/**
 * First-time setup. Derives key from masterPassword, stores salt + verify token.
 * Returns { success: true } or { success: false, error }.
 */
export async function setupVault(masterPassword) {
  try {
    if (masterPassword.length < 8) {
      return { success: false, error: "Master password must be at least 8 characters." };
    }
    _sessionKey = await setupMasterPassword(masterPassword);
    _startLockTimer();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * Unlock the vault with the master password.
 * Returns { success: true } or { success: false, error }.
 */
export async function unlockVault(masterPassword) {
  try {
    const key = await verifyMasterPassword(masterPassword);
    if (!key) return { success: false, error: "Incorrect master password." };
    _sessionKey = key;
    _startLockTimer();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * Lock the vault immediately (clears the in-memory key).
 */
export function lockVault() {
  _sessionKey = null;
  _clearLockTimer();
  return { success: true };
}

/**
 * Returns true if the vault is currently unlocked.
 */
export function isUnlocked() {
  return _sessionKey !== null;
}

/**
 * Returns the active CryptoKey if unlocked, otherwise null.
 * Also resets the auto-lock timer on every access (activity = stay unlocked).
 */
export function getSessionKey() {
  if (_sessionKey) _startLockTimer();
  return _sessionKey;
}