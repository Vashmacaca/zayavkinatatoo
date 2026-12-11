/* TatuBot Mini App — админ-панель.
 *
 * Самодостаточный IIFE без импортов и сборки.
 * Точка входа: window.TatuAdmin.open().
 * Все запросы идут по контракту docs/API-CONTRACT.md с заголовком
 * X-Telegram-Init-Data (как в app.js).
 */

(() => {
  "use strict";

  const tg = window.Telegram?.WebApp;

  /* ---------------- константы ---------------- */

  const DEFAULT_CURRENCY = "₽";

  const STATUS_ORDER = ["new", "confirmed", "done", "declined", "cancelled"];

  const STATUS_TITLES = {
    new: "Новые",
    confirmed: "Подтверждены",
    done: "Завершены",
    declined: "Отклонены",
    cancelled: "Отменены",
    all: "Все",
  };

  const STATUS_SINGLE = {
    new: "новая",
    confirmed: "подтверждена",
    done: "завершена",
    declined: "отклонена",
    cancelled: "отменена",
  };

  const STATUS_ACTIONS = {
    new: [
      ["confirmed", "Подтвердить"],
      ["declined", "Отклонить"],
    ],
    confirmed: [
      ["done", "Завершить"],
      ["cancelled", "Отменить"],
    ],
  };

  const TABS = [
    { id: "overview", icon: "overview", title: "Статистика" },
    { id: "bookings", icon: "bookings", title: "Записи" },
    { id: "sketches", icon: "sketches", title: "Эскизы" },
    { id: "artists", icon: "artists", title: "Мастера" },
    { id: "styles", icon: "styles", title: "Стили" },
    { id: "schedule", icon: "schedule", title: "График" },
  ];

  /* Инлайн-иконки (без библиотек): stroke = currentColor, 24×24. */
  const ICONS = {
    back: '<path d="M15 5.2 8 12l7 6.8"/>',
    refresh:
      '<path d="M20.4 12a8.4 8.4 0 1 1-2.6-6.1"/><path d="M20.8 4.2v4.6h-4.6"/>',
    overview:
      '<path d="M3.4 20.2h17.2"/><path d="M6.4 20.2v-7.4"/><path d="M12 20.2V4.4"/><path d="M17.6 20.2v-4.6"/>',
    bookings:
      '<rect x="3.4" y="5.4" width="17.2" height="15.2" rx="3.4"/><path d="M8 3.2v4"/><path d="M16 3.2v4"/><path d="M3.4 11h17.2"/>',
    sketches:
      '<rect x="3.4" y="4.4" width="17.2" height="15.2" rx="3.4"/><circle cx="9" cy="10" r="1.5"/><path d="m4.8 17.8 4.8-4.8 3.6 3.6 2.6-2.6 3.4 3.4"/>',
    artists:
      '<circle cx="12" cy="8.2" r="3.6"/><path d="M4.8 20.4a7.4 7.4 0 0 1 14.4 0"/>',
    styles:
      '<path d="M20.4 13.4 13.3 20.5a2 2 0 0 1-2.8 0L3.4 13.4V3.4h10l7 7a2 2 0 0 1 0 3z"/><circle cx="8" cy="8" r="1.3"/>',
    schedule:
      '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.4V12l3.1 1.9"/>',
    plus: '<path d="M12 5.4v13.2"/><path d="M5.4 12h13.2"/>',
    close: '<path d="m6.6 6.6 10.8 10.8"/><path d="M17.4 6.6 6.6 17.4"/>',
    works:
      '<path d="m12 3.8 8.4 4.4L12 12.6 3.6 8.2 12 3.8z"/><path d="m3.6 12.8 8.4 4.4 8.4-4.4"/>',
    daysOff:
      '<rect x="3.4" y="5.4" width="17.2" height="15.2" rx="3.4"/><path d="M8 3.2v4"/><path d="M16 3.2v4"/><path d="M3.4 11h17.2"/><path d="m9.6 15.2 4.8 4.8"/><path d="m14.4 15.2-4.8 4.8"/>',
    edit:
      '<path d="M4.4 19.6h3.6L18.4 9.2 15 5.8 4.4 16.4v3.2z"/><path d="m13.4 7.4 3.4 3.4"/>',
    image:
      '<rect x="3.4" y="4.4" width="17.2" height="15.2" rx="3.4"/><circle cx="9" cy="10" r="1.5"/><path d="m4.8 17.8 4.8-4.8 3.6 3.6 2.6-2.6 3.4 3.4"/>',
    clock:
      '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.4V12l3.1 1.9"/>',
    eye: '<path d="M2.8 12S6.2 5.9 12 5.9 21.2 12 21.2 12 17.8 18.1 12 18.1 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.6"/>',
    eyeOff:
      '<path d="M4.2 4.2l15.6 15.6"/><path d="M9.6 5.9A9.7 9.7 0 0 1 12 5.9c5.8 0 9.2 6.1 9.2 6.1a15 15 0 0 1-2.8 3.6"/><path d="M6.6 7.6A15 15 0 0 0 2.8 12s3.4 6.1 9.2 6.1a9.4 9.4 0 0 0 3.2-.5"/>',
    trash:
      '<path d="M4.6 7.2h14.8"/><path d="M9.7 7.2V4.8h4.6v2.4"/><path d="m6.8 7.2.9 12h8.6l.9-12"/><path d="M10.4 10.8v5.2"/><path d="M13.6 10.8v5.2"/>',
    check: '<path d="m5 12.6 4.4 4.4L19 7.4"/>',
  };

  const MAX_PRICE = 1000000;

  const MAX_QUANTITY = 999;

  /* ---------------- состояние ---------------- */

  const state = {
    tab: "overview",
    currency: DEFAULT_CURRENCY,
    styles: [],
    bookingStatus: "all",
    sketchStyleId: "",
    sketchFormOpen: false,
    artistFormOpen: false,
    styleFormOpen: false,
    portfolioArtist: null,
    artistDaysArtist: null,
    scheduleDate: null,
  };

  /* ---------------- DOM ---------------- */

  let layer = null;
  let headEl = null;
  let titleEl = null;
  let tabsEl = null;
  let mainEl = null;
  let toastEl = null;
  let toastTimer = null;
  let modalState = null;
  let formModal = null;
  let refreshEl = null;
  let titleMainEl = null;
  let serialEl = null;

  /* ---------------- утилиты ---------------- */

  function flattenNodes(values) {
    const result = [];
    const walk = (value) => {
      if (value === null || value === undefined || value === false) return;
      if (Array.isArray(value)) {
        value.forEach(walk);
        return;
      }
      result.push(value instanceof Node ? value : document.createTextNode(String(value)));
    };
    values.forEach(walk);
    return result;
  }

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "html") node.innerHTML = value;
      else if (key === "text") node.textContent = value;
      else if (key.startsWith("on") && typeof value === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (typeof value === "boolean") {
        if (value) node.setAttribute(key, "");
      } else {
        node.setAttribute(key, value);
      }
    }
    for (const child of flattenNodes(children)) node.append(child);
    return node;
  }

  /* ---------------- иконки ---------------- */

  function svgIcon(name, variant) {
    const inner = ICONS[name] || ICONS.styles;
    const classes = ["adm-ico"];
    if (variant) classes.push(`adm-ico--${variant}`);
    return el(
      "span",
      { class: classes.join(" "), "aria-hidden": "true" },
      el("span", {
        class: "adm-ico__svg",
        html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false">${inner}</svg>`,
      })
    );
  }

  function iconButton(name, label, onClick, extraClass) {
    return el(
      "button",
      {
        class: `adm__icon${extraClass ? ` ${extraClass}` : ""}`,
        type: "button",
        "aria-label": label,
        onClick,
      },
      svgIcon(name, "head")
    );
  }

  function haptic(type) {
    try {
      tg?.HapticFeedback?.impactOccurred?.(type || "light");
    } catch (error) {
      /* ignore */
    }
  }

  function toast(text, kind) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.className = `adm__toast is-visible${kind ? ` is-${kind}` : ""}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl?.classList.remove("is-visible");
    }, 2800);
  }

  class ApiError extends Error {
    constructor(message, status) {
      super(message);
      this.name = "ApiError";
      this.status = status;
    }
  }

  function errMsg(error) {
    const text = error && error.message ? String(error.message) : "Что-то пошло не так";
    return text.trim() === "forbidden" ? "Нет доступа" : text;
  }

  async function api(path, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    const initData = window.Telegram?.WebApp?.initData;
    if (initData) headers["X-Telegram-Init-Data"] = initData;

    const body = options.body;
    const isForm = typeof FormData !== "undefined" && body instanceof FormData;
    if (body !== undefined && body !== null && !isForm) {
      headers["Content-Type"] = "application/json";
    }

    let response;
    try {
      response = await fetch(path, Object.assign({}, options, { headers }));
    } catch (error) {
      throw new ApiError("Нет связи с сервером", 0);
    }

    if (response.status === 403) {
      let message = "Нет доступа";
      try {
        const data = await response.json();
        if (data?.error && data.error !== "forbidden") message = String(data.error);
      } catch (error) {
        /* ignore */
      }
      throw new ApiError(message, 403);
    }

    if (!response.ok) {
      let message = `Ошибка запроса (${response.status})`;
      try {
        const data = await response.json();
        if (data?.error) message = String(data.error);
      } catch (error) {
        /* ignore */
      }
      throw new ApiError(message, response.status);
    }

    if (response.status === 204) return {};
    try {
      return await response.json();
    } catch (error) {
      return {};
    }
  }

  async function uploadImage(file, kind) {
    const form = new FormData();
    form.append("photo", file);
    return api(`/api/upload?kind=${encodeURIComponent(kind)}`, {
      method: "POST",
      body: form,
    });
  }

  /* ---------------- подтверждение ---------------- */

  function confirm(message, options = {}) {
    return new Promise((resolve) => {
      const {
        title = "Подтвердите действие",
        okText = "Подтвердить",
        cancelText = "Отмена",
        danger = false,
      } = options;

      if (modalState) {
        modalState.resolve(false);
        modalState = null;
      }

      const modal = el("div", {
        class: "adm-modal adm-modal--confirm",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": title,
      });
      let settled = false;

      const finish = (value) => {
        if (settled) return;
        settled = true;
        if (modalState && modalState.modal === modal) modalState = null;
        modal.remove();
        resolve(value);
      };

      const ok = el(
        "button",
        {
          class: `adm-btn ${danger ? "adm-btn--danger" : "adm-btn--primary"}`,
          type: "button",
          onClick: () => finish(true),
        },
        okText
      );

      const cancel = el(
        "button",
        {
          class: "adm-btn adm-btn--ghost",
          type: "button",
          onClick: () => finish(false),
        },
        cancelText
      );

      modal.append(
        el(
          "div",
          { class: "adm-modal__box" },
          el("div", { class: "adm-modal__grab", "aria-hidden": "true" }),
          el("div", { class: "adm-modal__title" }, title),
          el("p", { class: "adm-modal__text" }, message),
          el("div", { class: "adm-modal__actions" }, cancel, ok)
        )
      );
      modal.addEventListener("click", (event) => {
        if (event.target === modal) finish(false);
      });

      layer.append(modal);
      modalState = { modal, resolve: finish };
      ok.focus?.({ preventScroll: true });
      haptic("light");
    });
  }

  /* ---------------- шторка-форма ---------------- */

  function openFormModal(options = {}) {
    const { title = "Форма", subtitle = "", body = null, onClose = null } = options;
    if (formModal) closeFormModal();

    const modal = el("div", {
      class: "adm-modal adm-modal--sheet",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": title,
    });
    const sheet = el("div", { class: "adm-sheet" });
    const grab = el("div", { class: "adm-sheet__grab", "aria-hidden": "true" });
    const closeBtn = el(
      "button",
      { class: "adm-sheet__close", type: "button", "aria-label": "Закрыть форму" },
      svgIcon("close", "btn")
    );
    const head = el(
      "div",
      { class: "adm-sheet__head" },
      el(
        "div",
        { class: "adm-sheet__titles" },
        el("div", { class: "adm-sheet__title" }, title),
        subtitle ? el("div", { class: "adm-sheet__subtitle" }, subtitle) : null
      ),
      closeBtn
    );
    const bodyEl = el("div", { class: "adm-sheet__body" }, body);

    sheet.append(grab, head, bodyEl);
    modal.append(sheet);

    const close = () => closeFormModal();
    closeBtn.addEventListener("click", close);
    modal.addEventListener("click", (event) => {
      if (event.target === modal) close();
    });

    layer.append(modal);
    formModal = { modal, onClose };

    sheet.setAttribute("tabindex", "-1");
    requestAnimationFrame(() => {
      try {
        sheet.focus({ preventScroll: true });
      } catch (error) {
        /* ignore */
      }
    });
    haptic("light");
    return bodyEl;
  }

  function closeFormModal(silent) {
    if (!formModal) return;
    const { modal, onClose } = formModal;
    formModal = null;
    modal.remove();
    state.sketchFormOpen = false;
    state.artistFormOpen = false;
    state.styleFormOpen = false;
    if (!silent && typeof onClose === "function") {
      try {
        onClose();
      } catch (error) {
        /* ignore */
      }
    }
  }

  /* ---------------- мелкие помощники ---------------- */

  let seq = 0;
  function bump() {
    seq += 1;
    return seq;
  }
  function isCurrent(mine) {
    return mine === seq;
  }

  function setMain(...children) {
    if (!mainEl) return;
    mainEl.replaceChildren(...flattenNodes(children));
    mainEl.scrollTop = 0;
  }

  function loadingBox(text = "Загружаю…") {
    return el(
      "div",
      { class: "adm-loading", role: "status" },
      el("span", { class: "adm-loading__text" }, text),
      el(
        "span",
        { class: "adm-skeleton", "aria-hidden": "true" },
        el("span", { class: "adm-skeleton__line" }),
        el("span", { class: "adm-skeleton__line adm-skeleton__line--short" }),
        el("span", { class: "adm-skeleton__line" })
      )
    );
  }

  function emptyBox(text, icon) {
    return el(
      "div",
      { class: "adm-empty" },
      icon ? el("div", { class: "adm-empty__icon" }, svgIcon(icon, "empty")) : null,
      el("p", { class: "adm-empty__text" }, text)
    );
  }

  function errorPanel(error, retry) {
    return el(
      "div",
      { class: "adm-error", role: "alert" },
      el(
        "div",
        { class: "adm-error__head" },
        el("span", { class: "adm-error__icon", "aria-hidden": "true" }, "!"),
        el("div", { class: "adm-error__title" }, "Ошибка")
      ),
      el("p", { class: "adm-error__text" }, errMsg(error)),
      retry ? btn("Повторить", "ghost", () => retry(), { block: true }) : null
    );
  }

  function section(title, right) {
    return el(
      "div",
      { class: "adm-section" },
      el("div", { class: "adm-section__title" }, title),
      right || null
    );
  }

  function toolbar(metaText, extra) {
    return el(
      "div",
      { class: "adm-toolbar" },
      el("span", { class: "adm-count" }, metaText || ""),
      extra || null
    );
  }

  function backRow(titleText, onBack) {
    return el(
      "div",
      { class: "adm-backrow" },
      el(
        "button",
        {
          class: "adm-backrow__btn",
          type: "button",
          "aria-label": "Назад",
          onClick: onBack,
        },
        svgIcon("back", "btn")
      ),
      el("span", { class: "adm-backrow__title" }, titleText)
    );
  }

  function btn(text, kind, onClick, extra = {}) {
    const classes = ["adm-btn"];
    if (kind) classes.push(`adm-btn--${kind}`);
    if (extra.small) classes.push("adm-btn--sm");
    if (extra.block) classes.push("adm-btn--block");
    if (extra.class) classes.push(extra.class);

    const node = el(
      "button",
      {
        class: classes.join(" "),
        type: "button",
        disabled: extra.disabled,
        "aria-label": extra.ariaLabel,
      },
      extra.icon ? svgIcon(extra.icon, "btn") : null,
      text
    );

    node.addEventListener("click", (event) => {
      event.preventDefault();
      if (node.disabled) return;
      haptic("light");
      Promise.resolve()
        .then(() => onClick?.(event, node))
        .catch((error) => toast(errMsg(error), "error"));
    });

    return node;
  }

  async function busy(button, task, busyText = "…") {
    if (!button || button.disabled) return null;
    const previous = button.innerHTML;
    button.disabled = true;
    button.classList.add("is-busy");
    button.replaceChildren(
      el("span", { class: "adm-spinner", "aria-hidden": "true" }),
      document.createTextNode(busyText)
    );
    try {
      return await task();
    } catch (error) {
      toast(errMsg(error), "error");
      return null;
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.classList.remove("is-busy");
        button.innerHTML = previous;
      }
    }
  }

  function field(labelText, input, hint) {
    return el(
      "div",
      { class: "adm-field" },
      el("label", { class: "adm-field__label" }, labelText),
      input,
      hint ? el("div", { class: "adm-hint" }, hint) : null
    );
  }

  function textInput(options = {}) {
    const node = el("input", {
      class: "adm-input",
      type: options.type || "text",
      placeholder: options.placeholder || "",
      value: options.value === undefined || options.value === null ? "" : String(options.value),
    });
    if (options.inputmode) node.setAttribute("inputmode", options.inputmode);
    if (options.maxlength) node.setAttribute("maxlength", String(options.maxlength));
    return node;
  }

  function textArea(options = {}) {
    const node = el("textarea", {
      class: "adm-textarea",
      placeholder: options.placeholder || "",
    });
    node.value = options.value === undefined || options.value === null ? "" : String(options.value);
    return node;
  }

  /* Поле «Telegram ID мастера»: текст с цифровой клавиатурой + inline-ошибка. */
  function tgIdField(options = {}) {
    const initial =
      options.value === null || options.value === undefined ? "" : String(options.value);
    const input = el("input", {
      class: "adm-input",
      type: "text",
      inputmode: "numeric",
      autocomplete: "off",
      spellcheck: "false",
      placeholder: "Например, 123456789",
      value: initial,
    });
    const errorEl = el("div", { class: "adm-field__error", role: "alert" });
    const node = el(
      "div",
      { class: "adm-field" },
      el("label", { class: "adm-field__label" }, "Telegram ID мастера"),
      input,
      el(
        "div",
        { class: "adm-hint" },
        "ID нужен, чтобы присылать уведомления о заказах. Узнать: @userinfobot"
      ),
      errorEl
    );

    const fieldRef = {
      node,
      input,
      read: () => readTgId(input.value),
      clearError() {
        errorEl.textContent = "";
        errorEl.classList.remove("is-visible");
        node.classList.remove("has-error");
        input.removeAttribute("aria-invalid");
      },
      setError(message) {
        errorEl.textContent = String(message || "Проверьте Telegram ID");
        errorEl.classList.add("is-visible");
        node.classList.add("has-error");
        input.setAttribute("aria-invalid", "true");
      },
    };
    input.addEventListener("input", () => fieldRef.clearError());
    return fieldRef;
  }

  /* Возвращает { ok, value } и показывает inline-ошибку без отправки формы. */
  function takeTgId(fieldRef) {
    try {
      const value = fieldRef.read();
      fieldRef.clearError();
      return { ok: true, value };
    } catch (error) {
      fieldRef.setError(errMsg(error));
      try {
        fieldRef.input.focus({ preventScroll: true });
      } catch (focusError) {
        /* ignore */
      }
      return { ok: false, value: null };
    }
  }

  /* Поле «Количество, шт.»: целое 0…999 + inline-ошибка без отправки формы. */
  function quantityField(options = {}) {
    const initial = options.value === undefined || options.value === null ? 1 : options.value;
    const input = el("input", {
      class: "adm-input adm-input--qty",
      type: "text",
      inputmode: "numeric",
      autocomplete: "off",
      spellcheck: "false",
      placeholder: "1",
      value: String(initial),
    });
    const errorEl = el("div", { class: "adm-field__error", role: "alert" });
    const node = el(
      "div",
      { class: "adm-field" },
      el("label", { class: "adm-field__label" }, options.label || "Количество, шт."),
      input,
      el(
        "div",
        { class: "adm-hint" },
        options.hint || `От 0 до ${MAX_QUANTITY}. 0 — эскиз закончился.`
      ),
      errorEl
    );

    const fieldRef = {
      node,
      input,
      read: () => readQuantity(input.value),
      clearError() {
        errorEl.textContent = "";
        errorEl.classList.remove("is-visible");
        node.classList.remove("has-error");
        input.removeAttribute("aria-invalid");
      },
      setError(message) {
        errorEl.textContent = String(message || "Проверьте количество");
        errorEl.classList.add("is-visible");
        node.classList.add("has-error");
        input.setAttribute("aria-invalid", "true");
      },
    };
    input.addEventListener("input", () => fieldRef.clearError());
    return fieldRef;
  }

  /* Возвращает { ok, value }; при ошибке — inline-ошибка и без запроса. */
  function takeQuantity(fieldRef) {
    try {
      const value = fieldRef.read();
      fieldRef.clearError();
      return { ok: true, value };
    } catch (error) {
      fieldRef.setError(errMsg(error));
      try {
        fieldRef.input.focus();
      } catch (focusError) {
        /* ignore */
      }
      return { ok: false, value: null };
    }
  }

  /* 400 от API (занятый/неверный tg_id) — inline-ошибка + тост; прочее — как раньше. */
  function showArtistFormError(fieldRef, error) {
    if (!error || error.status !== 400) throw error;
    const message = errMsg(error);
    if (/tg|telegram|айди/i.test(message)) fieldRef.setError(message);
    toast(message, "error");
  }

  function selectBox(options, value) {
    const node = el(
      "select",
      { class: "adm-select" },
      options.map((item) => el("option", { value: String(item.value) }, item.label))
    );
    node.value = value === undefined || value === null ? "" : String(value);
    return node;
  }

  function checkGroup(styles, selectedIds) {
    const selected = new Set((selectedIds || []).map((value) => Number(value)));
    const pairs = [];
    const wrap = el("div", { class: "adm-checks" });

    for (const style of styles) {
      const input = el("input", { type: "checkbox" });
      input.checked = selected.has(Number(style.id));
      pairs.push([input, style]);
      wrap.append(
        el(
          "label",
          { class: "adm-check" },
          input,
          `${style.emoji || ""} ${style.title || ""}`.trim()
        )
      );
    }

    return {
      node: wrap,
      ids: () =>
        pairs
          .filter(([input]) => input.checked)
          .map(([, style]) => Number(style.id)),
    };
  }

  function uploadPicker(options = {}) {
    const {
      url = null,
      kind = "sketch",
      label = "Выбрать фото",
      hint = "JPG или PNG",
    } = options;
    const picker = { uploadId: null, node: null };
    let previewUrl = url;

    const box = el("div", { class: "adm-photo" });
    const paint = (loading) => {
      box.classList.toggle("is-busy", Boolean(loading));
      box.replaceChildren(
        ...flattenNodes([
          previewUrl
            ? el("img", { src: previewUrl, alt: "", loading: "lazy" })
            : el("span", { class: "adm-photo__empty" }, "нет фото"),
          loading ? el("span", { class: "adm-photo__spinner", "aria-hidden": "true" }) : null,
        ])
      );
    };
    paint(false);

    const input = el("input", { type: "file", accept: "image/*", hidden: true });
    input.addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      paint(true);
      try {
        const data = await uploadImage(file, kind);
        picker.uploadId = data.upload_id || null;
        previewUrl = data.url || null;
        paint(false);
        toast("Фото загружено", "ok");
      } catch (error) {
        paint(false);
        toast(errMsg(error), "error");
      }
    });

    picker.node = el(
      "div",
      { class: "adm-photo-row" },
      box,
      el(
        "label",
        { class: "adm-upload" },
        svgIcon("image", "btn"),
        el(
          "span",
          { class: "adm-upload__text" },
          el("span", { class: "adm-upload__title" }, label),
          el("span", { class: "adm-upload__hint" }, hint)
        ),
        input
      )
    );
    return picker;
  }

  function infoRow(label, value) {
    const empty = value === null || value === undefined || value === "";
    return el(
      "div",
      { class: `adm-info-row${empty ? " is-empty" : ""}` },
      el("span", { class: "adm-info-row__label" }, label),
      el("span", { class: "adm-info-row__value" }, empty ? "—" : value)
    );
  }

  /* ---------------- валидация (как в bot/utils/validation.py) ---------------- */

  function readText(raw, options = {}) {
    const { min = 2, max = 60, what = "Название" } = options;
    const value = String(raw === null || raw === undefined ? "" : raw)
      .trim()
      .replace(/\s+/g, " ");
    if (value.length < min) throw new Error(`${what}: минимум ${min} символа`);
    if (value.length > max) throw new Error(`${what}: максимум ${max} символов`);
    return value;
  }

  function readDigits(raw, options = {}) {
    const { min = 0, max = MAX_PRICE, what = "Цена" } = options;
    const cleaned = String(raw === null || raw === undefined ? "" : raw).replace(/\s+/g, "");
    if (!/^\d+$/.test(cleaned)) throw new Error(`${what} должна быть числом`);
    const value = Number(cleaned);
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new Error(`${what}: допустимо от ${min} до ${max}`);
    }
    return value;
  }

  function readSize(raw) {
    const value = String(raw === null || raw === undefined ? "" : raw).trim();
    if (!value || value === "—" || value === "-") return "";
    if (value.length > 30) throw new Error("Размер: максимум 30 символов");
    return value;
  }

  /* Количество на складе: целое 0…999 (контракт v4). */
  function readQuantity(raw) {
    const cleaned = String(raw === null || raw === undefined ? "" : raw).replace(
      /[\s\u00a0\u202f]/g,
      ""
    );
    if (!cleaned) throw new Error("Количество: укажите число");
    if (!/^\d+$/.test(cleaned)) throw new Error("Количество: только целое число");
    const value = Number(cleaned);
    if (!Number.isFinite(value)) throw new Error("Количество: только целое число");
    if (value < 0 || value > MAX_QUANTITY) {
      throw new Error(`Количество: от 0 до ${MAX_QUANTITY} шт.`);
    }
    return value;
  }

  /* Остаток из ответа API; фолбэк по статусу — для ответов без quantity. */
  function sketchQuantity(item) {
    const raw = item ? item.quantity : null;
    const value = Number(raw);
    if (raw !== null && raw !== undefined && raw !== "" && Number.isFinite(value)) {
      return Math.min(MAX_QUANTITY, Math.max(0, Math.trunc(value)));
    }
    return item && item.status === "available" ? 1 : 0;
  }

  /* Telegram ID: пусто -> null, иначе только цифры (ведущий минус допустим), 5…15 цифр. */
  function readTgId(raw) {
    const cleaned = String(raw === null || raw === undefined ? "" : raw).replace(
      /[\s\u00a0\u202f]/g,
      ""
    );
    if (!cleaned) return null;
    if (!/^-?\d{5,15}$/.test(cleaned)) {
      throw new Error("Telegram ID: только цифры, от 5 до 15 знаков");
    }
    return Number(cleaned);
  }

  /* ---------------- форматирование ---------------- */

  function moneyText(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "—";
    return `${number.toLocaleString("ru-RU")} ${state.currency || DEFAULT_CURRENCY}`;
  }

  function numberText(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString("ru-RU") : "—";
  }

  /* ---------------- каркас ---------------- */

  function buildLayer() {
    if (layer) return;

    mainEl = el("main", { class: "adm__main", id: "adm-main" });
    tabsEl = el("nav", { class: "adm__tabs", "aria-label": "Разделы админки" });
    toastEl = el("div", { class: "adm__toast", role: "status", "aria-live": "polite" });

    titleMainEl = el("div", { class: "adm__title", id: "adm-title" }, "Статистика");
    titleEl = el(
      "div",
      { class: "adm__titles" },
      el("span", { class: "adm__kicker" }, "Админка"),
      titleMainEl
    );

    /* моно-номер раздела в шапке — декоративный («01 / 06»), не для скринридеров */
    serialEl = el("span", { class: "adm__serial", "aria-hidden": "true" });

    const back = iconButton("back", "Закрыть админку", () => close(), "adm__icon--back");
    refreshEl = iconButton(
      "refresh",
      "Обновить",
      () => refreshCurrent().catch((error) => toast(errMsg(error), "error")),
      "adm__icon--refresh"
    );

    headEl = el("header", { class: "adm__head" }, back, titleEl, serialEl, refreshEl);
    layer = el("div", { class: "adm", id: "tatu-admin", hidden: true });
    layer.append(headEl, tabsEl, mainEl, toastEl);
    document.body.append(layer);

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (modalState) {
        modalState.resolve(false);
        return;
      }
      if (formModal) {
        closeFormModal();
        return;
      }
      if (layer && !layer.hidden) close();
    });
  }

  function tabTitle(tabId) {
    return (TABS.find((item) => item.id === tabId) || TABS[0]).title;
  }

  function setHead(title) {
    if (titleMainEl) titleMainEl.textContent = title || "Админка";
  }

  /* Номер раздела моно-шрифтом в шапке: «03 / 06». */
  function setSerial() {
    if (!serialEl) return;
    const index = TABS.findIndex((item) => item.id === state.tab);
    const current = String(index < 0 ? 1 : index + 1).padStart(2, "0");
    serialEl.textContent = `${current} / ${String(TABS.length).padStart(2, "0")}`;
  }

  function renderTabs() {
    if (!tabsEl) return;
    tabsEl.replaceChildren(
      ...TABS.map((tab) => {
        const active = state.tab === tab.id;
        return el(
          "button",
          {
            type: "button",
            class: `adm-tab${active ? " is-active" : ""}`,
            "aria-current": active ? "page" : null,
            onClick: () => {
              go(tab.id);
            },
          },
          svgIcon(tab.icon, "nav"),
          el("span", { class: "adm-tab__label" }, tab.title)
        );
      })
    );
    setHead(tabTitle(state.tab));
    setSerial();
    scrollActiveTab();
  }

  function scrollActiveTab() {
    if (!tabsEl) return;
    const active = tabsEl.querySelector(".adm-tab.is-active");
    if (!active || !tabsEl.clientWidth) return;
    const box = tabsEl.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    const delta = tab.left - box.left - (box.width - tab.width) / 2;
    tabsEl.scrollLeft = Math.max(0, tabsEl.scrollLeft + delta);
  }

  function close() {
    if (!layer) return;
    if (modalState) {
      modalState.resolve(false);
      modalState = null;
    }
    closeFormModal(true);
    clearTimeout(toastTimer);
    layer.hidden = true;
    document.body.classList.remove("adm-lock");
    if (mainEl) mainEl.replaceChildren();
    state.portfolioArtist = null;
    state.artistDaysArtist = null;
    seq += 1;
  }

  async function reopen() {
    if (layer) {
      layer.hidden = true;
      document.body.classList.remove("adm-lock");
    }
    await open();
  }

  function setRefreshBusy(flag) {
    if (!refreshEl) return;
    refreshEl.classList.toggle("is-busy", Boolean(flag));
    refreshEl.setAttribute("aria-busy", flag ? "true" : "false");
  }

  async function refreshCurrent() {
    setRefreshBusy(true);
    try {
      if (state.tab === "artists" && state.portfolioArtist) {
        await viewPortfolio(state.portfolioArtist);
        return;
      }
      if (state.tab === "artists" && state.artistDaysArtist) {
        await viewArtistDays(state.artistDaysArtist);
        return;
      }
      await loadTab();
    } finally {
      setRefreshBusy(false);
    }
  }

  function renderNoAccess(message) {
    setHead("Доступ");
    setMain(
      el(
        "div",
        { class: "adm-empty adm-empty--panel" },
        el("div", { class: "adm-empty__icon" }, "🔒"),
        el("div", { class: "adm-empty__title" }, "Нет доступа"),
        el("p", { class: "adm-hint" }, message || "Этот раздел доступен только администратору."),
        btn("Закрыть", "ghost", () => close(), { block: true })
      )
    );
    toast("Нет доступа", "error");
  }

  /* ---------------- навигация ---------------- */

  async function go(tab) {
    const known = TABS.some((item) => item.id === tab);
    state.tab = known ? tab : "overview";
    state.sketchFormOpen = false;
    state.artistFormOpen = false;
    state.styleFormOpen = false;
    state.portfolioArtist = null;
    state.artistDaysArtist = null;
    closeFormModal(true);
    renderTabs();
    await loadTab();
  }

  async function loadTab() {
    const mine = bump();
    closeFormModal(true);
    setMain(loadingBox());
    try {
      if (state.tab === "overview") return await viewOverview(mine);
      if (state.tab === "bookings") return await viewBookings(mine);
      if (state.tab === "sketches") return await viewSketches(mine);
      if (state.tab === "artists") return await viewArtists(mine);
      if (state.tab === "styles") return await viewStyles(mine);
      if (state.tab === "schedule") return await viewSchedule(mine);
      return undefined;
    } catch (error) {
      if (!isCurrent(mine)) return undefined;
      setMain(errorPanel(error, () => loadTab()));
      toast(errMsg(error), "error");
      return undefined;
    }
  }

  /* ---------------- экран: статистика ---------------- */

  async function viewOverview(mine) {
    const data = await api("/api/admin/overview");
    if (!isCurrent(mine)) return;

    const stats = data?.stats || {};
    const byStatus = stats.by_status || {};

    const tiles = [
      ["Пользователи", stats.users],
      ["Эскизы", stats.sketches],
      ["Мастера", stats.artists],
      ["Записи", stats.bookings_total],
    ];

    const tilesNode = el(
      "div",
      { class: "adm-tiles", role: "list" },
      tiles.map(([label, value]) =>
        el(
          "div",
          { class: "adm-tile", role: "listitem" },
          el("div", { class: "adm-tile__label" }, label),
          el("div", { class: "adm-tile__value" }, numberText(value))
        )
      )
    );

    const planned = Number(stats.revenue_planned) || 0;
    const done = Number(stats.revenue_done) || 0;
    const percent = planned > 0 ? Math.max(0, Math.min(100, Math.round((done / planned) * 100))) : 0;
    const hasPlan = planned > 0;

    const revenue = el(
      "section",
      { class: "adm-card adm-revenue" },
      el(
        "div",
        { class: "adm-revenue__head" },
        el("div", { class: "adm-revenue__kicker" }, "Оборот"),
        hasPlan ? el("div", { class: "adm-revenue__percent" }, `${percent}%`) : null
      ),
      el("div", { class: "adm-revenue__total" }, moneyText(done)),
      el(
        "div",
        { class: "adm-revenue__sub" },
        hasPlan ? `из плана ${moneyText(planned)}` : "план пока не сформирован"
      ),
      hasPlan
        ? el(
            "div",
            {
              class: "adm-meter",
              role: "progressbar",
              "aria-valuemin": "0",
              "aria-valuemax": "100",
              "aria-valuenow": String(percent),
              "aria-label": "Выполнение плана",
            },
            el("span", { class: "adm-meter__fill", style: `width:${percent}%` })
          )
        : null,
      el("p", { class: "adm-hint" }, "Выполнено — по завершённым сеансам.")
    );

    const rows = STATUS_ORDER.map((key) => [key, Number(byStatus[key] || 0)]);
    for (const [key, value] of Object.entries(byStatus)) {
      if (!STATUS_ORDER.includes(key)) rows.push([key, Number(value || 0)]);
    }
    const maxCount = rows.reduce((acc, [, count]) => Math.max(acc, count), 0) || 1;

    const breakdown = el(
      "section",
      { class: "adm-card" },
      el(
        "div",
        { class: "adm-card__head" },
        el("div", { class: "adm-card__title" }, "Записи по статусам"),
        el("span", { class: "adm-card__meta" }, "нажмите, чтобы открыть")
      ),
      el(
        "div",
        { class: "adm-statuses" },
        rows.map(([key, count]) =>
          el(
            "button",
            {
              class: "adm-status-row",
              type: "button",
              "aria-label": `${STATUS_TITLES[key] || key}: ${count}`,
              onClick: () => {
                state.bookingStatus = key;
                go("bookings");
              },
            },
            el("span", { class: "adm-status-row__label" }, STATUS_TITLES[key] || key),
            el(
              "span",
              { class: "adm-status-row__bar", "aria-hidden": "true" },
              el("span", {
                class: `adm-status-row__fill is-${key}`,
                style: `width:${Math.max(count > 0 ? 4 : 0, Math.round((count / maxCount) * 100))}%`,
              })
            ),
            el("span", { class: "adm-status-row__count" }, numberText(count))
          )
        )
      )
    );

    setMain(tilesNode, revenue, breakdown);
  }

  /* ---------------- экран: записи ---------------- */

  async function viewBookings(mine) {
    const status = state.bookingStatus || "all";
    const data = await api(
      `/api/admin/bookings?status=${encodeURIComponent(status)}&limit=50`
    );
    if (!isCurrent(mine)) return;

    const items = Array.isArray(data?.items) ? data.items : [];

    const filters = el(
      "div",
      { class: "adm-chips", "aria-label": "Фильтр по статусу" },
      ["all", ...STATUS_ORDER].map((key) =>
        el(
          "button",
          {
            type: "button",
            class: `adm-chip${status === key ? " is-active" : ""}`,
            "aria-pressed": status === key ? "true" : "false",
            onClick: () => {
              state.bookingStatus = key;
              loadTab();
            },
          },
          key === "all" ? "Все" : STATUS_TITLES[key] || key
        )
      )
    );

    const list = items.length
      ? el("div", { class: "adm-list" }, items.map((item) => bookingCard(item)))
      : emptyBox("Записей с таким статусом нет", "bookings");

    setMain(
      filters,
      toolbar(items.length ? `Показано: ${items.length}` : "Ничего не найдено"),
      list,
      cleanupCard()
    );
  }

  function bookingCard(item) {
    const status = String(item.status || "new");
    const phone = String(item.phone || "");
    const dateLabel = String(item.label || item.date || "").trim();
    const when = [dateLabel, item.time ? String(item.time) : ""].filter(Boolean).join(" · ");
    const tel = phone.replace(/[^\d+]/g, "");

    const rows = el(
      "div",
      { class: "adm-booking__rows" },
      infoRow("Клиент", item.customer || "—"),
      phone
        ? el(
            "a",
            { class: "adm-info-row adm-info-row--phone", href: `tel:${tel}` },
            el("span", { class: "adm-info-row__label" }, "Телефон"),
            el("span", { class: "adm-info-row__value adm-link" }, phone)
          )
        : infoRow("Телефон", "—"),
      infoRow("Мастер", item.artist || "—"),
      infoRow(
        "Эскиз",
        item.kind === "consultation"
          ? "Консультация"
          : item.is_custom || !item.sketch
            ? "Своя идея"
            : `«${item.sketch}»`
      )
    );

    const actions = el("div", { class: "adm-actions" });
    for (const [next, label] of STATUS_ACTIONS[status] || []) {
      actions.append(
        btn(label, "ghost", () => changeBookingStatus(item, next), { small: true })
      );
    }
    actions.append(
      btn("Удалить", "danger", () => removeBooking(item), {
        small: true,
        class: "adm-actions__end",
        icon: "trash",
      })
    );

    return el(
      "article",
      { class: `adm-card adm-booking adm-booking--${status}` },
      el(
        "div",
        { class: "adm-booking__head" },
        el(
          "div",
          { class: "adm-booking__ident" },
          el("span", { class: "adm-booking__id" }, `№${item.id}`),
          when
            ? el("span", { class: "adm-booking__when" }, svgIcon("clock", "meta"), when)
            : null
        ),
        el(
          "span",
          { class: `adm-status adm-status--${status}` },
          item.status_label || STATUS_SINGLE[status] || status
        )
      ),
      rows,
      actions
    );
  }

  async function changeBookingStatus(item, next) {
    if (next === "declined" || next === "cancelled") {
      const ok = await confirm(
        `Запись №${item.id} будет ${STATUS_SINGLE[next]}. Продолжить?`,
        { danger: true, okText: "Да" }
      );
      if (!ok) return;
    }
    await api(`/api/admin/bookings/${item.id}/status`, {
      method: "POST",
      body: JSON.stringify({ status: next }),
    });
    toast(`Запись №${item.id}: ${STATUS_SINGLE[next] || next}`, "ok");
    await loadTab();
  }

  async function removeBooking(item) {
    const ok = await confirm(
      `Удалить запись №${item.id}? Данные будут стёрты без возможности восстановления.`,
      { danger: true, okText: "Удалить" }
    );
    if (!ok) return;
    await api(`/api/admin/bookings/${item.id}`, { method: "DELETE" });
    toast("Запись удалена", "ok");
    await loadTab();
  }

  function cleanupCard() {
    return el(
      "section",
      { class: "adm-card adm-danger" },
      el(
        "div",
        { class: "adm-danger__head" },
        el("span", { class: "adm-danger__icon", "aria-hidden": "true" }, svgIcon("trash", "btn")),
        el(
          "div",
          { class: "adm-danger__titles" },
          el("div", { class: "adm-card__title" }, "Очистка записей"),
          el("p", { class: "adm-hint" }, "Удаляет записи навсегда. Действие необратимо.")
        )
      ),
      el(
        "div",
        { class: "adm-actions adm-actions--danger" },
        btn("Отменённые", "danger", () => purgeBookings("cancelled"), { small: true }),
        btn("Завершённые", "danger", () => purgeBookings("done"), { small: true }),
        btn("Все записи", "danger", () => purgeBookings("all"), { small: true })
      )
    );
  }

  async function purgeBookings(scope) {
    const label =
      scope === "all" ? "все записи" : `записи со статусом «${STATUS_TITLES[scope] || scope}»`;
    const ok = await confirm(`Удалить ${label}? Это действие необратимо.`, {
      danger: true,
      okText: "Удалить",
      title: "Очистка записей",
    });
    if (!ok) return;
    const data = await api(`/api/admin/bookings?status=${encodeURIComponent(scope)}`, {
      method: "DELETE",
    });
    toast(`Удалено: ${Number(data?.removed ?? 0)}`, "ok");
    await loadTab();
  }

  /* ---------------- экран: эскизы ---------------- */

  async function viewSketches(mine) {
    const styleId = state.sketchStyleId;
    const query = styleId ? `?style_id=${encodeURIComponent(styleId)}` : "";
    const [stylesData, sketchesData] = await Promise.all([
      api("/api/admin/styles"),
      api(`/api/admin/sketches${query}`),
    ]);
    if (!isCurrent(mine)) return;

    state.styles = Array.isArray(stylesData?.items) ? stylesData.items : [];
    const items = Array.isArray(sketchesData?.items) ? sketchesData.items : [];

    const chips = el(
      "div",
      { class: "adm-chips" },
      el(
        "button",
        {
          type: "button",
          class: `adm-chip ${styleId === "" ? "is-active" : ""}`,
          onClick: () => {
            state.sketchStyleId = "";
            loadTab();
          },
        },
        "Все"
      ),
      state.styles.map((style) =>
        el(
          "button",
          {
            type: "button",
            class: `adm-chip ${Number(styleId) === Number(style.id) ? "is-active" : ""}`,
            onClick: () => {
              state.sketchStyleId = String(style.id);
              loadTab();
            },
          },
          `${style.emoji || ""} ${style.title || ""}`.trim()
        )
      )
    );

    const addBtn = btn("Добавить эскиз", "primary", () => openSketchCreate(), {
      icon: "plus",
      block: true,
    });

    const list = items.length
      ? el("div", { class: "adm-list" }, items.map((item) => sketchCard(item)))
      : emptyBox(styleId ? "В этом стиле нет эскизов" : "Эскизов пока нет", "sketches");

    setMain(
      addBtn,
      chips,
      toolbar(items.length ? `Эскизов: ${items.length}` : "Список пуст"),
      list
    );
  }

  function sketchCard(item) {
    const active = item.is_active !== false;
    const thumb = item.photo_url
      ? el(
          "div",
          { class: "adm-sketch__thumb" },
          el("img", { src: item.photo_url, alt: item.title || "", loading: "lazy" })
        )
      : el(
          "div",
          { class: "adm-sketch__thumb is-empty" },
          svgIcon("image", "empty"),
          el("span", {}, "нет фото")
        );

    const badges = el(
      "div",
      { class: "adm-badges" },
      stockBadge(item),
      el(
        "span",
        { class: `adm-status ${active ? "adm-status--confirmed" : "adm-status--muted"}` },
        active ? "в каталоге" : "скрыт"
      )
    );

    const body = el(
      "div",
      { class: "adm-sketch__body" },
      el("div", { class: "adm-sketch__title" }, item.title || "Без названия"),
      el("div", { class: "adm-sketch__price" }, moneyText(item.price)),
      el(
        "div",
        { class: "adm-sketch__meta" },
        item.size ? `размер ${item.size}` : "размер не указан"
      ),
      badges
    );

    const actions = el(
      "div",
      { class: "adm-actions" },
      btn("Изменить", "ghost", () => viewSketchEdit(item), { small: true, icon: "edit" }),
      btn(active ? "Скрыть" : "Показать", "ghost", () => toggleSketch(item), {
        small: true,
        icon: active ? "eyeOff" : "eye",
      }),
      btn("Удалить", "danger", () => removeSketch(item), {
        small: true,
        class: "adm-actions__end",
        icon: "trash",
      })
    );

    return el(
      "article",
      { class: `adm-card adm-sketch-card${active ? "" : " is-hidden"}` },
      el("div", { class: "adm-sketch" }, thumb, body),
      stockRow(item),
      actions
    );
  }

  /* Бейдж остатка — единственный признак наличия: «N шт.» либо «Закончился» при нуле. */
  function stockBadge(item) {
    const quantity = sketchQuantity(item);
    const empty = quantity === 0;
    return el(
      "span",
      {
        class: `adm-stock${empty ? " is-empty" : ""}`,
        title: empty ? "Закончился: в наличии 0 шт." : `В наличии: ${quantity} шт.`,
      },
      empty ? "Закончился" : `${quantity} шт.`
    );
  }

  /* Быстрые кнопки «−1» / «+1»: сразу отправляют update с новым остатком. */
  function stockRow(item) {
    const quantity = sketchQuantity(item);
    return el(
      "div",
      { class: "adm-stockrow" },
      el("span", { class: "adm-stockrow__label" }, "Количество"),
      el(
        "div",
        { class: "adm-stockrow__controls" },
        btn("−1", "ghost", (event, node) => adjustQuantity(item, -1, node), {
          small: true,
          class: "adm-stockrow__btn",
          ariaLabel: "Убрать одну штуку",
          disabled: quantity <= 0,
        }),
        btn("+1", "ghost", (event, node) => adjustQuantity(item, 1, node), {
          small: true,
          class: "adm-stockrow__btn",
          ariaLabel: "Добавить одну штуку",
          disabled: quantity >= MAX_QUANTITY,
        })
      )
    );
  }

  async function adjustQuantity(item, delta, button) {
    const current = sketchQuantity(item);
    const next = Math.min(MAX_QUANTITY, Math.max(0, current + delta));
    if (next === current) {
      toast(
        delta > 0 ? `Максимум ${MAX_QUANTITY} шт.` : "Количество уже 0",
        "error"
      );
      return;
    }

    const scroll = mainEl ? mainEl.scrollTop : 0;
    const done = await busy(button, async () => {
      await api(`/api/admin/sketches/${item.id}/update`, {
        method: "POST",
        body: JSON.stringify({ quantity: next }),
      });
      return true;
    });
    if (!done) return; // ошибка сервера уже показана тостом

    toast(`Количество: ${next} шт.`, "ok");
    await loadTab();
    if (mainEl) mainEl.scrollTop = scroll;
  }

  function openSketchCreate() {
    state.sketchFormOpen = true;

    if (!state.styles.length) {
      openFormModal({
        title: "Новый эскиз",
        body: el(
          "div",
          { class: "adm-empty adm-empty--panel" },
          el("div", { class: "adm-empty__title" }, "Сначала добавьте стиль"),
          el(
            "p",
            { class: "adm-hint" },
            "Эскиз создаётся внутри стиля. Откройте вкладку «Стили» и добавьте хотя бы один."
          ),
          btn(
            "Перейти к стилям",
            "primary",
            () => {
              closeFormModal();
              go("styles");
            },
            { block: true }
          )
        ),
      });
      return;
    }

    const styleSelect = selectBox(
      state.styles.map((style) => ({
        value: String(style.id),
        label: `${style.emoji || ""} ${style.title || ""}`.trim(),
      })),
      state.sketchStyleId || state.styles[0].id
    );
    const title = textInput({ placeholder: "Например, «Кот-самурай»", maxlength: 60 });
    const description = textArea({ placeholder: "Описание сюжета (необязательно)" });
    const size = textInput({ placeholder: "20×15 см", maxlength: 30 });
    const price = textInput({ placeholder: "15000", inputmode: "numeric" });
    const quantity = quantityField({
      value: 1,
      hint: `Сколько эскизов в наличии (0–${MAX_QUANTITY}).`,
    });
    const photo = uploadPicker({ kind: "sketch", label: "Фото эскиза" });

    const submit = btn(
      "Добавить эскиз",
      "primary",
      (event, node) =>
        busy(node, async () => {
          const stock = takeQuantity(quantity);
          if (!stock.ok) return;
          const payload = {
            style_id: Number(styleSelect.value),
            title: readText(title.value, { min: 2, max: 60, what: "Название" }),
            description: description.value.trim(),
            size: readSize(size.value),
            price: String(readDigits(price.value)),
            quantity: stock.value,
          };
          if (photo.uploadId) payload.upload_id = photo.uploadId;
          await api("/api/admin/sketches", {
            method: "POST",
            body: JSON.stringify(payload),
          });
          state.sketchFormOpen = false;
          toast("Эскиз добавлен", "ok");
          await loadTab();
        }),
      { block: true }
    );

    openFormModal({
      title: "Новый эскиз",
      subtitle: "Превью, стиль, цена и количество",
      body: el(
        "div",
        { class: "adm-form" },
        el("div", { class: "adm-form__block" }, photo.node),
        field("Стиль", styleSelect),
        field("Название", title),
        field("Описание", description),
        field("Размер", size, "До 30 символов, можно «—»"),
        field("Цена, ₽", price, "Только цифры"),
        quantity.node,
        submit,
        btn("Отмена", "ghost", () => closeFormModal(), {
          block: true,
          class: "adm-btn--spaced",
        })
      ),
    });
  }

  function viewSketchEdit(item) {
    state.sketchFormOpen = true;
    const title = textInput({ value: item.title || "", maxlength: 60 });
    const description = textArea({ value: item.description || "" });
    const size = textInput({ value: item.size || "", maxlength: 30 });
    const price = textInput({
      value: item.price === null || item.price === undefined ? "" : String(item.price),
      inputmode: "numeric",
    });
    const quantity = quantityField({ value: sketchQuantity(item) });
    const photo = uploadPicker({
      url: item.photo_url,
      kind: "sketch",
      label: "Заменить фото",
    });

    const save = btn(
      "Сохранить",
      "primary",
      (event, node) =>
        busy(node, async () => {
          const stock = takeQuantity(quantity);
          if (!stock.ok) return;
          const payload = {
            title: readText(title.value, { min: 2, max: 60, what: "Название" }),
            description: description.value.trim(),
            size: readSize(size.value),
            price: String(readDigits(price.value)),
            quantity: stock.value,
          };
          if (photo.uploadId) payload.upload_id = photo.uploadId;
          await api(`/api/admin/sketches/${item.id}/update`, {
            method: "POST",
            body: JSON.stringify(payload),
          });
          toast("Эскиз обновлён", "ok");
          await loadTab();
        }),
      { block: true }
    );

    openFormModal({
      title: "Изменить эскиз",
      subtitle: item.title || "Без названия",
      body: el(
        "div",
        { class: "adm-form" },
        el("div", { class: "adm-form__block" }, photo.node),
        field("Название", title),
        field("Описание", description),
        field("Размер", size),
        field("Цена, ₽", price),
        quantity.node,
        save,
        btn("Отмена", "ghost", () => closeFormModal(), {
          block: true,
          class: "adm-btn--spaced",
        })
      ),
    });
  }

  async function toggleSketch(item) {
    const data = await api(`/api/admin/sketches/${item.id}/toggle`, { method: "POST" });
    toast(data?.is_active ? "Эскиз снова в каталоге" : "Эскиз скрыт", "ok");
    await loadTab();
  }

  async function removeSketch(item) {
    const ok = await confirm(
      `Удалить эскиз «${item.title || "без названия"}»? Действие необратимо.`,
      { danger: true, okText: "Удалить" }
    );
    if (!ok) return;
    await api(`/api/admin/sketches/${item.id}`, { method: "DELETE" });
    toast("Эскиз удалён", "ok");
    await loadTab();
  }

  /* ---------------- экран: мастера ---------------- */

  async function viewArtists(mine) {
    const [artistsData, stylesData] = await Promise.all([
      api("/api/admin/artists"),
      api("/api/admin/styles"),
    ]);
    if (!isCurrent(mine)) return;

    state.styles = Array.isArray(stylesData?.items) ? stylesData.items : [];
    const items = Array.isArray(artistsData?.items) ? artistsData.items : [];

    const toggle = btn("Добавить мастера", "primary", () => openArtistCreate(), {
      icon: "plus",
      block: true,
    });

    const list = items.length
      ? el("div", { class: "adm-list" }, items.map((item) => artistCard(item)))
      : emptyBox("Мастеров пока нет", "artists");

    setMain(
      toggle,
      toolbar(items.length ? `Мастеров: ${items.length}` : "Список пуст"),
      list
    );
  }

  function artistCard(item) {
    const active = item.is_active !== false;
    const styles = Array.isArray(item.styles) ? item.styles : [];
    const portfolioCount = Number(item.portfolio_count || 0);
    const tgId =
      item.tg_id === null || item.tg_id === undefined || String(item.tg_id).trim() === ""
        ? null
        : String(item.tg_id).trim();

    const photo = item.photo_url
      ? el(
          "div",
          { class: "adm-artist__photo" },
          el("img", { src: item.photo_url, alt: item.name || "", loading: "lazy" })
        )
      : el(
          "div",
          { class: "adm-artist__photo is-empty" },
          svgIcon("artists", "empty"),
          el("span", {}, "нет фото")
        );

    const styleChips = styles.length
      ? el(
          "div",
          { class: "adm-artist__styles" },
          styles.map((style) =>
            el(
              "span",
              { class: "adm-chip adm-chip--static" },
              `${style.emoji || ""} ${style.title || ""}`.trim()
            )
          )
        )
      : el("div", { class: "adm-artist__styles is-empty" }, "Стили не выбраны");

    const body = el(
      "div",
      { class: "adm-artist__body" },
      el(
        "div",
        { class: "adm-artist__head" },
        el("div", { class: "adm-card__title" }, item.name || "Без имени"),
        el(
          "span",
          { class: `adm-status ${active ? "adm-status--confirmed" : "adm-status--muted"}` },
          active ? "активен" : "скрыт"
        )
      ),
      item.comment ? el("p", { class: "adm-artist__comment" }, item.comment) : null,
      el(
        "div",
        { class: "adm-artist__tg" },
        el(
          "div",
          { class: `adm-info-row${tgId ? "" : " is-empty"}` },
          el("span", { class: "adm-info-row__label" }, "Telegram ID"),
          el(
            "span",
            { class: "adm-info-row__value" },
            tgId || "не указан"
          )
        )
      ),
      styleChips,
      el(
        "div",
        { class: "adm-artist__works" },
        el(
          "span",
          { class: "adm-stack", "aria-hidden": "true" },
          el("span", { class: "adm-stack__tile" }),
          el("span", { class: "adm-stack__tile" }),
          el("span", { class: "adm-stack__tile" })
        ),
        el(
          "span",
          { class: "adm-artist__works-text" },
          portfolioCount ? `${portfolioCount} работ в портфолио` : "Портфолио пусто"
        )
      )
    );

    const actions = el(
      "div",
      { class: "adm-actions" },
      btn(
        `Работы${portfolioCount ? ` · ${portfolioCount}` : ""}`,
        "ghost",
        () => viewPortfolio({ id: item.id, name: item.name || "Мастер" }),
        { small: true, icon: "works" }
      ),
      btn("Выходные", "ghost", () => viewArtistDays(item), {
        small: true,
        icon: "daysOff",
      }),
      btn("Изменить", "ghost", () => viewArtistEdit(item), {
        small: true,
        icon: "edit",
      }),
      btn(active ? "Скрыть" : "Показать", "ghost", () => toggleArtist(item), {
        small: true,
        icon: active ? "eyeOff" : "eye",
      }),
      btn("Удалить", "danger", () => removeArtist(item), {
        small: true,
        class: "adm-actions__end",
        icon: "trash",
      })
    );

    return el(
      "article",
      { class: `adm-card adm-artist-card${active ? "" : " is-hidden"}` },
      el("div", { class: "adm-artist" }, photo, body),
      actions
    );
  }

  function openArtistCreate() {
    state.artistFormOpen = true;

    if (!state.styles.length) {
      openFormModal({
        title: "Новый мастер",
        body: el(
          "div",
          { class: "adm-empty adm-empty--panel" },
          el("div", { class: "adm-empty__title" }, "Сначала добавьте стили"),
          el(
            "p",
            { class: "adm-hint" },
            "У мастера должны быть хотя бы один стиль. Откройте вкладку «Стили» и добавьте их."
          ),
          btn(
            "Перейти к стилям",
            "primary",
            () => {
              closeFormModal();
              go("styles");
            },
            { block: true }
          )
        ),
      });
      return;
    }

    const name = textInput({ placeholder: "Имя мастера", maxlength: 60 });
    const comment = textArea({ placeholder: "О мастере (необязательно)" });
    const photo = uploadPicker({ kind: "artist", label: "Фото мастера" });
    const checks = checkGroup(state.styles, []);
    const tgField = tgIdField();

    const submit = btn(
      "Добавить мастера",
      "primary",
      (event, node) => {
        const tgParsed = takeTgId(tgField);
        if (!tgParsed.ok) return;
        return busy(node, async () => {
          const payload = {
            name: readText(name.value, { min: 2, max: 60, what: "Имя" }),
            comment: comment.value.trim(),
            style_ids: checks.ids(),
            tg_id: tgParsed.value,
          };
          if (photo.uploadId) payload.upload_id = photo.uploadId;
          try {
            await api("/api/admin/artists", {
              method: "POST",
              body: JSON.stringify(payload),
            });
          } catch (error) {
            showArtistFormError(tgField, error);
            return;
          }
          state.artistFormOpen = false;
          toast("Мастер добавлен", "ok");
          await loadTab();
        });
      },
      { block: true }
    );

    openFormModal({
      title: "Новый мастер",
      subtitle: "Фото, стили и описание",
      body: el(
        "div",
        { class: "adm-form" },
        el("div", { class: "adm-form__block" }, photo.node),
        field("Имя", name),
        field("Комментарий", comment),
        tgField.node,
        field("Стили", checks.node),
        submit,
        btn("Отмена", "ghost", () => closeFormModal(), {
          block: true,
          class: "adm-btn--spaced",
        })
      ),
    });
  }

  function viewArtistEdit(item) {
    state.artistFormOpen = true;
    const styles = Array.isArray(item.styles) ? item.styles : [];
    const selectedIds = styles.map((style) => Number(style.id));

    const name = textInput({ value: item.name || "", maxlength: 60 });
    const comment = textArea({ value: item.comment || "" });
    const photo = uploadPicker({
      url: item.photo_url,
      kind: "artist",
      label: "Заменить фото",
    });
    const checks = checkGroup(state.styles, selectedIds);
    const tgField = tgIdField({ value: item.tg_id });

    const save = btn(
      "Сохранить",
      "primary",
      (event, node) => {
        const tgParsed = takeTgId(tgField);
        if (!tgParsed.ok) return;
        return busy(node, async () => {
          const payload = {
            name: readText(name.value, { min: 2, max: 60, what: "Имя" }),
            comment: comment.value.trim(),
            style_ids: checks.ids(),
            tg_id: tgParsed.value,
          };
          if (photo.uploadId) payload.upload_id = photo.uploadId;
          try {
            await api(`/api/admin/artists/${item.id}/update`, {
              method: "POST",
              body: JSON.stringify(payload),
            });
          } catch (error) {
            showArtistFormError(tgField, error);
            return;
          }
          toast("Мастер обновлён", "ok");
          await loadTab();
        });
      },
      { block: true }
    );

    openFormModal({
      title: "Изменить мастера",
      subtitle: item.name || "Без имени",
      body: el(
        "div",
        { class: "adm-form" },
        el("div", { class: "adm-form__block" }, photo.node),
        field("Имя", name),
        field("Комментарий", comment),
        tgField.node,
        field("Стили", checks.node),
        save,
        btn("Отмена", "ghost", () => closeFormModal(), {
          block: true,
          class: "adm-btn--spaced",
        })
      ),
    });
  }

  async function toggleArtist(item) {
    const data = await api(`/api/admin/artists/${item.id}/toggle`, { method: "POST" });
    toast(data?.is_active ? "Мастер снова активен" : "Мастер скрыт", "ok");
    await loadTab();
  }

  async function removeArtist(item) {
    const ok = await confirm(
      `Удалить мастера «${item.name || "без имени"}»? Вместе с ним удалятся его работы.`,
      { danger: true, okText: "Удалить" }
    );
    if (!ok) return;
    await api(`/api/admin/artists/${item.id}`, { method: "DELETE" });
    toast("Мастер удалён", "ok");
    await loadTab();
  }

  /* ---------------- портфолио мастера ---------------- */

  async function viewPortfolio(artist) {
    state.portfolioArtist = artist;
    setHead("Работы");
    const mine = bump();
    const back = () => {
      state.portfolioArtist = null;
      loadTab();
    };
    setMain(
      backRow("Мастера", back),
      section(`Работы · ${artist.name || ""}`),
      loadingBox("Загружаю работы…")
    );

    let data;
    try {
      data = await api(`/api/portfolio?artist_id=${encodeURIComponent(artist.id)}`);
    } catch (error) {
      if (!isCurrent(mine)) return;
      setMain(
        backRow("Мастера", back),
        section(`Работы · ${artist.name || ""}`),
        errorPanel(error, () => viewPortfolio(artist))
      );
      return;
    }
    if (!isCurrent(mine)) return;

    renderPortfolio(artist, data);
  }

  const PORTFOLIO_PLACEHOLDERS = new Set([
    "без имени",
    "без названия",
    "без подписи",
    "нет названия",
    "—",
    "-",
  ]);

  /* Подпись работы: пустые значения и заглушки бэкенда не выводим вообще. */
  function workTitle(item) {
    const raw = String(item?.title ?? "").trim();
    if (!raw) return "";
    return PORTFOLIO_PLACEHOLDERS.has(raw.toLowerCase()) ? "" : raw;
  }

  function renderPortfolio(artist, data) {
    const items = Array.isArray(data?.items) ? data.items : [];
    const back = () => {
      state.portfolioArtist = null;
      loadTab();
    };

    const grid = items.length
      ? el(
          "div",
          { class: "adm-portfolio" },
          items.map((item) => {
            const caption = workTitle(item);
            return el(
              "div",
              { class: "adm-portfolio__item" },
              item.photo_url
                ? el("img", { src: item.photo_url, alt: caption || "Работа", loading: "lazy" })
                : el("div", { class: "adm-portfolio__empty" }, "нет фото"),
              caption ? el("div", { class: "adm-portfolio__caption" }, caption) : null,
              el(
                "button",
                {
                  class: "adm-portfolio__del",
                  type: "button",
                  "aria-label": "Удалить работу",
                  onClick: () => {
                    removePortfolio(artist, item).catch((error) =>
                      toast(errMsg(error), "error")
                    );
                  },
                },
                svgIcon("close", "btn")
              )
            );
          })
        )
      : emptyBox("Работ пока нет", "works");

    setMain(
      backRow("Мастера", back),
      section(
        `Работы · ${artist.name || ""}`,
        el("span", { class: "adm-count" }, items.length ? String(items.length) : "")
      ),
      grid,
      el(
        "section",
        { class: "adm-card adm-addwork" },
        el("div", { class: "adm-card__head" },
          el("div", { class: "adm-card__title" }, "Добавить работу")
        ),
        portfolioAddForm(artist)
      )
    );
  }

  function portfolioAddForm(artist) {
    const photo = uploadPicker({ kind: "portfolio", label: "Фото работы" });
    const title = textInput({ placeholder: "Подпись (необязательно)", maxlength: 60 });

    const add = btn(
      "Добавить в портфолио",
      "primary",
      (event, node) =>
        busy(node, async () => {
          if (!photo.uploadId) throw new Error("Сначала выберите фото");
          await api(`/api/admin/artists/${artist.id}/portfolio`, {
            method: "POST",
            body: JSON.stringify({
              upload_id: photo.uploadId,
              title: title.value.trim(),
            }),
          });
          toast("Работа добавлена", "ok");
          await viewPortfolio(artist);
        }),
      { block: true }
    );

    return el(
      "div",
      {},
      el(
        "div",
        { class: "adm-field" },
        el("label", { class: "adm-field__label" }, "Фото"),
        photo.node
      ),
      field("Подпись", title),
      add
    );
  }

  async function removePortfolio(artist, item) {
    const ok = await confirm("Удалить работу из портфолио?", {
      danger: true,
      okText: "Удалить",
    });
    if (!ok) return;
    await api(`/api/admin/portfolio/${item.id}`, { method: "DELETE" });
    toast("Работа удалена", "ok");
    await viewPortfolio(artist);
  }

  /* ---------------- выходные мастера ---------------- */

  async function viewArtistDays(artist, keepScroll) {
    const current = { id: artist.id, name: artist.name || "Мастер", is_active: artist.is_active !== false };
    state.artistDaysArtist = current;
    setHead("Выходные");

    const back = () => {
      state.artistDaysArtist = null;
      loadTab();
    };

    const mine = bump();
    setMain(
      backRow("Мастера", back),
      section(`Выходные · ${current.name}`),
      loadingBox("Загружаю дни…")
    );

    let data;
    try {
      data = await api(`/api/admin/artists/${encodeURIComponent(current.id)}/days`);
    } catch (error) {
      if (!isCurrent(mine)) return;
      setMain(
        backRow("Мастера", back),
        section(`Выходные · ${current.name}`),
        errorPanel(error, () => viewArtistDays(current))
      );
      return;
    }
    if (!isCurrent(mine)) return;

    renderArtistDays(current, data);
    if (keepScroll && mainEl) mainEl.scrollTop = keepScroll;
  }

  function renderArtistDays(artist, data) {
    const days = Array.isArray(data?.days) ? data.days : [];
    const back = () => {
      state.artistDaysArtist = null;
      loadTab();
    };

    const list = days.length
      ? el(
          "div",
          { class: "adm-list" },
          days.map((day) => {
            const off = Boolean(day.off);
            const label = day.label || day.date;
            return el(
              "section",
              { class: `adm-card adm-dayoff${off ? " is-off" : ""}` },
              el(
                "div",
                { class: "adm-dayoff__main" },
                el("div", { class: "adm-dayoff__date" }, label),
                el(
                  "div",
                  { class: "adm-dayoff__state" },
                  el("span", {
                    class: `adm-dot${off ? " is-off" : " is-on"}`,
                    "aria-hidden": "true",
                  }),
                  off ? "выходной" : "рабочий день"
                )
              ),
              el(
                "div",
                { class: "adm-seg", role: "group", "aria-label": `Статус ${label}` },
                btn("Работает", "ghost", () => setArtistDayOff(artist, day, false), {
                  small: true,
                  class: `adm-seg__btn is-work${off ? "" : " is-active"}`,
                  ariaLabel: `${label}: работает`,
                }),
                btn("Выходной", "ghost", () => setArtistDayOff(artist, day, true), {
                  small: true,
                  class: `adm-seg__btn is-off${off ? " is-active" : ""}`,
                  ariaLabel: `${label}: выходной`,
                })
              )
            );
          })
        )
      : emptyBox("Ближайших дней нет", "daysOff");

    setMain(
      backRow("Мастера", back),
      section(`Выходные · ${artist.name || ""}`),
      el(
        "div",
        { class: "adm-note" },
        el("span", { class: "adm-note__icon", "aria-hidden": "true" }, svgIcon("clock", "btn")),
        el(
          "p",
          {},
          "Выходной убирает мастера из записи на этот день. Изменения применяются сразу."
        )
      ),
      artist.is_active === false
        ? el(
            "div",
            { class: "adm-note adm-note--warn" },
            el("span", { class: "adm-note__icon", "aria-hidden": "true" }, svgIcon("eyeOff", "btn")),
            el("p", {}, "Мастер скрыт — выходные всё равно можно настроить.")
          )
        : null,
      list
    );
  }

  async function setArtistDayOff(artist, day, off) {
    const scroll = mainEl ? mainEl.scrollTop : 0;
    await api(`/api/admin/artists/${encodeURIComponent(artist.id)}/days`, {
      method: "POST",
      body: JSON.stringify({ date: day.date, off: Boolean(off) }),
    });
    toast(
      off
        ? `${day.label || day.date}: выходной`
        : `${day.label || day.date}: рабочий день`,
      "ok"
    );
    await viewArtistDays(artist, scroll);
  }

  /* ---------------- экран: стили ---------------- */

  async function viewStyles(mine) {
    const data = await api("/api/admin/styles");
    if (!isCurrent(mine)) return;

    const items = Array.isArray(data?.items) ? data.items : [];
    state.styles = items;

    const addBtn = btn("Добавить стиль", "primary", () => openStyleCreate(), {
      icon: "plus",
      block: true,
    });

    const list = items.length
      ? el("div", { class: "adm-list" }, items.map((item) => styleCard(item)))
      : emptyBox("Стилей пока нет", "styles");

    setMain(
      addBtn,
      toolbar(items.length ? `Стилей: ${items.length}` : "Список пуст"),
      list
    );
  }

  function styleCard(item) {
    const active = item.is_active !== false;

    return el(
      "article",
      { class: `adm-card adm-style-card${active ? "" : " is-hidden"}` },
      el(
        "div",
        { class: "adm-style" },
        el("div", { class: "adm-style__emoji", "aria-hidden": "true" }, item.emoji || "🏷"),
        el(
          "div",
          { class: "adm-style__body" },
          el(
            "div",
            { class: "adm-style__head" },
            el("div", { class: "adm-card__title" }, item.title || "Без названия"),
            el(
              "span",
              { class: `adm-status ${active ? "adm-status--confirmed" : "adm-status--muted"}` },
              active ? "активен" : "скрыт"
            )
          ),
          item.description ? el("p", { class: "adm-style__desc" }, item.description) : null
        )
      ),
      el(
        "div",
        { class: "adm-actions" },
        btn(active ? "Скрыть" : "Показать", "ghost", () => toggleStyle(item), {
          small: true,
          icon: active ? "eyeOff" : "eye",
        }),
        btn("Удалить", "danger", () => removeStyle(item), {
          small: true,
          class: "adm-actions__end",
          icon: "trash",
        })
      )
    );
  }

  function openStyleCreate() {
    state.styleFormOpen = true;
    const title = textInput({ placeholder: "Олдскул", maxlength: 60 });
    const emoji = textInput({ placeholder: "🔥", maxlength: 4 });
    const description = textArea({ placeholder: "Короткое описание стиля (необязательно)" });

    const submit = btn(
      "Добавить стиль",
      "primary",
      (event, node) =>
        busy(node, async () => {
          const payload = {
            title: readText(title.value, { min: 2, max: 60, what: "Название" }),
            emoji: String(emoji.value || "").trim().slice(0, 4),
            description: description.value.trim(),
          };
          await api("/api/admin/styles", {
            method: "POST",
            body: JSON.stringify(payload),
          });
          state.styleFormOpen = false;
          toast("Стиль добавлен", "ok");
          await loadTab();
        }),
      { block: true }
    );

    openFormModal({
      title: "Новый стиль",
      subtitle: "Эмодзи и короткое описание",
      body: el(
        "div",
        { class: "adm-form" },
        field("Название", title),
        field("Эмодзи", emoji, "Например 🔥 или 🐉"),
        field("Описание", description),
        submit,
        btn("Отмена", "ghost", () => closeFormModal(), {
          block: true,
          class: "adm-btn--spaced",
        })
      ),
    });
  }

  async function toggleStyle(item) {
    const data = await api(`/api/admin/styles/${item.id}/toggle`, { method: "POST" });
    toast(data?.is_active ? "Стиль показан" : "Стиль скрыт", "ok");
    await loadTab();
  }

  async function removeStyle(item) {
    const ok = await confirm(
      `Удалить стиль «${item.title || "без названия"}»? Действие необратимо.`,
      { danger: true, okText: "Удалить" }
    );
    if (!ok) return;
    await api(`/api/admin/styles/${item.id}`, { method: "DELETE" });
    toast("Стиль удалён", "ok");
    await loadTab();
  }

  /* ---------------- экран: график ---------------- */

  async function viewSchedule(mine, keepScroll) {
    const data = await api("/api/admin/schedule");
    if (!isCurrent(mine)) return;

    const days = Array.isArray(data?.days) ? data.days : [];
    const slots = Array.isArray(data?.slots) ? data.slots : [];

    if (!days.length) {
      setMain(emptyBox("Расписание пока не настроено", "schedule"));
      return;
    }

    const selected =
      days.find((day) => day.date === state.scheduleDate) ||
      days.find((day) => !day.closed) ||
      days[0];
    state.scheduleDate = selected?.date || null;

    const closedDays = days.filter((day) => day.closed).length;
    const closedHours = days.reduce((sum, day) => {
      const blocked = blockedSet(day);
      return sum + (Number(day.blocked_count ?? (blocked ? blocked.size : 0)) || 0);
    }, 0);

    const summary = el(
      "div",
      { class: "adm-summary" },
      el(
        "div",
        { class: "adm-summary__item" },
        el("span", { class: "adm-summary__value" }, numberText(closedDays)),
        el("span", { class: "adm-summary__label" }, "закрытых дней")
      ),
      el(
        "div",
        { class: "adm-summary__item" },
        el("span", { class: "adm-summary__value" }, numberText(closedHours)),
        el("span", { class: "adm-summary__label" }, "закрыто часов")
      ),
      el(
        "div",
        { class: "adm-summary__item" },
        el("span", { class: "adm-summary__value" }, numberText(days.length)),
        el("span", { class: "adm-summary__label" }, "дней впереди")
      )
    );

    const blocks = days.map((day) =>
      dayBlock(day, Boolean(selected) && day.date === selected.date, slots)
    );

    setMain(
      summary,
      el("p", { class: "adm-hint" }, "Нажмите на день, чтобы настроить его часы."),
      el("div", { class: "adm-days" }, blocks)
    );

    if (keepScroll && mainEl) mainEl.scrollTop = keepScroll;
  }

  /* День + его часы одним блоком: сетка слотов живёт прямо под строкой дня. */
  function dayBlock(day, active, slots) {
    const blocked = blockedSet(day);
    const blockedCount = Number(day.blocked_count ?? (blocked ? blocked.size : 0)) || 0;
    const meta = `закрыто часов: ${blockedCount}`;

    const row = el(
      "div",
      {
        class: `adm-day${active ? " is-active" : ""}${day.closed ? " is-closed" : ""}`,
        role: "button",
        tabindex: "0",
        "aria-expanded": active ? "true" : "false",
        "aria-label": `${day.label || day.date}, ${meta}`,
        onClick: (event) => {
          /* клик по кнопке внутри строки не должен переключать день */
          if (event.target instanceof Element && event.target.closest("button")) return;
          selectDay(day);
        },
        onKeydown: (event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          selectDay(day);
        },
      },
      el("span", { class: "adm-day__marker", "aria-hidden": "true" }),
      el(
        "div",
        { class: "adm-day__main" },
        el("div", { class: "adm-day__label" }, day.label || day.date),
        el(
          "div",
          { class: "adm-day__meta" },
          svgIcon("clock", "meta"),
          el("span", {}, meta)
        )
      ),
      el(
        "div",
        { class: "adm-day__side" },
        el(
          "span",
          { class: `adm-status ${day.closed ? "adm-status--declined" : "adm-status--confirmed"}` },
          day.closed ? "закрыт" : "открыт"
        ),
        btn(
          day.closed ? "Открыть" : "Закрыть",
          "ghost",
          (event) => {
            event.stopPropagation();
            toggleDay(day);
          },
          { small: true }
        )
      )
    );

    const panel = active
      ? el(
          "div",
          { class: "adm-day__panel" },
          el(
            "div",
            { class: "adm-day__panel-head" },
            el("span", { class: "adm-day__panel-title" }, "Часы"),
            el(
              "span",
              { class: "adm-day__panel-note" },
              day.closed ? "день закрыт — часы всё равно настраиваются" : "«Свободно» / «Закрыто»"
            )
          ),
          slotGrid(day, slots)
        )
      : null;

    return el(
      "div",
      { class: `adm-day-block${active ? " is-active" : ""}${day.closed ? " is-closed" : ""}` },
      row,
      panel
    );
  }

  function blockedSet(day) {
    const raw = day?.blocked_slots ?? day?.blocked ?? day?.slots_blocked;
    if (!Array.isArray(raw)) return null;
    const result = new Set();
    for (const value of raw) {
      if (typeof value === "string") result.add(value);
      else if (value && typeof value === "object" && value.time) result.add(String(value.time));
    }
    return result;
  }

  function slotGrid(day, slots) {
    if (!slots.length) return emptyBox("Часы не настроены", "schedule");

    const blocked = blockedSet(day);

    return el(
      "div",
      { class: "adm-slots" },
      slots.map((time) => {
        const label = String(time);
        const isBlocked = blocked ? blocked.has(label) : null;
        return el(
          "div",
          {
            class: `adm-slot${
              isBlocked === true ? " is-blocked" : isBlocked === false ? " is-free" : ""
            }`,
          },
          el("span", { class: "adm-slot__time" }, label),
          el(
            "div",
            { class: "adm-slot__btns", role: "group", "aria-label": `Час ${label}` },
            btn("Свободно", "ghost", () => setSlot(day, label, false), {
              small: true,
              class: `adm-slot__btn is-free${isBlocked === false ? " is-active" : ""}`,
              ariaLabel: `${label}: свободно`,
            }),
            btn("Закрыто", "ghost", () => setSlot(day, label, true), {
              small: true,
              class: `adm-slot__btn is-block${isBlocked === true ? " is-active" : ""}`,
              ariaLabel: `${label}: закрыто`,
            })
          )
        );
      })
    );
  }

  function selectDay(day) {
    if (!day || day.date === state.scheduleDate) return;
    const previous = state.scheduleDate;
    state.scheduleDate = day.date;
    const scroll = mainEl ? mainEl.scrollTop : 0;
    viewSchedule(bump(), scroll).catch((error) => {
      state.scheduleDate = previous;
      toast(errMsg(error), "error");
    });
  }

  async function toggleDay(day) {
    const nextClosed = !day.closed;
    if (nextClosed) {
      const ok = await confirm(
        `Закрыть день «${day.label || day.date}»? Записаться на него будет нельзя.`,
        { danger: true, okText: "Закрыть" }
      );
      if (!ok) return;
    }
    const scroll = mainEl ? mainEl.scrollTop : 0;
    await api("/api/admin/schedule/day", {
      method: "POST",
      body: JSON.stringify({ date: day.date, closed: nextClosed }),
    });
    toast(nextClosed ? "День закрыт" : "День открыт", "ok");
    state.scheduleDate = day.date;
    await viewSchedule(bump(), scroll);
  }

  async function setSlot(day, time, blocked) {
    const scroll = mainEl ? mainEl.scrollTop : 0;
    await api("/api/admin/schedule/slot", {
      method: "POST",
      body: JSON.stringify({ date: day.date, time, blocked: Boolean(blocked) }),
    });
    toast(blocked ? `Время ${time} закрыто` : `Время ${time} открыто`, "ok");
    state.scheduleDate = day.date;
    await viewSchedule(bump(), scroll);
  }

  /* ---------------- публичная точка входа ---------------- */

  async function open() {
    try {
      await openPanel();
    } catch (error) {
      toast(errMsg(error), "error");
    }
  }

  async function openPanel() {
    buildLayer();
    if (!layer.hidden) return;

    layer.hidden = false;
    document.body.classList.add("adm-lock");
    try {
      tg?.expand?.();
    } catch (error) {
      /* ignore */
    }

    state.tab = "overview";
    state.bookingStatus = "all";
    state.sketchStyleId = "";
    state.sketchFormOpen = false;
    state.artistFormOpen = false;
    state.styleFormOpen = false;
    state.portfolioArtist = null;
    state.artistDaysArtist = null;
    state.scheduleDate = null;

    renderTabs();

    const mine = bump();
    setMain(loadingBox("Проверяю доступ…"));

    try {
      const data = await api("/api/bootstrap");
      if (!isCurrent(mine)) return;
      state.currency = data?.salon?.currency || DEFAULT_CURRENCY;
      if (!data?.is_admin) {
        renderNoAccess("Вход только для администратора студии.");
        return;
      }
      state.styles = Array.isArray(data?.styles) ? data.styles : [];
      await loadTab();
    } catch (error) {
      if (!isCurrent(mine)) return;
      if (error?.status === 403) {
        renderNoAccess("Сервер не пустил: этот аккаунт не администратор.");
        return;
      }
      setMain(errorPanel(error, () => reopen()));
      toast(errMsg(error), "error");
    }
  }

  window.TatuAdmin = { open };
})();
