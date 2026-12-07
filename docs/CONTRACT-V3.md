# Контракт v3: правки после второго списка

Проект: `C:\Users\Нури\Desktop\TatuBot-MiniApp`.
Стиль — как в `docs/DESIGN-BRIEF.md` (тёмный `#0C0C0E`, лайм `#D8FF3E`, крем `#F3EFE7`,
капсовые лейблы, радиусы 12–24). Это важно для всех UI-агентов.

## Правила

1. Каждый агент правит **только свои файлы** (таблица ниже). Чужие не трогать.
2. **git не использовать**, бота/сервер не запускать (кроме предусмотренного в задачах),
   `.env`, `data/`, `tools/`, `.devcontainer` не трогать.
3. После работы: `node --check` своих JS, баланс скобок CSS, `python -m pyflakes bot server tests`
   (backend), `python tests\api_test.py` (backend).
4. Не менять имена классов/эндпоинтов, которые уже используются, если это не оговорено.

## Владение файлами

| Агент | Файлы |
|---|---|
| `backend-v3` | `bot/database/**`, `bot/services/**`, `server/**`, `tests/api_test.py` |
| `app-flow-v3` | `webapp/app.js`, `webapp/booking.css` |
| `artist-cabinet-v3` | `webapp/artist.js` (новый), `webapp/artist.css` (новый), `webapp/index.html` |
| `admin-tg-v3` | `webapp/admin.js`, `webapp/admin.css` |

## Задача 1. «null» в интерфейсе (app-flow-v3)

Причина: `Element.replaceChildren(null)` превращает `null` в текстовый узел `"null"`.
Уже воспроизведено: в шторке эскиза после заголовка (`sheet-body`) и на шагах,
где `mount(..., condition ? node : null)`.

Требования:
- В `mount()` и во всех прямых вызовах `.replaceChildren(...)` отфильтровать
  `null`, `undefined`, `false` (и `""`, если это пустой текстовый узел).
- Найти и убрать все места, где в DOM может попасть текст `"null"` / `"undefined"`.
- Проверить: шторка эскиза, шаги записи, «Мои записи», каталог, успех.

## Задача 2. «Своя идея» остаётся в «Эскизах» (app-flow-v3)

Сейчас кнопка «Своя идея» в каталоге уводит на отдельный экран «Что будем бить?».
Нужно: по нажатию форма «своей идеи» раскрывается **прямо в каталоге**:
поле описания, прикрепление референса, подсказка, кнопка «Далее».
Отдельный шаг «Что будем бить?» больше не нужен — удалить его из потока.

## Задача 3. Дата и время одним экраном (app-flow-v3)

- Убрать отдельный шаг выбора времени.
- На экране «дата»: список дней; при выборе дня **ниже** появляется свободное
  время этого дня; выбор времени включает «Далее».
- При смене дня выбранное время сбрасывается, список времени перезагружается.
- Пока день не выбран — времени нет, «Далее» неактивна.

Новый поток: **каталог (эскиз/своя идея) → мастер → дата+время → контакты**.
`STEPS = 3`, прогресс «Шаг N из 3», шаги: 1 — мастер, 2 — дата и время, 3 — контакты.
«Назад»: мастер → каталог (со сбросом выбора), дата → мастер, контакты → дата.
Сохранить sticky-CTA, дизайн, анимации, текущие обработчики.

## Задача 4. Кабинет мастера (backend-v3 + artist-cabinet-v3 + admin-tg-v3)

### 4.1 База и бот (backend-v3)

- В `artists` добавить колонку `tg_id INTEGER` (nullable). Миграция в `db.py`
  (`ALTER TABLE ... ADD COLUMN`), в `schema.sql` — для новых баз.
  Частичный уникальный индекс:
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_artists_tg_id ON artists(tg_id) WHERE tg_id IS NOT NULL;`
  Если создать индекс не удаётся из-за дублей — залогировать и продолжить.
- `ArtistRepository`: `get_by_tg_id`, `tg_id` в `create/update/list`, при дубле — ошибка.
- Уведомления мастеру: новый `bot/services/notifications.py`
  - `notify_artist_new_booking(bot, artist, booking, sketch_title)` — «🖋 Новый заказ №N»
    с датой/временем/клиентом/телефоном/работой;
  - `notify_artist_cancelled(bot, artist, booking)` — «Заказ №N отменён клиентом».
  - Отправка через `bot.send_message` в try/except (мастер мог не запускать бота).
- В `POST /api/bookings` после успешного создания — уведомить мастера (если `tg_id`).
- В `POST /api/bookings/{id}/cancel` — уведомить мастера об отмене.

### 4.2 Админский API: tg_id (backend-v3)

- `POST /api/admin/artists` и `.../{id}/update` принимают `tg_id` (число или null).
  Валидация: целое, 5…15 цифр (со знаком минус допустимо), уникальность.
- `GET /api/admin/artists` отдаёт `tg_id` у каждого мастера.

### 4.3 Публичный API кабинета (backend-v3, только для мастера)

Пользователь определяется по `initData`. Если его Telegram id не совпадает
ни с одним `artists.tg_id` → `403 {"error":"forbidden"}`.

```
GET  /api/bootstrap
     -> добавь "is_artist": bool,
        "artist": {id,name,comment,photo_url,styles:[{id,title}]} | null

