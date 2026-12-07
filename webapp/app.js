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
  function toast(text) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("is-visible"), 2600);
  }

  function fail(error) {
    const message = error?.message || "Что-то пошло не так";
    toast(message);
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
        ? el("button", { class: "back", type: "button", onClick: onBack }, "←")
        : el("span", { class: "logo" }, "TatuBot"),
      el("span", { class: "logo" }, right || "")
    );
  }

  function progress(step) {
    const marks = [];
    for (let index = 1; index <= STEPS; index += 1) {
      marks.push(el("span", { class: index <= step ? "is-active" : "" }));
    }
    return el("div", { class: "progress" }, marks);
  }

  const stepLabel = (step) => `Шаг ${step} из ${STEPS}`;

  function field(labelText, input, hint) {
    return el(
      "div",
      { class: "field" },
      el("label", {}, labelText),
      input,
      hint ? el("p", { class: "sketch__meta" }, hint) : null
    );
  }

  function infoCard() {
    const rows = [];
    if (S.salon?.address) rows.push(["Адрес", S.salon.address]);
    if (S.salon?.phone) rows.push(["Телефон", S.salon.phone]);
    if (S.salon?.work) rows.push(["Часы", S.salon.work]);
    if (!rows.length) return null;

    return el(
      "div",
      { class: "card" },
      rows.map(([key, value]) =>
        el(
          "div",
          { class: "info-row" },
          el("span", { class: "dim" }, key),
          el("span", {}, value)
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
    const actions = [
      btn("Выбрать эскиз", "primary", () => showCatalog()),
      btn("Мои записи", "ghost", () => showMy()),
    ];
    if (S.isAdmin) actions.push(btn("🛠 Админка", "ghost", () => openAdmin()));

    mount(
      topbar(null, S.me?.username ? `@${S.me.username}` : ""),
      el("span", { class: "label" }, "Тату-студия"),
      el("h1", {}, S.salon?.name || "TatuBot"),
      el("p", {}, "Эскизы, мастера и запись на сеанс — без переписки и звонков."),
      el("div", { class: "stack" }, actions),
      el("div", { class: "hr" }),
      infoCard()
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
    const token = startView(topbar(showHome, "Каталог"), el("p", { class: "dim" }, "Загружаю эскизы…"));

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
      { class: "chips" },
      el(
        "button",
        {
          class: `chip ${S.activeStyle === null ? "is-active" : ""}`,
          type: "button",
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
            el(
              "div",
              { class: "sketch", onClick: () => openSketch(item) },
              el(
                "div",
                { class: "sketch__media" },
                el("img", { src: item.photo_url, alt: item.title, loading: "lazy" }),
                item.status !== "available"
                  ? el(
                      "span",
                      { class: "tag tag--busy" },
                      item.status === "booked" ? "забронирован" : "набит"
                    )
                  : null
              ),
              el(
                "div",
                { class: "sketch__body" },
                el("div", { class: "sketch__title" }, item.title),
                el("div", { class: "sketch__price" }, item.price_label),
                item.size ? el("div", { class: "sketch__meta" }, item.size) : null
              )
            )
          )
        )
      : el("div", { class: "empty" }, "В этом стиле пока нет работ");

    mount(
      topbar(showHome, "Каталог"),
      el("h1", {}, "Эскизы"),
      el("p", {}, "Выберите готовую работу — или опишите свою идею."),
      chips,
      grid,
      el("div", { class: "hr" }),
      btn("Своя идея", "ghost", () => {
        setSketch(null);
        S.step = 1;
        wantCustomFocus = true;
        renderBooking();
      })
    );
  }

  function openSketch(item) {
    haptic("light");
    const available = item.status === "available";

    sheetBody.replaceChildren(
      el("div", { class: "sheet__grab" }),
      el("img", { class: "sheet__photo", src: item.photo_url, alt: item.title }),
      el("h2", {}, item.title),
      item.description ? el("p", {}, item.description) : null,
      el(
        "div",
        { class: "card" },
        el(
          "div",
          { class: "info-row" },
          el("span", { class: "dim" }, "Цена"),
          el("span", { class: "accent" }, item.price_label)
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
      available
        ? btn("Записаться на этот эскиз", "primary", () => {
            setSketch(item);
            closeSheet();
            S.step = 2;
            renderBooking();
          })
        : btn("Эскиз занят", "ghost", () => {}, { disabled: true })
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
      progress(1),
      el("p", { class: "dim" }, "Загружаю эскизы…")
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
          progress(1),
          el("span", { class: "label" }, stepLabel(1)),
          el("h1", {}, "Эскизы не загрузились"),
          el("p", {}, error?.message || "Попробуйте ещё раз."),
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

    const hint = el("p", { class: "hint" }, "");

    function updateHint() {
      let text =
        "Выберите эскиз или опишите идею своими словами (от 10 символов), можно прикрепить референс.";
      if (S.draft.sketch) {
        text = `Выбран эскиз «${S.draft.sketch.title}».`;
      } else if ((S.draft.customText || "").trim().length >= 10) {
        text = "Описания достаточно — жмите «Далее».";
      } else if (S.draft.uploadId) {
        text = "Референс прикреплён — можно продолжать.";
      }
      hint.textContent = text;
    }

    const cards = [];

    function paintCards() {
      cards.forEach(({ node, item }) => {
        const selected = S.draft.sketch?.id === item.id;
        node.classList.toggle("is-selected", selected);
        node.style.outline = selected ? "2px solid var(--accent)" : "";
        node.style.outlineOffset = selected ? "-2px" : "";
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
            const node = el(
              "div",
              {
                class: "sketch",
                onClick: () => {
                  haptic("light");
                  // Повторный тап по уже выбранному эскизу НЕ снимает выбор:
                  // сбросить его можно только другим эскизом или кнопкой «своя идея».
                  setSketch(item);
                  syncSelection();
                },
              },
              el(
                "div",
                { class: "sketch__media" },
                el("img", { src: item.photo_url, alt: item.title, loading: "lazy" })
              ),
              el(
                "div",
                { class: "sketch__body" },
                el("div", { class: "sketch__title" }, item.title),
                el("div", { class: "sketch__price" }, item.price_label),
                item.size ? el("div", { class: "sketch__meta" }, item.size) : null
              )
            );
            cards.push({ node, item });
            return node;
          })
        )
      : el("div", { class: "empty" }, "Свободных эскизов нет — опишите свою идею");

    const textarea = el("textarea", {
      class: "textarea",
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
        : el("span", {}, "📷 Прикрепить референс");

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
          uploadLabel.replaceChildren(uploadVisual(), fileInput);
          event.target.value = "";
          toast("Референс прикреплён");
          refreshReady();
          updateHint();
        } catch (error) {
          fail(error);
        }
      },
    });

    const uploadLabel = el("label", { class: "upload" }, uploadVisual(), fileInput);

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

    mount(
      bookingHeader("Запись"),
      progress(1),
      el("span", { class: "label" }, stepLabel(1)),
      el("h1", {}, "Что будем бить?"),
      el(
        "p",
        {},
        "Сначала работа: готовый эскиз или своя идея. Мастер подберётся по стилю эскиза."
      ),
      grid,
      el("div", { class: "hr" }),
      el("h2", {}, "Своя идея"),
      resetWrap,
      field("Описание", textarea),
      field("Референс", uploadLabel),
      hint,
      nextButton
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
      progress(2),
      el("p", { class: "dim" }, "Подбираю мастера…")
    );

    let list;
    try {
      list = await loadMasters();
    } catch (error) {
      if (!isCurrent(token) || S.step !== 2) return;
      fail(error);
      mount(
        bookingHeader("Мастер"),
        progress(2),
        el("span", { class: "label" }, stepLabel(2)),
        el("h1", {}, "Мастера не загрузились"),
        el("p", {}, error?.message || "Проверьте связь и попробуйте снова."),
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
      progress(2),
      el("span", { class: "label" }, stepLabel(2)),
      el("h1", {}, hasSketch ? "У этого стиля пока нет мастеров" : "Мастеров пока нет"),
      el(
        "p",
        {},
        hasSketch
          ? `Стиль «${title || "выбранного эскиза"}» пока не закреплён ни за одним мастером. Выберите другую работу — и мы подберём мастера.`
          : "Мы ещё не добавили мастеров. Загляните позже или напишите нам в Telegram."
      ),
      el(
        "div",
        { class: "empty" },
        hasSketch ? "Выберите другую работу в каталоге" : "Список мастеров пуст"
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

    const photo = artist.photo_url
      ? el("img", { class: "master__photo", src: artist.photo_url, alt: artist.name })
      : el("div", { class: "master__photo master__photo--empty" }, "фото скоро появится");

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

    mount(
      bookingHeader("Мастер"),
      progress(2),
      el("span", { class: "label" }, stepLabel(2)),
      el("h1", {}, "Кто делает?"),
      el(
        "p",
        {},
        S.draft.sketch
          ? `Мастера, которые делают «${S.draft.sketch.title}».`
          : "Мастера, которые возьмут вашу идею."
      ),
      el(
        "div",
        { class: "master" },
        photo,
        el(
          "div",
          { class: "master__body" },
          el("div", { class: "master__name" }, artist.name),
          artist.comment ? el("div", { class: "master__comment" }, artist.comment) : null,
          stylesRow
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
            disabled: index >= masters.length - 1,
            onClick: () => {
              S.artistIndex = Math.min(masters.length - 1, index + 1);
              renderBooking();
            },
          },
          "→"
        )
      ),
      btn("🖼 Работы", "ghost", () => openPortfolio(artist), { class: "master__works" }),
      el("div", { class: "hr" }),
      btn(chosen ? "Продолжить" : "Выбрать этого мастера", "primary", () => chooseMaster(artist))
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
      el("p", { class: "dim" }, `Загружаю работы ${artist.name}…`)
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
            return el(
              "div",
              { class: "sketch sketch--static" },
              el(
                "div",
                { class: "sketch__media" },
                el("img", {
                  src: item.photo_url,
                  alt: title || "Работа мастера",
                  loading: "lazy",
                })
              ),
              // Нет подписи — нет и блока под фото: сетка не «прыгает» от пустых строк.
              title
                ? el(
                    "div",
                    { class: "sketch__body" },
                    el("div", { class: "sketch__title" }, title)
                  )
                : null
            );
          })
        )
      : el("div", { class: "empty" }, "Пока нет работ");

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
      progress(3),
      el("p", { class: "dim" }, "Смотрю свободные дни…")
    );

    let days;
    try {
      days = await loadDays();
    } catch (error) {
      if (!isCurrent(token) || S.step !== 3) return;
      fail(error);
      mount(
        bookingHeader("Дата"),
        progress(3),
        el("span", { class: "label" }, stepLabel(3)),
        el("h1", {}, "Дни не загрузились"),
        el("p", {}, error?.message || "Попробуйте ещё раз."),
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
      { class: "days" },
      list.map((day) => {
        const parts = dayParts(day);
        const node = el(
          "button",
          {
            class: "day",
            type: "button",
            disabled: !day.available,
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
          el("div", { class: "day__date" }, parts.date),
          el("div", { class: "day__weekday" }, parts.weekday)
        );
        dayNodes.push({ node, day });
        return node;
      })
    );

    const nothingFree = list.length
      ? !list.some((day) => day.available)
      : true;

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
      progress(3),
      el("span", { class: "label" }, stepLabel(3)),
      el("h1", {}, "Когда удобно?"),
      el(
        "p",
        {},
        `${S.draft.artistName || "Мастер"} · выберите день`
      ),
      dayChips,
      nothingFree
        ? el("div", { class: "empty" }, "Свободных дней нет — попробуйте другого мастера")
        : null,
      el("div", { class: "hr" }),
      nothingFree
        ? btn("Выбрать другого мастера", "ghost", () => {
            S.step = 2;
            renderBooking();
          })
        : null,
      nextButton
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
      progress(4),
      el("p", { class: "dim" }, "Смотрю свободное время…")
    );

    let slots;
    try {
      slots = await loadSlots();
    } catch (error) {
      if (!isCurrent(token) || S.step !== 4) return;
      fail(error);
      mount(
        bookingHeader("Время"),
        progress(4),
        el("span", { class: "label" }, stepLabel(4)),
        el("h1", {}, "Время не загрузилось"),
        el("p", {}, error?.message || "Попробуйте ещё раз."),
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
          { class: "times" },
          list.map((slot) => {
            const node = el(
              "button",
              {
                class: "time",
                type: "button",
                onClick: () => {
                  haptic("light");
                  S.time = slot;
                  paintTimes();
                  refreshReady();
                },
              },
              slot
            );
            timeNodes.push({ node, slot });
            return node;
          })
        )
      : el("div", { class: "empty" }, "На этот день всё занято");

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
      progress(4),
      el("span", { class: "label" }, stepLabel(4)),
      el("h1", {}, "Во сколько?"),
      el(
        "p",
        {},
        `${prettyDate(S.day)} · ${S.draft.artistName || "Мастер"}`
      ),
      times,
      list.length
        ? null
        : btn("Выбрать другой день", "ghost", () => {
            S.step = 3;
            renderBooking();
          }),
      el("div", { class: "hr" }),
      nextButton
    );

    paintTimes();
    refreshReady();
  }

  /* ----- шаг 5: контакты ----- */

  function summaryCard() {
    const rows = [];
    rows.push(["Эскиз", S.draft.sketch ? S.draft.sketch.title : "своя идея"]);

    if (!S.draft.sketch) {
      const text = (S.draft.customText || "").trim();
      if (text) {
        rows.push(["Идея", text.length > 70 ? `${text.slice(0, 70)}…` : text]);
      } else if (S.draft.uploadId) {
        rows.push(["Идея", "референс прикреплён"]);
      }
    }

    rows.push(["Мастер", S.draft.artistName || "любой свободный"]);
    rows.push(["Когда", `${prettyDate(S.day)}, ${S.time || "—"}`]);

    return el(
      "div",
      { class: "card" },
      rows.map(([key, value]) =>
        el(
          "div",
          { class: "info-row" },
          el("span", { class: "dim" }, key),
          el("span", {}, value)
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

    const nameInput = el("input", {
      class: "input",
      placeholder: "Иван Петров",
      autocomplete: "name",
      onInput: (event) => {
        S.draft.name = event.target.value;
        refreshReady();
      },
    });
    nameInput.value = S.draft.name || "";

    const phoneInput = el("input", {
      class: "input",
      placeholder: "+7 900 123-45-67",
      inputmode: "tel",
      autocomplete: "tel",
      onInput: (event) => {
        S.draft.phone = event.target.value;
        refreshReady();
      },
    });
    phoneInput.value = S.draft.phone || "";

    const commentInput = el("textarea", {
      class: "textarea",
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
        if (!nameOk() || !phoneOk()) {
          toast("Укажите имя и телефон");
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
      progress(5),
      el("span", { class: "label" }, stepLabel(5)),
      el("h1", {}, "Проверьте запись"),
      summaryCard(),
      el("div", { class: "hr" }),
      field("Имя", nameInput),
      field("Телефон", phoneInput),
      field("Комментарий", commentInput, "Необязательно"),
      submitButton
    );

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
      el("span", { class: "label" }, "Готово"),
      el("h1", {}, `Запись №${data.id}`),
      el(
        "p",
        {},
        `${data.label || ""}${data.time ? `, ${data.time}` : ""}${
          data.artist ? ` · мастер ${data.artist}` : ""
        }`
      ),
      el(
        "div",
        { class: "card" },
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
    const token = startView(topbar(showHome, "Мои записи"), el("p", { class: "dim" }, "Загружаю…"));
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

  function renderMy(items) {
    if (!items.length) {
      mount(
        topbar(showHome, "Мои записи"),
        el("h1", {}, "Мои записи"),
        el(
          "div",
          { class: "empty" },
          "Пока нет записей. Выберите эскиз — и запишитесь на удобное время."
        ),
        btn("Выбрать эскиз", "primary", () => showCatalog())
      );
      return;
    }

    mount(
      topbar(showHome, "Мои записи"),
      el("h1", {}, "Мои записи"),
      items.map((item) =>
        el(
          "div",
          { class: "booking" },
          el(
            "div",
            { class: "booking__top" },
            el("span", { class: "booking__id" }, `№${item.id}`),
            el("span", { class: `status status--${item.status}` }, item.status_label)
          ),
          el("div", { class: "muted" }, `${item.label}, ${item.time}`),
          el("div", { class: "sketch__meta" }, item.sketch ? `Эскиз: «${item.sketch}»` : "Своя идея"),
          item.artist ? el("div", { class: "sketch__meta" }, `Мастер: ${item.artist}`) : null,
          item.can_cancel
            ? el(
                "div",
                { style: "margin-top:10px" },
                el(
                  "button",
                  {
                    class: "btn btn--ghost btn--small",
                    type: "button",
                    onClick: () => cancelBooking(item),
                  },
                  "Отменить запись"
                )
              )
            : null
        )
      )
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
      toast("Запись отменена");
      showMy();
    } catch (error) {
      fail(error);
    }
  }

  init();
})();
