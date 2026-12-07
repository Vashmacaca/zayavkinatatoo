"""Клавиатуры админ-панели."""

from __future__ import annotations

from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup
from aiogram.utils.keyboard import InlineKeyboardBuilder

from bot.utils.slots import human_date
from bot.utils.texts import booking_status_label, money


def admin_menu_kb() -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    kb.button(text="📊 Статистика", callback_data="adm:stats")
    kb.button(text="🎨 Стили", callback_data="adm:styles")
    kb.button(text="🖼 Эскизы", callback_data="adm:sk")
    kb.button(text="🧑‍🎨 Мастера", callback_data="adm:artists")
    kb.button(text="📅 Записи", callback_data="adm:bookings")
    kb.button(text="🚫 График", callback_data="adm:schedule")
    kb.button(text="📣 Рассылка", callback_data="adm:broadcast")
    kb.adjust(2, 2, 2, 1)
    kb.row(InlineKeyboardButton(text="⬅️ В меню", callback_data="menu"))
    return kb.as_markup()


def artists_admin_kb(
    artists, page: int = 0, pages: int = 1
) -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    for artist in artists:
        mark = "🟢" if artist["is_active"] else "🔴"
        photo = "📷 " if artist["photo_id"] else ""
        kb.button(
            text=f"{mark} {photo}{artist['name']}",
            callback_data=f"adm:artist:{artist['id']}",
        )
    kb.adjust(1)

    if pages > 1:
        nav: list[InlineKeyboardButton] = []
        if page > 0:
            nav.append(
                InlineKeyboardButton(
                    text="◀️", callback_data=f"adm:artists:{page - 1}"
                )
            )
        nav.append(InlineKeyboardButton(text=f"{page + 1}/{pages}", callback_data="noop"))
        if page + 1 < pages:
            nav.append(
                InlineKeyboardButton(
                    text="▶️", callback_data=f"adm:artists:{page + 1}"
                )
            )
        kb.row(*nav)

    kb.row(InlineKeyboardButton(text="➕ Новый мастер", callback_data="adm:artist:add"))
    kb.row(InlineKeyboardButton(text="⬅️ Назад", callback_data="adm:panel"))
    return kb.as_markup()


def artist_item_kb(artist) -> InlineKeyboardMarkup:
    toggle = "🔴 Скрыть" if artist["is_active"] else "🟢 Показать"
    kb = InlineKeyboardBuilder()
    kb.button(text="📝 Имя", callback_data=f"adm:arted:{artist['id']}:name")
    kb.button(
        text="💬 Комментарий", callback_data=f"adm:arted:{artist['id']}:comment"
    )
    kb.button(text="🖼 Фото", callback_data=f"adm:arted:{artist['id']}:photo_id")
    kb.button(text="🎨 Стили", callback_data=f"adm:astyle:{artist['id']}")
    kb.button(text="🖼 Работы", callback_data=f"adm:aportfolio:{artist['id']}")
    kb.button(text=toggle, callback_data=f"adm:artist:toggle:{artist['id']}")
    kb.button(text="🗑 Удалить", callback_data=f"adm:artist:del:{artist['id']}")
    kb.adjust(2, 2, 2, 1)
    kb.row(InlineKeyboardButton(text="⬅️ К мастерам", callback_data="adm:artists"))
    return kb.as_markup()


def artist_styles_kb(artist_id: int, styles, selected: set[int]) -> InlineKeyboardMarkup:
    """Список стилей с ✅/⬜: тап переключает специализацию мастера."""
    kb = InlineKeyboardBuilder()
    for style in styles:
        mark = "✅" if int(style["id"]) in selected else "⬜"
        kb.button(
            text=f"{mark} {style['emoji']} {style['title']}",
            callback_data=f"adm:astyle:{artist_id}:{style['id']}",
        )
    kb.adjust(1)
    kb.row(
        InlineKeyboardButton(
            text="⬅️ К мастеру", callback_data=f"adm:artist:{artist_id}"
        )
    )
    return kb.as_markup()


def portfolio_kb(artist_id: int, items) -> InlineKeyboardMarkup:
    """Список работ мастера: открыть работу, добавить новую."""
    kb = InlineKeyboardBuilder()
    for index, item in enumerate(items, start=1):
        title = str(item["title"] or "").strip()
        text = f"🖼 {index}. {title}" if title else f"🖼 Работа {index}"
        kb.button(
            text=text,
            callback_data=f"adm:apview:{artist_id}:{item['id']}",
        )
    kb.adjust(1)
    kb.row(
        InlineKeyboardButton(
            text="➕ Добавить фото", callback_data=f"adm:apadd:{artist_id}"
        )
    )
    kb.row(
        InlineKeyboardButton(
            text="⬅️ К мастеру", callback_data=f"adm:artist:{artist_id}"
        )
    )
    return kb.as_markup()


