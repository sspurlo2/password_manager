// content_scripts/autofill.js
// Runs on every page. Detects login forms and offers to fill credentials.

(async () => {
  // Find login form fields

  function findLoginFields() {
    const passwordFields = [...document.querySelectorAll("input[type='password']")];
    return passwordFields.map((pwField) => {
      // Look for the nearest username/email field above the password field
      const allInputs = [...document.querySelectorAll(
        "input[type='text'], input[type='email'], input[name*='user'], input[name*='email'], input[id*='user'], input[id*='email']"
      )];
      // Pick the input that appears just before the password field in the DOM
      const usernameField = allInputs.reverse().find((el) => {
        return el.compareDocumentPosition(pwField) & Node.DOCUMENT_POSITION_FOLLOWING;
      }) || null;
      return { pwField, usernameField };
    });
  }

  // Ask background for matching credentials

  const hostname = window.location.hostname;

  let response;
  try {
    response = await chrome.runtime.sendMessage({
      type: "VAULT_FIND_FOR_SITE",
      payload: { hostname },
    });
  } catch {
    return; // extension context invalidated or vault not available
  }

  if (!response?.success || !response.matches?.length) return;

  const matches = response.matches;

  // Inject autofill UI for each login form found

  const loginFields = findLoginFields();
  if (!loginFields.length) return;

  loginFields.forEach(({ pwField, usernameField }) => {
    injectAutofillButton(pwField, usernameField, matches);
  });

  function injectAutofillButton(pwField, usernameField, matches) {
    // Wrap the password field in a relative container so we can overlay a button
    const wrapper = document.createElement("div");
    wrapper.style.cssText = "position:relative; display:inline-block; width:100%;";
    pwField.parentNode.insertBefore(wrapper, pwField);
    wrapper.appendChild(pwField);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.title = "Autofill from vault";
    btn.style.cssText = `
      position: absolute;
      right: 6px;
      top: 50%;
      transform: translateY(-50%);
      background: #4f46e5;
      color: white;
      border: none;
      border-radius: 4px;
      padding: 2px 8px;
      font-size: 11px;
      cursor: pointer;
      z-index: 99999;
    `;
    btn.textContent = "🔑 Fill";
    wrapper.appendChild(btn);

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (matches.length === 1) {
        fillFields(matches[0], pwField, usernameField);
      } else {
        showPicker(btn, matches, pwField, usernameField);
      }
    });
  }

  function fillFields(credential, pwField, usernameField) {
    if (usernameField) {
      usernameField.value = credential.username;
      usernameField.dispatchEvent(new Event("input", { bubbles: true }));
    }
    pwField.value = credential.password;
    pwField.dispatchEvent(new Event("input", { bubbles: true }));
  }

  // Picker dropdown (when multiple accounts exist for a site)

  function showPicker(anchor, matches, pwField, usernameField) {
    // Remove any existing picker
    document.getElementById("vault-autofill-picker")?.remove();

    const picker = document.createElement("div");
    picker.id = "vault-autofill-picker";
    picker.style.cssText = `
      position: absolute;
      z-index: 999999;
      background: #1e1e2e;
      border: 1px solid #4f46e5;
      border-radius: 6px;
      padding: 4px 0;
      min-width: 200px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.4);
      font-family: sans-serif;
      font-size: 13px;
    `;

    matches.forEach((m) => {
      const item = document.createElement("div");
      item.style.cssText = `
        padding: 8px 12px;
        cursor: pointer;
        color: #cdd6f4;
      `;
      item.textContent = m.username;
      item.addEventListener("mouseenter", () => (item.style.background = "#313244"));
      item.addEventListener("mouseleave", () => (item.style.background = ""));
      item.addEventListener("click", () => {
        fillFields(m, pwField, usernameField);
        picker.remove();
      });
      picker.appendChild(item);
    });

    // Position below the anchor button
    const rect = anchor.getBoundingClientRect();
    picker.style.top = `${rect.bottom + window.scrollY + 4}px`;
    picker.style.left = `${rect.left + window.scrollX}px`;
    document.body.appendChild(picker);

    // Close picker on outside click
    setTimeout(() => {
      document.addEventListener("click", () => picker.remove(), { once: true });
    }, 0);
  }
})();