GET  /api/artist/overview
     -> {artist:{id,name,comment,photo_url,styles}, stats:{bookings_total,
         by_status:{...}, revenue_done, upcoming}}

GET  /api/artist/bookings?status=all|new|confirmed|done|declined|cancelled&limit=50
     -> {items:[{id,date,label,time,customer,phone,sketch,is_custom,status,status_label}]}

POST /api/artist/bookings/{id}/status {"status":"confirmed|done|declined"} -> {ok}

GET  /api/artist/profile
     -> {artist:{id,name,comment,photo_url,styles,tg_id}, styles:[{id,title}]}

POST /api/artist/profile {name?,comment?,upload_id?,style_ids?} -> {ok}

GET  /api/artist/portfolio -> {items:[{id,photo_url,title}]}
POST /api/artist/portfolio {upload_id,title?} -> {id}
DELETE /api/artist/portfolio/{id} -> {ok}

GET  /api/artist/days -> {days:[{date,label,off}]}
POST /api/artist/days {date, off:true|false} -> {ok}
```

Мастер может менять статус только **своих** записей; `new → confirmed/declined`,
`confirmed → done/declined`. Остальное — 400.

### 4.4 Кабинет в приложении (artist-cabinet-v3)

Новый файл `webapp/artist.js` (IIFE, без импортов) + `webapp/artist.css`.
Экспорт: `window.TatuArtist = { open }`. Полноэкранный слой поверх `#app`
(по аналогии с админкой), кнопка «←»/закрытие возвращает в приложение.

Разделы:
1. **Заказы** — список своих записей (фильтр по статусу), карточка: дата/время,
   клиент, телефон (tel:), работа/своя идея, статус; действия «Подтвердить»,
   «Завершить», «Отклонить» (только валидные переходы).
2. **Статистика** — всего записей, по статусам, выполнено и сумма, ближайшие.
3. **Портфолио** — сетка работ, добавление фото (`/api/upload?kind=portfolio`),
   удаление; подписи необязательны (пустые не показывать).
4. **Профиль** — имя, комментарий, фото (upload), стили (чекбоксы из
   `GET /api/artist/profile` → `styles`), сохранение.
5. **Выходные** — ближайшие дни, переключатель «Работает/Выходной».

Оформление — по `docs/DESIGN-BRIEF.md`: префикс `.art*`, токены из `styles.css`,
тап-зоны ≥44px, ошибки через toast, без `alert`. `index.html` — добавить
`artist.css` и `artist.js` после `app.js`/`admin.js`.

Кнопка входа: на главной экране `app.js` показывает «👤 Кабинет мастера»,
если `bootstrap.is_artist`, и вызывает `window.TatuArtist.open()` (делает app-flow-v3).

### 4.5 Админка: поле Telegram ID (admin-tg-v3)

- В форме создания/редактирования мастера — поле «Telegram ID мастера»
  (число, необязательное), подсказка: «ID нужен, чтобы присылать уведомления
  о заказах. Узнать: @userinfobot».
- Отправлять в API как `tg_id` (число) или `null`.
- В карточке мастера показывать: «TG: 123456789» или «ID не указан».
- Ошибку 400 от сервера (занятый id / неверный формат) показывать toast'ом.
- Не ломать остальные формы и разделы.

## Порядок проверки (lead)

1. `scripts\check.ps1` — API/smoke/race, `node --check`, импорты.
2. Живой браузер: каталог → своя идея → мастер → дата+время → контакты → успех;
   проверка отсутствия «null»; кабинет мастера (заказы, статистика, портфолио,
   профиль, выходные); админка (поле TG id).
3. API-проверка кабинета с подписью initData под `tg_id` мастера.
