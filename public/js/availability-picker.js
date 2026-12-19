// public/js/availability-picker.js
const DEFAULT_SLOTS = [
  "08:00", "09:00", "10:00", "11:00",
  "12:00", "14:00", "15:00", "16:00",
  "17:00", "18:00", "19:00", "20:00"
];

const WEEKDAYS_FR = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];

function pad2(n) {
  return String(n).padStart(2, "0");
}

function toIsoDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function fromIsoDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function addDays(iso, days) {
  const dt = fromIsoDate(iso);
  dt.setDate(dt.getDate() + days);
  return toIsoDate(dt);
}

function formatFrenchDate(iso) {
  const dt = fromIsoDate(iso);
  return new Intl.DateTimeFormat("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long"
  }).format(dt);
}

function formatFrenchMonth(year, monthIndex) {
  return new Intl.DateTimeFormat("fr-FR", {
    month: "long",
    year: "numeric"
  }).format(new Date(year, monthIndex, 1));
}

export class AvailabilityPicker {
  constructor(container, options = {}) {
    if (!container) {
      throw new Error("AvailabilityPicker: conteneur DOM introuvable.");
    }

    this.container = container;
    this.slots = options.slots || DEFAULT_SLOTS;
    this.onChange = typeof options.onChange === "function" ? options.onChange : null;

    const todayIso = toIsoDate(new Date());
    const initial = options.initialValue || {};

    this.state = {
      mode: initial.mode === "range" ? "range" : "single", // "single" | "range"
      startDate: initial.startDate || todayIso,
      endDate: initial.endDate || initial.startDate || todayIso,
      returnDate: initial.returnDate || addDays(initial.endDate || initial.startDate || todayIso, 1),
      returnTime: initial.returnTime || "09:00",
      viewYear: fromIsoDate(initial.startDate || todayIso).getFullYear(),
      viewMonth: fromIsoDate(initial.startDate || todayIso).getMonth(),
      todayIso
    };

    this.render();
    this.emitChange();
  }

  getValue() {
    const { mode, startDate, endDate, returnDate, returnTime } = this.state;
    const absenceLabel =
      mode === "range" && endDate !== startDate
        ? `du ${formatFrenchDate(startDate)} au ${formatFrenchDate(endDate)}`
        : `le ${formatFrenchDate(startDate)}`;

    const message = `Absent ${absenceLabel} — joignable à nouveau le ${formatFrenchDate(returnDate)} à ${returnTime}.`;

    return {
      mode,
      startDate,
      endDate,
      returnDate,
      returnTime,
      message
    };
  }

  emitChange() {
    const payload = this.getValue();
    this.container.dispatchEvent(
      new CustomEvent("sav:availability-change", {
        bubbles: true,
        detail: payload
      })
    );
    if (this.onChange) {
      this.onChange(payload);
    }
  }

  setMode(mode) {
    this.state.mode = mode === "range" ? "range" : "single";
    if (this.state.mode === "single") {
      this.state.endDate = this.state.startDate;
      this.state.returnDate = addDays(this.state.startDate, 1);
    }
    this.render();
    this.emitChange();
  }

  selectDate(iso) {
    const { mode, startDate, endDate } = this.state;

    if (mode === "single") {
      this.state.startDate = iso;
      this.state.endDate = iso;
      this.state.returnDate = addDays(iso, 1);
    } else {
      if (!startDate || (startDate !== endDate && endDate !== startDate)) {
        this.state.startDate = iso;
        this.state.endDate = iso;
      } else if (iso < startDate) {
        this.state.endDate = startDate;
        this.state.startDate = iso;
      } else {
        this.state.endDate = iso;
      }
      this.state.returnDate = addDays(this.state.endDate, 1);
    }

    this.render();
    this.emitChange();
  }

  applyQuickPreset(daysCount) {
    const start = this.state.todayIso;
    const end = addDays(start, Math.max(0, daysCount - 1));
    this.state.mode = daysCount > 1 ? "range" : "single";
    this.state.startDate = start;
    this.state.endDate = end;
    this.state.returnDate = addDays(end, 1);
    const d = fromIsoDate(start);
    this.state.viewYear = d.getFullYear();
    this.state.viewMonth = d.getMonth();
    this.render();
    this.emitChange();
  }

  setReturnTime(timeStr) {
    if (!/^\d{2}:\d{2}$/.test(timeStr)) return;
    this.state.returnTime = timeStr;
    this.updateSummaryDom();
    this.emitChange();
  }

  setReturnDate(iso) {
    if (!iso) return;
    this.state.returnDate = iso;
    this.updateSummaryDom();
    this.emitChange();
  }

  updateSummaryDom() {
    const summaryEl = this.container.querySelector("[data-role='summary-text']");
    if (summaryEl) {
      const v = this.getValue();
      summaryEl.textContent = v.message;
    }
  }

  buildCalendarDays() {
    const { viewYear, viewMonth } = this.state;
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const startWeekday = (firstOfMonth.getDay() + 6) % 7; // Lundi = 0
    const gridStart = new Date(viewYear, viewMonth, 1 - startWeekday);

    const cells = [];
    for (let i = 0; i < 42; i += 1) {
      const dt = new Date(gridStart);
      dt.setDate(gridStart.getDate() + i);
      const iso = toIsoDate(dt);
      cells.push({
        iso,
        day: dt.getDate(),
        inMonth: dt.getMonth() === viewMonth,
        isToday: iso === this.state.todayIso,
        isPast: iso < this.state.todayIso
      });
    }
    return cells;
  }