def portfolio_item_kb(artist_id: int, item_id: int) -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    kb.button(
        text="🗑 Удалить", callback_data=f"adm:apdel:{artist_id}:{item_id}"
    )
    kb.adjust(1)
    kb.row(
        InlineKeyboardButton(
            text="⬅️ К работам", callback_data=f"adm:aportfolio:{artist_id}"
        )
    )
    return kb.as_markup()


def artist_photo_kb() -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    kb.button(text="⏭ Без фото", callback_data="adm:artist:nophoto")
    kb.row(InlineKeyboardButton(text="✖️ Отмена", callback_data="cancel"))
    return kb.as_markup()


def styles_admin_kb(styles) -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    for style in styles:
        mark = "🟢" if style["is_active"] else "🔴"
        kb.button(
            text=f"{mark} {style['emoji']} {style['title']}",
            callback_data=f"adm:style:{style['id']}",
        )
    kb.adjust(1)
    kb.row(InlineKeyboardButton(text="➕ Новый стиль", callback_data="adm:style:add"))
    kb.row(InlineKeyboardButton(text="⬅️ Назад", callback_data="adm:panel"))
    return kb.as_markup()


def style_item_kb(style) -> InlineKeyboardMarkup:
    toggle = "🔴 Скрыть" if style["is_active"] else "🟢 Показать"
    kb = InlineKeyboardBuilder()
    kb.button(text=toggle, callback_data=f"adm:style:toggle:{style['id']}")
    kb.button(text="🗑 Удалить", callback_data=f"adm:style:del:{style['id']}")
    kb.adjust(1)
    kb.row(InlineKeyboardButton(text="⬅️ К стилям", callback_data="adm:styles"))
    return kb.as_markup()


def sketches_admin_kb(sketches, style_id: int, page: int, pages: int) -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    for sketch in sketches:
        quantity = int(sketch["quantity"] or 0)
        if not sketch["is_active"]:
            mark = "🔴"
        elif quantity > 0:
            mark = "🟢"
        else:
            # Эскиз закончился: остаётся в списке, но приглушён
            mark = "⚫️"
        price = money(sketch["price"]) if int(sketch["price"] or 0) else "—"
        kb.button(
            text=f"{mark} {sketch['title']} · {price}",
            callback_data=f"adm:sk:{sketch['id']}",
        )
    kb.adjust(1)

    if pages > 1:
        nav: list[InlineKeyboardButton] = []
        if page > 0:
            nav.append(
                InlineKeyboardButton(
                    text="◀️", callback_data=f"adm:sk:list:{style_id}:{page - 1}"
                )
            )
        nav.append(InlineKeyboardButton(text=f"{page + 1}/{pages}", callback_data="noop"))
        if page + 1 < pages:
            nav.append(
                InlineKeyboardButton(
                    text="▶️", callback_data=f"adm:sk:list:{style_id}:{page + 1}"
                )
            )
        kb.row(*nav)

    kb.row(
        InlineKeyboardButton(
            text="➕ Добавить эскиз", callback_data=f"adm:sk:new:{style_id}"
        )
    )
    kb.row(InlineKeyboardButton(text="⬅️ К стилям", callback_data="adm:sk"))
    return kb.as_markup()


def sketch_admin_kb(sketch) -> InlineKeyboardMarkup:
    sketch_id = sketch["id"]
    quantity = int(sketch["quantity"] or 0)
    toggle = "🔴 Скрыть" if sketch["is_active"] else "🟢 Показать"

    kb = InlineKeyboardBuilder()
    kb.button(text="💰 Цена", callback_data=f"adm:sked:{sketch_id}:price")
    kb.button(text="📏 Размер", callback_data=f"adm:sked:{sketch_id}:size_cm")
    kb.button(text="📝 Название", callback_data=f"adm:sked:{sketch_id}:title")
    kb.button(text="📄 Описание", callback_data=f"adm:sked:{sketch_id}:description")
    kb.button(text="🖼 Заменить фото", callback_data=f"adm:sked:{sketch_id}:photo_id")
    kb.button(text="📦 Количество", callback_data=f"adm:sked:{sketch_id}:quantity")
    kb.button(text=toggle, callback_data=f"adm:sk:toggle:{sketch_id}")
    kb.button(text="🗑 Удалить", callback_data=f"adm:sk:del:{sketch_id}")
    kb.adjust(2, 2, 2, 1, 1)

    # Закончившийся, но видимый эскиз можно быстро вернуть в продажу: это
    # обычный завоз одной штуки, статус пересчитается сам.
    if sketch["is_active"] and quantity == 0:
        kb.row(
            InlineKeyboardButton(
                text="🟢 Вернуть в продажу",
                callback_data=f"adm:sk:status:{sketch_id}:available",
            )
        )

    kb.row(
        InlineKeyboardButton(
            text="⬅️ К эскизам", callback_data=f"adm:sk:list:{sketch['style_id']}:0"
        )
    )
    return kb.as_markup()


