# Контракт параллельной работы (не нарушать)

Проект: `C:\Users\Нури\Desktop\TatuBot-MiniApp` (GitHub: Vashmacaca/zayavkinatatoo).
Окружение: Windows, Python 3.15, зависимости установлены глобально (aiogram, aiohttp,
aiosqlite, dotenv, Pillow). Запуск тестов: `python tests\api_test.py` из папки проекта.

## Правила

1. Каждый агент правит **только свои файлы**. Чужие не трогать, даже если «очевидно».
2. **git не использовать**: ни commit, ни push, ни checkout. Интеграцию делает lead.
3. Не запускать бота/сервер, не трогать `.env`, `.devcontainer`, `tools/`, `data/`.
4. После правок: `python -m pyflakes <свои файлы>` — должно быть 0 ошибок.
5. В отчёте: что сделано, какие файлы изменены, что проверено, что осталось.

## Владение файлами

| Агент | Файлы |
|---|---|
| backend | `bot/database/**`, `bot/services/**`, `bot/utils/validation.py`, `bot/handlers/admin/**`, `bot/keyboards/admin.py`, `bot/keyboards/__init__.py`, `server/**`, `tests/api_test.py` |
| webapp-booking | `webapp/app.js`, `webapp/booking.css` |
| webapp-admin | `webapp/admin.js`, `webapp/admin.css`, `webapp/index.html`, `webapp/styles.css` |

`webapp/index.html` обязателен порядок подключения:
`styles.css`, `booking.css`, `admin.css`, затем `app.js`, затем `admin.js`.
`admin.js` вешает `window.TatuAdmin = { open() }`; `app.js` вызывает его по кнопке.

## База данных (backend)

Новые таблицы (в `schema.sql`, создаются автоматически при старте):

```sql
artist_styles(
  artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  style_id  INTEGER NOT NULL REFERENCES styles(id)  ON DELETE CASCADE,
  PRIMARY KEY (artist_id, style_id)
);

portfolio(
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id  INTEGER NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  photo_id   TEXT NOT NULL,             -- file_id Telegram или 'file:uploads/...'
  title      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

Репозитории:
- `ArtistRepository`: `styles_of(artist_id)`, `set_styles(artist_id, ids)`,
  `artists_by_style(style_id)`, остальное как есть.
- Новый `PortfolioRepository`: `list_for_artist`, `add`, `get`, `delete`, `count_for_artist`.

## Публичный API (изменения)

- `GET /api/bootstrap` — добавить `"is_admin": bool` (Telegram id пользователя в `config.admin_ids`).
  В каждом объекте `artists[]` добавить `"styles": [{"id":..,"title":..}]`.
- `GET /api/sketches?style=` — без изменений.
- `GET /api/artists?style_id=` — если `style_id` задан, только активные мастера,
  у которых этот стиль в `artist_styles`. Формат элемента:
  `{id, name, comment, photo_url, styles:[{id,title}]}`.
- `GET /api/days?artist_id=` — доступность для конкретного мастера.
- `GET /api/slots?date=&artist_id=` — свободные слоты мастера.
- `GET /api/portfolio?artist_id=` — `{items:[{id, photo_url, title}]}`.
- `POST /api/bookings` — без изменений (artist_id обязателен, если есть мастера).

## Админский API (только для id из ADMIN_IDS; иначе 403 `{"error":"forbidden"}`)

Все POST принимают JSON. Ответы ошибок: `{"error":"текст"}`, статус 400.

```
GET  /api/admin/overview
     -> {stats:{users,sketches,artists,bookings_total,by_status:{status:count},revenue_planned,revenue_done}}

GET  /api/admin/bookings?status=all|<status>&limit=50
     -> {items:[{id,status,status_label,date,label,time,customer,phone,artist,sketch,is_custom}]}

