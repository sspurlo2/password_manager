import { generatePassword, refreshCustomWordBank } from "../src/generator.js";
import { assessStrength } from "../src/strength.js";
import { leakedPasswordCheck, check_generated_password } from "../src/leakedCheck.js";

const $ = (id) => document.getElementById(id);

const mode = $("mode");
const length = $("length");
const words = $("words");
const separator = $("separator");
const cap = $("cap");
const digit = $("digit");
const symbol = $("symbol");
const embed = $("embed");
const generateBtn = $("generateBtn");
const generated = $("generated");
const copyBtn = $("copyBtn");
const saveVaultBtn = $("saveVaultBtn");
const openVaultBtn = $("openVaultBtn");

const lengthRow = $("lengthRow");
const wordsRow = $("wordsRow");
const generatedInfo = $("generatedInfo");

const toTest = $("toTest");
const testBtn = $("testBtn");
const results = $("results");


const color_theme_checkbox = document.querySelector('.switch .input');
if (color_theme_checkbox) {   // load saved theme preference, default is dark
  const isLight = localStorage.getItem('theme') === 'light';
  if (isLight) {
    document.documentElement.classList.add('light-theme');
  }
  color_theme_checkbox.checked = !isLight; // switch is inverted
  
  color_theme_checkbox.addEventListener('change', () => {
    document.documentElement.classList.toggle('light-theme');
    localStorage.setItem('theme', document.documentElement.classList.contains('light-theme') ? 'light' : 'dark');
  });
}


function updateModeUI() {
  const isPassphrase = mode.value === "passphrase";

  // show length if random
  if (lengthRow) lengthRow.style.display = isPassphrase ? "none" : "";
  document.documentElement.classList.toggle('random-mode', !isPassphrase); // specific to random mode
  
  // show seperator, capitalization, & digits if passphrase
  if (seperatorRow) seperatorRow.style.display = isPassphrase ? "" : "none";
  if (capRow) capRow.style.display = isPassphrase ? "" : "none"; 
  if (digitRow) digitRow.style.display = isPassphrase ? "" : "none";
  if (embedRow) embedRow.style.display = isPassphrase ? "" : "none"; 
  if (wordsRow) wordsRow.style.display = isPassphrase ? "" : "none";

  // make random reliably score high by default:
  if (!isPassphrase) {
    if (symbol && symbol.checked === false) symbol.checked = true;
    const n = Number(length?.value);
    if (Number.isFinite(n) && n > 0 && n < 20) length.value = "20";
  }
}


// ensure the generator sees the latest custom word bank as soon as popup opens
refreshCustomWordBank().catch(() => {});

// helper to read mixed_bank preference from storage
function storageGet(key) {
  return new Promise((resolve) => {
    if (typeof chrome !== "undefined" && chrome?.storage?.sync) {
      chrome.storage.sync.get([key], (res) => resolve(res?.[key] ?? null));
    } else {
      resolve(null);
    }
  });
}

// apply initial UI state + update on change
updateModeUI();
mode.addEventListener("change", updateModeUI);

generateBtn.addEventListener("click", async () => {
  const cfg = {
    mode: mode.value,
    targetLength: Number(length.value),
    numWords: Number(words.value),
    separator: separator.value,
    addCapitalization: cap.checked,
    addDigits: digit.checked,
    addSymbols: symbol.checked,
    numReplacements: embed.checked ? 2 : false,
    mixed_bank: await storageGet("mixed_bank") ?? false,
  };

  let generatedValue = "";
  let generationError = null;
  try {
    generatedValue = generatePassword(cfg);
  } catch (e) {
    generationError = e && e.message ? e.message : "Unknown error";
  }

  generated.value = generatedValue;
  if (saveVaultBtn && generatedValue) saveVaultBtn.style.display = "";

  // show strength and leak check for the generated password, or error message
  if (generatedInfo) {
    if (generationError) {
      generatedInfo.innerHTML = `<div class="pw-leak leaked" style="color: rgb(162, 0, 0);"><strong>${generationError}<strong></div>`;
    } else if (generated.value) {
      try {
        const { scoreHTML, leakedHTML } = await check_generated_password(generated.value);
        generatedInfo.innerHTML = scoreHTML + leakedHTML;
      } catch (e) {
        console.error("Generated password check failed:", e);
        generatedInfo.innerHTML = "";
      }
    }
  }
});


copyBtn.addEventListener("click", async () => {
  if (!generated.value) return;
  await navigator.clipboard.writeText(generated.value);
  copyBtn.textContent = "Copied!";
  setTimeout(() => (copyBtn.textContent = "Copy"), 900);
});


testBtn.addEventListener("click", async () => {
  const pw = toTest.value ?? "";
  if (!pw) {
    results.textContent = "Enter a password to test.";
    return;
  }

  try {
    const model = await assessStrength(pw);
    model.leaked = await leakedPasswordCheck(pw);
    renderResults(model);
  } catch (e) {
    console.error("Test failed:", e);
    results.innerHTML = `<div class="pw-leak leaked">Error: ${e.message}</div>`;
  }
});


async function renderResults(model) {
  const { scoreLabel, score, reasons, suggestions, leaked } = model;

  let leakedLine;
  if (leaked === null) {
    leakedLine = `<div class="pw-leak ok"><b>Leak Check:</b> Password has not been leaked.</div>`;
  } else {
    leakedLine = `<div class="pw-leak leaked"><b>Leak Check:</b> Password appears on leaked lists!</div>`;
  }

  const whyItems = Array.isArray(reasons) ? [...reasons] : [];
  if (leaked !== null) {
    whyItems.push(`<div>Password has been leaked <span class="leak-count">${leaked}</span> times.</div>`);
  }
  const labelText = scoreLabel?.text || scoreLabel;
  const labelClass = scoreLabel?.className || "";

  results.innerHTML = `
    <div><b>Strength:</b> ${score}/100, <span class="pw-label ${labelClass}">${labelText}</span></div>
    ${leakedLine}
    ${whyItems.length ? `<div class="result-section"><b>Why:</b><ul>${whyItems.map(r => `<li>${r}</li>`).join("")}</ul></div>` : ""}
    ${suggestions?.length ? `<div class="result-section"><b>Improve:</b><ul>${suggestions.map(s => `<li>${s}</li>`).join("")}</ul></div>` : ""}
  `;
}


// ── Vault buttons ─────────────────────────────────────────────────────────────

saveVaultBtn?.addEventListener("click", async () => {
  const password = generated.value;
  if (!password) return;

  const statusRes = await chrome.runtime.sendMessage({ type: "VAULT_IS_UNLOCKED" });
  if (!statusRes.unlocked) {
    chrome.tabs.create({ url: chrome.runtime.getURL("vault/vault.html") });
    return;
  }

  const site     = prompt("Site (e.g. github.com):");
  const username = prompt("Username or email:");
  if (!site || !username) return;

  const res = await chrome.runtime.sendMessage({
    type: "VAULT_ADD",
    payload: { credential: { site, username, password } },
  });

  if (res.success) {
    saveVaultBtn.textContent = "✅ Saved!";
    setTimeout(() => (saveVaultBtn.textContent = "💾 Save to Vault"), 1500);
  } else {
    alert("Could not save: " + res.error);
  }
});

openVaultBtn?.addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("vault/vault.html") });
});