(() => {
  let activeDialog;
  let keyboardOpening = false;
  document.addEventListener("pointerdown", () => { keyboardOpening = false; }, true);
  document.addEventListener("keydown", () => { keyboardOpening = true; }, true);

  // A clipboard denial should leave the exact same value available to copy by hand.
  async function copyText(trigger, value, label) {
    try {
      await navigator.clipboard.writeText(value);
      return trigger.isConnected;
    } catch {
      if (trigger.isConnected) await open({
        title: "请手动复制", inputLabel: label, copyValue: value, confirmText: "关闭"
      });
      return false;
    }
  }

  function open({ title, detail, message, confirmText, cancelText = "取消", danger = false, inputLabel, copyValue, alternateText, choiceList }) {
    if (activeDialog) return Promise.resolve(null);

    const dialog = document.createElement("dialog");
    dialog.className = "workspace-dialog";
    if (danger) dialog.setAttribute("role", "alertdialog");
    dialog.setAttribute("aria-labelledby", "workspace-dialog-title");
    dialog.setAttribute("aria-describedby", detail ? "workspace-dialog-detail workspace-dialog-message" : "workspace-dialog-message");
    dialog.innerHTML = `
      <form class="workspace-dialog-form">
        <header class="workspace-dialog-header">
          <span class="workspace-dialog-mark" aria-hidden="true">!</span>
          <h2 id="workspace-dialog-title"></h2>
        </header>
        <div class="workspace-dialog-body">
          <p id="workspace-dialog-detail" hidden></p>
          <p id="workspace-dialog-message"></p>
          <label class="workspace-dialog-field" hidden>
            <span></span>
            <textarea rows="3"></textarea>
          </label>
        </div>
        <footer class="workspace-dialog-actions">
          <button type="button" data-workspace-cancel></button>
          <button type="submit" data-workspace-confirm></button>
        </footer>
      </form>`;
    dialog.querySelector("h2").textContent = title;
    const detailText = dialog.querySelector("#workspace-dialog-detail");
    detailText.textContent = detail || "";
    detailText.hidden = !detail;
    const messageText = dialog.querySelector("#workspace-dialog-message");
    messageText.textContent = message || "";
    messageText.hidden = !message;
    const field = dialog.querySelector(".workspace-dialog-field");
    field.hidden = !inputLabel;
    field.querySelector("span").textContent = inputLabel || "";
    const input = field.querySelector("textarea");
    const cancelButton = dialog.querySelector("[data-workspace-cancel]");
    cancelButton.textContent = cancelText;
    if (copyValue != null) {
      input.readOnly = true;
      input.value = copyValue;
      input.rows = 1;
      cancelButton.hidden = true;
    }
    dialog.querySelector("[data-workspace-confirm]").textContent = confirmText;
    (inputLabel ? input : cancelButton).autofocus = true;
    // Keep Enter on the safe action. Leave keyboard-initiated focus visible.
    if (!inputLabel && !keyboardOpening) {
      cancelButton.dataset.initialFocus = "";
      const restore = () => { delete cancelButton.dataset.initialFocus; };
      cancelButton.addEventListener("blur", restore, { once: true });
      dialog.addEventListener("keydown", restore, { once: true });
    }

    if (alternateText) {
      const alternate = document.createElement("button");
      alternate.type = "button";
      alternate.textContent = alternateText;
      alternate.dataset.workspaceAlternate = "";
      if (choiceList) {
        dialog.querySelector(".workspace-dialog-body").append(choiceList);
        alternate.disabled = true;
        choiceList.addEventListener("change", () => {
          alternate.disabled = !choiceList.querySelector("input:checked");
        });
      }
      alternate.addEventListener("click", () => dialog.close("alternate"));
      const footer = dialog.querySelector("footer");
      const independent = footer.querySelector("[data-workspace-confirm]");
      // No implicit submit for a decision that would double the recorded outflow.
      independent.type = "button";
      independent.addEventListener("click", () => dialog.close("confirmed"));
      independent.style.background = "var(--dialog-field)";
      independent.style.color = "inherit";
      footer.prepend(alternate);
      footer.append(cancelButton);
      footer.style.flexDirection = "column";
    }
    cancelButton.addEventListener("click", () => dialog.close());
    dialog.querySelector("form").addEventListener("submit", (event) => {
      event.preventDefault();
      if (!choiceList) dialog.close("confirmed");
    });
    return new Promise((resolve) => {
      dialog.addEventListener("close", () => {
        activeDialog = undefined;
        dialog.remove();
        resolve(dialog.returnValue === "alternate" ? "alternate" : dialog.returnValue === "confirmed" ? (inputLabel ? input.value : true) : null);
      }, { once: true });
      document.body.append(dialog);
      dialog.showModal();
      activeDialog = dialog;
      if (copyValue != null) input.select();
    });
  }

  window.WorkspaceDialog = {
    copyText,
    confirm: async (options) => (await open(options)) === true,
    prompt: open,
    choose: open,
  };
})();
