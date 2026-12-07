# Контракт v5: убираем статусы «набит» и «забронирован»

Проект: `C:\Users\Нури\Desktop\TatuBot-MiniApp`. Git не использовать, бота/сервер не запускать.

## Причина

Статус `done` («набит») навсегда блокировал эскиз: даже если в админке добавить
количество, эскиз оставался недоступным. Нужно упростить: **единственный источник
правды — количество (`quantity`)**. У эскиза два состояния для клиента:
«в наличии» и «закончился». Статусов «набит» и «забронирован» больше нет.

## Правила

- `quantity > 0` и `is_active = 1` → эскиз **в наличии**, доступен для записи.
- `quantity = 0` или `is_active = 0` → **закончился** (недоступен).
- Поле `status` остаётся в API только для совместимости и всегда вычисляется:
  `available` / `booked` (значение `done` не используется никогда).
- Запись клиента просто уменьшает `quantity` на 1; отмена/отклонение — возвращает.
- «Набит» больше не ставится: завершение записи (`done`) не меняет эскиз.

## Владение файлами

| Агент | Файлы |
|---|---|
| `backend-status` | `bot/database/**`, `bot/services/**`, `bot/handlers/admin/sketches.py`, `bot/handlers/admin/bookings.py` (только если нужно), `bot/keyboards/admin.py`, `bot/keyboards/__init__.py`, `server/**`, `tests/api_test.py`, `tests/race_test.py`, `tests/smoke_test.py` |
| `app-status` | `webapp/app.js`, `webapp/booking.css` |
| `admin-status` | `webapp/admin.js`, `webapp/admin.css` |

## Backend (backend-status)

1) `SketchRepository`:
   - убрать все ветки `status = 'done'`;
   - `reserve(id)`: `UPDATE sketches SET quantity = quantity - 1, status = CASE WHEN quantity-1 <= 0 THEN 'booked' ELSE 'available' END WHERE id=? AND quantity > 0 AND is_active = 1`; True при успехе.
   - `release(id)`: `quantity = MIN(quantity + 1, 999)`, `status = CASE WHEN is_active = 1 THEN 'available' ELSE 'booked' END`.
   - `set_quantity(id, value)`: значение 0…999, `status = CASE WHEN is_active=1 AND value>0 THEN 'available' ELSE 'booked' END` — **без проверки done** (это и есть исправление бага).
   - `set_active(id, active)`: `status` по количеству.
   - `create`/`update`: `status` только по `is_active` и `quantity`.
   - `list_available` / `count_available` / `only_available`: по `quantity > 0 AND is_active = 1`.
   - Убрать тексты «Уже набит» / «Забронирован» из `SKETCH_STATUS` (оставить только «В наличии» / «Закончился»).
2) `BookingService`:
   - `create()`: эскиз доступен, если `is_active` и `quantity > 0`; никаких проверок `done`.
   - `change_status()`: при `done` **не трогать** эскиз (убрать `set_status(..., 'done')`); при cancelled/declined — `release()`.
   - `delete_booking()` / `purge()` — как сейчас (release для активных).
3) Миграция в `db.py`: после добавления `quantity` пересчитать `status`:
   `UPDATE sketches SET status = CASE WHEN is_active = 1 AND quantity > 0 THEN 'available' ELSE 'booked' END`
   (старые `done` превращаются в `booked`; при добавлении количества эскиз снова станет `available`).
4) Бот-админка (`bot/keyboards/admin.py`, `bot/handlers/admin/sketches.py`):
   - карточка: только «В наличии: N шт.» или «Закончился»; убрать «Уже набит»/«Забронирован»;
   - убрать кнопку/действие перевода в `done` (callback `adm:sk:status:...:done`);
   - оставить «📦 Количество» и скрытие/показ (`is_active`) — это не статус склада;
   - список эскизов: эмодзи по количеству (нет в наличии — приглушённый), без «набит».
5) API (`server/app.py`):
   - в элементах эскизов `status` вычисляется по quantity/is_active (никаких `done`);
   - `quantity` уже есть; админские create/update — как раньше;
   - если где-то осталась фильтрация по `status = 'available'` — заменить на quantity-логику.
6) Тесты:
   - `tests/smoke_test.py`: убрать ожидание `sketch.status == 'done'` после завершения записи; проверить, что количество не изменилось/изменилось корректно.
   - `tests/api_test.py`: убрать/поправить проверки статуса `done`; добавить: эскиз с `status='done'` и `quantity=0` → `set_quantity(2)` (админский update) → `status='available'`, запись проходит;
     завершение записи (`done`) не меняет `quantity` и не блокирует эскиз.
   - `tests/race_test.py`: убрать guard `done`; проверить, что после done эскиз доступен при наличии количества.
   - `pyflakes` = 0; api/smoke/race — зелёные.

## Mini App: клиент (app-status)

- Убрать бейджи **«Набит»** и **«Забронирован»**.
- Карточка каталога: всегда показывать остаток «N шт.»; при 0 — бейдж **«Закончился»**
  и приглушённое фото; карточка открывается (посмотреть детали), но записаться нельзя.
- Шторка: «В наличии: N шт.» либо «Закончился»; кнопка «Записаться» только при количестве > 0.
- Доступность считать по `quantity` (фолбэк на `status === 'available'`, если поля нет).
- Ошибки сервера «Эскиз закончился» — как сейчас (toast + обновление каталога).
- Убрать тексты «Эскиз занят» / «Все экземпляры забронированы» → «Эскиз закончился».

## Mini App: админка (admin-status)

- В списке эскизов: бейдж «N шт.»; при 0 — «Закончился» (без «набит»/«забронирован»).
- Убрать любые фильтры/подписи по статусам `booked`/`tattooed`.
- Формы и быстрые «+1/−1» — как сейчас; после изменения количества статус обновляется
  автоматически (в т.ч. для ранее «набитых»).
- Не ломать остальные разделы.