POST /api/admin/bookings/{id}/status  {"status":"confirmed|done|declined|cancelled"}
DELETE /api/admin/bookings/{id}
DELETE /api/admin/bookings?status=cancelled|done|all   -> {removed:N}

GET  /api/admin/sketches?style_id=
     -> {items:[{id,style_id,title,description,size,price,status,is_active,photo_url}]}
POST /api/admin/sketches      {style_id,title,description?,size?,price,upload_id?} -> {id}
POST /api/admin/sketches/{id}/update {title?,description?,size?,price?,upload_id?} -> {ok}
POST /api/admin/sketches/{id}/toggle -> {ok,is_active}
DELETE /api/admin/sketches/{id}

GET  /api/admin/artists
     -> {items:[{id,name,comment,is_active,photo_url,styles:[{id,title}],portfolio_count}]}
POST /api/admin/artists       {name,comment?,upload_id?,style_ids?:[int]} -> {id}
POST /api/admin/artists/{id}/update {name?,comment?,upload_id?,style_ids?} -> {ok}
POST /api/admin/artists/{id}/toggle -> {ok,is_active}
DELETE /api/admin/artists/{id}

POST /api/admin/artists/{id}/portfolio {upload_id,title?} -> {id}
DELETE /api/admin/portfolio/{id}

GET  /api/admin/styles -> {items:[{id,title,emoji,description,is_active}]}
POST /api/admin/styles {title,emoji?,description?} -> {id}
POST /api/admin/styles/{id}/toggle -> {ok,is_active}
DELETE /api/admin/styles/{id}

GET  /api/admin/schedule -> {days:[{date,label,closed,blocked_count}],slots:["11:00",...]}
POST /api/admin/schedule/day  {date, closed:bool} -> {ok}
POST /api/admin/schedule/slot {date, time, blocked:bool} -> {ok}
```

`POST /api/upload` (уже есть) — принимает `?kind=sketch|artist|portfolio|reference`,
возвращает `{upload_id,url}`. `upload_id` из админских методов превращается в
`file:uploads/<upload_id>` для `photo_id`.

## Валидация (backend)

Новый `bot/utils/validation.py`:

```python
parse_price(raw: str) -> int      # только цифры и пробелы; 0..1_000_000; иначе ValueError("Цена должна быть числом")
parse_stock(raw: str) -> int      # только цифры; 0..10_000
parse_title(raw, min_len=2, max_len=60) -> str
parse_size(raw: str) -> str       # до 30 символов, '—'/'-' -> ''
```

Использовать в `bot/handlers/admin/sketches.py`, `artists.py`, `styles.py`
и продублировать проверки в `server/app.py` (админские endpoints).

## Поведение админки бота (backend)

1. При создании эскиза отправляется **только профиль эскиза** (одно сообщение).
   Убрать «✅ Товар создан» и повторный вывод списка.
   Аналогично для мастера: только карточка.
2. В карточке мастера — кнопки «🎨 Стили» и «🖼 Работы».
   - `adm:astyle:{artist_id}:{style_id}` — переключить стиль (✅/⬜ в списке).
   - `adm:aportfolio:{artist_id}` — список работ + «➕ Добавить фото» (FSM) и удаление.
3. Валидация всех числовых полей через `validation.py`, при ошибке — понятный текст.

## Mini App (frontend)

### webapp-booking (app.js, booking.css)

Порядок записи: эскиз/своя идея → **мастер** → дата → время → контакты.

- мастер выбирается по стилю эскиза: `GET /api/artists?style_id=<sketch.style_id>`;
  для «своей идеи» — без фильтра. Карусель как сейчас (фото, описание, ◀️ ▶️),
  плюс кнопка «🖼 Работы» — галерея `GET /api/portfolio?artist_id=` (модалка/лента).
- после выбора мастера: `GET /api/days?artist_id=`, затем
  `GET /api/slots?date=&artist_id=`.
- кнопка «Далее/Записаться» **включается сразу** при вводе текста в поле «своя идея»
  и при заполнении имени/телефона (без перерисовки экрана) — исправляет баг
  «кнопка недоступна».
- на главном экране: если `bootstrap.is_admin` → кнопка «🛠 Админка»,
  вызывает `window.TatuAdmin.open()`.

### webapp-admin (admin.js, admin.css, index.html, styles.css)

Экраны (внутри `window.TatuAdmin.open()`, закрытие — возврат на главный):
1. **Статистика** — `/api/admin/overview`.
2. **Записи** — фильтр по статусу, смена статуса, удаление, очистка по статусам.
3. **Эскизы** — список по стилю, добавление (фото из файла через `/api/upload?kind=sketch`),
   правка цены/названия/размера, скрыть/показать, удалить.
4. **Мастера** — добавление, фото, комментарий, стили (чекбоксы), скрыть, удалить,
   портфолио (добавить фото/удалить).
5. **Стили** — добавить/скрыть/удалить.
6. **График** — закрыть/открыть день, блокировать отдельные часы.

Все запросы — с заголовком `X-Telegram-Init-Data` (как в `api()` из app.js).
Ошибки — всплывающей плашкой (`toast`), не `alert`.

---

# Дополнение v2 (вторая итерация правок)

## A. Выходные мастера (backend)

Новая таблица (в `schema.sql`, создаётся автоматически):

```sql
artist_days_off(
  artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  date      TEXT NOT NULL,                     -- YYYY-MM-DD
  PRIMARY KEY (artist_id, date)
);
```

Репозиторий `ArtistRepository` (или отдельный `ArtistDayOffRepository` — на выбор backend):
`is_day_off(artist_id, date)`, `set_day_off(artist_id, date, off: bool)`,
`days_off_for(artist_id, start, end) -> dict[str, bool]`.

Правила в `BookingService`:
- `free_slots(date, artist_id=...)` → `[]`, если день выходной у мастера;
- `available_days(artist_id=...)` → день недоступен;
- `free_artists(date, time)` → мастер не попадает в список;
- `create()` → `BookingError("Мастер не работает в этот день")`.

Админский API (только админ):

```
GET  /api/admin/artists/{id}/days
     -> {days:[{date,label,off}]}      // период future_days() (как график)
