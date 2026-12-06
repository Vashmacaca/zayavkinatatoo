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

  const S = {
    salon: null,
    me: null,
    styles: [],
    sketches: [],
    artists: [],
    activeStyle: null,
    step: 1,
    days: null,
    day: null,
    slots: [],
    time: null,
    freeArtists: [],
    artistIndex: 0,
    draft: {
      sketch: null,
      customText: "",
      uploadId: null,
      uploadUrl: null,
      name: "",
      phone: "",
      comment: "",
    },
  };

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
    toastEl.textContent = text;
    toastEl.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("is-visible"), 2600);
  }

  function fail(error) {
    const message = error?.message || "Что-то пошло не так";
    toast(message);
    try {
      tg?.showAlert?.(message);
    } catch (e) {
      /* ignore */
    }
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

  function mount(...children) {
    root.replaceChildren(...children);
    window.scrollTo({ top: 0 });
  }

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
    return el(
      "div",
      { class: "progress" },
      [1, 2, 3, 4].map((index) =>
        el("span", { class: index <= step ? "is-active" : "" })
      )
    );
  }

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
    sheet.hidden = true;
    sheetBody.replaceChildren();
  }

  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) closeSheet();
  });

  /* ---------------- старт ---------------- */

  async function init() {
    mount(el("p", { class: "dim" }, "Загружаю…"));
    try {
      const data = await api("/api/bootstrap");
      S.salon = data.salon;
      S.me = data.me;
      S.styles = data.styles;
      S.artists = data.artists;
      if (!S.draft.name) S.draft.name = data.me?.first_name || "";
      showHome();
    } catch (error) {
      mount(
        el("h2", {}, "Не удалось открыть приложение"),
        el("p", {}, "Закройте и откройте снова. Если повторяется — напишите мастеру."),
        el("button", { class: "btn btn--ghost", onClick: () => location.reload() }, "Обновить")
      );
      fail(error);
    }
  }

  function showHome() {
    mount(
      topbar(null, S.me?.username ? `@${S.me.username}` : ""),
      el("span", { class: "label" }, "Тату-студия"),
      el("h1", {}, S.salon?.name || "TatuBot"),
      el("p", {}, "Эскизы, мастера и запись на сеанс — без переписки и звонков."),
      el(
        "div",
        { class: "stack" },
        btn("Выбрать эскиз", "primary", () => showCatalog()),
        btn("Мои записи", "ghost", () => showMy())
      ),
      el("div", { class: "hr" }),
      infoCard()
    );
  }

  /* ---------------- каталог ---------------- */

  async function showCatalog() {
    mount(topbar(showHome, "Каталог"), el("p", { class: "dim" }, "Загружаю эскизы…"));

    try {
      if (!S.sketches.length) {
        const data = await api("/api/sketches");
        S.sketches = data.items;
      }
    } catch (error) {
      fail(error);
    }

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
          `${style.emoji} ${style.title}`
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
      el("p", {}, "Выберите готовую работу — или опишите свою идею при записи."),
      chips,
      grid,
      el("div", { class: "hr" }),
      btn("Своя идея", "ghost", () => {
        S.draft.sketch = null;
        startBooking(1, true);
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
            S.draft.sketch = item;
            closeSheet();
            startBooking(2);
          })
        : btn("Эскиз занят", "ghost", () => {}, { disabled: true })
    );

    sheet.hidden = false;
  }

  /* ---------------- запись ---------------- */

  async function startBooking(step, forceCustom = false) {
    S.step = step;
    if (forceCustom) S.draft.customText = S.draft.customText || "";
    if (step === 2 && !S.days) {
      try {
        const data = await api("/api/days");
        S.days = data.days;
      } catch (error) {
        fail(error);
        S.days = [];
      }
    }
    renderBooking();
  }

  function bookingHeader(title) {
    return topbar(() => {
      if (S.step === 1) showCatalog();
      else {
        S.step -= 1;
        renderBooking();
      }
    }, title);
  }

  function renderBooking() {
    if (S.step === 1) return stepSketch();
    if (S.step === 2) return stepDateTime();
    if (S.step === 3) return stepMaster();
    return stepContacts();
  }

  function stepSketch() {
    const available = S.sketches.filter((item) => item.status === "available");

    const grid = available.length
      ? el(
          "div",
          { class: "grid" },
          available.map((item) =>
            el(
              "div",
              {
                class: "sketch",
                onClick: () => {
                  S.draft.sketch = item;
                  renderBooking();
                },
                style:
                  S.draft.sketch?.id === item.id
                    ? "outline:2px solid var(--accent)"
                    : "",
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
                el("div", { class: "sketch__price" }, item.price_label)
              )
            )
          )
        )
      : el("div", { class: "empty" }, "Свободных эскизов нет — опишите свою идею");

    const textarea = el("textarea", {
      class: "textarea",
      placeholder: "Сюжет, стиль, размер и место на теле",
      onInput: (event) => {
        S.draft.customText = event.target.value;
      },
    });
    textarea.value = S.draft.customText;

    const uploadLabel = el(
      "label",
      { class: "upload" },
      S.draft.uploadUrl
        ? el("img", { src: S.draft.uploadUrl, alt: "Референс" })
        : el("span", {}, "📷 Прикрепить референс"),
      el("input", {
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
            toast("Референс прикреплён");
            renderBooking();
          } catch (error) {
            fail(error);
          }
        },
      })
    );

    const ready = Boolean(S.draft.sketch) || S.draft.customText.trim().length >= 10 || S.draft.uploadId;

    mount(
      bookingHeader("Запись"),
      progress(1),
      el("span", { class: "label" }, "Шаг 1 из 4"),
      el("h1", {}, "Что будем бить?"),
      el("p", {}, "Выберите свободный эскиз или опишите свою идею — мастер предложит вариант."),
      grid,
      el("div", { class: "hr" }),
      el("h2", {}, "Своя идея"),
      field("Описание", textarea),
      field("Референс", uploadLabel),
      btn("Далее", "primary", () => startBooking(2), { disabled: !ready })
    );
  }

  function stepDateTime() {
    if (!S.days) {
      mount(topbar(() => startBooking(1), "Дата"), el("p", { class: "dim" }, "Загружаю…"));
      startBooking(2);
      return;
    }

    const dayChips = el(
      "div",
      { class: "days" },
      S.days.map((day) =>
        el(
          "button",
          {
            class: `day ${S.day === day.date ? "is-active" : ""}`,
            type: "button",
            disabled: !day.available,
            onClick: async () => {
              S.day = day.date;
              S.time = null;
              S.freeArtists = [];
              try {
                const data = await api(`/api/slots?date=${encodeURIComponent(day.date)}`);
                S.slots = data.slots;
              } catch (error) {
                fail(error);
                S.slots = [];
              }
              renderBooking();
            },
          },
          el("div", { class: "day__date" }, day.label.split(",")[0]),
          el("div", { class: "day__weekday" }, day.label.split(",")[1] || "")
        )
      )
    );

    const times = S.day
      ? S.slots.length
        ? el(
            "div",
            { class: "times" },
            S.slots.map((slot) =>
              el(
                "button",
                {
                  class: `time ${S.time === slot ? "is-active" : ""}`,
                  type: "button",
                  onClick: () => {
                    S.time = slot;
                    S.freeArtists = [];
                    S.artistIndex = 0;
                    renderBooking();
                  },
                },
                slot
              )
            )
          )
        : el("div", { class: "empty" }, "На этот день всё занято")
      : el("p", { class: "dim" }, "Выберите день выше");

    mount(
      bookingHeader("Дата и время"),
      progress(2),
      el("span", { class: "label" }, "Шаг 2 из 4"),
      el("h1", {}, "Когда удобно?"),
      dayChips,
      el("div", { class: "hr" }),
      times,
      btn("Далее", "primary", () => startBooking(3), {
        disabled: !S.day || !S.time,
      })
    );
  }

  async function stepMaster() {
    if (!S.day || !S.time) {
      S.step = 2;
      return renderBooking();
    }

    if (!S.freeArtists.length) {
      mount(topbar(() => startBooking(2), "Мастер"), el("p", { class: "dim" }, "Ищу свободных мастеров…"));
      try {
        const data = await api(
          `/api/artists?date=${encodeURIComponent(S.day)}&time=${encodeURIComponent(S.time)}`
        );
        S.freeArtists = data.artists;
        S.artistIndex = 0;
      } catch (error) {
        fail(error);
        S.freeArtists = [];
      }
    }

    if (!S.freeArtists.length) {
      mount(
        bookingHeader("Мастер"),
        progress(3),
        el("span", { class: "label" }, "Шаг 3 из 4"),
        el("h1", {}, "Все заняты"),
        el("div", { class: "empty" }, "На это время свободных мастеров нет"),
        btn("Выбрать другое время", "primary", () => {
          S.time = null;
          startBooking(2);
        })
      );
      return;
    }

    const index = Math.min(S.artistIndex, S.freeArtists.length - 1);
    const artist = S.freeArtists[index];
    const chosen = S.draft.artistId === artist.id;

    const photo = artist.photo_url
      ? el("img", { class: "master__photo", src: artist.photo_url, alt: artist.name })
      : el("div", { class: "master__photo master__photo--empty" }, "фото скоро появится");

    mount(
      bookingHeader("Мастер"),
      progress(3),
      el("span", { class: "label" }, "Шаг 3 из 4"),
      el("h1", {}, "Кто делает?"),
      el(
        "div",
        { class: "master" },
        photo,
        el(
          "div",
          { class: "master__body" },
          el("div", { class: "master__name" }, artist.name),
          artist.comment ? el("div", { class: "master__comment" }, artist.comment) : null,
          el("div", { class: "master__free" }, `Свободен: ${S.day}, ${S.time}`)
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
        el("span", { class: "pager__counter" }, `${index + 1} / ${S.freeArtists.length}`),
        el(
          "button",
          {
            class: "pager__btn",
            type: "button",
            disabled: index >= S.freeArtists.length - 1,
            onClick: () => {
              S.artistIndex = Math.min(S.freeArtists.length - 1, index + 1);
              renderBooking();
            },
          },
          "→"
        )
      ),
      el("div", { class: "hr" }),
      btn(chosen ? "✅ Мастер выбран" : "Выбрать этого мастера", "primary", () => {
        S.draft.artistId = artist.id;
        S.draft.artistName = artist.name;
        startBooking(4);
      })
    );
  }

  function summaryCard() {
    const rows = [];
    rows.push([
      "Эскиз",
      S.draft.sketch ? S.draft.sketch.title : "своя идея",
    ]);
    rows.push(["Мастер", S.draft.artistName || "—"]);
    rows.push(["Когда", `${S.day}, ${S.time}`]);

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

  function stepContacts() {
    const nameInput = el("input", {
      class: "input",
      placeholder: "Иван Петров",
      value: S.draft.name || "",
      onInput: (event) => {
        S.draft.name = event.target.value;
      },
    });

    const phoneInput = el("input", {
      class: "input",
      placeholder: "+7 900 123-45-67",
      inputmode: "tel",
      value: S.draft.phone || "",
      onInput: (event) => {
        S.draft.phone = event.target.value;
      },
    });

    const commentInput = el("textarea", {
      class: "textarea",
      placeholder: "Место на теле, пожелания, аллергии",
      onInput: (event) => {
        S.draft.comment = event.target.value;
      },
    });
    commentInput.value = S.draft.comment || "";

    const ready =
      S.draft.name.trim().length >= 2 &&
      S.draft.phone.replace(/\D/g, "").length >= 10;

    let sending = false;

    const submit = btn("Записаться", "primary", async (event) => {
      if (sending) return;
      sending = true;
      event.target.disabled = true;
      event.target.textContent = "Отправляю…";
      try {
        const payload = {
          sketch_id: S.draft.sketch?.id || null,
          artist_id: S.draft.artistId || null,
          date: S.day,
          time: S.time,
          name: S.draft.name.trim(),
          phone: S.draft.phone.trim(),
          comment: S.draft.comment.trim(),
          custom_text: S.draft.sketch ? "" : S.draft.customText.trim(),
          upload_id: S.draft.uploadId,
        };
        const data = await api("/api/bookings", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showSuccess(data);
      } catch (error) {
        fail(error);
        sending = false;
        event.target.disabled = false;
        event.target.textContent = "Записаться";
      }
    }, { disabled: !ready });

    mount(
      bookingHeader("Подтверждение"),
      progress(4),
      el("span", { class: "label" }, "Шаг 4 из 4"),
      el("h1", {}, "Проверьте запись"),
      summaryCard(),
      el("div", { class: "hr" }),
      field("Имя", nameInput),
      field("Телефон", phoneInput),
      field("Комментарий", commentInput, "Необязательно"),
      submit
    );
  }

  function showSuccess(data) {
    S.draft = {
      sketch: null,
      customText: "",
      uploadId: null,
      uploadUrl: null,
      name: S.draft.name,
      phone: S.draft.phone,
      comment: "",
    };
    S.step = 1;
    S.day = null;
    S.time = null;
    S.slots = [];
    S.freeArtists = [];
    S.sketches = [];
    S.days = null;

    mount(
      topbar(null),
      el("span", { class: "label" }, "Готово"),
      el("h1", {}, `Запись №${data.id}`),
      el(
        "p",
        {},
        `${data.label}, ${data.time}${data.artist ? " · мастер " + data.artist : ""}`
      ),
      el("div", { class: "card" }, el("p", {}, "Заявка ушла мастеру. Он подтвердит запись и напишет вам в Telegram.")),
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
    mount(topbar(showHome, "Мои записи"), el("p", { class: "dim" }, "Загружаю…"));
    try {
      const data = await api("/api/bookings");
      renderMy(data.items);
    } catch (error) {
      fail(error);
      showHome();
    }
  }

  function renderMy(items) {
    if (!items.length) {
      mount(
        topbar(showHome, "Мои записи"),
        el("h1", {}, "Мои записи"),
        el("div", { class: "empty" }, "Пока нет записей. Выберите эскиз — и запишитесь на удобное время."),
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
        tg?.showConfirm?.(`Отменить запись №${item.id}?`, (ok) => resolve(Boolean(ok)));
      } catch (e) {
        resolve(true);
      }
    });
    if (!confirmed) return;

    try {
      await api(`/api/bookings/${item.id}/cancel`, { method: "POST" });
      toast("Запись отменена");
      showMy();
    } catch (error) {
      fail(error);
    }
  }

  init();
})();