def bookings_filters_kb(counts: dict[str, int]) -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    kb.button(text=f"📋 Все ({sum(counts.values())})", callback_data="adm:bookings:all")
    for status in ("new", "confirmed", "done", "declined", "cancelled"):
        kb.button(
            text=f"{booking_status_label(status)} ({counts.get(status, 0)})",
            callback_data=f"adm:bookings:{status}",
        )
    kb.adjust(2)
    kb.row(
        InlineKeyboardButton(text="🧹 Очистка записей", callback_data="adm:clean")
    )
    kb.row(InlineKeyboardButton(text="⬅️ Назад", callback_data="adm:panel"))
    return kb.as_markup()


def clean_kb(counts: dict[str, int]) -> InlineKeyboardMarkup:
    """Меню очистки записей по статусам."""
    kb = InlineKeyboardBuilder()
    kb.button(
        text=f"🚫 Отменённые и отклонённые ({counts.get('cancelled', 0)})",
        callback_data="adm:clean:cancelled",
    )
    kb.button(
        text=f"✅ Выполненные ({counts.get('done', 0)})",
        callback_data="adm:clean:done",
    )
    kb.button(
        text=f"🗑 Все записи ({counts.get('all', 0)})",
        callback_data="adm:clean:all",
    )
    kb.adjust(1)
    kb.row(InlineKeyboardButton(text="⬅️ Назад", callback_data="adm:bookings"))
    return kb.as_markup()


def bookings_list_kb(bookings, status: str) -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    for booking in bookings:
        kb.button(
            text=f"№{booking['id']} · {human_date(booking['date'])} {booking['time']} · {booking['customer_name']}",
            callback_data=f"adm:booking:{booking['id']}",
        )
    kb.adjust(1)
    kb.row(InlineKeyboardButton(text="⬅️ К записям", callback_data="adm:bookings"))
    return kb.as_markup()


def booking_admin_kb(booking) -> InlineKeyboardMarkup:
    booking_id = booking["id"]
    kb = InlineKeyboardBuilder()
    for status in ("confirmed", "done", "declined", "cancelled"):
        if status == booking["status"]:
            continue
        kb.button(
            text=booking_status_label(status),
            callback_data=f"adm:bstat:{booking_id}:{status}",
        )
    kb.adjust(2)
    kb.row(
        InlineKeyboardButton(
            text="🗑 Удалить запись", callback_data=f"adm:booking:del:{booking_id}"
        )
    )
    kb.row(InlineKeyboardButton(text="⬅️ К записям", callback_data="adm:bookings"))
    return kb.as_markup()


def schedule_days_kb(
    days: list[str], closed: set[str], partial: set[str]
) -> InlineKeyboardMarkup:
    """Список дней: 🟢 свободен, 🟡 часть часов занята, 🔴 закрыт."""
    kb = InlineKeyboardBuilder()
    for date in days:
        if date in closed:
            mark = "🔴"
        elif date in partial:
            mark = "🟡"
        else:
            mark = "🟢"
        kb.button(text=f"{mark} {human_date(date)}", callback_data=f"adm:day:{date}")
    kb.adjust(3)
    kb.row(InlineKeyboardButton(text="⬅️ Назад", callback_data="adm:panel"))
    return kb.as_markup()


def schedule_day_kb(
    date: str,
    slots: list[str],
    blocked: set[str],
    taken: set[str],
    day_closed: bool,
) -> InlineKeyboardMarkup:
    """Часы одного дня: 🟢 свободен, 🔴 занят вручную, 🟠 есть запись в боте."""
    kb = InlineKeyboardBuilder()

    if day_closed:
        kb.row(
            InlineKeyboardButton(
                text="🟢 Открыть день", callback_data=f"adm:day:toggle:{date}"
            )
        )
    else:
        for slot in slots:
            if slot in taken:
                kb.button(text=f"🟠 {slot}", callback_data="noop")
            elif slot in blocked:
                kb.button(text=f"🔴 {slot}", callback_data=f"adm:slot:toggle:{date}:{slot}")
            else:
                kb.button(text=f"🟢 {slot}", callback_data=f"adm:slot:toggle:{date}:{slot}")
        kb.adjust(3)
        kb.row(
            InlineKeyboardButton(
                text="🚫 Закрыть весь день", callback_data=f"adm:day:toggle:{date}"
            )
        )

    kb.row(InlineKeyboardButton(text="⬅️ К графику", callback_data="adm:schedule"))
    return kb.as_markup()


def confirm_kb(
    yes: str, no: str = "adm:panel", yes_text: str = "✅ Да"
) -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    kb.button(text=yes_text, callback_data=yes)
    kb.button(text="⬅️ Нет", callback_data=no)
    kb.adjust(2)
    return kb.as_markup()


def broadcast_confirm_kb() -> InlineKeyboardMarkup:
    kb = InlineKeyboardBuilder()
    kb.button(text="📣 Отправить всем", callback_data="adm:broadcast:send")
    kb.button(text="✖️ Отмена", callback_data="cancel")
    kb.adjust(1)
    return kb.as_markup()