POST /api/admin/artists/{id}/days  {"date":"YYYY-MM-DD","off":true|false} -> {ok:true}
```

## B. Подписи портфолио (backend + app)

`title` работы может быть пустым. В API `/api/portfolio` и `/api/admin/*/portfolio`
значения-заглушки `"Без имени"`, `"Без названия"` нормализуются в `""`.
В приложении (webapp) пустая подпись **не выводится вообще** — только фото.

## C. Баг шага «эскиз» (webapp-booking)

При возврате с шага «мастер» на шаг «эскиз»:
- ранее выбранный эскиз должен быть виден как выбранный (подсветка/outline)
  сразу после рендера — сейчас `paintCards()` вызывается только по клику;
- повторный тап по уже выбранному эскизу **не должен снимать выбор**
  (сейчас тап по выбранному сбрасывает выбор, из-за чего кажется, что
  эскизы «не выбираются»);
- кнопка «Далее» при возврате должна быть активна, если выбор уже есть
  (`refreshReady()` после рендера);
- в блоке «своя идея» то же самое: кнопка активна при непустом тексте/референсе
  сразу после рендера.

## D. График в админке Mini App (webapp-admin)

Часы выбранного дня должны отображаться **сразу под этим днём** (внутри его
блока), а не отдельным списком внизу экрана. Дни, у которых есть закрытые
часы, — показывать счётчик. Кнопки «Свободно/Закрыто» — как сейчас.

В карточке мастера добавить «📅 Выходные»: список ближайших дней
(`GET /api/admin/artists/{id}/days`) с переключателем `off`/`on`
(`POST /api/admin/artists/{id}/days`). После переключения — перерисовать список,
не закрывая экран.