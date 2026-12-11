/* TatuBot Mini App — клиентская часть */

(() => {
  /** Цвет «хрома» Telegram берём из токена --bg, чтобы не дублировать hex в JS. */
  function cssColor(name) {
    try {
      return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    } catch (e) {
      return "";
    }
  }

  const tg = window.Telegram?.WebApp;
  if (tg) {
    tg.ready();
    tg.expand();
    const chrome = cssColor("--bg");
    if (chrome) {
      tg.setHeaderColor?.(chrome);
      tg.setBackgroundColor?.(chrome);
    }
  }

  const root = document.getElementById("app");
  const sheet = document.getElementById("sheet");
  const sheetBody = document.getElementById("sheet-body");
  const toastEl = document.getElementById("toast");

  /** Порядок записи: каталог (эскиз или своя идея) → мастер → дата и время → контакты. */
  const STEPS = 3;

  const S = {
    salon: null,
    me: null,
    isAdmin: false,
    isArtist: false,
    artist: null,
    styles: [],
    sketches: [],
    artists: [],
    activeStyle: null,
    /** Форма «своей идеи» раскрыта прямо в каталоге (отдельного шага больше нет). */
    customOpen: false,
    step: 1,
    view: 0,
    masters: null,
    mastersKey: "",
    days: null,
    daysArtist: undefined,
    day: null,
    slots: [],
    slotsDate: null,
    slotsArtist: undefined,
    time: null,
    artistIndex: 0,
    /** Идёт ли сейчас запись на консультацию (без эскиза, тот же слот мастера). */
    consultation: false,
    draft: {
      sketch: null,
      customText: "",
      uploadId: null,
      uploadUrl: null,
      artistId: null,
      artistName: "",
      name: "",
      phone: "",
      comment: "",
    },
  };

  let wantCustomFocus = false;
  let portfolioToken = 0;

  /* ---------------- утилиты ---------------- */

  const haptic = (type) => {
    try {
      tg?.HapticFeedback?.impactOccurred(type || "light");
    } catch (e) {
      /* ignore */
    }
  };

  let toastTimer = null;
  function toast(text, kind) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.classList.remove("toast--ok", "toast--error");
    if (kind === "ok" || kind === "error") toastEl.classList.add(`toast--${kind}`);
    toastEl.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("is-visible"), 2600);
  }

  function fail(error) {
    const message = error?.message || "Что-то пошло не так";
    toast(message, "error");
    haptic("heavy");
  }

  async function api(path, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (tg?.initData) headers["X-Telegram-Init-Data"] = tg.initData;
    const isForm = options.body instanceof FormData;
    if (options.body && !isForm) headers["Content-Type"] = "application/json";

    const response = await fetch(path, { ...options, headers });
    if (!response.ok) {
      let message = "Ошибка запроса";
      try {
        const data = await response.json();
        if (data?.error) message = data.error;
      } catch (e) {
        /* ignore */
      }
      throw new Error(message);
    }
    return response.json();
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
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  /**
   * Дети без «мусора» для replaceChildren: `null`, `undefined` и `false`
   * превращаются в текстовый узел "null"/"undefined" — их отбрасываем.
   * Пустые строки тоже не нужны: они дают невидимые текстовые узлы.
   */
  function cleanChildren(...children) {
    const out = [];
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      if (typeof child === "string" && child.trim() === "") continue;
      out.push(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return out;
  }

  /** replaceChildren, в который безопасно передавать условные узлы (`cond ? node : null`). */
  function fill(target, ...children) {
    target.replaceChildren(...cleanChildren(...children));
    return target;
  }

  /** Каждый mount() — новое «поколение» вьюхи, чтобы отсекать ответы устаревших запросов. */
  function mount(...children) {
    S.view += 1;
    fill(root, ...children);
    // Фиксированная CTA-панель: резервируем место под неё и поднимаем тост выше.
    const hasCta = Boolean(root.querySelector(".cta"));
    root.classList.toggle("has-cta", hasCta);
    document.body.classList.toggle("has-cta", hasCta);
    window.scrollTo({ top: 0 });
  }

  function startView(...children) {
    mount(...children);
    return S.view;
  }

  const isCurrent = (token) => S.view === token;

  function btn(text, kind, onClick, extra = {}) {
    const classes = ["btn", `btn--${kind}`];
    if (extra.small) classes.push("btn--small");
    if (extra.class) classes.push(extra.class);
    return el(
      "button",
      {
        class: classes.join(" "),
        type: "button",
        disabled: extra.disabled,
        onClick: (event) => {
          haptic("light");
          onClick?.(event);
        },
      },
      text
    );
  }

  function topbar(onBack, right) {
    return el(
      "div",
      { class: "top" },
      onBack
        ? el(
            "button",
            { class: "back", type: "button", "aria-label": "Назад", onClick: onBack },
            "←"
          )
        : el("span", { class: "logo", "aria-hidden": "true" }, ""),
      el("span", { class: "logo" }, right || "")
    );
  }

  const stepLabel = (step) => `Шаг ${step} из ${STEPS}`;

  const STEP_TITLES = ["Мастер", "Дата и время", "Контакты"];

  /** Прогресс записи: 3 сегмента + подпись «Шаг N из 3» и название шага. */
  function stepBar(step) {
    const current = Math.min(Math.max(step, 1), STEPS);
    const marks = [];
    for (let index = 1; index <= STEPS; index += 1) {
      const classes = [];
      if (index < current) classes.push("is-done");
      if (index === current) classes.push("is-active", "is-current");
      marks.push(el("span", { class: classes.join(" ") }));
    }
    return el(
      "div",
      { class: "steps" },
      el(
        "div",
        { class: "steps__head" },
        el("span", { class: "label steps__label" }, stepLabel(current)),
        el("span", { class: "steps__now" }, STEP_TITLES[current - 1] || "")
      ),
      el(
        "div",
        {
          class: "progress",
          role: "progressbar",
          "aria-valuemin": "1",
          "aria-valuemax": String(STEPS),
          "aria-valuenow": String(current),
          "aria-label": stepLabel(current),
        },
        marks
      )
    );
  }

  /** Липкая нижняя панель: главная кнопка экрана всегда под рукой. */
  function cta(...children) {
    return el("div", { class: "cta" }, el("div", { class: "cta__inner" }, children));
  }

  /** Фото с плавным появлением: .is-loaded добавляется после onload. */
  function photo(src, options = {}) {
    const classes = ["photo-fade"];
    if (options.class) classes.push(options.class);
    const img = el("img", {
      class: classes.join(" "),
      src: src || "",
      alt: options.alt || "",
      loading: options.loading || "lazy",
      decoding: "async",
    });
    const reveal = () => img.classList.add("is-loaded");
    img.addEventListener("load", reveal, { once: true });
    img.addEventListener("error", () => {
      img.classList.add("is-error");
      reveal();
    }, { once: true });
    // Картинка из кэша может не прислать load — показываем сразу.
    if (img.complete) {
      if (!img.naturalWidth) img.classList.add("is-error");
      reveal();
    }
    return img;
  }

  /** Заглушки на время загрузки, чтобы экран не «прыгал». */
  function skeleton(kind) {
    const line = (width) => el("div", { class: `skeleton-line skeleton-line--${width}` });
    if (kind === "chips") {
      return el(
        "div",
        { class: "chips", "aria-hidden": "true" },
        Array.from({ length: 5 }, () => el("span", { class: "chip skeleton-chip" }))
      );
    }
    if (kind === "days") {
      return el(
        "div",
        { class: "days", "aria-hidden": "true" },
        Array.from({ length: 5 }, () => el("span", { class: "day day--skeleton" }))
      );
    }
    if (kind === "times") {
      return el(
        "div",
        { class: "times", "aria-hidden": "true" },
        Array.from({ length: 6 }, () => el("span", { class: "time time--skeleton" }))
      );
    }
    if (kind === "master") {
      return el(
        "div",
        { class: "master master--skeleton", "aria-hidden": "true" },
        el("div", { class: "skeleton-media" }),
        el("div", { class: "master__body" }, line(60), line(90), line(40))
      );
    }
    return el(
      "div",
      { class: "grid", "aria-hidden": "true" },
      Array.from({ length: 4 }, () =>
        el(
          "div",
          { class: "sketch sketch--skeleton" },
          el("div", { class: "sketch__media skeleton-media" }),
          el("div", { class: "sketch__body" }, line(70), line(40))
        )
      )
    );
  }

  /**
   * Пустое состояние: заголовок и пояснение. Эмодзи-иконку не рисуем —
   * в Nocturne маркером служит красная точка из CSS (.empty--block::before).
   */
  function emptyState(icon, title, text) {
    return el(
      "div",
      { class: "empty empty--block" },
      icon ? el("div", { class: "empty__icon", "aria-hidden": "true" }, icon) : null,
      title ? el("div", { class: "empty__title" }, title) : null,
      text ? el("p", { class: "empty__text" }, text) : null
    );
  }

  /** Строка «иконка — подпись — значение» для карточек-сводок. */
  function metaRow(icon, key, value) {
    return el(
      "div",
      { class: "meta-row" },
      el("span", { class: "meta-row__icon", "aria-hidden": "true" }, icon),
      el("span", { class: "meta-row__key" }, key),
      el("span", { class: "meta-row__value" }, value)
    );
  }

  /**
   * Остаток эскиза из API v4. `null` — сервер старый и `quantity` не прислал
   * (тогда доступность, как раньше, определяет только `status`).
   */
  function sketchQuantity(item) {
    const raw = item?.quantity;
    if (raw === null || raw === undefined || raw === "") return null;
    const value = Number(raw);
    if (!Number.isFinite(value)) return null;
    return Math.max(0, Math.floor(value));
  }

  /**
   * Эскиз можно записать: единственный источник правды — количество (`quantity > 0`).
   * Поля нет (старый сервер) — фолбэк на `status === "available"`.
   */
  function sketchAvailable(item) {
    if (!item) return false;
    const quantity = sketchQuantity(item);
    if (quantity !== null) return quantity > 0;
    return item.status === "available";
  }

  /**
   * Остаток закончился: `quantity = 0`; у старого сервера без `quantity` —
   * любой явно присланный статус, кроме «available» (в т.ч. старый «done»).
   * Работы из галереи мастера приходят без статуса и количества — они не «закончились».
   */
  function sketchSoldOut(item) {
    if (!item) return false;
    const quantity = sketchQuantity(item);
    if (quantity !== null) return quantity <= 0;
    return typeof item.status === "string" && item.status !== "available";
  }

  /** Остаток на карточке: «1 шт.» / «N шт.» / «0 шт.», если сервер прислал количество. */
  function sketchStockText(item) {
    const quantity = sketchQuantity(item);
    if (quantity === null) return null;
    return `${quantity} шт.`;
  }

  /** Сервер отказал в записи, потому что эскиз только что закончился (400 от /api/bookings). */
  function isSoldOutError(error) {
    return /закончил|sold\s*out/i.test(String(error?.message || ""));
  }

  /**
   * Бейдж на карточке эскиза: только «Закончился» (когда остатка нет).
   * Статусов «Набит» и «Забронирован» больше нет — всё решает количество.
   */
  function sketchTag(item) {
    if (!sketchSoldOut(item)) return null;
    return el("span", { class: "tag tag--busy tag--soldout" }, "Закончился");
  }

  /**
   * Карточка эскиза — общая для каталога и галереи работ.
   * selected/check — необязательная подсветка выбранной карточки.
   */
  function sketchCard(item, options = {}) {
    const classes = ["sketch"];
    if (options.staticView) classes.push("sketch--static");
    else classes.push("sketch--tap");
    if (options.selected) classes.push("is-selected");
    // Остаток кончился: фото приглушаем через .sketch--soldout, но карточка открывается.
    if (sketchSoldOut(item)) classes.push("sketch--soldout");

    const attrs = { class: classes.join(" ") };
    attrs["data-sketch-id"] = item.id;
    if (options.onClick) {
      attrs.role = "button";
      attrs.tabindex = "0";
      attrs["aria-pressed"] = options.selected ? "true" : "false";
      attrs.onClick = options.onClick;
      attrs.onKeydown = (event) => {
        if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") {
          event.preventDefault();
          options.onClick(event);
        }
      };
    }

    const media = el(
      "div",
      { class: "sketch__media" },
      photo(item.photo_url, {
        class: "sketch__photo",
        alt: options.alt !== undefined ? options.alt : item.title || "Эскиз",
      }),
      options.tag || null,
      options.check ? el("span", { class: "sketch__check", "aria-hidden": "true" }, "✓") : null
    );

    const stockText = options.showStock === false ? null : sketchStockText(item);
    const quantity = sketchQuantity(item);
    // Последний экземпляр — акцент, «0 шт.» — приглушённый.
    const stockClass = quantity === 1 ? " is-low" : quantity === 0 ? " is-out" : "";

    const body = el(
      "div",
      { class: "sketch__body" },
      el("div", { class: "sketch__title", title: item.title || "" }, item.title),
      options.showPrice === false
        ? null
        : el("div", { class: "sketch__price" }, item.price_label),
      stockText
        ? el("div", { class: `sketch__stock${stockClass}` }, stockText)
        : null,
      options.showSize !== false && item.size
        ? el("div", { class: "sketch__meta" }, item.size)
        : null
    );

    return el("div", attrs, media, options.hideBody ? null : body);
  }

  let fieldSeq = 0;

  function field(labelText, control, hint) {
    // Подпись связываем с контролом: для «зоны референса» это вложенный file-input.
    let controlEl = null;
    if (control && /^(INPUT|TEXTAREA|SELECT)$/.test(control.tagName)) {
      controlEl = control;
    } else if (control && typeof control.querySelector === "function") {
      controlEl = control.querySelector("input, textarea, select");
    }

    let labelNode;
    if (controlEl) {
      fieldSeq += 1;
      if (!controlEl.id) controlEl.id = `field-${fieldSeq}`;
      labelNode = el("label", { class: "field__label", for: controlEl.id }, labelText);
    } else {
      labelNode = el("span", { class: "field__label" }, labelText);
    }

    return el(
      "div",
      { class: "field" },
      labelNode,
      control,
      hint ? el("p", { class: "field__hint" }, hint) : null
    );
  }

  /** Поле с местом под inline-ошибку (под полем, до подсказки). */
  function errorField(labelText, input, hint) {
    const node = field(labelText, input, hint);
    const error = el("p", { class: "field__error", hidden: true });
    const hintNode = node.querySelector(".field__hint");
    if (hintNode) node.insertBefore(error, hintNode);
    else node.append(error);
    return { node, error };
  }

  function infoCard() {
    const rows = [];
    // Иконки не рендерим: маркером строки служит красная точка из CSS.
    if (S.salon?.address) rows.push([null, "Адрес", S.salon.address]);
    if (S.salon?.phone) rows.push([null, "Телефон", S.salon.phone]);
    if (S.salon?.work) rows.push([null, "Часы", S.salon.work]);
    if (!rows.length) return null;

    return el(
      "div",
      { class: "card salon" },
      el(
        "div",
        { class: "salon__head" },
        el("span", { class: "salon__title" }, "Студия"),
        el("span", { class: "salon__note" }, "Запись онлайн")
      ),
      rows.map(([icon, key, value]) =>
        el(
          "div",
          { class: "info-row salon__row" },
          el("span", { class: "salon__icon", "aria-hidden": "true" }, icon),
          el(
            "div",
            { class: "salon__text" },
            el("span", { class: "dim salon__key" }, key),
            el("span", { class: "salon__value" }, value)
          )
        )
      )
    );
  }

  function closeSheet() {
    portfolioToken += 1;
    sheet.hidden = true;
    sheetBody.replaceChildren();
  }

  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) closeSheet();
  });

  /* ---------------- старт ---------------- */

  async function init() {
    const token = startView(el("p", { class: "dim" }, "Загружаю…"));
    try {
      const data = await api("/api/bootstrap");
      if (!isCurrent(token)) return;
      S.salon = data.salon;
      S.me = data.me;
      S.styles = Array.isArray(data.styles) ? data.styles : [];
      S.artists = Array.isArray(data.artists) ? data.artists : [];
      S.isAdmin = Boolean(data.is_admin);
      S.isArtist = Boolean(data.is_artist);
      S.artist = data.artist || null;
      if (!S.draft.name) S.draft.name = data.me?.first_name || "";
      showHome();
    } catch (error) {
      if (!isCurrent(token)) return;
      mount(
        el("h2", {}, "Не удалось открыть приложение"),
        el("p", {}, "Закройте и откройте снова. Если повторяется — напишите мастеру."),
        el("button", { class: "btn btn--ghost", onClick: () => location.reload() }, "Обновить")
      );
      fail(error);
    }
  }

  function showHome() {
    const secondary = [
      btn("Записаться на консультацию", "ghost", () => startConsultation()),
      btn("Мои записи", "ghost", () => showMy()),
    ];
    if (S.isArtist) {
      secondary.push(btn("Кабинет мастера", "ghost", () => openArtist()));
    }
    if (S.isAdmin) secondary.push(btn("Админка", "ghost", () => openAdmin()));

    const salon = infoCard();

    mount(
      topbar(null, S.me?.username ? `@${S.me.username}` : ""),
      el(
        "section",
        { class: "hero" },
        el("span", { class: "label" }, "Тату-студия"),
        el("h1", { class: "hero__title" }, S.salon?.name || "Тату-студия"),
        el(
          "p",
          { class: "hero__lead" },
          "Эскизы, мастера и запись на сеанс — без переписки и звонков."
        )
      ),
      salon,
      salon ? el("div", { class: "hr" }) : null,
      el("div", { class: "stack" }, secondary),
      cta(btn("Выбрать эскиз", "primary", () => showCatalog()))
    );
  }

  function openAdmin() {
    const admin = window.TatuAdmin;
    if (admin && typeof admin.open === "function") {
      try {
        admin.open();
        return;
      } catch (error) {
        fail(error);
        return;
      }
    }
    toast("Админка ещё не подключена");
  }

  /** Кабинет мастера: отдельный слой из artist.js. Если его ещё нет — вежливый тост. */
  function openArtist() {
    const cabinet = window.TatuArtist;
    if (cabinet && typeof cabinet.open === "function") {
      try {
        cabinet.open();
        return;
      } catch (error) {
        fail(error);
        return;
      }
    }
    toast("Кабинет мастера ещё не подключён");
  }

  /* ---------------- каталог ---------------- */

  async function showCatalog() {
    const token = startView(
      topbar(showHome, "Каталог"),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Эскизы"),
        el("p", {}, "Выберите готовую работу — или опишите свою идею.")
      ),
      skeleton("chips"),
      skeleton("grid"),
      el("p", { class: "loading-note dim" }, "Загружаю эскизы…")
    );

    try {
      if (!S.sketches.length) {
        const data = await api("/api/sketches");
        if (!isCurrent(token)) return;
        S.sketches = Array.isArray(data.items) ? data.items : [];
      }
    } catch (error) {
      if (!isCurrent(token)) return;
      fail(error);
    }

    if (!isCurrent(token)) return;
    renderCatalog();
  }

  /** «Своя идея» готова к продолжению: описание от 10 символов или прикреплённый референс. */
  function customIdeaReady() {
    return (
      (S.draft.customText || "").trim().length >= 10 || Boolean(S.draft.uploadId)
    );
  }

  /**
   * Форма «своей идеи» — раскрывается прямо в каталоге «Эскизы».
   * Возвращает узел и поле описания (нужно для фокуса после раскрытия).
   */
  function customIdeaForm(sync) {
    const counter = el("span", { class: "field__count" }, "");
    const hint = el("p", { class: "hint", role: "status" }, "");

    function updateHint() {
      const length = (S.draft.customText || "").trim().length;
      counter.textContent = `${Math.min(length, 999)}/10`;
      counter.classList.toggle("is-ok", length >= 10);

      let text =
        "Опишите идею своими словами (от 10 символов) — можно прикрепить референс.";
      if (length >= 10) text = "Описания достаточно — жмите «Далее».";
      else if (S.draft.uploadId) text = "Референс прикреплён — можно продолжать.";
      hint.textContent = text;
      hint.classList.toggle("is-ready", customIdeaReady());
    }

    const textarea = el("textarea", {
      class: "textarea",
      rows: "4",
      placeholder: "Сюжет, стиль, размер и место на теле",
      onInput: (event) => {
        S.draft.customText = event.target.value;
        updateHint();
        sync?.();
      },
    });
    textarea.value = S.draft.customText || "";

    const uploadVisual = () =>
      S.draft.uploadUrl
        ? el("img", { src: S.draft.uploadUrl, alt: "Референс" })
        : el("span", { class: "upload__icon", "aria-hidden": "true" }, "+");

    const uploadPreview = el("div", { class: "upload__preview" }, uploadVisual());
    const uploadTitle = el(
      "span",
      { class: "upload__title" },
      S.draft.uploadUrl ? "Референс прикреплён" : "Прикрепить референс"
    );
    const uploadHint = el(
      "span",
      { class: "upload__hint" },
      S.draft.uploadUrl ? "Нажмите, чтобы заменить" : "Фото идеи или пример — по желанию"
    );

    const fileInput = el("input", {
      type: "file",
      accept: "image/*",
      hidden: true,
      onChange: async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        try {
          const form = new FormData();
          form.append("photo", file);
          const data = await api("/api/upload", { method: "POST", body: form });
          S.draft.uploadId = data.upload_id;
          S.draft.uploadUrl = data.url;
          fill(uploadPreview, uploadVisual());
          uploadLabel.classList.add("is-filled");
          uploadTitle.textContent = "Референс прикреплён";
          uploadHint.textContent = "Нажмите, чтобы заменить";
          event.target.value = "";
          toast("Референс прикреплён", "ok");
          updateHint();
          sync?.();
        } catch (error) {
          fail(error);
        }
      },
    });

    const uploadLabel = el(
      "label",
      { class: `upload ${S.draft.uploadUrl ? "is-filled" : ""}`.trim() },
      uploadPreview,
      el("span", { class: "upload__text" }, uploadTitle, uploadHint),
      fileInput
    );

    const descField = field(
      "Описание",
      textarea,
      "Минимум 10 символов: сюжет, стиль, размер, место на теле."
    );
    descField.append(el("div", { class: "field__foot" }, counter));

    const node = el(
      "section",
      { class: "custom-idea" },
      el("h2", { class: "section-title" }, "Своя идея"),
      descField,
      field("Референс", uploadLabel),
      hint
    );

    updateHint();
    return { node, textarea };
  }

  function renderCatalog() {
    const chips = el(
      "div",
      { class: "chips chips--styles", role: "group", "aria-label": "Фильтр по стилю" },
      el(
        "button",
        {
          class: `chip ${S.activeStyle === null ? "is-active" : ""}`,
          type: "button",
          "aria-pressed": S.activeStyle === null ? "true" : "false",
          onClick: () => {
            S.activeStyle = null;
            renderCatalog();
          },
        },
        "Все"
      ),
      S.styles.map((style) =>
        el(
          "button",
          {
            class: `chip ${S.activeStyle === style.id ? "is-active" : ""}`,
            type: "button",
            "aria-pressed": S.activeStyle === style.id ? "true" : "false",
            onClick: () => {
              S.activeStyle = style.id;
              renderCatalog();
            },
          },
          `${style.emoji || ""} ${style.title}`.trim()
        )
      )
    );

    const items = S.sketches.filter(
      (item) => S.activeStyle === null || item.style_id === S.activeStyle
    );

    const grid = items.length
      ? el(
          "div",
          { class: "grid" },
          items.map((item) =>
            sketchCard(item, {
              onClick: () => openSketch(item),
              tag: sketchTag(item),
            })
          )
        )
      : emptyState(
          null,
          "В этом стиле пока нет работ",
          "Выберите другой стиль — или опишите свою идею, и мы подберём мастера."
        );

    let nextButton = null;

    function refreshReady() {
      if (nextButton) nextButton.disabled = !customIdeaReady();
    }

    const custom = S.customOpen ? customIdeaForm(refreshReady) : null;

    /** «Далее» из каталога: своя идея уже выбрана, идём на шаг мастера. */
    function startCustomBooking() {
      if (!customIdeaReady()) return;
      S.consultation = false;
      setSketch(null);
      S.customOpen = false;
      S.step = 1;
      renderBooking();
    }

    const actions = [];
    if (S.customOpen) {
      nextButton = btn("Далее", "primary", startCustomBooking, {
        disabled: !customIdeaReady(),
      });
      actions.push(nextButton);
      actions.push(
        btn("Свернуть", "ghost", () => {
          S.customOpen = false;
          renderCatalog();
        })
      );
    } else {
      actions.push(
        btn("Своя идея", "ghost", () => {
          S.customOpen = true;
          wantCustomFocus = true;
          renderCatalog();
        })
      );
    }

    mount(
      topbar(showHome, "Каталог"),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Эскизы"),
        el("p", {}, "Выберите готовую работу — или опишите свою идею.")
      ),
      chips,
      grid,
      custom ? custom.node : null,
      cta(...actions)
    );

    if (wantCustomFocus) {
      wantCustomFocus = false;
      if (custom) {
        try {
          custom.textarea.focus({ preventScroll: true });
          custom.textarea.scrollIntoView({ block: "center", behavior: "smooth" });
        } catch (e) {
          /* ignore */
        }
      }
    }
  }

  function openSketch(item) {
    haptic("light");
    const available = sketchAvailable(item);
    const soldOut = sketchSoldOut(item);
    const quantity = sketchQuantity(item);

    // «В наличии: N шт.» либо «Закончился». Строку показываем, только если сервер
    // прислал количество (старый API без `quantity` — смотрим на статус).
    const stockRow =
      quantity === null
        ? null
        : el(
            "div",
            { class: "info-row" },
            el("span", { class: "dim" }, soldOut ? "Наличие" : "В наличии"),
            el(
              "span",
              { class: `sheet__stock${soldOut ? " is-out" : ""}`.trim() },
              soldOut ? "Закончился" : `${quantity} шт.`
            )
          );

    // Карточка открывается и у закончившегося эскиза — записаться можно только при остатке > 0.
    const action = available
      ? btn("Записаться на этот эскиз", "primary", () => {
          S.consultation = false;
          setSketch(item);
          closeSheet();
          S.customOpen = false;
          S.step = 1;
          renderBooking();
        })
      : btn("Эскиз закончился", "ghost", () => {}, { disabled: true });

    fill(
      sheetBody,
      el("div", { class: "sheet__grab" }),
      el(
        "div",
        { class: "sheet__photo-wrap" },
        photo(item.photo_url, {
          class: "sheet__photo",
          alt: item.title,
          loading: "eager",
        }),
        sketchTag(item)
      ),
      el("h2", { class: "sheet__title" }, item.title),
      item.description ? el("p", { class: "sheet__desc" }, item.description) : null,
      el(
        "div",
        { class: "card sheet__specs" },
        el(
          "div",
          { class: "info-row" },
          el("span", { class: "dim" }, "Цена"),
          el("span", { class: "accent sheet__price" }, item.price_label)
        ),
        item.size
          ? el(
              "div",
              { class: "info-row" },
              el("span", { class: "dim" }, "Размер"),
              el("span", {}, item.size)
            )
          : null,
        stockRow
      ),
      soldOut
        ? el(
            "p",
            { class: "sheet__note" },
            "Эскиз закончился. Выберите другой эскиз — или опишите свою идею."
          )
        : null,
      el("div", { class: "hr" }),
      el("div", { class: "sheet__actions" }, action)
    );

    sheet.hidden = false;
  }

  /* ---------------- запись: поток ---------------- */

  /** Смена эскиза сбрасывает зависимые от стиля выборы (мастер/дата/время). */
  /** «Записаться на консультацию»: эскиз не нужен, дальше — мастер, дата/время, контакты. */
  function startConsultation() {
    S.consultation = true;
    setSketch(null);
    S.customOpen = false;
    S.draft.customText = "";
    S.draft.uploadId = null;
    S.draft.uploadUrl = null;
    S.step = 1;
    S.artistIndex = 0;
    renderBooking();
  }

  function setSketch(item) {
    const previousId = S.draft.sketch?.id ?? null;
    S.draft.sketch = item || null;
    const nextId = S.draft.sketch?.id ?? null;
    if (previousId === nextId) return;

    S.masters = null;
    S.mastersKey = "";
    S.artistIndex = 0;
    S.draft.artistId = null;
    S.draft.artistName = "";
    resetSchedule();
  }

  function resetSchedule() {
    S.day = null;
    S.time = null;
    S.slots = [];
    S.slotsDate = null;
    S.slotsArtist = undefined;
  }

  function renderBooking() {
    if (S.step === 1) return showMasterStep();
    if (S.step === 2) return showDateStep();
    return showContactsStep();
  }

  /**
   * Возврат в каталог «Эскизы»: выбранный эскиз сбрасываем (иначе шаг мастера
   * покажет старый выбор), кэш каталога `S.sketches` не трогаем. Если запись
   * начиналась со «своей идеи» — форма снова раскрывается с введённым текстом.
   */
  function backToCatalog() {
    const hadSketch = Boolean(S.draft.sketch);
    setSketch(null);
    if (hadSketch) {
      S.customOpen = false;
      S.draft.customText = "";
      S.draft.uploadId = null;
      S.draft.uploadUrl = null;
    } else if (customIdeaReady()) {
      S.customOpen = true;
    }
    S.step = 1;
    S.artistIndex = 0;
    showCatalog();
  }

  function bookingHeader(title) {
    return topbar(() => {
      // Шаг 1 (мастер) — обратно в каталог со сбросом выбора.
      if (S.step <= 1) {
        if (S.consultation) {
          S.consultation = false;
          showHome();
          return;
        }
        backToCatalog();
        return;
      }
      S.step -= 1;
      renderBooking();
    }, title);
  }

  /* ----- шаг 1: мастер ----- */

  function mastersKey() {
    const styleId = S.draft.sketch?.style_id;
    return styleId ? `style:${styleId}` : "all";
  }

  async function loadMasters(force = false) {
    const key = mastersKey();
    if (!force && S.masters && S.mastersKey === key) return S.masters;

    const styleId = S.draft.sketch?.style_id;
    const path = styleId
      ? `/api/artists?style_id=${encodeURIComponent(styleId)}`
      : "/api/artists";
    const data = await api(path);
    const list = Array.isArray(data?.artists)
      ? data.artists
      : Array.isArray(data?.items)
        ? data.items
        : [];

    S.masters = list;
    S.mastersKey = key;

    if (S.draft.artistId && !list.some((artist) => artist.id === S.draft.artistId)) {
      S.draft.artistId = null;
      S.draft.artistName = "";
      resetSchedule();
    }
    return list;
  }

  async function showMasterStep() {
    const token = startView(
      bookingHeader("Мастер"),
      stepBar(1),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Кто делает?"),
        el("p", {}, "Подбираю мастера под вашу работу…")
      ),
      skeleton("master"),
      el("p", { class: "loading-note dim" }, "Подбираю мастера…")
    );

    let list;
    try {
      list = await loadMasters();
    } catch (error) {
      if (!isCurrent(token) || S.step !== 1) return;
      fail(error);
      mount(
        bookingHeader("Мастер"),
        stepBar(1),
        el(
          "div",
          { class: "page-head" },
          el("h1", {}, "Мастера не загрузились"),
          el("p", {}, error?.message || "Проверьте связь и попробуйте снова.")
        ),
        el(
          "div",
          { class: "stack" },
          btn("Повторить", "primary", async () => {
            try {
              await loadMasters(true);
              renderBooking();
            } catch (repeatError) {
              fail(repeatError);
            }
          }),
          btn("Назад", "ghost", () => {
            backToCatalog();
          })
        )
      );
      return;
    }

    if (!isCurrent(token) || S.step !== 1) return;
    renderMasterStep(list);
  }

  function artistStyles(artist) {
    if (Array.isArray(artist?.styles)) return artist.styles;
    const fromBootstrap = S.artists.find((item) => item.id === artist?.id);
    return Array.isArray(fromBootstrap?.styles) ? fromBootstrap.styles : [];
  }

  function styleTitle(styleId) {
    return S.styles.find((style) => style.id === styleId)?.title || "";
  }

  function chooseMaster(artist) {
    const changed = S.draft.artistId !== artist.id;
    S.draft.artistId = artist.id;
    S.draft.artistName = artist.name;
    if (changed) resetSchedule();
    S.step = 2;
    renderBooking();
  }

  function renderNoMasters() {
    const sketch = S.draft.sketch;
    const title = sketch ? styleTitle(sketch.style_id) : "";
    const hasSketch = Boolean(sketch);

    mount(
      bookingHeader("Мастер"),
      stepBar(1),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, hasSketch ? "У этого стиля пока нет мастеров" : "Мастеров пока нет"),
        el(
          "p",
          {},
          hasSketch
            ? `Стиль «${title || "выбранного эскиза"}» пока не закреплён ни за одним мастером. Выберите другую работу — и мы подберём мастера.`
            : "Мы ещё не добавили мастеров. Загляните позже или напишите нам в Telegram."
        )
      ),
      emptyState(
        null,
        hasSketch ? "Выберите другую работу" : "Список мастеров пуст",
        hasSketch
          ? "В каталоге есть работы, под которые уже закреплены мастера."
          : "Как только мастера появятся, они будут здесь."
      ),
      el(
        "div",
        { class: "stack" },
        btn("Выбрать другую работу", "primary", () => {
          backToCatalog();
        }),
        hasSketch
          ? btn("Своя идея, любой мастер", "ghost", () => {
              setSketch(null);
              renderBooking();
            })
          : null,
        btn("На главную", "ghost", () => showHome())
      )
    );
  }

  function renderMasterStep(list) {
    const masters = list || [];
    if (!masters.length) {
      renderNoMasters();
      return;
    }

    let index = Math.max(0, Math.min(S.artistIndex, masters.length - 1));
    S.artistIndex = index;

    // Стрелки меняют только карточку мастера — вся страница не перезагружается.
    const cardHost = el("div", { class: "master" });
    const animHost = el("div", { class: "master__anim" }, cardHost);
    const counter = el("span", { class: "pager__counter", "aria-live": "polite" }, "");

    function go(delta) {
      const next = index + delta;
      if (next < 0 || next >= masters.length) return;
      index = next;
      S.artistIndex = index;
      haptic("light");
      paintMaster(delta);
    }

    const prevBtn = el(
      "button",
      {
        class: "pager__btn",
        type: "button",
        "aria-label": "Предыдущий мастер",
        onClick: () => go(-1),
      },
      "←"
    );
    const nextBtn = el(
      "button",
      {
        class: "pager__btn",
        type: "button",
        "aria-label": "Следующий мастер",
        onClick: () => go(1),
      },
      "→"
    );

    const worksBtn = btn("Работы", "ghost", () => openPortfolio(masters[index]), {
      class: "master__works",
    });
    const actionBtn = btn("Выбрать этого мастера", "primary", () =>
      chooseMaster(masters[index])
    );

    function stylesRowFor(artist) {
      const styles = artistStyles(artist);
      if (!styles.length) return null;
      return el(
        "div",
        { class: "chips master__styles" },
        styles.map((style) => {
          const emoji = S.styles.find((item) => item.id === style.id)?.emoji || "";
          return el(
            "span",
            { class: "chip chip--static" },
            `${emoji} ${style.title || ""}`.trim()
          );
        })
      );
    }

    function paintMaster(direction) {
      const artist = masters[index];
      const chosen = S.draft.artistId === artist.id;

      const photoNode = artist.photo_url
        ? photo(artist.photo_url, {
            class: "master__photo",
            alt: artist.name,
            loading: "eager",
          })
        : el(
            "div",
            { class: "master__photo master__photo--empty" },
            el("span", {}, "фото скоро появится")
          );

      cardHost.replaceChildren(
        el("div", { class: "master__media" }, photoNode),
        el(
          "div",
          { class: "master__body" },
          el(
            "div",
            { class: "master__head" },
            el("div", { class: "master__name" }, artist.name),
            chosen ? el("span", { class: "master__chosen" }, "✓ Выбран") : null
          ),
          artist.comment ? el("div", { class: "master__comment" }, artist.comment) : null,
          stylesRowFor(artist)
        )
      );

      counter.textContent = `${index + 1} / ${masters.length}`;
      prevBtn.disabled = index === 0;
      nextBtn.disabled = index >= masters.length - 1;
      actionBtn.textContent = chosen ? "Продолжить" : "Выбрать этого мастера";

      // Перезапускаем анимацию появления с нужной стороны.
      animHost.classList.remove("master__anim--next", "master__anim--prev");
      if (direction) {
        void animHost.offsetWidth;
        animHost.classList.add(direction > 0 ? "master__anim--next" : "master__anim--prev");
      }
    }

    mount(
      bookingHeader("Мастер"),
      stepBar(1),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Кто делает?"),
        el(
          "p",
          {},
          S.draft.sketch
            ? `Мастера, которые делают «${S.draft.sketch.title}».`
            : "Мастера, которые возьмут вашу идею."
        )
      ),
      el(
        "div",
        { class: "master-stage" },
        el("div", { class: "carousel" }, animHost),
        el("div", { class: "pager" }, prevBtn, counter, nextBtn)
      ),
      worksBtn,
      el("div", { class: "hr" }),
      cta(actionBtn)
    );

    paintMaster(0);
  }

  /** Подписи-заглушки не считаем подписью: пустая строка или «без имени»/«без названия» → фото без текста. */
  const EMPTY_TITLES = new Set([
    "без имени",
    "без названия",
    "без подписи",
    "no title",
    "untitled",
    "-",
    "—",
  ]);

  function portfolioTitle(item) {
    const raw = String(item?.title ?? "").trim();
    if (!raw) return "";
    if (EMPTY_TITLES.has(raw.toLowerCase())) return "";
    return raw;
  }

  async function openPortfolio(artist) {
    haptic("light");
    const token = ++portfolioToken;

    const header = (title) =>
      el(
        "div",
        { class: "booking__top sheet__head" },
        el("h2", {}, title),
        el("button", { class: "btn btn--ghost btn--small", type: "button", onClick: closeSheet }, "Закрыть")
      );

    fill(
      sheetBody,
      el("div", { class: "sheet__grab" }),
      header("Работы"),
      el(
        "p",
        { class: "loading-note dim" },
        `Загружаю работы ${artist.name}…`
      ),
      skeleton("grid")
    );
    sheet.hidden = false;

    let items = [];
    let requestError = null;
    try {
      const data = await api(`/api/portfolio?artist_id=${encodeURIComponent(artist.id)}`);
      items = Array.isArray(data?.items) ? data.items : [];
    } catch (error) {
      requestError = error;
    }

    if (token !== portfolioToken) return;
    if (requestError) fail(requestError);

    const content = items.length
      ? el(
          "div",
          { class: "grid portfolio" },
          items.map((item) => {
            const title = portfolioTitle(item);
            return sketchCard(item, {
              staticView: true,
              hideBody: !title,
              showPrice: false,
              showSize: false,
              alt: title || "Работа мастера",
            });
          })
        )
      : emptyState(null, "Пока нет работ", `Работы мастера ${artist.name} скоро появятся.`);

    fill(sheetBody, el("div", { class: "sheet__grab" }), header("Работы"), content);
  }

  /* ----- шаг 2: дата и время ----- */

  async function loadDays(force = false) {
    const artistId = S.draft.artistId ?? null;
    if (!force && S.days && S.daysArtist === artistId) return S.days;

    const path = artistId
      ? `/api/days?artist_id=${encodeURIComponent(artistId)}`
      : "/api/days";
    const data = await api(path);
    const list = Array.isArray(data?.days) ? data.days : [];

    S.days = list;
    S.daysArtist = artistId;

    if (S.day && !list.some((item) => item.date === S.day && item.available)) {
      S.day = null;
      S.time = null;
    }
    return list;
  }

  async function loadSlots(force = false) {
    if (!S.day) return [];
    const date = S.day;
    const artistId = S.draft.artistId ?? null;
    if (!force && S.slotsDate === date && S.slotsArtist === artistId) {
      return S.slots;
    }

    const query = new URLSearchParams({ date });
    if (artistId) query.set("artist_id", String(artistId));

    const data = await api(`/api/slots?${query.toString()}`);
    const list = Array.isArray(data?.slots) ? data.slots : [];

    // Пока шёл запрос, день могли сменить — свежий кэш не затираем.
    if (S.day === date && (S.draft.artistId ?? null) === artistId) {
      S.slots = list;
      S.slotsDate = date;
      S.slotsArtist = artistId;
      if (S.time && !list.includes(S.time)) S.time = null;
    }
    return list;
  }

  async function showDateStep() {
    const token = startView(
      bookingHeader("Дата и время"),
      stepBar(2),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Когда удобно?"),
        el("p", {}, "Смотрю свободные дни…")
      ),
      skeleton("days"),
      el("p", { class: "loading-note dim" }, "Смотрю свободные дни…")
    );

    let days;
    try {
      days = await loadDays();
    } catch (error) {
      if (!isCurrent(token) || S.step !== 2) return;
      fail(error);
      mount(
        bookingHeader("Дата и время"),
        stepBar(2),
        el(
          "div",
          { class: "page-head" },
          el("h1", {}, "Дни не загрузились"),
          el("p", {}, error?.message || "Попробуйте ещё раз.")
        ),
        el(
          "div",
          { class: "stack" },
          btn("Повторить", "primary", () => renderBooking()),
          btn("Назад", "ghost", () => {
            S.step = 1;
            renderBooking();
          })
        )
      );
      return;
    }

    if (!isCurrent(token) || S.step !== 2) return;
    renderDateStep(days);
  }

  function dayParts(day) {
    const label = String(day?.label || "");
    const parts = label.split(",");
    return {
      date: (parts[0] || "").trim() || String(day?.date || ""),
      weekday: (parts[1] || "").trim(),
    };
  }

  function prettyDate(date) {
    const day = (S.days || []).find((item) => item.date === date);
    return day?.long || day?.label || date || "—";
  }

  /**
   * Дата и время одним экраном: выбрали день — ниже появилось свободное время
   * этого дня. Пока день не выбран, времени нет и «Далее» неактивна.
   */
  function renderDateStep(days) {
    const list = (days || []).filter(Boolean);
    // Поколение вьюхи: фиксируем после mount(), иначе ответ слотов придёт «не в ту» вьюху.
    let generation = S.view;
    const dayNodes = [];
    let timeNodes = [];
    let nextButton = null;
    let slotsSeq = 0;
    let slotsBusy = false;
    let slotsError = null;

    function paintDays() {
      dayNodes.forEach(({ node, day }) => {
        const active = S.day === day.date;
        node.classList.toggle("is-active", active);
        node.setAttribute("aria-pressed", active ? "true" : "false");
      });
    }

    function paintTimes() {
      timeNodes.forEach(({ node, slot }) => {
        const active = S.time === slot;
        node.classList.toggle("is-active", active);
        node.setAttribute("aria-pressed", active ? "true" : "false");
      });
    }

    function refreshReady() {
      if (nextButton) nextButton.disabled = !(S.day && S.time);
    }

    const timeHost = el("div", { class: "times-host" });

    /** Содержимое блока времени: подсказка / загрузка / ошибка / пусто / слоты. */
    function timeArea() {
      if (!S.day) {
        return [
          el(
            "p",
            { class: "times-note" },
            "Сначала выберите день — покажем свободное время."
          ),
        ];
      }
      if (slotsBusy) {
        return [
          skeleton("times"),
          el("p", { class: "loading-note dim" }, "Смотрю свободное время…"),
        ];
      }
      if (slotsError) {
        return [
          el(
            "p",
            { class: "times-note times-note--error" },
            slotsError?.message || "Время не загрузилось."
          ),
          el(
            "div",
            { class: "stack times-retry" },
            btn("Повторить", "ghost", () => requestSlots(S.day, true))
          ),
        ];
      }
      if (!S.slots.length) {
        return [
          emptyState(
            null,
            "На этот день всё занято",
            "Выберите другой день — там могут быть места."
          ),
        ];
      }

      timeNodes = [];
      return [
        el(
          "div",
          { class: "times times--live", role: "group", "aria-label": "Выберите время" },
          S.slots.map((slot) => {
            const node = el(
              "button",
              {
                class: "time",
                type: "button",
                "aria-pressed": S.time === slot ? "true" : "false",
                "aria-label": `Время ${slot}`,
                onClick: () => {
                  haptic("light");
                  S.time = slot;
                  paintTimes();
                  refreshReady();
                },
              },
              el("span", { class: "time__value" }, slot)
            );
            timeNodes.push({ node, slot });
            return node;
          })
        ),
      ];
    }

    function renderTimes() {
      fill(timeHost, timeArea());
      paintTimes();
      refreshReady();
    }

    /** Запрос свободного времени дня; ответ устаревшего дня просто не рисуем. */
    async function requestSlots(date, force) {
      if (!date) return;
      const seq = ++slotsSeq;
      slotsBusy = true;
      slotsError = null;
      renderTimes();

      try {
        await loadSlots(force !== false);
      } catch (error) {
        if (seq !== slotsSeq) return;
        slotsBusy = false;
        slotsError = error;
        renderTimes();
        return;
      }

      if (seq !== slotsSeq || S.day !== date || S.step !== 2 || S.view !== generation) {
        return;
      }
      slotsBusy = false;
      slotsError = null;
      renderTimes();
    }

    /** Выбор дня: выбранное время сбрасывается, слоты дня перезагружаются. */
    function selectDay(day) {
      haptic("light");
      if (S.day === day.date) return;
      S.day = day.date;
      S.time = null;
      S.slots = [];
      S.slotsDate = null;
      S.slotsArtist = undefined;
      paintDays();
      refreshReady();
      requestSlots(S.day, true);
    }

    const dayChips = el(
      "div",
      { class: "days days--dates", role: "group", "aria-label": "Выберите день" },
      list.map((day) => {
        const parts = dayParts(day);
        const node = el(
          "button",
          {
            class: `day ${day.available ? "day--free" : "day--busy"}`,
            type: "button",
            disabled: !day.available,
            "aria-pressed": S.day === day.date ? "true" : "false",
            "aria-label": [parts.date, parts.weekday, day.available ? "есть места" : "нет мест"]
              .filter(Boolean)
              .join(", "),
            onClick: () => selectDay(day),
          },
          el("span", { class: "day__weekday" }, parts.weekday),
          el("span", { class: "day__date" }, parts.date),
          day.available ? null : el("span", { class: "day__note" }, "нет мест")
        );
        dayNodes.push({ node, day });
        return node;
      })
    );

    const nothingFree = list.length ? !list.some((day) => day.available) : true;

    nextButton = btn(
      "Далее",
      "primary",
      () => {
        if (!S.day || !S.time) return;
        S.step = 3;
        renderBooking();
      },
      { disabled: !(S.day && S.time) }
    );

    // День выбран с прошлого захода, а кэша времени нет — покажем скелетон.
    if (S.day && S.slotsDate !== S.day) slotsBusy = true;

    mount(
      bookingHeader("Дата и время"),
      stepBar(2),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Когда удобно?"),
        el("p", {}, `${S.draft.artistName || "Мастер"} · выберите день и время`)
      ),
      dayChips,
      nothingFree
        ? emptyState(
            null,
            "Свободных дней нет",
            "Попробуйте другого мастера — или напишите нам в Telegram."
          )
        : null,
      nothingFree
        ? el(
            "div",
            { class: "stack" },
            btn("Выбрать другого мастера", "ghost", () => {
              S.step = 1;
              renderBooking();
            })
          )
        : null,
      nothingFree ? null : el("h2", { class: "section-title" }, "Свободное время"),
      nothingFree ? null : timeHost,
      cta(nextButton)
    );

    paintDays();
    renderTimes();

    // mount() увеличил S.view — дальше ответы слотов валидны только для этой вьюхи.
    generation = S.view;
    if (S.day && S.slotsDate !== S.day) requestSlots(S.day, true);
  }

  /* ----- шаг 3: контакты ----- */

  function summaryCard() {
    const rows = [];
    const sketch = S.draft.sketch;

    // Маркеры строк — красные точки из CSS, без эмодзи.
    if (S.consultation) {
      rows.push([null, "Тип", "Консультация"]);
    } else {
      rows.push([null, "Работа", sketch ? `«${sketch.title}»` : "Своя идея"]);
    }

    if (!sketch && !S.consultation) {
      const text = (S.draft.customText || "").trim();
      if (text) {
        rows.push([null, "Идея", text.length > 70 ? `${text.slice(0, 70)}…` : text]);
      } else if (S.draft.uploadId) {
        rows.push([null, "Идея", "референс прикреплён"]);
      }
    }

    rows.push([null, "Мастер", S.draft.artistName || "любой свободный"]);
    rows.push([null, "Когда", `${prettyDate(S.day)}, ${S.time || "—"}`]);

    return el(
      "div",
      { class: "card summary" },
      el(
        "div",
        { class: "summary__head" },
        el("span", { class: "summary__label" }, "Сводка записи"),
        el("span", { class: "summary__badge" }, "Проверьте")
      ),
      rows.map(([icon, key, value]) =>
        el(
          "div",
          { class: "info-row summary__row" },
          el("span", { class: "summary__icon", "aria-hidden": "true" }, icon),
          el(
            "div",
            { class: "summary__text" },
            el("span", { class: "dim summary__key" }, key),
            el("span", { class: "summary__value" }, value)
          )
        )
      )
    );
  }

  function showContactsStep() {
    if (!S.day || !S.time) {
      S.step = S.day ? 2 : 1;
      return renderBooking();
    }

    const nameOk = () => (S.draft.name || "").trim().length >= 2;
    const phoneOk = () => (S.draft.phone || "").replace(/\D/g, "").length >= 10;

    let submitButton = null;
    let sending = false;

    function refreshReady() {
      if (!submitButton || sending) return;
      submitButton.disabled = !(nameOk() && phoneOk());
    }

    /** Inline-ошибка поля: красная подпись + акцентная рамка, без alert. */
    function showFieldError(input, error, message) {
      const invalid = Boolean(message);
      error.hidden = !invalid;
      error.textContent = invalid ? message : "";
      input.classList.toggle("is-invalid", invalid);
      if (invalid) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
      return invalid;
    }

    const nameInput = el("input", {
      class: "input",
      placeholder: "Иван Петров",
      autocomplete: "name",
      enterkeyhint: "next",
      onInput: (event) => {
        S.draft.name = event.target.value;
        refreshReady();
        if (nameInput.dataset.touched === "true") validateName();
      },
      onBlur: () => {
        nameInput.dataset.touched = "true";
        validateName();
      },
    });
    nameInput.value = S.draft.name || "";

    const phoneInput = el("input", {
      class: "input",
      placeholder: "+7 900 123-45-67",
      inputmode: "tel",
      autocomplete: "tel",
      enterkeyhint: "done",
      onInput: (event) => {
        S.draft.phone = event.target.value;
        refreshReady();
        if (phoneInput.dataset.touched === "true") validatePhone();
      },
      onBlur: () => {
        phoneInput.dataset.touched = "true";
        validatePhone();
      },
    });
    phoneInput.value = S.draft.phone || "";

    const nameField = errorField("Имя", nameInput, "Как к вам обращаться");
    const phoneField = errorField("Телефон", phoneInput, "Для подтверждения записи");

    function validateName() {
      return showFieldError(
        nameInput,
        nameField.error,
        nameOk() ? "" : "Минимум 2 символа — как к вам обращаться"
      );
    }

    function validatePhone() {
      return showFieldError(
        phoneInput,
        phoneField.error,
        phoneOk() ? "" : "Проверьте номер: нужно минимум 10 цифр"
      );
    }

    const commentInput = el("textarea", {
      class: "textarea",
      rows: "3",
      placeholder: "Место на теле, пожелания, аллергии",
      onInput: (event) => {
        S.draft.comment = event.target.value;
      },
    });
    commentInput.value = S.draft.comment || "";

    submitButton = btn(
      "Записаться",
      "primary",
      async (event) => {
        if (sending) return;
        nameInput.dataset.touched = "true";
        phoneInput.dataset.touched = "true";
        const nameInvalid = validateName();
        const phoneInvalid = validatePhone();
        if (nameInvalid || phoneInvalid) {
          toast("Проверьте имя и телефон", "error");
          try {
            (nameInvalid ? nameInput : phoneInput).focus();
          } catch (e) {
            /* ignore */
          }
          return;
        }

        const target = event.currentTarget;
        sending = true;
        target.disabled = true;
        target.textContent = "Отправляю…";

        try {
          const payload = {
            sketch_id: S.draft.sketch?.id ?? null,
            artist_id: S.draft.artistId ?? null,
            date: S.day,
            time: S.time,
            name: (S.draft.name || "").trim(),
            phone: (S.draft.phone || "").trim(),
            comment: (S.draft.comment || "").trim(),
            custom_text: S.draft.sketch ? "" : (S.draft.customText || "").trim(),
            // референс относится только к «своей идее»: для эскиза работа задана эскизом
            upload_id: S.draft.sketch ? null : S.draft.uploadId || null,
          };
          const data = S.consultation
            ? await api("/api/consultations", {
                method: "POST",
                body: JSON.stringify({
                  artist_id: payload.artist_id,
                  date: payload.date,
                  time: payload.time,
                  name: payload.name,
                  phone: payload.phone,
                  comment: payload.comment,
                }),
              })
            : await api("/api/bookings", {
                method: "POST",
                body: JSON.stringify(payload),
              });
          showSuccess(data);
        } catch (error) {
          // Эскиз только что закончился (отмена/другая запись): кэш каталога устарел.
          if (isSoldOutError(error)) {
            S.sketches = [];
            toast("Эскиз закончился — выберите другой", "error");
            haptic("heavy");
            if (S.draft.sketch) {
              // Выбранной работы больше нет: возвращаем в каталог за новым эскизом.
              backToCatalog();
              return;
            }
          } else {
            fail(error);
          }
          sending = false;
          target.textContent = "Записаться";
          refreshReady();
        }
      },
      { disabled: true }
    );

    mount(
      bookingHeader("Подтверждение"),
      stepBar(3),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Проверьте запись"),
        el("p", {}, "Всё верно? Осталось оставить контакты для связи.")
      ),
      summaryCard(),
      el("div", { class: "hr" }),
      el("h2", { class: "section-title" }, "Контакты"),
      nameField.node,
      phoneField.node,
      field("Комментарий", commentInput, "Необязательно"),
      cta(submitButton)
    );

    // Если имя уже сохранено с прошлой записи — ошибку не показываем сразу.
    refreshReady();
  }

  function showSuccess(data) {
    const isConsultation = S.consultation || data?.kind === "consultation";
    const keepName = S.draft.name;
    const keepPhone = S.draft.phone;
    S.consultation = false;

    S.draft = {
      sketch: null,
      customText: "",
      uploadId: null,
      uploadUrl: null,
      artistId: null,
      artistName: "",
      name: keepName,
      phone: keepPhone,
      comment: "",
    };
    S.step = 1;
    S.artistIndex = 0;
    S.customOpen = false;
    S.masters = null;
    S.mastersKey = "";
    S.days = null;
    S.daysArtist = undefined;
    resetSchedule();
    S.sketches = [];

    mount(
      topbar(null),
      el(
        "section",
        { class: "success" },
        el(
          "div",
          { class: "success__check", "aria-hidden": "true" },
          el("span", { class: "success__check-mark" }, "✓")
        ),
        el("span", { class: "label success__label" }, "Готово"),
        el(
          "h1",
          { class: "success__title" },
          isConsultation ? "Консультация записана" : "Запись создана"
        ),
        el("div", { class: "success__number" }, `№${data?.id ?? "—"}`),
        el(
          "p",
          { class: "success__when" },
          `${data?.label || ""}${data?.time ? `, ${data.time}` : ""}${
            data?.artist ? ` · мастер ${data.artist}` : ""
          }`
        )
      ),
      el(
        "div",
        { class: "card success__note" },
        el(
          "p",
          {},
          isConsultation
            ? "Заявка ушла мастеру. Он подтвердит консультацию и напишет вам в Telegram."
            : "Заявка ушла мастеру. Он подтвердит запись и напишет вам в Telegram."
        )
      ),
      el(
        "div",
        { class: "stack" },
        btn("Мои записи", "primary", () => showMy()),
        btn("На главную", "ghost", () => showHome())
      )
    );
    haptic("success");
  }

  /* ---------------- мои записи ---------------- */

  async function showMy() {
    const token = startView(
      topbar(showHome, "Мои записи"),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Мои записи"),
        el("p", {}, "Загружаю ваши заявки…")
      ),
      skeleton("grid"),
      el("p", { class: "loading-note dim" }, "Загружаю…")
    );
    try {
      const data = await api("/api/bookings");
      if (!isCurrent(token)) return;
      renderMy(Array.isArray(data.items) ? data.items : []);
    } catch (error) {
      if (!isCurrent(token)) return;
      fail(error);
      showHome();
    }
  }

  function bookingCard(item) {
    const finished = item.status === "cancelled" || item.status === "declined";
    return el(
      "article",
      { class: `booking${finished ? " booking--muted" : ""}` },
      el(
        "div",
        { class: "booking__top" },
        el("span", { class: "booking__id" }, `№${item.id}`),
        el("span", { class: `status status--${item.status}` }, item.status_label)
      ),
      el(
        "div",
        { class: "booking__when" },
        el("span", { class: "booking__date" }, item.label || "—"),
        el("span", { class: "booking__time" }, item.time || "")
      ),
      el(
        "div",
        { class: "booking__rows" },
        metaRow(
          null,
          "Работа",
          item.kind === "consultation"
            ? "Консультация"
            : item.sketch
              ? `«${item.sketch}»`
              : "Своя идея"
        ),
        item.artist ? metaRow(null, "Мастер", item.artist) : null
      ),
      item.can_cancel
        ? el(
            "div",
            { class: "booking__actions" },
            el(
              "button",
              {
                class: "btn btn--ghost btn--small booking__cancel",
                type: "button",
                onClick: () => cancelBooking(item),
              },
              "Отменить запись"
            )
          )
        : null
    );
  }

  function renderMy(items) {
    if (!items.length) {
      mount(
        topbar(showHome, "Мои записи"),
        el("div", { class: "page-head" }, el("h1", {}, "Мои записи")),
        emptyState(
          null,
          "Пока нет записей",
          "Выберите эскиз — и запишитесь на удобное время."
        ),
        btn("Выбрать эскиз", "primary", () => showCatalog())
      );
      return;
    }

    mount(
      topbar(showHome, "Мои записи"),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Мои записи"),
        el("p", {}, "Заявки и их статусы — мастер подтвердит запись.")
      ),
      el("div", { class: "bookings" }, items.map((item) => bookingCard(item)))
    );
  }

  async function cancelBooking(item) {
    const confirmed = await new Promise((resolve) => {
      try {
        if (tg?.showConfirm) {
          tg.showConfirm(`Отменить запись №${item.id}?`, (ok) => resolve(Boolean(ok)));
          return;
        }
        if (typeof window.confirm === "function") {
          resolve(Boolean(window.confirm(`Отменить запись №${item.id}?`)));
          return;
        }
        resolve(false);
      } catch (e) {
        resolve(false);
      }
    });
    if (!confirmed) return;

    try {
      await api(`/api/bookings/${item.id}/cancel`, { method: "POST" });
      // Эскиз снова свободен: сбрасываем кэши, иначе каталог покажет старую бронь
      S.sketches = [];
      S.days = null;
      S.masters = null;
      S.slots = [];
      S.slotsDate = null;
      S.draft.artistId = null;
      S.draft.artistName = "";
      toast("Запись отменена", "ok");
      showMy();
    } catch (error) {
      fail(error);
    }
  }

  init();
})();
