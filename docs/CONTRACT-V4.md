# Контракт v4: количество (склад) эскизов

Проект: `C:\Users\Нури\Desktop\TatuBot-MiniApp`. Git не использовать, бота/сервер не запускать.

## Идея

У каждого эскиза есть **количество в наличии** (`quantity`). Клиент видит, сколько
осталось. При создании записи количество уменьшается на 1, при отмене —
возвращается. В админке количество можно менять (завоз, корректировка).
Когда количество = 0, эскиз недоступен для записи.

## Владение файлами

| Агент | Файлы |
|---|---|
| `backend-stock` | `bot/database/**`, `bot/services/**`, `bot/handlers/admin/**`, `bot/keyboards/admin.py`, `server/**`, `tests/api_test.py`, `tests/race_test.py` |
| `app-stock` | `webapp/app.js`, `webapp/booking.css` |
| `admin-stock` | `webapp/admin.js`, `webapp/admin.css` |

## База (backend-stock)

- `sketches.quantity INTEGER NOT NULL DEFAULT 1` (0…999).
- Миграция в `db.py`: `ALTER TABLE sketches ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1`;
  затем `UPDATE sketches SET quantity = CASE WHEN status = 'available' THEN 1 ELSE 0 END`.
- В `schema.sql` — та же колонка для новых баз.
- Инвариант: `status = 'available'` ⇔ `is_active = 1 AND quantity > 0 AND status != 'done'`.
  `status = 'booked'` — когда quantity = 0 (или скрыт), `done` — работа набита (навсегда).

## Репозиторий (backend-stock)

`SketchRepository`:
- `reserve(sketch_id) -> bool` — атомарно:
  `UPDATE sketches SET quantity = quantity - 1,
   status = CASE WHEN quantity - 1 <= 0 THEN 'booked' ELSE status END
   WHERE id = ? AND quantity > 0 AND status != 'done' AND is_active = 1`
  (True, если удалось).
- `release(sketch_id)` — вернуть единицу:
  `UPDATE sketches SET quantity = quantity + 1,
   status = CASE WHEN status = 'booked' THEN 'available' ELSE status END
   WHERE id = ? AND status != 'done'`.
- `set_quantity(sketch_id, value)` — админская корректировка: значение 0…999,
  пересчитать status (`0 → 'booked'`, `>0 → 'available'`, `done` не трогать).
- `create`/`update` принимают `quantity` (по умолчанию 1 при создании).

## Сервис (backend-stock)

- `create()`: эскиз должен быть активным, не `done` и `quantity > 0`; вместо старой
  проверки `status == 'available'` — атомарный `reserve()`, при неудаче
  `BookingError("Эскиз закончился. Выберите другой или загрузите свою идею.")`.
  Одна и та же работа может быть заказана несколько раз, пока есть количество
  (разные слоты).
- `change_status()`: при переходе в `cancelled`/`declined` — `release()`;
  при `done` — количество **не** менять (уже списано), статус эскиза не трогать.
- Повторный release при повторной смене статуса не допускать (переходы и так
  защищены проверкой текущего статуса).

## API (backend-stock)

- `GET /api/sketches` и `GET /api/admin/sketches`: элемент получает `"quantity": int`.
- `POST /api/admin/sketches`: принимает `quantity` (0…999, по умолчанию 1).
- `POST /api/admin/sketches/{id}/update`: принимает `quantity` (0…999) — завоз/корректировка;
  после изменения пересчитать `status`; ответ `{ok: true}`.
- Ошибки валидации — 400 с текстом.
- `POST /api/bookings` — без изменений в контракте, но 400 «Эскиз закончился» при quantity=0.

## Бот-админка (backend-stock)

- Карточка эскиза: показывать «В наличии: N шт.».
- Меню редактирования: кнопка «📦 Количество» → ввод числа → `set_quantity`,
  обновить карточку. Валидация 0…999.
- При создании эскиза (если это просто, не усложняя FSM): после создания
  количество по умолчанию 1; менять — через «📦 Количество». Ввод количества
  при создании — по возможности (необязательно).

## Mini App: клиент (app-stock)

- В каталоге карточка эскиза показывает остаток: «1 шт.» / «N шт.»,
  а при 0 — бейдж «Закончился» и карточка не открывается для записи.
- В шторке эскиза — строка «В наличии: N шт.»; кнопка «Записаться» только при
  `status === "available"`.
- Ошибка сервера «Эскиз закончился» — toast + обновить каталог.
- Не ломать: фильтр по стилю, «своя идея», поток записи, дизайн.

## Mini App: админка (admin-stock)

- Карточка эскиза: бейдж «N шт.» (0 — «закончился»).
- Форма создания и правки: поле «Количество, шт.» (0…999, default 1 при создании,
  текущее — при правке), отправляется как `quantity`.
- Быстрые кнопки «+1» / «−1» на карточке (отправляют `update` с новым значением).
- Ошибки — toast/inline, без `alert`. Не ломать остальные разделы.

## Тесты (backend-stock)

- Миграция: старая база без quantity → колонка, available=1, booked/done=0.
- API: create с quantity=2; две записи уменьшают до 0; третья — 400 «закончился»;
  отмена возвращает +1 и эскиз снова доступен; `update` количеством 5 разблокирует.
- Bot-админка: `set_quantity` и карточка (по возможности).
- `tests/race_test.py`: quantity=2, три одновременные заявки → ровно 2 успешны.
- `pyflakes` = 0; api/smoke/race — зелёные.