  render() {
    const { mode, startDate, endDate, returnDate, returnTime, viewYear, viewMonth } = this.state;
    const cells = this.buildCalendarDays();
    const minRange = startDate <= endDate ? startDate : endDate;
    const maxRange = startDate <= endDate ? endDate : startDate;
    const value = this.getValue();

    this.container.innerHTML = `
      <div class="sav-avail-shell">
        <section class="sav-avail-card" aria-label="Calendrier d'indisponibilité">
          <div class="sav-avail-header">
            <div>
              <h3 class="sav-avail-title">1. Choisir une date ou une fenêtre d'indisponibilité</h3>
              <p class="sav-avail-subtitle">Cliquez sur un jour pour une absence ponctuelle, ou basculez en plage.</p>
            </div>
            <div class="sav-mode-switch" role="group" aria-label="Mode de sélection">
              <button type="button" class="sav-mode-btn" data-mode="single" aria-pressed="${mode === "single"}">
                Date unique
              </button>
              <button type="button" class="sav-mode-btn" data-mode="range" aria-pressed="${mode === "range"}">
                Plage de jours
              </button>
            </div>
          </div>

          <div class="sav-quick-bar">
            <button type="button" class="sav-chip-btn" data-preset="1">Aujourd'hui</button>
            <button type="button" class="sav-chip-btn" data-preset="3">3 jours</button>
            <button type="button" class="sav-chip-btn" data-preset="7">7 jours</button>
          </div>

          <div class="sav-cal-nav">
            <button type="button" class="sav-nav-btn" data-nav="-1" aria-label="Mois précédent">‹</button>
            <span class="sav-cal-month">${formatFrenchMonth(viewYear, viewMonth)}</span>
            <button type="button" class="sav-nav-btn" data-nav="1" aria-label="Mois suivant">›</button>
          </div>

          <div class="sav-cal-grid">
            ${WEEKDAYS_FR.map((d) => `<div class="sav-cal-dow">${d}</div>`).join("")}
            ${cells
              .map((cell) => {
                const isStart = cell.iso === minRange;
                const isEnd = cell.iso === maxRange;
                const inRange = cell.iso >= minRange && cell.iso <= maxRange;
                const classes = [
                  "sav-day-btn",
                  !cell.inMonth ? "is-outside" : "",
                  cell.isToday ? "is-today" : "",
                  inRange ? "is-in-range" : "",
                  isStart ? "is-start" : "",
                  isEnd ? "is-end" : ""
                ]
                  .filter(Boolean)
                  .join(" ");

                return `
                  <button
                    type="button"
                    class="${classes}"
                    data-date="${cell.iso}"
                    ${cell.isPast ? "disabled" : ""}
                  >
                    ${cell.day}
                  </button>
                `;
              })
              .join("")}
          </div>
        </section>

        <section class="sav-avail-card" aria-label="Créneaux horaires de reprise">
          <div class="sav-avail-header">
            <div>
              <h3 class="sav-avail-title">2. Créneau horaire et jour de reprise</h3>
              <p class="sav-avail-subtitle">Indiquez à quelle heure et quel jour vous serez à nouveau joignable.</p>
            </div>
          </div>

          <div class="sav-slots-grid">
            ${this.slots
              .map(
                (slot) => `
                  <button
                    type="button"
                    class="sav-slot-btn ${slot === returnTime ? "is-selected" : ""}"
                    data-slot="${slot}"
                  >
                    ${slot}
                  </button>
                `
              )
              .join("")}
          </div>

          <div class="sav-custom-time-row">
            <label>
              Jour de retour :
              <input type="date" class="sav-time-input" data-role="return-date" value="${returnDate}" min="${maxRange}" />
            </label>
            <label>
              Heure exacte :
              <input type="time" class="sav-time-input" data-role="return-time" value="${returnTime}" />
            </label>
          </div>
        </section>

        <div class="sav-summary-banner" role="status" aria-live="polite">
          <span data-role="summary-text">${value.message}</span>
          <button type="button" class="sav-apply-btn" data-role="apply-btn">
            Appliquer au statut
          </button>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  bindEvents() {
    this.container.querySelectorAll("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => this.setMode(btn.dataset.mode));
    });

    this.container.querySelectorAll("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => this.applyQuickPreset(Number(btn.dataset.preset)));
    });

    this.container.querySelectorAll("[data-nav]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const delta = Number(btn.dataset.nav);
        const dt = new Date(this.state.viewYear, this.state.viewMonth + delta, 1);
        this.state.viewYear = dt.getFullYear();
        this.state.viewMonth = dt.getMonth();
        this.render();
      });
    });

    this.container.querySelectorAll("[data-date]").forEach((btn) => {
      btn.addEventListener("click", () => this.selectDate(btn.dataset.date));
    });

    this.container.querySelectorAll("[data-slot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.setReturnTime(btn.dataset.slot);
        this.render();
      });
    });

    const returnDateInput = this.container.querySelector("[data-role='return-date']");
    if (returnDateInput) {
      returnDateInput.addEventListener("change", (e) => this.setReturnDate(e.target.value));
    }

    const returnTimeInput = this.container.querySelector("[data-role='return-time']");
    if (returnTimeInput) {
      returnTimeInput.addEventListener("change", (e) => {
        this.setReturnTime(e.target.value);
        this.render();
      });
    }

    const applyBtn = this.container.querySelector("[data-role='apply-btn']");
    if (applyBtn) {
      applyBtn.addEventListener("click", () => {
        const payload = this.getValue();
        this.container.dispatchEvent(
          new CustomEvent("sav:availability-apply", {
            bubbles: true,
            detail: payload
          })
        );
      });
    }
  }
}
