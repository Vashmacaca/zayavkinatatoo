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

  const SKETCH_STATUS_TITLES = {
    available: "свободен",
    booked: "забронирован",
    tattooed: "набит",
  };

  const TABS = [
    { id: "overview", icon: "📊", title: "Статистика" },
    { id: "bookings", icon: "🗓", title: "Записи" },
    { id: "sketches", icon: "🎨", title: "Эскизы" },
    { id: "artists", icon: "👤", title: "Мастера" },
    { id: "styles", icon: "🏷", title: "Стили" },
    { id: "schedule", icon: "⏰", title: "График" },
  ];

  const MAX_PRICE = 1000000;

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

      const modal = el("div", { class: "adm-modal" });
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
      ok.focus?.();
      haptic("light");
    });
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
    return el("div", { class: "adm-loading" }, text);
  }

  function emptyBox(text) {
    return el("div", { class: "adm-empty" }, text);
  }

  function errorPanel(error, retry) {
    return el(
      "div",
      { class: "adm-error" },
      el("div", { class: "adm-card__title" }, "Ошибка"),
      el("p", { class: "adm-hint" }, errMsg(error)),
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

  function backRow(titleText, onBack) {
    return el(
      "div",
      { class: "adm-backrow" },
      el(
        "button",
        { class: "adm__icon", type: "button", "aria-label": "Назад", onClick: onBack },
        "←"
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
      },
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
    const previous = button.textContent;
    button.disabled = true;
    button.textContent = busyText;
    try {
      return await task();
    } catch (error) {
      toast(errMsg(error), "error");
      return null;
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = previous;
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
    const { url = null, kind = "sketch", label = "Выбрать фото" } = options;
    const picker = { uploadId: null, node: null };
    let previewUrl = url;

    const box = el("div", { class: "adm-photo" });
    const paint = () => {
      box.replaceChildren(
        ...flattenNodes([
          previewUrl ? el("img", { src: previewUrl, alt: "" }) : el("span", {}, "нет фото"),
        ])
      );
    };
    paint();

    const input = el("input", { type: "file", accept: "image/*", hidden: true });
    input.addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      try {
        const data = await uploadImage(file, kind);
        picker.uploadId = data.upload_id || null;
        previewUrl = data.url || null;
        paint();
        toast("Фото загружено", "ok");
      } catch (error) {
        toast(errMsg(error), "error");
      }
    });

    picker.node = el(
      "div",
      { class: "adm-photo-row" },
      box,
      el("label", { class: "adm-upload" }, el("span", {}, `📷 ${label}`), input)
    );
    return picker;
  }

  function infoRow(label, value) {
    return el(
      "div",
      { class: "adm-info-row" },
      el("span", { class: "adm-info-row__label" }, label),
      el("span", { class: "adm-info-row__value" }, value === null || value === undefined || value === "" ? "—" : value)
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
    titleEl = el("div", { class: "adm__title" }, "Админка");

    const back = el(
      "button",
      {
        class: "adm__icon",
        type: "button",
        "aria-label": "Закрыть админку",
        onClick: () => close(),
      },
      "←"
    );

    const refresh = el(
      "button",
      {
        class: "adm__icon",
        type: "button",
        "aria-label": "Обновить",
        onClick: () =>
          refreshCurrent().catch((error) => toast(errMsg(error), "error")),
      },
      "⟳"
    );

    headEl = el("div", { class: "adm__head" }, back, titleEl, refresh);
    layer = el("div", { class: "adm", id: "tatu-admin", hidden: true });
    layer.append(headEl, tabsEl, mainEl, toastEl);
    document.body.append(layer);

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (modalState) {
        modalState.resolve(false);
        return;
      }
      if (layer && !layer.hidden) close();
    });
  }

  function renderTabs() {
    if (!tabsEl) return;
    tabsEl.replaceChildren(
      ...TABS.map((tab) =>
        el(
          "button",
          {
            type: "button",
            class: `adm-tab ${state.tab === tab.id ? "is-active" : ""}`,
            onClick: () => {
              go(tab.id);
            },
          },
          `${tab.icon} ${tab.title}`
        )
      )
    );
  }

  function close() {
    if (!layer) return;
    if (modalState) {
      modalState.resolve(false);
      modalState = null;
    }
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

  async function refreshCurrent() {
    if (state.tab === "artists" && state.portfolioArtist) {
      await viewPortfolio(state.portfolioArtist);
      return;
    }
    if (state.tab === "artists" && state.artistDaysArtist) {
      await viewArtistDays(state.artistDaysArtist);
      return;
    }
    await loadTab();
  }

  function renderNoAccess(message) {
    setMain(
      el(
        "div",
        { class: "adm-empty" },
        el("div", { class: "adm-empty__icon" }, "🔒"),
        el("div", { class: "adm-card__title" }, "Нет доступа"),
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
    renderTabs();
    await loadTab();
  }

  async function loadTab() {
    const mine = bump();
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
      { class: "adm-tiles" },
      tiles.map(([label, value]) =>
        el(
          "div",
          { class: "adm-tile" },
          el("div", { class: "adm-tile__value" }, numberText(value)),
          el("div", { class: "adm-tile__label" }, label)
        )
      )
    );

    const revenue = el(
      "div",
      { class: "adm-card adm-revenue" },
      el("div", { class: "adm-card__title" }, "Оборот"),
      el(
        "div",
        { class: "adm-revenue__row" },
        el("span", { class: "adm-revenue__label" }, "План"),
        el("span", { class: "adm-revenue__value" }, moneyText(stats.revenue_planned))
      ),
      el(
        "div",
        { class: "adm-revenue__row" },
        el("span", { class: "adm-revenue__label" }, "Выполнено"),
        el("span", { class: "adm-revenue__value adm-revenue__value--done" }, moneyText(stats.revenue_done))
      ),
      el("p", { class: "adm-hint" }, "План — ожидаемая сумма записей, выполнено — по завершённым сеансам.")
    );

    const rows = STATUS_ORDER.map((key) => [key, Number(byStatus[key] || 0)]);
    for (const [key, value] of Object.entries(byStatus)) {
      if (!STATUS_ORDER.includes(key)) rows.push([key, Number(value || 0)]);
    }

    const breakdown = el(
      "div",
      { class: "adm-card" },
      el("div", { class: "adm-card__title" }, "Записи по статусам"),
      el(
        "div",
        { class: "adm-statuses" },
        rows.map(([key, count]) =>
          el(
            "button",
            {
              class: "adm-status-row",
              type: "button",
              onClick: () => {
                state.bookingStatus = key;
                go("bookings");
              },
            },
            el("span", { class: "adm-status-row__label" }, STATUS_TITLES[key] || key),
            el("span", { class: `adm-status adm-status--${key}` }, String(count))
          )
        )
      )
    );

    setMain(section("Статистика"), tilesNode, revenue, breakdown);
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
      { class: "adm-chips" },
      ["all", ...STATUS_ORDER].map((key) =>
        el(
          "button",
          {
            type: "button",
            class: `adm-chip ${status === key ? "is-active" : ""}`,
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
      : emptyBox("Записей с таким статусом нет");

    setMain(
      section(
        "Записи",
        el("span", { class: "adm-count" }, items.length ? `показано ${items.length}` : "")
      ),
      filters,
      list,
      cleanupCard()
    );
  }

  function bookingCard(item) {
    const status = String(item.status || "new");
    const phone = String(item.phone || "");
    const when = `${item.label || item.date || ""}${item.time ? `, ${item.time}` : ""}`;

    const rows = el(
      "div",
      { class: "adm-booking__rows" },
      infoRow("Когда", when),
      infoRow("Клиент", item.customer || "—"),
      phone
        ? el(
            "div",
            { class: "adm-info-row" },
            el("span", { class: "adm-info-row__label" }, "Телефон"),
            el(
              "a",
              {
                class: "adm-link",
                href: `tel:${phone.replace(/[^\d+]/g, "")}`,
              },
              phone
            )
          )
        : infoRow("Телефон", "—"),
      infoRow("Мастер", item.artist || "—"),
      infoRow("Эскиз", item.is_custom || !item.sketch ? "Своя идея" : `«${item.sketch}»`)
    );

    const actions = el("div", { class: "adm-actions" });
    for (const [next, label] of STATUS_ACTIONS[status] || []) {
      actions.append(
        btn(label, "ghost", () => changeBookingStatus(item, next), { small: true })
      );
    }
    actions.append(btn("Удалить", "danger", () => removeBooking(item), { small: true }));

    return el(
      "div",
      { class: "adm-card adm-booking" },
      el(
        "div",
        { class: "adm-booking__head" },
        el("span", { class: "adm-booking__id" }, `№${item.id}`),
        el(
          "span",
          { class: `adm-status adm-status--${status}` },
          item.status_label || STATUS_TITLES[status] || status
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
      "div",
      { class: "adm-card adm-danger" },
      el("div", { class: "adm-card__title" }, "Очистка записей"),
      el("p", { class: "adm-hint" }, "Удаляет записи навсегда. Действие необратимо."),
      el(
        "div",
        { class: "adm-actions" },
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

    const toggle = btn(
      state.sketchFormOpen ? "Свернуть форму" : "➕ Добавить эскиз",
      "primary",
      () => {
        state.sketchFormOpen = !state.sketchFormOpen;
        loadTab();
      },
      { block: true }
    );

    const form = state.sketchFormOpen ? sketchCreateForm() : null;

    const list = items.length
      ? el("div", { class: "adm-list" }, items.map((item) => sketchCard(item)))
      : emptyBox(styleId ? "В этом стиле нет эскизов" : "Эскизов пока нет");

    setMain(
      section("Эскизы", el("span", { class: "adm-count" }, items.length ? String(items.length) : "")),
      chips,
      toggle,
      form,
      list
    );
  }

  function sketchCard(item) {
    const active = item.is_active !== false;
    const thumb = item.photo_url
      ? el(
          "div",
          { class: "adm-sketch__thumb" },
          el("img", { src: item.photo_url, alt: item.title || "" })
        )
      : el("div", { class: "adm-sketch__thumb" }, "нет фото");

    const badges = el(
      "div",
      { class: "adm-badges" },
      el(
        "span",
        { class: `adm-status ${active ? "adm-status--confirmed" : "adm-status--muted"}` },
        active ? "в каталоге" : "скрыт"
      ),
      item.status && item.status !== "available"
        ? el(
            "span",
            { class: "adm-status adm-status--declined" },
            SKETCH_STATUS_TITLES[item.status] || item.status
          )
        : null
    );

    const body = el(
      "div",
      { class: "adm-sketch__body" },
      el("div", { class: "adm-sketch__title" }, item.title || "Без названия"),
      el(
        "div",
        { class: "adm-hint" },
        [moneyText(item.price), item.size ? `размер ${item.size}` : null]
          .filter(Boolean)
          .join(" · ")
      ),
      badges
    );

    const actions = el(
      "div",
      { class: "adm-actions" },
      btn("Изменить", "ghost", () => viewSketchEdit(item), { small: true }),
      btn(active ? "Скрыть" : "Показать", "ghost", () => toggleSketch(item), {
        small: true,
      }),
      btn("Удалить", "danger", () => removeSketch(item), { small: true })
    );

    return el(
      "div",
      { class: "adm-card" },
      el("div", { class: "adm-sketch" }, thumb, body),
      actions
    );
  }

  function sketchCreateForm() {
    if (!state.styles.length) {
      return el(
        "div",
        { class: "adm-card" },
        el("p", { class: "adm-hint" }, "Сначала добавьте хотя бы один стиль во вкладке «Стили».")
      );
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
    const photo = uploadPicker({ kind: "sketch", label: "Фото эскиза" });

    const submit = btn(
      "Добавить эскиз",
      "primary",
      (event, node) =>
        busy(node, async () => {
          const payload = {
            style_id: Number(styleSelect.value),
            title: readText(title.value, { min: 2, max: 60, what: "Название" }),
            description: description.value.trim(),
            size: readSize(size.value),
            price: String(readDigits(price.value)),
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

    return el(
      "div",
      { class: "adm-card" },
      el("div", { class: "adm-card__title" }, "Новый эскиз"),
      field("Стиль", styleSelect),
      field("Название", title),
      field("Описание", description),
      field("Размер", size, "До 30 символов, можно «—»"),
      field("Цена, ₽", price, "Только цифры"),
      el(
        "div",
        { class: "adm-field" },
        el("label", { class: "adm-field__label" }, "Фото"),
        photo.node
      ),
      submit
    );
  }

  function viewSketchEdit(item) {
    bump();
    const title = textInput({ value: item.title || "", maxlength: 60 });
    const description = textArea({ value: item.description || "" });
    const size = textInput({ value: item.size || "", maxlength: 30 });
    const price = textInput({
      value: item.price === null || item.price === undefined ? "" : String(item.price),
      inputmode: "numeric",
    });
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
          const payload = {
            title: readText(title.value, { min: 2, max: 60, what: "Название" }),
            description: description.value.trim(),
            size: readSize(size.value),
            price: String(readDigits(price.value)),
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

    setMain(
      backRow("Эскизы", () => loadTab()),
      section("Изменить эскиз"),
      el(
        "div",
        { class: "adm-card" },
        field("Название", title),
        field("Описание", description),
        field("Размер", size),
        field("Цена, ₽", price),
        el(
          "div",
          { class: "adm-field" },
          el("label", { class: "adm-field__label" }, "Фото"),
          photo.node
        ),
        save,
        btn("Отмена", "ghost", () => loadTab(), { block: true, class: "adm-btn--spaced" })
      )
    );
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

    const toggle = btn(
      state.artistFormOpen ? "Свернуть форму" : "➕ Добавить мастера",
      "primary",
      () => {
        state.artistFormOpen = !state.artistFormOpen;
        loadTab();
      },
      { block: true }
    );

    const form = state.artistFormOpen ? artistCreateForm() : null;

    const list = items.length
      ? el("div", { class: "adm-list" }, items.map((item) => artistCard(item)))
      : emptyBox("Мастеров пока нет");

    setMain(
      section("Мастера", el("span", { class: "adm-count" }, items.length ? String(items.length) : "")),
      toggle,
      form,
      list
    );
  }

  function artistCard(item) {
    const active = item.is_active !== false;
    const styles = Array.isArray(item.styles) ? item.styles : [];
    const portfolioCount = Number(item.portfolio_count || 0);

    const photo = item.photo_url
      ? el(
          "div",
          { class: "adm-artist__photo" },
          el("img", { src: item.photo_url, alt: item.name || "" })
        )
      : el("div", { class: "adm-artist__photo" }, "нет фото");

    const body = el(
      "div",
      { class: "adm-artist__body" },
      el("div", { class: "adm-card__title" }, item.name || "Без имени"),
      item.comment ? el("p", { class: "adm-hint" }, item.comment) : null,
      styles.length
        ? el(
            "div",
            { class: "adm-badges" },
            styles.map((style) =>
              el(
                "span",
                { class: "adm-status adm-status--muted" },
                `${style.emoji || ""} ${style.title || ""}`.trim()
              )
            )
          )
        : el("p", { class: "adm-hint" }, "Стили не выбраны"),
      el(
        "div",
        { class: "adm-badges" },
        el(
          "span",
          { class: `adm-status ${active ? "adm-status--confirmed" : "adm-status--muted"}` },
          active ? "активен" : "скрыт"
        )
      )
    );

    const actions = el(
      "div",
      { class: "adm-actions" },
      btn(
        `🖼 Работы${portfolioCount ? ` (${portfolioCount})` : ""}`,
        "ghost",
        () => viewPortfolio({ id: item.id, name: item.name || "Мастер" }),
        { small: true }
      ),
      btn("📅 Выходные", "ghost", () => viewArtistDays(item), { small: true }),
      btn("Изменить", "ghost", () => viewArtistEdit(item), { small: true }),
      btn(active ? "Скрыть" : "Показать", "ghost", () => toggleArtist(item), {
        small: true,
      }),
      btn("Удалить", "danger", () => removeArtist(item), { small: true })
    );

    return el(
      "div",
      { class: "adm-card" },
      el("div", { class: "adm-artist" }, photo, body),
      actions
    );
  }

  function artistCreateForm() {
    if (!state.styles.length) {
      return el(
        "div",
        { class: "adm-card" },
        el("p", { class: "adm-hint" }, "Сначала добавьте стили во вкладке «Стили».")
      );
    }

    const name = textInput({ placeholder: "Имя мастера", maxlength: 60 });
    const comment = textArea({ placeholder: "О мастере (необязательно)" });
    const photo = uploadPicker({ kind: "artist", label: "Фото мастера" });
    const checks = checkGroup(state.styles, []);

    const submit = btn(
      "Добавить мастера",
      "primary",
      (event, node) =>
        busy(node, async () => {
          const payload = {
            name: readText(name.value, { min: 2, max: 60, what: "Имя" }),
            comment: comment.value.trim(),
            style_ids: checks.ids(),
          };
          if (photo.uploadId) payload.upload_id = photo.uploadId;
          await api("/api/admin/artists", {
            method: "POST",
            body: JSON.stringify(payload),
          });
          state.artistFormOpen = false;
          toast("Мастер добавлен", "ok");
          await loadTab();
        }),
      { block: true }
    );

    return el(
      "div",
      { class: "adm-card" },
      el("div", { class: "adm-card__title" }, "Новый мастер"),
      field("Имя", name),
      field("Комментарий", comment),
      el(
        "div",
        { class: "adm-field" },
        el("label", { class: "adm-field__label" }, "Фото"),
        photo.node
      ),
      field("Стили", checks.node),
      submit
    );
  }

  function viewArtistEdit(item) {
    bump();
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

    const save = btn(
      "Сохранить",
      "primary",
      (event, node) =>
        busy(node, async () => {
          const payload = {
            name: readText(name.value, { min: 2, max: 60, what: "Имя" }),
            comment: comment.value.trim(),
            style_ids: checks.ids(),
          };
          if (photo.uploadId) payload.upload_id = photo.uploadId;
          await api(`/api/admin/artists/${item.id}/update`, {
            method: "POST",
            body: JSON.stringify(payload),
          });
          toast("Мастер обновлён", "ok");
          await loadTab();
        }),
      { block: true }
    );

    setMain(
      backRow("Мастера", () => loadTab()),
      section("Изменить мастера"),
      el(
        "div",
        { class: "adm-card" },
        field("Имя", name),
        field("Комментарий", comment),
        el(
          "div",
          { class: "adm-field" },
          el("label", { class: "adm-field__label" }, "Фото"),
          photo.node
        ),
        field("Стили", checks.node),
        save,
        btn("Отмена", "ghost", () => loadTab(), { block: true, class: "adm-btn--spaced" })
      )
    );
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
    const mine = bump();
    setMain(
      backRow("Мастера", () => {
        state.portfolioArtist = null;
        loadTab();
      }),
      section(`Работы · ${artist.name || ""}`),
      loadingBox("Загружаю работы…")
    );

    let data;
    try {
      data = await api(`/api/portfolio?artist_id=${encodeURIComponent(artist.id)}`);
    } catch (error) {
      if (!isCurrent(mine)) return;
      setMain(
        backRow("Мастера", () => {
          state.portfolioArtist = null;
          loadTab();
        }),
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
                ? el("img", { src: item.photo_url, alt: caption || "Работа" })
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
                "✕"
              )
            );
          })
        )
      : emptyBox("Работ пока нет");

    setMain(
      backRow("Мастера", () => {
        state.portfolioArtist = null;
        loadTab();
      }),
      section(`Работы · ${artist.name || ""}`),
      el(
        "div",
        { class: "adm-card" },
        el("div", { class: "adm-card__title" }, "Добавить работу"),
        portfolioAddForm(artist)
      ),
      grid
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
              "div",
              { class: `adm-card adm-dayoff${off ? " is-off" : ""}` },
              el(
                "div",
                { class: "adm-dayoff__main" },
                el("div", { class: "adm-card__title" }, label),
                el("div", { class: "adm-hint adm-dayoff__state" }, off ? "выходной" : "работает")
              ),
              el(
                "div",
                { class: "adm-seg" },
                btn("Работает", "ghost", () => setArtistDayOff(artist, day, false), {
                  small: true,
                  class: `adm-seg__btn is-work${off ? "" : " is-active"}`,
                }),
                btn("Выходной", "ghost", () => setArtistDayOff(artist, day, true), {
                  small: true,
                  class: `adm-seg__btn is-off${off ? " is-active" : ""}`,
                })
              )
            );
          })
        )
      : emptyBox("Ближайших дней нет");

    setMain(
      backRow("Мастера", back),
      section(`Выходные · ${artist.name || ""}`),
      el(
        "p",
        { class: "adm-hint" },
        "Выходной убирает мастера из записи на этот день. Настройки применяются сразу."
      ),
      artist.is_active === false
        ? el(
            "p",
            { class: "adm-hint adm-dayoff__warning" },
            "Мастер скрыт — выходные всё равно можно настроить."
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

    const toggle = btn(
      state.styleFormOpen ? "Свернуть форму" : "➕ Добавить стиль",
      "primary",
      () => {
        state.styleFormOpen = !state.styleFormOpen;
        loadTab();
      },
      { block: true }
    );

    const form = state.styleFormOpen ? styleCreateForm() : null;
    const list = items.length
      ? el("div", { class: "adm-list" }, items.map((item) => styleCard(item)))
      : emptyBox("Стилей пока нет");

    setMain(
      section("Стили", el("span", { class: "adm-count" }, items.length ? String(items.length) : "")),
      toggle,
      form,
      list
    );
  }

  function styleCard(item) {
    const active = item.is_active !== false;

    return el(
      "div",
      { class: "adm-card" },
      el(
        "div",
        { class: "adm-style" },
        el("div", { class: "adm-style__emoji" }, item.emoji || "🏷"),
        el(
          "div",
          { class: "adm-style__body" },
          el("div", { class: "adm-card__title" }, item.title || "Без названия"),
          item.description ? el("p", { class: "adm-hint" }, item.description) : null,
          el(
            "div",
            { class: "adm-badges" },
            el(
              "span",
              { class: `adm-status ${active ? "adm-status--confirmed" : "adm-status--muted"}` },
              active ? "активен" : "скрыт"
            )
          )
        )
      ),
      el(
        "div",
        { class: "adm-actions" },
        btn(active ? "Скрыть" : "Показать", "ghost", () => toggleStyle(item), {
          small: true,
        }),
        btn("Удалить", "danger", () => removeStyle(item), { small: true })
      )
    );
  }

  function styleCreateForm() {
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

    return el(
      "div",
      { class: "adm-card" },
      el("div", { class: "adm-card__title" }, "Новый стиль"),
      field("Название", title),
      field("Эмодзи", emoji, "Например 🔥 или 🐉"),
      field("Описание", description),
      submit
    );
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
      setMain(section("График"), emptyBox("Расписание пока не настроено"));
      return;
    }

    const selected =
      days.find((day) => day.date === state.scheduleDate) ||
      days.find((day) => !day.closed) ||
      days[0];
    state.scheduleDate = selected?.date || null;

    const blocks = days.map((day) =>
      dayBlock(day, Boolean(selected) && day.date === selected.date, slots)
    );

    setMain(
      section("График"),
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
        class: `adm-day ${active ? "is-active" : ""}`,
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
      el(
        "div",
        { class: "adm-day__main" },
        el("div", { class: "adm-day__label" }, day.label || day.date),
        el("div", { class: "adm-day__meta" }, meta)
      ),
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
    if (!slots.length) return emptyBox("Часы не настроены");

    const blocked = blockedSet(day);

    return el(
      "div",
      { class: "adm-slots" },
      slots.map((time) => {
        const label = String(time);
        const isBlocked = blocked ? blocked.has(label) : null;
        return el(
          "div",
          { class: "adm-slot" },
          el("span", { class: "adm-slot__time" }, label),
          el(
            "div",
            { class: "adm-slot__btns" },
            btn("Свободно", "ghost", () => setSlot(day, label, false), {
              small: true,
              class: `adm-slot__btn is-free${isBlocked === false ? " is-active" : ""}`,
            }),
            btn("Закрыто", "ghost", () => setSlot(day, label, true), {
              small: true,
              class: `adm-slot__btn is-block${isBlocked === true ? " is-active" : ""}`,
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
    if (titleEl) titleEl.textContent = "Админка";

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
