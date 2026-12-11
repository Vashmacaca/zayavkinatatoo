/* TatuBot Mini App — кабинет мастера.
 *
 * Самодостаточный IIFE без импортов и сборки.
 * Точка входа: window.TatuArtist.open().
 * Все запросы идут по контракту docs/CONTRACT-V3.md (раздел 4.3) с заголовком
 * X-Telegram-Init-Data (как в app.js и admin.js).
 *
 * Слой живёт в <body>, закрывает #app, но уступает по z-index шторке (40)
 * и глобальному тосту (60): z-index 30.
 */

(() => {
  "use strict";

  const tg = window.Telegram?.WebApp;

  /* ---------------- константы ---------------- */

  const DEFAULT_CURRENCY = "₽";
  const LIST_LIMIT = 50;
  const MAX_NAME = 60;
  const MAX_COMMENT = 500;

  const STATUS_ORDER = ["new", "confirmed", "done", "declined", "cancelled"];

  const STATUS_MANY = {
    all: "Все",
    new: "Новые",
    confirmed: "Подтверждены",
    done: "Завершены",
    declined: "Отклонены",
    cancelled: "Отменены",
  };

  const STATUS_ONE = {
    new: "новая",
    confirmed: "подтверждена",
    done: "завершена",
    declined: "отклонена",
    cancelled: "отменена",
  };

  /* Валидные переходы контракта: new → confirmed/declined, confirmed → done/declined. */
  const STATUS_ACTIONS = {
    new: [
      { status: "confirmed", title: "Подтвердить", kind: "primary" },
      { status: "declined", title: "Отклонить", kind: "danger" },
    ],
    confirmed: [
      { status: "done", title: "Завершить", kind: "primary" },
      { status: "declined", title: "Отклонить", kind: "danger" },
    ],
  };

  const TABS = [
    { id: "bookings", title: "Заказы", icon: "bookings" },
    { id: "stats", title: "Статистика", icon: "stats" },
    { id: "portfolio", title: "Портфолио", icon: "image" },
    { id: "profile", title: "Профиль", icon: "artist" },
    { id: "days", title: "Выходные", icon: "days" },
  ];

  /* Инлайн-иконки (без библиотек): stroke = currentColor, 24×24. */
  const ICONS = {
    refresh:
      '<path d="M20.4 12a8.4 8.4 0 1 1-2.6-6.1"/><path d="M20.8 4.2v4.6h-4.6"/>',
    bookings:
      '<rect x="3.4" y="5.4" width="17.2" height="15.2" rx="3.4"/><path d="M8 3.2v4"/><path d="M16 3.2v4"/><path d="M3.4 11h17.2"/>',
    stats:
      '<path d="M3.4 20.2h17.2"/><path d="M6.4 20.2v-7.4"/><path d="M12 20.2V4.4"/><path d="M17.6 20.2v-4.6"/>',
    image:
      '<rect x="3.4" y="4.4" width="17.2" height="15.2" rx="3.4"/><circle cx="9" cy="10" r="1.5"/><path d="m4.8 17.8 4.8-4.8 3.6 3.6 2.6-2.6 3.4 3.4"/>',
    artist:
      '<circle cx="12" cy="8.2" r="3.6"/><path d="M4.8 20.4a7.4 7.4 0 0 1 14.4 0"/>',
    days:
      '<rect x="3.4" y="5.4" width="17.2" height="15.2" rx="3.4"/><path d="M8 3.2v4"/><path d="M16 3.2v4"/><path d="M3.4 11h17.2"/><path d="m9.4 15 2 2 3.6-3.6"/>',
    clock:
      '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.4V12l3.1 1.9"/>',
    close: '<path d="m6.6 6.6 10.8 10.8"/><path d="M17.4 6.6 6.6 17.4"/>',
    trash:
      '<path d="M4.6 7.2h14.8"/><path d="M9.7 7.2V4.8h4.6v2.4"/><path d="m6.8 7.2.9 12h8.6l.9-12"/><path d="M10.4 10.8v5.2"/><path d="M13.6 10.8v5.2"/>',
    plus: '<path d="M12 5.4v13.2"/><path d="M5.4 12h13.2"/>',
  };

  /* ---------------- состояние ---------------- */

  const state = {
    tab: "bookings",
    status: "all",
    currency: DEFAULT_CURRENCY,
    artist: null,
    profile: null,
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
  let refreshEl = null;

  /* ---------------- утилиты ---------------- */

  function flattenNodes(values) {
    const result = [];
    const walk = (value) => {
      if (value === null || value === undefined || value === false || value === "") return;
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

  function svgIcon(name, variant) {
    const inner = ICONS[name] || ICONS.bookings;
    const classes = ["art-ico"];
    if (variant) classes.push(`art-ico--${variant}`);
    return el(
      "span",
      { class: classes.join(" "), "aria-hidden": "true" },
      el("span", {
        class: "art-ico__svg",
        html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false">${inner}</svg>`,
      })
    );
  }

  function iconButton(name, label, onClick, extraClass) {
    return el(
      "button",
      {
        class: `art__icon${extraClass ? ` ${extraClass}` : ""}`,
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
    toastEl.textContent = String(text === null || text === undefined ? "" : text);
    toastEl.className = `art__toast is-visible${kind ? ` is-${kind}` : ""}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.classList.remove("is-visible");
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
        if (data && data.error && data.error !== "forbidden") message = String(data.error);
      } catch (error) {
        /* ignore */
      }
      throw new ApiError(message, 403);
    }

    if (!response.ok) {
      let message = `Ошибка запроса (${response.status})`;
      try {
        const data = await response.json();
        if (data && data.error) message = String(data.error);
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
        class: "art-modal",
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
          class: `art-btn ${danger ? "art-btn--danger" : "art-btn--primary"}`,
          type: "button",
          onClick: () => finish(true),
        },
        okText
      );
      const cancel = el(
        "button",
        {
          class: "art-btn art-btn--ghost",
          type: "button",
          onClick: () => finish(false),
        },
        cancelText
      );

      modal.append(
        el(
          "div",
          { class: "art-modal__box" },
          el("div", { class: "art-modal__grab", "aria-hidden": "true" }),
          el("div", { class: "art-modal__title" }, title),
          el("p", { class: "art-modal__text" }, message),
          el("div", { class: "art-modal__actions" }, cancel, ok)
        )
      );
      modal.addEventListener("click", (event) => {
        if (event.target === modal) finish(false);
      });

      (layer || document.body).append(modal);
      modalState = { modal, resolve: finish };
      try {
        ok.focus({ preventScroll: true });
      } catch (error) {
        /* ignore */
      }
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
    return el(
      "div",
      { class: "art-loading", role: "status" },
      el("span", { class: "art-loading__text" }, text),
      el(
        "span",
        { class: "art-skeleton", "aria-hidden": "true" },
        el("span", { class: "art-skeleton__line" }),
        el("span", { class: "art-skeleton__line art-skeleton__line--short" }),
        el("span", { class: "art-skeleton__line" })
      )
    );
  }

  function emptyBox(text, icon) {
    return el(
      "div",
      { class: "art-empty" },
      icon ? el("div", { class: "art-empty__icon" }, svgIcon(icon, "empty")) : null,
      el("p", { class: "art-empty__text" }, text)
    );
  }

  function errorPanel(error, retry) {
    return el(
      "div",
      { class: "art-error", role: "alert" },
      el(
        "div",
        { class: "art-error__head" },
        el("span", { class: "art-error__icon", "aria-hidden": "true" }, "!"),
        el("div", { class: "art-error__title" }, "Ошибка")
      ),
      el("p", { class: "art-error__text" }, errMsg(error)),
      retry ? btn("Повторить", "ghost", () => retry(), { block: true }) : null
    );
  }

  function btn(text, kind, onClick, extra = {}) {
    const classes = ["art-btn"];
    if (kind) classes.push(`art-btn--${kind}`);
    if (extra.small) classes.push("art-btn--sm");
    if (extra.block) classes.push("art-btn--block");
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
      el("span", { class: "art-spinner", "aria-hidden": "true" }),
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

  function textOr(value, fallback) {
    const text = value === null || value === undefined ? "" : String(value).trim();
    return text || fallback || "—";
  }

  /** Пустая строка вместо «—»: для value полей формы. */
  function plain(value) {
    return value === null || value === undefined ? "" : String(value);
  }

  function infoRow(label, value) {
    const empty = value === null || value === undefined || String(value).trim() === "";
    return el(
      "div",
      { class: `art-row${empty ? " is-empty" : ""}` },
      el("span", { class: "art-row__label" }, label),
      el("span", { class: "art-row__value" }, empty ? "—" : value)
    );
  }

  function numberText(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString("ru-RU") : "0";
  }

  function moneyText(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "—";
    return `${number.toLocaleString("ru-RU")} ${state.currency || DEFAULT_CURRENCY}`;
  }

  function sectionCard(title, meta, ...body) {
    return el(
      "section",
      { class: "art-card" },
      el(
        "div",
        { class: "art-card__head" },
        el("div", { class: "art-card__title" }, title),
        meta ? el("span", { class: "art-card__meta" }, meta) : null
      ),
      body
    );
  }

  /* ---------------- каркас ---------------- */

  function buildLayer() {
    if (layer) return;

    mainEl = el("main", { class: "art__main", id: "art-main" });
    tabsEl = el("nav", { class: "art__tabs", "aria-label": "Разделы кабинета" });
    toastEl = el("div", { class: "art__toast", role: "status", "aria-live": "polite" });
    titleEl = el("div", { class: "art__title", id: "art-title" }, "Заказы");

    const back = el(
      "button",
      {
        class: "art__icon art__icon--back",
        type: "button",
        "aria-label": "Закрыть кабинет",
        onClick: () => close(),
      },
      "←"
    );
    refreshEl = iconButton(
      "refresh",
      "Обновить",
      () => refreshCurrent().catch((error) => toast(errMsg(error), "error")),
      "art__icon--refresh"
    );

    headEl = el(
      "header",
      { class: "art__head" },
      back,
      el(
        "div",
        { class: "art__titles" },
        el("span", { class: "art__kicker" }, "КАБИНЕТ"),
        titleEl
      ),
      refreshEl
    );

    layer = el("div", { class: "art", id: "tatu-artist", hidden: true });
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

  function tabTitle(tabId) {
    return (TABS.find((item) => item.id === tabId) || TABS[0]).title;
  }

  function setHead(title) {
    if (titleEl) titleEl.textContent = title || "Кабинет мастера";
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
            class: `art-tab${active ? " is-active" : ""}`,
            "aria-current": active ? "page" : null,
            onClick: () => {
              go(tab.id);
            },
          },
          svgIcon(tab.icon, "nav"),
          el("span", { class: "art-tab__label" }, tab.title)
        );
      })
    );
    setHead(tabTitle(state.tab));
    scrollActiveTab();
  }

  function scrollActiveTab() {
    if (!tabsEl) return;
    const active = tabsEl.querySelector(".art-tab.is-active");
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
    clearTimeout(toastTimer);
    if (toastEl) {
      toastEl.classList.remove("is-visible");
      toastEl.textContent = "";
    }
    layer.hidden = true;
    document.body.classList.remove("art-lock");
    if (mainEl) mainEl.replaceChildren();
    state.artist = null;
    state.profile = null;
    seq += 1;
  }

  function setRefreshBusy(flag) {
    if (!refreshEl) return;
    refreshEl.classList.toggle("is-busy", Boolean(flag));
    refreshEl.setAttribute("aria-busy", flag ? "true" : "false");
  }

  function renderNoAccess(message) {
    closeModal(true);
    setHead("Доступ");
    setMain(
      el(
        "div",
        { class: "art-empty art-empty--panel" },
        el("div", { class: "art-empty__icon" }, "🔒"),
        el("div", { class: "art-empty__title" }, "Нет доступа"),
        el("p", { class: "art-hint" }, message || "Этот раздел доступен только мастеру студии."),
        btn("Закрыть", "ghost", () => close(), { block: true })
      )
    );
    toast("Нет доступа", "error");
  }

  function closeModal(silent) {
    if (!modalState) return;
    const { modal, resolve } = modalState;
    modalState = null;
    modal.remove();
    if (!silent) resolve(false);
  }

  /* ---------------- навигация ---------------- */

  async function go(tab) {
    const known = TABS.some((item) => item.id === tab);
    state.tab = known ? tab : "bookings";
    closeModal(true);
    renderTabs();
    await loadTab();
  }

  async function loadTab() {
    const mine = bump();
    closeModal(true);
    setMain(loadingBox());
    try {
      if (state.tab === "bookings") return await viewBookings(mine);
      if (state.tab === "stats") return await viewStats(mine);
      if (state.tab === "portfolio") return await viewPortfolio(mine);
      if (state.tab === "profile") return await viewProfile(mine);
      if (state.tab === "days") return await viewDays(mine);
      return undefined;
    } catch (error) {
      if (!isCurrent(mine)) return undefined;
      if (error && error.status === 403) {
        renderNoAccess("Сервер не пустил: этот аккаунт не мастер студии.");
        return undefined;
      }
      setMain(errorPanel(error, () => loadTab()));
      toast(errMsg(error), "error");
      return undefined;
    }
  }

  /** Перерисовать текущий раздел, сохранив позицию прокрутки. */
  async function reload() {
    const scroll = mainEl ? mainEl.scrollTop : 0;
    await loadTab();
    if (mainEl) {
      mainEl.scrollTop = Math.min(scroll, mainEl.scrollHeight);
    }
  }

  async function refreshCurrent() {
    setRefreshBusy(true);
    try {
      await reload();
    } finally {
      setRefreshBusy(false);
    }
  }

  /* ---------------- раздел: заказы ---------------- */

  async function viewBookings(mine) {
    const status = state.status || "all";
    const data = await api(
      `/api/artist/bookings?status=${encodeURIComponent(status)}&limit=${LIST_LIMIT}`
    );
    if (!isCurrent(mine)) return;

    const items = Array.isArray(data && data.items) ? data.items.filter(Boolean) : [];

    const filters = el(
      "div",
      { class: "art-chips", role: "group", "aria-label": "Фильтр по статусу" },
      ["all", ...STATUS_ORDER].map((key) =>
        el(
          "button",
          {
            type: "button",
            class: `art-chip${status === key ? " is-active" : ""}`,
            "aria-pressed": status === key ? "true" : "false",
            onClick: () => {
              if (state.status === key) return;
              state.status = key;
              loadTab();
            },
          },
          STATUS_MANY[key] || key
        )
      )
    );

    const list = items.length
      ? el("div", { class: "art-list" }, items.map((item) => bookingCard(item)))
      : emptyBox(
          status === "all"
            ? "Заказов пока нет. Как только клиент запишется — заявка появится здесь."
            : "Заказов с таким статусом нет.",
          "bookings"
        );

    setMain(
      filters,
      items.length
        ? el("div", { class: "art-count" }, `Показано: ${items.length}`)
        : null,
      list
    );
  }

  function bookingCard(item) {
    const status = STATUS_ONE[item && item.status] ? item.status : "new";
    const phone = textOr(item && item.phone, "");
    const tel = phone === "—" ? "" : phone.replace(/[^\d+]/g, "");
    const dateLabel = textOr(item && (item.label || item.date), "").trim();
    const time = textOr(item && item.time, "").trim();
    const whenText =
      [dateLabel === "—" ? "" : dateLabel, time === "—" ? "" : time]
        .filter(Boolean)
        .join(" · ") || "Дата уточняется";
    const work =
      item && item.kind === "consultation"
        ? "Консультация"
        : item && item.sketch
          ? `«${item.sketch}»`
          : item && item.is_custom
            ? "Своя идея"
            : "—";

    const rows = el(
      "div",
      { class: "art-booking__rows" },
      infoRow("Клиент", item && item.customer),
      tel
        ? el(
            "a",
            { class: "art-row art-row--phone", href: `tel:${tel}` },
            el("span", { class: "art-row__label" }, "Телефон"),
            el("span", { class: "art-row__value art-link" }, phone)
          )
        : infoRow("Телефон", ""),
      infoRow("Работа", work)
    );

    const actions = el("div", { class: "art-actions" });
    for (const action of STATUS_ACTIONS[status] || []) {
      actions.append(
        btn(
          action.title,
          action.kind === "danger" ? "danger" : "ghost",
          (event, node) => changeBookingStatus(item, action.status, node),
          { small: true }
        )
      );
    }

    return el(
      "article",
      { class: `art-card art-booking art-booking--${status}` },
      el(
        "div",
        { class: "art-booking__head" },
        el("span", { class: "art-booking__id" }, `№${textOr(item && item.id, "—")}`),
        el(
          "span",
          { class: `art-badge art-badge--${status}` },
          textOr(item && item.status_label, STATUS_MANY[status] || status)
        )
      ),
      el(
        "div",
        { class: "art-booking__when" },
        svgIcon("clock", "meta"),
        el("span", {}, whenText)
      ),
      rows,
      actions.childElementCount ? actions : null
    );
  }

  async function changeBookingStatus(item, next, button) {
    const id = textOr(item && item.id, "");
    if (!id || id === "—") return;
    if (next === "declined") {
      const ok = await confirm(
        `Отклонить заказ №${id}? Клиент увидит, что запись отклонена.`,
        { danger: true, okText: "Отклонить" }
      );
      if (!ok) return;
    }
    await busy(
      button,
      async () => {
        await api(`/api/artist/bookings/${encodeURIComponent(id)}/status`, {
          method: "POST",
          body: JSON.stringify({ status: next }),
        });
        toast(`Заказ №${id}: ${STATUS_ONE[next] || next}`, "ok");
        await reload();
      },
      "Сохраняю…"
    );
  }

  /* ---------------- раздел: статистика ---------------- */

  async function viewStats(mine) {
    const data = await api("/api/artist/overview");
    if (!isCurrent(mine)) return;

    const artist = (data && data.artist) || state.profile?.artist || null;
    if (artist) state.artist = artist;
    const stats = (data && data.stats) || {};
    const byStatus =
      stats.by_status && typeof stats.by_status === "object" ? stats.by_status : {};
    const total = Number(stats.bookings_total) || 0;
    const revenue = Number(stats.revenue_done) || 0;
    const upcoming = stats.upcoming;

    const tiles = el(
      "div",
      { class: "art-tiles", role: "list" },
      el(
        "div",
        { class: "art-tile", role: "listitem" },
        el("div", { class: "art-tile__label" }, "Всего записей"),
        el("div", { class: "art-tile__value" }, numberText(total))
      ),
      el(
        "div",
        { class: "art-tile", role: "listitem" },
        el("div", { class: "art-tile__label" }, "Выполнено"),
        el("div", { class: "art-tile__value" }, moneyText(revenue))
      ),
      typeof upcoming === "number"
        ? el(
            "div",
            { class: "art-tile", role: "listitem" },
            el("div", { class: "art-tile__label" }, "Ближайшие"),
            el("div", { class: "art-tile__value" }, numberText(upcoming))
          )
        : null
    );

    const rows = STATUS_ORDER.map((key) => [key, Number(byStatus[key]) || 0]);
    for (const [key, value] of Object.entries(byStatus)) {
      if (!STATUS_ORDER.includes(key)) rows.push([key, Number(value) || 0]);
    }
    const maxCount = rows.reduce((acc, [, count]) => Math.max(acc, count), 0) || 1;

    const breakdown = sectionCard(
      "Записи по статусам",
      total ? "" : "пока пусто",
      el(
        "div",
        { class: "art-statuses" },
        rows.map(([key, count]) =>
          el(
            "button",
            {
              class: "art-status-row",
              type: "button",
              "aria-label": `${STATUS_MANY[key] || key}: ${count}`,
              onClick: () => {
                state.status = STATUS_ORDER.includes(key) ? key : "all";
                go("bookings");
              },
            },
            el("span", { class: "art-status-row__label" }, STATUS_MANY[key] || key),
            el(
              "span",
              { class: "art-status-row__bar", "aria-hidden": "true" },
              el("span", {
                class: `art-status-row__fill is-${key}`,
                style: `width:${Math.max(count > 0 ? 4 : 0, Math.round((count / maxCount) * 100))}%`,
              })
            ),
            el("span", { class: "art-status-row__count" }, numberText(count))
          )
        )
      )
    );

    const artistCard = artist
      ? sectionCard(
          "Мастер",
          "",
          el(
            "div",
            { class: "art-me" },
            artist.photo_url
              ? el("img", {
                  class: "art-me__photo",
                  src: artist.photo_url,
                  alt: "",
                  loading: "lazy",
                })
              : el("span", { class: "art-me__photo art-me__photo--empty", "aria-hidden": "true" }, "✎"),
            el(
              "div",
              { class: "art-me__body" },
              el("div", { class: "art-me__name" }, textOr(artist.name, "Без имени")),
              artist.comment
                ? el("p", { class: "art-me__comment" }, String(artist.comment))
                : el("p", { class: "art-hint" }, "Комментарий не заполнен")
            )
          )
        )
      : null;

    const upcomingList = Array.isArray(upcoming)
      ? sectionCard(
          "Ближайшие записи",
          "скоро",
          el(
            "div",
            { class: "art-list art-list--compact" },
            upcoming.length
              ? upcoming.map((item) =>
                  el(
                    "div",
                    { class: "art-upcoming" },
                    el(
                      "span",
                      { class: "art-upcoming__when" },
                      [textOr(item && (item.label || item.date), ""), textOr(item && item.time, "")]
                        .filter((part) => part && part !== "—")
                        .join(" · ") || "—"
                    ),
                    el("span", { class: "art-upcoming__who" }, textOr(item && item.customer, "—")),
                    el("span", { class: "art-upcoming__work" }, textOr(item && item.sketch, item && item.is_custom ? "Своя идея" : "—"))
                  )
                )
              : el("p", { class: "art-hint" }, "Ближайших записей нет.")
          )
        )
      : null;

    setMain(
      artistCard,
      tiles,
      breakdown,
      upcomingList,
      total
        ? null
        : el(
            "p",
            { class: "art-hint" },
            "Статистика появится, когда клиенты начнут записываться."
          )
    );
  }

  /* ---------------- раздел: портфолио ---------------- */

  async function viewPortfolio(mine) {
    const data = await api("/api/artist/portfolio");
    if (!isCurrent(mine)) return;

    const items = Array.isArray(data && data.items) ? data.items.filter(Boolean) : [];

    const fileInput = el("input", {
      type: "file",
      accept: "image/*",
      class: "art-file",
      hidden: true,
    });

    const addButton = el(
      "button",
      {
        class: "art-add",
        type: "button",
        onClick: () => fileInput.click(),
      },
      el("span", { class: "art-add__plus", "aria-hidden": "true" }, "+"),
      el("span", { class: "art-add__text" }, "Добавить работу"),
      el("span", { class: "art-add__hint" }, "JPG или PNG")
    );

    fileInput.addEventListener("change", () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = "";
      if (!file) return;
      addPortfolioPhoto(file, addButton);
    });

    const grid = items.length
      ? el(
          "div",
          { class: "art-portfolio" },
          items.map((item) =>
            el(
              "figure",
              { class: "art-work" },
              item.photo_url
                ? el("img", {
                    class: "art-work__img",
                    src: String(item.photo_url),
                    alt: textOr(item.title, "Работа мастера"),
                    loading: "lazy",
                  })
                : el("span", { class: "art-work__img art-work__img--empty", "aria-hidden": "true" }, "✎"),
              item.title
                ? el("figcaption", { class: "art-work__caption" }, String(item.title))
                : null,
              el(
                "button",
                {
                  class: "art-work__del",
                  type: "button",
                  "aria-label": "Удалить работу",
                  onClick: () => {
                    removeWork(item).catch((error) => toast(errMsg(error), "error"));
                  },
                },
                svgIcon("close", "btn")
              )
            )
          )
        )
      : emptyBox(
          "В портфолио пока пусто. Добавьте фото работ — их увидят клиенты при записи.",
          "image"
        );

    setMain(
      addButton,
      fileInput,
      items.length ? el("div", { class: "art-count" }, `Работ: ${items.length}`) : null,
      grid
    );
  }

  async function addPortfolioPhoto(file, button) {
    await busy(
      button,
      async () => {
        const uploaded = await uploadImage(file, "portfolio");
        const uploadId = uploaded && uploaded.upload_id;
        if (uploadId === undefined || uploadId === null || uploadId === "") {
          throw new Error("Не удалось загрузить фото");
        }
        await api("/api/artist/portfolio", {
          method: "POST",
          body: JSON.stringify({ upload_id: uploadId }),
        });
        toast("Фото добавлено", "ok");
        await reload();
      },
      "Загружаю…"
    );
  }

  async function removeWork(item) {
    const id = textOr(item && item.id, "");
    if (!id || id === "—") return;
    const ok = await confirm("Удалить эту работу из портфолио? Фото исчезнет из приложения.", {
      danger: true,
      okText: "Удалить",
    });
    if (!ok) return;
    await api(`/api/artist/portfolio/${encodeURIComponent(id)}`, { method: "DELETE" });
    toast("Работа удалена", "ok");
    await reload();
  }

  /* ---------------- раздел: профиль ---------------- */

  async function viewProfile(mine) {
    const data = await api("/api/artist/profile");
    if (!isCurrent(mine)) return;

    const artist = (data && data.artist) || {};
    const styles = Array.isArray(data && data.styles) ? data.styles.filter(Boolean) : [];
    state.profile = { artist, styles };
    state.artist = artist;

    const nameInput = el("input", {
      id: "art-name",
      class: "art-input",
      type: "text",
      placeholder: "Как вас зовут",
      value: plain(artist.name),
      maxlength: String(MAX_NAME),
      autocomplete: "off",
    });

    const commentInput = el("textarea", {
      id: "art-comment",
      class: "art-textarea",
      placeholder: "Пара слов о себе и стиле работы",
      maxlength: String(MAX_COMMENT),
      rows: "4",
    });
    commentInput.value = plain(artist.comment);

    const picker = photoPicker(artist.photo_url);
    const checks = checkGroup(styles, artist.styles);

    const saveBtn = btn("Сохранить профиль", "primary", () => saveProfile(), {
      block: true,
    });

    async function saveProfile() {
      const name = String(nameInput.value || "")
        .trim()
        .replace(/\s+/g, " ");
      if (!name) {
        toast("Имя не может быть пустым", "error");
        nameInput.focus();
        return;
      }
      if (name.length > MAX_NAME) {
        toast(`Имя: максимум ${MAX_NAME} символов`, "error");
        nameInput.focus();
        return;
      }
      const comment = String(commentInput.value || "").trim();
      if (comment.length > MAX_COMMENT) {
        toast(`Комментарий: максимум ${MAX_COMMENT} символов`, "error");
        commentInput.focus();
        return;
      }

      await busy(
        saveBtn,
        async () => {
          const payload = { name, comment, style_ids: checks.ids() };
          if (picker.uploadId) payload.upload_id = picker.uploadId;
          await api("/api/artist/profile", {
            method: "POST",
            body: JSON.stringify(payload),
          });
          toast("Профиль сохранён", "ok");
          await reload();
        },
        "Сохраняю…"
      );
    }

    const tgLine = artist.tg_id
      ? `Уведомления о заказах приходят в Telegram (ID ${artist.tg_id}).`
      : "Telegram не привязан — попросите администратора указать ваш Telegram ID, иначе уведомления о заказах не придут.";

    setMain(
      el(
        "div",
        { class: "art-form" },
        el(
          "div",
          { class: "art-form__block" },
          el("div", { class: "art-form__label" }, "Фото"),
          picker.node
        ),
        el(
          "div",
          { class: "art-form__block" },
          el("label", { class: "art-form__label", for: "art-name" }, "Имя"),
          nameInput
        ),
        el(
          "div",
          { class: "art-form__block" },
          el("label", { class: "art-form__label", for: "art-comment" }, "Комментарий"),
          commentInput,
          el("div", { class: "art-hint" }, "Показывается клиентам в карточке мастера.")
        ),
        el(
          "div",
          { class: "art-form__block" },
          el("div", { class: "art-form__label" }, "Стили"),
          checks.node,
          styles.length
            ? el("div", { class: "art-hint" }, "Отметьте стили, в которых работаете.")
            : el("div", { class: "art-hint" }, "Список стилей пока не заполнен администратором.")
        ),
        saveBtn,
        el("p", { class: "art-hint" }, tgLine)
      )
    );
  }

  /** Выбор фото с загрузкой в /api/upload?kind=artist. */
  function photoPicker(currentUrl) {
    const picker = { uploadId: null, node: null };
    let previewUrl = currentUrl || null;

    const preview = el("div", { class: "art-photo" });
    const paint = (loading) => {
      preview.classList.toggle("is-busy", Boolean(loading));
      preview.replaceChildren(
        ...flattenNodes([
          previewUrl
            ? el("img", { src: previewUrl, alt: "Фото мастера", loading: "lazy" })
            : el("span", { class: "art-photo__empty" }, "нет фото"),
          loading
            ? el("span", { class: "art-photo__spinner", "aria-hidden": "true" })
            : null,
        ])
      );
    };
    paint(false);

    const input = el("input", { type: "file", accept: "image/*", hidden: true });
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      input.value = "";
      if (!file) return;
      paint(true);
      uploadImage(file, "artist")
        .then((data) => {
          const uploadId = data && data.upload_id;
          if (uploadId === undefined || uploadId === null || uploadId === "") {
            throw new Error("Не удалось загрузить фото");
          }
          picker.uploadId = uploadId;
          previewUrl = (data && (data.url || data.photo_url)) || previewUrl;
          paint(false);
          toast("Фото загружено", "ok");
        })
        .catch((error) => {
          paint(false);
          toast(errMsg(error), "error");
        });
    });

    const button = btn("Заменить фото", "ghost", () => input.click(), { small: true });

    picker.node = el(
      "div",
      { class: "art-photo-field" },
      preview,
      el("div", { class: "art-photo-field__side" }, button, input)
    );
    return picker;
  }

  function checkGroup(styles, selected) {
    const selectedIds = new Set(
      (Array.isArray(selected) ? selected : [])
        .map((item) => Number(item && typeof item === "object" ? item.id : item))
        .filter((value) => Number.isFinite(value))
    );
    const pairs = [];
    const wrap = el("div", { class: "art-checks" });

    for (const style of styles) {
      const input = el("input", { type: "checkbox" });
      input.checked = selectedIds.has(Number(style.id));
      pairs.push([input, style]);
      const label = el(
        "label",
        { class: "art-check" },
        input,
        el(
          "span",
          { class: "art-check__title" },
          `${style.emoji || ""} ${style.title || ""}`.trim() || `Стиль ${style.id}`
        )
      );
      label.classList.toggle("is-on", input.checked);
      input.addEventListener("change", () => {
        label.classList.toggle("is-on", input.checked);
      });
      wrap.append(label);
    }

    return {
      node: wrap,
      ids: () =>
        pairs
          .filter(([input]) => input.checked)
          .map(([, style]) => Number(style.id)),
    };
  }

  /* ---------------- раздел: выходные ---------------- */

  async function viewDays(mine) {
    const data = await api("/api/artist/days");
    if (!isCurrent(mine)) return;

    const days = Array.isArray(data && data.days) ? data.days.filter(Boolean) : [];

    if (!days.length) {
      setMain(
        emptyBox(
          "Ближайших дней нет — график ещё не сформирован. Загляните позже.",
          "days"
        )
      );
      return;
    }

    setMain(
      el(
        "p",
        { class: "art-note" },
        "Выходной день клиенты выбрать не смогут. Переключатель сохраняется сразу."
      ),
      el(
        "div",
        { class: "art-days" },
        days.map((day) => dayRow(day))
      )
    );
  }

  function dayRow(day) {
    const off = Boolean(day && day.off);
    const date = textOr(day && day.date, "");
    const label = textOr(day && day.label, date === "—" ? "День" : date);

    const row = el("div", { class: `art-day${off ? " is-off" : ""}` });
    const group = el(
      "div",
      { class: "art-seg", role: "group", "aria-label": `Режим дня ${label}` }
    );

    const makeButton = (text, active, nextOff) => {
      const node = el(
        "button",
        {
          class: `art-seg__btn${active ? " is-active" : ""}`,
          type: "button",
          "aria-pressed": active ? "true" : "false",
        },
        text
      );
      node.addEventListener("click", (event) => {
        event.preventDefault();
        if (row.classList.contains("is-busy") || active) return;
        setDay(row, group, day, nextOff);
      });
      return node;
    };

    group.append(makeButton("Работает", !off, false), makeButton("Выходной", off, true));

    row.append(
      el(
        "div",
        { class: "art-day__main" },
        el("div", { class: "art-day__label" }, label),
        date === "—" ? null : el("div", { class: "art-day__date" }, date),
        el(
          "div",
          { class: "art-day__state" },
          off ? "Выходной" : "Работает"
        )
      ),
      group
    );

    return row;
  }

  async function setDay(row, group, day, off) {
    const label = textOr(day && day.label, textOr(day && day.date, "день"));
    row.classList.add("is-busy");
    group.setAttribute("aria-busy", "true");
    try {
      await api("/api/artist/days", {
        method: "POST",
        body: JSON.stringify({ date: day.date, off: Boolean(off) }),
      });
      day.off = Boolean(off);
      toast(off ? `${label}: выходной` : `${label}: рабочий день`, "ok");
      await reload();
    } catch (error) {
      toast(errMsg(error), "error");
    } finally {
      if (row.isConnected) {
        row.classList.remove("is-busy");
        group.setAttribute("aria-busy", "false");
      }
    }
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
    document.body.classList.add("art-lock");
    try {
      tg?.expand?.();
    } catch (error) {
      /* ignore */
    }

    state.tab = "bookings";
    state.status = "all";
    state.artist = null;
    state.profile = null;
    closeModal(true);
    renderTabs();

    const mine = bump();
    setMain(loadingBox("Проверяю доступ…"));

    try {
      const boot = await api("/api/bootstrap");
      if (!isCurrent(mine)) return;
      state.currency = (boot && boot.salon && boot.salon.currency) || DEFAULT_CURRENCY;
      if (boot && boot.is_artist === false) {
        renderNoAccess("Кабинет доступен только мастерам студии.");
        return;
      }
    } catch (error) {
      if (!isCurrent(mine)) return;
      if (error && error.status === 403) {
        renderNoAccess("Сервер не пустил: этот аккаунт не мастер студии.");
        return;
      }
      /* /api/bootstrap недоступен — решение принимают эндпоинты /api/artist/*. */
    }

    await loadTab();
  }

  window.TatuArtist = { open };
})();
