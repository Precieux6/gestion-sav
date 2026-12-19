// public/js/availability-integration.js
import { AvailabilityPicker } from "./availability-picker.js";

function findAvailabilityMount() {
  return (
    document.querySelector("[data-availability-picker]") ||
    document.querySelector("#disponibilite-picker") ||
    document.querySelector(".disponibilite-card, .availability-section, main")
  );
}

function findAbsenceInput() {
  return (
    document.querySelector("[data-availability-message]") ||
    document.querySelector("#absenceMessage, #statusMessage") ||
    document.querySelector("input[placeholder*='absent' i]")
  );
}

function syncMessageToForm(payload) {
  const input = findAbsenceInput();
  if (!input) return;
  input.value = payload.message;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

export function initAvailabilityWorkspace() {
  const host = findAvailabilityMount();
  if (!host || host.dataset.savAvailMounted === "1") return null;

  const mountNode = document.createElement("div");
  mountNode.id = "savAvailabilityPickerRoot";
  host.appendChild(mountNode);
  host.dataset.savAvailMounted = "1";

  const picker = new AvailabilityPicker(mountNode, {
    onChange: (payload) => {
      syncMessageToForm(payload);
    }
  });

  mountNode.addEventListener("sav:availability-apply", (event) => {
    const payload = event.detail;
    syncMessageToForm(payload);

    const submitBtn = Array.from(document.querySelectorAll("button")).find((btn) =>
      /déclarer absent|enregistrer|sauvegarder/i.test(btn.textContent || "")
    );
    if (submitBtn) {
      submitBtn.click();
    }
  });

  return picker;
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => initAvailabilityWorkspace());
} else {
  initAvailabilityWorkspace();
}
