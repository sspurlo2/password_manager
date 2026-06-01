// src/masterAuth.js
// Manages the in-memory vault session: lock, unlock, auto-lock on idle.
// This module runs in the context of background.js (service worker).
// The CryptoKey is NEVER written to storage — it lives here in memory only.

import { setupMasterPassword, verifyMasterPassword, isMasterPasswordSet,
         saveSecurityQuestions, loadSecurityQuestions, removeSecurityQuestions, isSecurityQuestionsEnabled,
} from "./vault.js";

const AUTO_LOCK_MS = 5 * 60 * 1_000; // auto-lock after 5 minutes of inactivity

let _sessionKey   = null;  // CryptoKey | null
let _lockTimer    = null;  // setTimeout handle
let _sqFailCount  = 0;     // wrong-answer counter — resets on success or vault lock
const SQ_MAX_ATTEMPTS = 5;

// ── Internal helpers ──────────────────────────────────────────────────────────

function _startLockTimer() {
  _clearLockTimer();
  _lockTimer = setTimeout(() => {
    _sessionKey = null;
    console.log("[vault] Auto-locked due to inactivity.");
  }, AUTO_LOCK_MS);
}

function _clearLockTimer() {
  if (_lockTimer) { clearTimeout(_lockTimer); _lockTimer = null; }
}

// Hash an answer with a fresh random salt. Returns { hash, salt } both as base64.
async function _hashAnswer(answer) {
  const salt     = crypto.getRandomValues(new Uint8Array(16));
  const data     = new TextEncoder().encode(answer.toLowerCase().trim());
  const combined = new Uint8Array(salt.length + data.length);
  combined.set(salt);
  combined.set(data, salt.length);
  const hash = await crypto.subtle.digest("SHA-256", combined);
  return {
    hash: btoa(String.fromCharCode(...new Uint8Array(hash))),
    salt: btoa(String.fromCharCode(...salt)),
  };
}

// Verify a plaintext answer against a stored hash + salt (both base64).
async function _verifyAnswer(answer, storedHash, storedSalt) {
  const salt     = Uint8Array.from(atob(storedSalt), (c) => c.charCodeAt(0));
  const data     = new TextEncoder().encode(answer.toLowerCase().trim());
  const combined = new Uint8Array(salt.length + data.length);
  combined.set(salt);
  combined.set(data, salt.length);
  const hash = await crypto.subtle.digest("SHA-256", combined);
  return btoa(String.fromCharCode(...new Uint8Array(hash))) === storedHash;
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function hasMasterPassword() {
  return isMasterPasswordSet();
}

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
 * If security questions are enabled returns { success: false, requiresSQ: true, question, questionIndex }.
 * No state is stored between this call and the completion call.
 */
export async function unlockVault(masterPassword) {
  try {
    const key = await verifyMasterPassword(masterPassword);
    if (!key) return { success: false, error: "Incorrect master password." };

    if (await isSecurityQuestionsEnabled()) {
      const questions = await loadSecurityQuestions();
      const idx       = crypto.getRandomValues(new Uint8Array(1))[0] % questions.length;
      return { success: false, requiresSQ: true, question: questions[idx].question, questionIndex: idx };
    }

    _sessionKey = key;
    _startLockTimer();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * Unlock step 2: re-verify password and check the security question answer in one stateless call.
 */
export async function completeSQUnlock({ masterPassword, questionIndex, answer }) {
  if (_sqFailCount >= SQ_MAX_ATTEMPTS) {
    return { success: false, error: `Too many incorrect attempts. Restart the extension to try again.` };
  }
  try {
    const key = await verifyMasterPassword(masterPassword);
    if (!key) return { success: false, error: "Incorrect master password." };

    const questions = await loadSecurityQuestions();
    if (!questions?.length) return { success: false, error: "Security questions not configured." };

    const q = questions[questionIndex];
    if (!q) return { success: false, error: "Invalid question." };

    const valid = await _verifyAnswer(answer, q.hash, q.salt);
    if (!valid) {
      _sqFailCount++;
      const remaining = SQ_MAX_ATTEMPTS - _sqFailCount;
      return { success: false, error: `Incorrect answer.${remaining > 0 ? ` ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.` : ""}` };
    }

    _sqFailCount = 0;
    _sessionKey  = key;
    _startLockTimer();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * Enable security questions: hash each answer and store.
 * Requires the vault to be unlocked.
 */
export async function setupSecurityQuestions(questionsAndAnswers) {
  if (!_sessionKey) return { success: false, error: "Vault is locked." };
  try {
    const hashed = await Promise.all(
      questionsAndAnswers.map(async ({ question, answer }) => {
        const { hash, salt } = await _hashAnswer(answer);
        return { question, hash, salt };
      })
    );
    await saveSecurityQuestions(hashed);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

export async function disableSecurityQuestions() {
  if (!_sessionKey) return { success: false, error: "Vault is locked." };
  await removeSecurityQuestions();
  return { success: true };
}

export async function hasSecurityQuestions() {
  return isSecurityQuestionsEnabled();
}

export function lockVault() {
  _sessionKey  = null;
  _sqFailCount = 0;
  _clearLockTimer();
  return { success: true };
}

export function isUnlocked() {
  return _sessionKey !== null;
}

export function getSessionKey() {
  if (_sessionKey) _startLockTimer();
  return _sessionKey;
}
