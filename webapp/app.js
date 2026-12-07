/* TatuBot Mini App — клиентская часть */

(() => {
  const tg = window.Telegram?.WebApp;
  if (tg) {
    tg.ready();
    tg.expand();
    tg.setHeaderColor?.("#0C0C0E");
    tg.setBackgroundColor?.("#0C0C0E");
  }

  const root = document.getElementById("app");
  const sheet = document.getElementById("sheet");
  const sheetBody = document.getElementById("sheet-body");
  const toastEl = document.getElementById("toast");

  /** Порядок записи: работа/своя идея → мастер → дата → время → контакты. */
  const STEPS = 5;

  const S = {
    salon: null,
    me: null,
    isAdmin: false,
    styles: [],
    sketches: [],
    artists: [],
    activeStyle: null,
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

  /** Каждый mount() — новое «поколение» вьюхи, чтобы отсекать ответы устаревших запросов. */
  function mount(...children) {
    S.view += 1;
    root.replaceChildren(...children.flat(Infinity));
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
        : el("span", { class: "logo" }, "TatuBot"),
      el("span", { class: "logo" }, right || "")
    );
  }

  const stepLabel = (step) => `Шаг ${step} из ${STEPS}`;

  const STEP_TITLES = ["Работа", "Мастер", "Дата", "Время", "Контакты"];

  /** Прогресс записи: 5 сегментов + подпись «Шаг N из 5» и название шага. */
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

  /** Пустое состояние с иконкой, заголовком и пояснением. */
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

  /** Бейдж статуса эскиза: «Забронирован» / «Набит». */
  function sketchTag(item) {
    if (!item || item.status === "available") return null;
    const booked = item.status === "booked";
    return el(
      "span",
      { class: `tag tag--busy ${booked ? "tag--booked" : "tag--tattooed"}` },
      booked ? "Забронирован" : "Набит"
    );
  }

  /**
   * Карточка эскиза — общая для каталога, шага 1 и галереи работ.
   * selected/check — визуальное состояние выбранного эскиза на шаге 1.
   */
  function sketchCard(item, options = {}) {
    const classes = ["sketch"];
    if (options.staticView) classes.push("sketch--static");
    else classes.push("sketch--tap");
    if (options.selected) classes.push("is-selected");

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

    const body = el(
      "div",
      { class: "sketch__body" },
      el("div", { class: "sketch__title", title: item.title || "" }, item.title),
      options.showPrice === false
        ? null
        : el("div", { class: "sketch__price" }, item.price_label),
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
    if (S.salon?.address) rows.push(["📍", "Адрес", S.salon.address]);
    if (S.salon?.phone) rows.push(["📞", "Телефон", S.salon.phone]);
    if (S.salon?.work) rows.push(["🕒", "Часы", S.salon.work]);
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
    const secondary = [btn("Мои записи", "ghost", () => showMy())];
    if (S.isAdmin) secondary.push(btn("🛠 Админка", "ghost", () => openAdmin()));

    const salon = infoCard();

    mount(
      topbar(null, S.me?.username ? `@${S.me.username}` : ""),
      el(
        "section",
        { class: "hero" },
        el("span", { class: "label" }, "Тату-студия"),
        el("h1", { class: "hero__title" }, S.salon?.name || "TatuBot"),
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
          "🎨",
          "В этом стиле пока нет работ",
          "Выберите другой стиль — или опишите свою идею, и мы подберём мастера."
        );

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
      cta(
        btn("Своя идея", "ghost", () => {
          setSketch(null);
          S.step = 1;
          wantCustomFocus = true;
          renderBooking();
        })
      )
    );
  }

  function openSketch(item) {
    haptic("light");
    const available = item.status === "available";

    sheetBody.replaceChildren(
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
          : null
      ),
      el("div", { class: "hr" }),
      el(
        "div",
        { class: "sheet__actions" },
        available
          ? btn("Записаться на этот эскиз", "primary", () => {
              setSketch(item);
              closeSheet();
              S.step = 2;
              renderBooking();
            })
          : btn("Эскиз занят", "ghost", () => {}, { disabled: true })
      )
    );

    sheet.hidden = false;
  }

  /* ---------------- запись: поток ---------------- */

  /** Смена эскиза сбрасывает зависимые от стиля выборы (мастер/дата/время). */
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
    if (S.step === 1) return showSketchStep();
    if (S.step === 2) return showMasterStep();
    if (S.step === 3) return showDateStep();
    if (S.step === 4) return showTimeStep();
    return showContactsStep();
  }

  /**
   * Возврат в каталог «Эскизы»: выбранный эскиз сбрасываем (иначе шаг 1 покажет
   * старую подсветку и активную «Далее»), кэш каталога `S.sketches` не трогаем.
   */
  function backToCatalog() {
    setSketch(null);
    S.step = 1;
    S.artistIndex = 0;
    showCatalog();
  }

  function bookingHeader(title) {
    return topbar(() => {
      // Шаг 2 с выбранным эскизом: «←» ведёт сразу в каталог, минуя шаг «Что будем бить?».
      if (S.step === 2 && S.draft.sketch) {
        backToCatalog();
        return;
      }
      // Шаг 1 — в каталог (как раньше).
      if (S.step <= 1) {
        backToCatalog();
        return;
      }
      S.step -= 1;
      renderBooking();
    }, title);
  }

  /* ----- шаг 1: эскиз или своя идея ----- */

  async function showSketchStep() {
    const token = startView(
      bookingHeader("Запись"),
      stepBar(1),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Что будем бить?"),
        el(
          "p",
          {},
          "Сначала работа: готовый эскиз или своя идея. Мастер подберётся по стилю эскиза."
        )
      ),
      skeleton("grid"),
      el("p", { class: "loading-note dim" }, "Загружаю эскизы…")
    );

    if (!S.sketches.length) {
      try {
        const data = await api("/api/sketches");
        if (!isCurrent(token) || S.step !== 1) return;
        S.sketches = Array.isArray(data.items) ? data.items : [];
      } catch (error) {
        if (!isCurrent(token) || S.step !== 1) return;
        fail(error);
        mount(
          bookingHeader("Запись"),
          stepBar(1),
          el(
            "div",
            { class: "page-head" },
            el("h1", {}, "Эскизы не загрузились"),
            el("p", {}, error?.message || "Попробуйте ещё раз.")
          ),
          el(
            "div",
            { class: "stack" },
            btn("Повторить", "primary", () => showSketchStep()),
            btn("Можно своими словами", "ghost", () => {
              renderSketchStep();
            })
          )
        );
        return;
      }
    }

    if (!isCurrent(token) || S.step !== 1) return;
    renderSketchStep();
  }

  function renderSketchStep() {
    const available = S.sketches.filter((item) => item.status === "available");

    let nextButton = null;

    function isReady() {
      return (
        Boolean(S.draft.sketch) ||
        (S.draft.customText || "").trim().length >= 10 ||
        Boolean(S.draft.uploadId)
      );
    }

    function refreshReady() {
      if (nextButton) nextButton.disabled = !isReady();
    }

    const counter = el("span", { class: "field__count" }, "");
    const hint = el("p", { class: "hint", role: "status" }, "");

    function updateHint() {
      const length = (S.draft.customText || "").trim().length;
      counter.textContent = `${Math.min(length, 999)}/10`;
      counter.classList.toggle("is-ok", length >= 10);

      let text =
        "Выберите эскиз или опишите идею своими словами (от 10 символов), можно прикрепить референс.";
      if (S.draft.sketch) {
        text = `Выбран эскиз «${S.draft.sketch.title}».`;
      } else if (length >= 10) {
        text = "Описания достаточно — жмите «Далее».";
      } else if (S.draft.uploadId) {
        text = "Референс прикреплён — можно продолжать.";
      }
      hint.textContent = text;
      hint.classList.toggle("is-ready", isReady());
    }

    const cards = [];

    function paintCards() {
      cards.forEach(({ node, item }) => {
        const selected = S.draft.sketch?.id === item.id;
        node.classList.toggle("is-selected", selected);
        node.setAttribute("aria-pressed", selected ? "true" : "false");
      });
    }

    /** Единая синхронизация подсветки, подписи и кнопки «Далее» с текущим выбором. */
    function syncSelection() {
      paintCards();
      refreshReady();
      updateHint();
      resetWrap.hidden = !S.draft.sketch;
    }

    const grid = available.length
      ? el(
          "div",
          { class: "grid" },
          available.map((item) => {
            const node = sketchCard(item, {
              onClick: () => {
                haptic("light");
                // Повторный тап по уже выбранному эскизу НЕ снимает выбор:
                // сбросить его можно только другим эскизом или кнопкой «своя идея».
                setSketch(item);
                syncSelection();
              },
              selected: S.draft.sketch?.id === item.id,
              check: true,
            });
            cards.push({ node, item });
            return node;
          })
        )
      : emptyState(
          "🎨",
          "Свободных эскизов нет",
          "Опишите свою идею ниже — мастер подберётся по описанию."
        );

    const textarea = el("textarea", {
      class: "textarea",
      rows: "4",
      placeholder: "Сюжет, стиль, размер и место на теле",
      onInput: (event) => {
        S.draft.customText = event.target.value;
        refreshReady();
        updateHint();
      },
    });
    textarea.value = S.draft.customText || "";

    const uploadVisual = () =>
      S.draft.uploadUrl
        ? el("img", { src: S.draft.uploadUrl, alt: "Референс" })
        : el("span", { class: "upload__icon", "aria-hidden": "true" }, "📷");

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
          uploadPreview.replaceChildren(uploadVisual());
          uploadLabel.classList.add("is-filled");
          uploadTitle.textContent = "Референс прикреплён";
          uploadHint.textContent = "Нажмите, чтобы заменить";
          event.target.value = "";
          toast("Референс прикреплён", "ok");
          refreshReady();
          updateHint();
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

    // «Своя идея» — единственный способ снять выбор с эскиза, кроме выбора другого.
    // Видна только когда эскиз выбран, чтобы не занимать место в пустом состоянии.
    const resetWrap = el(
      "div",
      { class: "reset-selection", hidden: true },
      btn(
        "Выбрать свою идею",
        "ghost",
        () => {
          setSketch(null);
          syncSelection();
        },
        { small: true }
      )
    );

    nextButton = btn(
      "Далее",
      "primary",
      () => {
        if (!isReady()) return;
        S.step = 2;
        renderBooking();
      },
      { disabled: true }
    );

    const descField = field(
      "Описание",
      textarea,
      "Минимум 10 символов: сюжет, стиль, размер, место на теле."
    );
    descField.append(el("div", { class: "field__foot" }, counter));

    mount(
      bookingHeader("Запись"),
      stepBar(1),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Что будем бить?"),
        el(
          "p",
          {},
          "Сначала работа: готовый эскиз или своя идея. Мастер подберётся по стилю эскиза."
        )
      ),
      el("h2", { class: "section-title" }, "Готовый эскиз"),
      grid,
      el("div", { class: "hr" }),
      el("h2", { class: "section-title" }, "Своя идея"),
      resetWrap,
      descField,
      field("Референс", uploadLabel),
      hint,
      cta(nextButton)
    );

    // После рендера сразу отражаем реальное состояние: подсветка выбранного эскиза,
    // активная «Далее», подпись-подсказка и видимость сброса выбора.
    syncSelection();

    if (wantCustomFocus) {
      wantCustomFocus = false;
      try {
        textarea.focus({ preventScroll: true });
        textarea.scrollIntoView({ block: "center", behavior: "smooth" });
      } catch (e) {
        /* ignore */
      }
    }
  }

  /* ----- шаг 2: мастер ----- */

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
      stepBar(2),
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
      if (!isCurrent(token) || S.step !== 2) return;
      fail(error);
      mount(
        bookingHeader("Мастер"),
        stepBar(2),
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
            S.step = 1;
            renderBooking();
          })
        )
      );
      return;
    }

    if (!isCurrent(token) || S.step !== 2) return;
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
    S.step = 3;
    renderBooking();
  }

  function renderNoMasters() {
    const sketch = S.draft.sketch;
    const title = sketch ? styleTitle(sketch.style_id) : "";
    const hasSketch = Boolean(sketch);

    mount(
      bookingHeader("Мастер"),
      stepBar(2),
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
        "🖌️",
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

    const index = Math.max(0, Math.min(S.artistIndex, masters.length - 1));
    S.artistIndex = index;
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
          el("span", { class: "master__photo-icon", "aria-hidden": "true" }, "👤"),
          el("span", {}, "фото скоро появится")
        );

    const styles = artistStyles(artist);
    const stylesRow = styles.length
      ? el(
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
        )
      : null;

    const dots =
      masters.length > 1
        ? el(
            "div",
            { class: "pager__dots", role: "group", "aria-label": "Выбор мастера" },
            masters.map((item, itemIndex) =>
              el("button", {
                class: `pager__dot ${itemIndex === index ? "is-active" : ""}`,
                type: "button",
                "aria-label": `Мастер ${itemIndex + 1} из ${masters.length}: ${item.name}`,
                "aria-current": itemIndex === index ? "true" : "false",
                onClick: () => {
                  if (itemIndex === index) return;
                  haptic("light");
                  S.artistIndex = itemIndex;
                  renderBooking();
                },
              })
            )
          )
        : null;

    mount(
      bookingHeader("Мастер"),
      stepBar(2),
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
        { class: "carousel" },
        el(
          "div",
          { class: "carousel__track" },
          el(
            "div",
            { class: "master" },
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
              stylesRow
            )
          )
        ),
        el(
          "div",
          { class: "pager" },
          el(
            "button",
            {
              class: "pager__btn",
              type: "button",
              "aria-label": "Предыдущий мастер",
              disabled: index === 0,
              onClick: () => {
                S.artistIndex = Math.max(0, index - 1);
                renderBooking();
              },
            },
            "←"
          ),
          el("span", { class: "pager__counter" }, `${index + 1} / ${masters.length}`),
          el(
            "button",
            {
              class: "pager__btn",
              type: "button",
              "aria-label": "Следующий мастер",
              disabled: index >= masters.length - 1,
              onClick: () => {
                S.artistIndex = Math.min(masters.length - 1, index + 1);
                renderBooking();
              },
            },
            "→"
          )
        ),
        dots
      ),
      btn("🖼 Работы", "ghost", () => openPortfolio(artist), { class: "master__works" }),
      el("div", { class: "hr" }),
      cta(btn(chosen ? "Продолжить" : "Выбрать этого мастера", "primary", () => chooseMaster(artist)))
    );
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

    sheetBody.replaceChildren(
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
      : emptyState("🖼", "Пока нет работ", `Работы мастера ${artist.name} скоро появятся.`);

    sheetBody.replaceChildren(el("div", { class: "sheet__grab" }), header("Работы"), content);
  }

  /* ----- шаг 3: дата ----- */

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

  async function showDateStep() {
    const token = startView(
      bookingHeader("Дата"),
      stepBar(3),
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
      if (!isCurrent(token) || S.step !== 3) return;
      fail(error);
      mount(
        bookingHeader("Дата"),
        stepBar(3),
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
            S.step = 2;
            renderBooking();
          })
        )
      );
      return;
    }

    if (!isCurrent(token) || S.step !== 3) return;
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

  function renderDateStep(days) {
    const list = (days || []).filter(Boolean);
    const dayNodes = [];
    let nextButton = null;

    function paintDays() {
      dayNodes.forEach(({ node, day }) => {
        const active = S.day === day.date;
        node.classList.toggle("is-active", active);
        node.setAttribute("aria-pressed", active ? "true" : "false");
      });
    }

    function refreshReady() {
      if (nextButton) nextButton.disabled = !S.day;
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
            onClick: () => {
              haptic("light");
              if (S.day !== day.date) {
                S.day = day.date;
                S.time = null;
                S.slots = [];
                S.slotsDate = null;
                S.slotsArtist = undefined;
              }
              paintDays();
              refreshReady();
            },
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
        if (!S.day) return;
        S.step = 4;
        renderBooking();
      },
      { disabled: !S.day }
    );

    mount(
      bookingHeader("Дата"),
      stepBar(3),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Когда удобно?"),
        el("p", {}, `${S.draft.artistName || "Мастер"} · выберите день`)
      ),
      dayChips,
      nothingFree
        ? emptyState(
            "📅",
            "Свободных дней нет",
            "Попробуйте другого мастера — или напишите нам в Telegram."
          )
        : null,
      el("div", { class: "hr" }),
      nothingFree
        ? btn("Выбрать другого мастера", "ghost", () => {
            S.step = 2;
            renderBooking();
          })
        : null,
      cta(nextButton)
    );

    paintDays();
    refreshReady();
  }

  /* ----- шаг 4: время ----- */

  async function loadSlots(force = false) {
    if (!S.day) return [];
    const artistId = S.draft.artistId ?? null;
    if (!force && S.slotsDate === S.day && S.slotsArtist === artistId) {
      return S.slots;
    }

    const query = new URLSearchParams({ date: S.day });
    if (artistId) query.set("artist_id", String(artistId));

    const data = await api(`/api/slots?${query.toString()}`);
    const list = Array.isArray(data?.slots) ? data.slots : [];

    S.slots = list;
    S.slotsDate = S.day;
    S.slotsArtist = artistId;

    if (S.time && !list.includes(S.time)) S.time = null;
    return list;
  }

  async function showTimeStep() {
    if (!S.day) {
      S.step = 3;
      return showDateStep();
    }

    const token = startView(
      bookingHeader("Время"),
      stepBar(4),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Во сколько?"),
        el("p", {}, `${prettyDate(S.day)} · ${S.draft.artistName || "Мастер"}`)
      ),
      skeleton("times"),
      el("p", { class: "loading-note dim" }, "Смотрю свободное время…")
    );

    let slots;
    try {
      slots = await loadSlots();
    } catch (error) {
      if (!isCurrent(token) || S.step !== 4) return;
      fail(error);
      mount(
        bookingHeader("Время"),
        stepBar(4),
        el(
          "div",
          { class: "page-head" },
          el("h1", {}, "Время не загрузилось"),
          el("p", {}, error?.message || "Попробуйте ещё раз.")
        ),
        el(
          "div",
          { class: "stack" },
          btn("Повторить", "primary", () => renderBooking()),
          btn("Назад", "ghost", () => {
            S.step = 3;
            renderBooking();
          })
        )
      );
      return;
    }

    if (!isCurrent(token) || S.step !== 4) return;
    renderTimeStep(slots);
  }

  function renderTimeStep(slots) {
    const list = (slots || []).filter(Boolean);
    const timeNodes = [];
    let nextButton = null;

    function paintTimes() {
      timeNodes.forEach(({ node, slot }) => {
        const active = S.time === slot;
        node.classList.toggle("is-active", active);
        node.setAttribute("aria-pressed", active ? "true" : "false");
      });
    }

    function refreshReady() {
      if (nextButton) nextButton.disabled = !S.time;
    }

    const times = list.length
      ? el(
          "div",
          { class: "times", role: "group", "aria-label": "Выберите время" },
          list.map((slot) => {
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
        )
      : emptyState("🕒", "На этот день всё занято", "Выберите другой день — там могут быть места.");

    nextButton = btn(
      "Далее",
      "primary",
      () => {
        if (!S.time) return;
        S.step = 5;
        renderBooking();
      },
      { disabled: !S.time }
    );

    mount(
      bookingHeader("Время"),
      stepBar(4),
      el(
        "div",
        { class: "page-head" },
        el("h1", {}, "Во сколько?"),
        el("p", {}, `${prettyDate(S.day)} · ${S.draft.artistName || "Мастер"}`)
      ),
      times,
      list.length ? null : el("div", { class: "hr" }),
      list.length
        ? null
        : btn("Выбрать другой день", "ghost", () => {
            S.step = 3;
            renderBooking();
          }),
      cta(nextButton)
    );

    paintTimes();
    refreshReady();
  }

  /* ----- шаг 5: контакты ----- */

  function summaryCard() {
    const rows = [];
    const sketch = S.draft.sketch;

    rows.push(["🧩", "Работа", sketch ? `«${sketch.title}»` : "Своя идея"]);

    if (!sketch) {
      const text = (S.draft.customText || "").trim();
      if (text) {
        rows.push(["✍️", "Идея", text.length > 70 ? `${text.slice(0, 70)}…` : text]);
      } else if (S.draft.uploadId) {
        rows.push(["✍️", "Идея", "референс прикреплён"]);
      }
    }

    rows.push(["👤", "Мастер", S.draft.artistName || "любой свободный"]);
    rows.push(["📅", "Когда", `${prettyDate(S.day)}, ${S.time || "—"}`]);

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
      S.step = S.day ? 4 : 3;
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
          const data = await api("/api/bookings", {
            method: "POST",
            body: JSON.stringify(payload),
          });
          showSuccess(data);
        } catch (error) {
          fail(error);
          sending = false;
          target.textContent = "Записаться";
          refreshReady();
        }
      },
      { disabled: true }
    );

    mount(
      bookingHeader("Подтверждение"),
      stepBar(5),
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
    const keepName = S.draft.name;
    const keepPhone = S.draft.phone;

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
        el("h1", { class: "success__title" }, "Запись создана"),
        el("div", { class: "success__number" }, `№${data.id}`),
        el(
          "p",
          { class: "success__when" },
          `${data.label || ""}${data.time ? `, ${data.time}` : ""}${
            data.artist ? ` · мастер ${data.artist}` : ""
          }`
        )
      ),
      el(
        "div",
        { class: "card success__note" },
        el("p", {}, "Заявка ушла мастеру. Он подтвердит запись и напишет вам в Telegram.")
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
        metaRow("🧩", "Работа", item.sketch ? `«${item.sketch}»` : "Своя идея"),
        item.artist ? metaRow("👤", "Мастер", item.artist) : null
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
          "🗓",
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
