// src/masterAuth.js
// Manages the in-memory vault session: lock, unlock, auto-lock on idle.
// This module runs in the context of background.js (service worker).
// The CryptoKey is NEVER written to storage — it lives here in memory only.

import { setupMasterPassword, verifyMasterPassword, isMasterPasswordSet,
         saveWebAuthnCredential, loadWebAuthnCredential, removeWebAuthnCredential, isWebAuthnEnabled,
} from "./vault.js";
import { verifyAssertion } from "./webauthn.js";

const AUTO_LOCK_MS = 10_000; // auto-lock after 10 seconds of inactivity

let _sessionKey       = null;  // CryptoKey | null  — fully unlocked
let _pendingKey       = null;  // CryptoKey | null  — password ok, WebAuthn not yet verified
let _pendingChallenge = null;  // Uint8Array | null — challenge issued for the current pending unlock
let _lockTimer        = null;  // setTimeout handle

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

function _bufToB64(bytes) {
  return btoa(String.fromCharCode(...bytes));
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function hasMasterPassword() {
  return isMasterPasswordSet();
}

/**
 * First-time setup.
 */
export async function setupVault(masterPassword) {
  try {
    if (masterPassword.length < 8)
      return { success: false, error: "Master password must be at least 8 characters." };
    _sessionKey = await setupMasterPassword(masterPassword);
    _startLockTimer();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * Unlock step 1: verify master password.
 * If WebAuthn is enabled, returns { success: false, requiresWebAuthn: true, challenge, credentialId }
 * and holds the derived key in _pendingKey until completeWebAuthnUnlock() is called.
 */
export async function unlockVault(masterPassword) {
  try {
    const key = await verifyMasterPassword(masterPassword);
    if (!key) return { success: false, error: "Incorrect master password." };

    const credential = await loadWebAuthnCredential();
    if (credential) {
      const challenge   = crypto.getRandomValues(new Uint8Array(32));
      _pendingKey       = key;
      _pendingChallenge = challenge;
      return {
        success: false,
        requiresWebAuthn: true,
        challenge:    _bufToB64(challenge),
        credentialId: credential.credentialId,
      };
    }

    _sessionKey = key;
    _startLockTimer();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * Unlock step 2 (only when WebAuthn is enabled): verify the assertion from the browser.
 * All binary fields are base64 strings forwarded from vault.js.
 */
export async function completeWebAuthnUnlock({ authenticatorData, clientDataJSON, signature }) {
  if (!_pendingKey || !_pendingChallenge) return { success: false, error: "No pending unlock." };
  try {
    const credential = await loadWebAuthnCredential();
    if (!credential) return { success: false, error: "WebAuthn not configured." };

    const valid = await verifyAssertion({
      publicKey: credential.publicKey,
      challenge: _pendingChallenge,
      authenticatorData,
      clientDataJSON,
      signature,
    });

    if (!valid) return { success: false, error: "WebAuthn verification failed." };

    _sessionKey       = _pendingKey;
    _pendingKey       = null;
    _pendingChallenge = null;
    _startLockTimer();
    return { success: true };
  } catch (e) {
    _pendingKey       = null;
    _pendingChallenge = null;
    return { success: false, error: e.message };
  }
}

/**
 * Enable WebAuthn 2FA: save the credential returned from navigator.credentials.create().
 * Requires the vault to be unlocked.
 */
export async function registerWebAuthn({ credentialId, publicKey }) {
  if (!_sessionKey) return { success: false, error: "Vault is locked." };
  await saveWebAuthnCredential({ credentialId, publicKey });
  return { success: true };
}

/**
 * Disable WebAuthn 2FA.
 * Requires the vault to be unlocked.
 */
export async function disableWebAuthn() {
  if (!_sessionKey) return { success: false, error: "Vault is locked." };
  await removeWebAuthnCredential();
  return { success: true };
}

export async function hasWebAuthn() {
  return isWebAuthnEnabled();
}

/**
 * Lock the vault immediately (clears session, pending key, and pending challenge).
 */
export function lockVault() {
  _sessionKey       = null;
  _pendingKey       = null;
  _pendingChallenge = null;
  _clearLockTimer();
  return { success: true };
}

export function isUnlocked() {
  return _sessionKey !== null;
}

/**
 * Returns the active CryptoKey if unlocked, otherwise null.
 * Resets the auto-lock timer on every access.
 */
export function getSessionKey() {
  if (_sessionKey) _startLockTimer();
  return _sessionKey;
}
