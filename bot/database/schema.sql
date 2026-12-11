-- Схема БД тату-салона. Применяется при каждом старте (IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS users (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    tg_id       INTEGER NOT NULL UNIQUE,
    username    TEXT,
    first_name  TEXT,
    is_blocked  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS styles (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    emoji       TEXT NOT NULL DEFAULT '🎨',
    description TEXT NOT NULL DEFAULT '',
    position    INTEGER NOT NULL DEFAULT 100,
    is_active   INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS artists (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    comment     TEXT NOT NULL DEFAULT '',            -- специализация, опыт, пожелания
    photo_id    TEXT,                                -- фото мастера (Telegram file_id)
    tg_id       INTEGER,                             -- Telegram ID мастера (кабинет и уведомления)
    is_active   INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Уникальный индекс idx_artists_tg_id (tg_id IS NOT NULL) создаёт миграция
-- в db.py: в старой базе колонки tg_id ещё нет, и CREATE INDEX упал бы здесь.

CREATE TABLE IF NOT EXISTS sketches (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    style_id    INTEGER NOT NULL REFERENCES styles(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    size_cm     TEXT NOT NULL DEFAULT '',
    price       INTEGER NOT NULL DEFAULT 0,
    photo_id    TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'available',   -- available | booked (вычисляется по quantity/is_active)
    quantity    INTEGER NOT NULL DEFAULT 1,          -- остаток на складе, шт. (0…999)
    is_active   INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sketches_style ON sketches(style_id);
CREATE INDEX IF NOT EXISTS idx_sketches_status ON sketches(status);

CREATE TABLE IF NOT EXISTS bookings (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sketch_id      INTEGER REFERENCES sketches(id) ON DELETE SET NULL,
    artist_id      INTEGER REFERENCES artists(id) ON DELETE SET NULL,
    is_custom      INTEGER NOT NULL DEFAULT 0,
    custom_photo_id TEXT,
    customer_name  TEXT NOT NULL,
    phone          TEXT NOT NULL,
    date           TEXT NOT NULL,                    -- YYYY-MM-DD
    time           TEXT NOT NULL,                    -- HH:MM
    comment        TEXT,
    kind           TEXT NOT NULL DEFAULT 'booking',  -- booking | consultation
    status         TEXT NOT NULL DEFAULT 'new',      -- new|confirmed|done|declined|cancelled
    status_seen    INTEGER NOT NULL DEFAULT 1,       -- 0 = клиент ещё не видел смену статуса
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bookings_slot ON bookings(date, time);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);

CREATE TABLE IF NOT EXISTS closed_days (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    date    TEXT NOT NULL UNIQUE,                    -- YYYY-MM-DD
    reason  TEXT
);

-- Специализация мастера: какие стили он ведёт (фильтр мастеров в Mini App)
CREATE TABLE IF NOT EXISTS artist_styles (
    artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
    style_id  INTEGER NOT NULL REFERENCES styles(id)  ON DELETE CASCADE,
    PRIMARY KEY (artist_id, style_id)
);
CREATE INDEX IF NOT EXISTS idx_artist_styles_style ON artist_styles(style_id);

-- Портфолио мастера: уже сделанные работы (фото из бота или загруженные в Mini App)
CREATE TABLE IF NOT EXISTS portfolio (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    artist_id  INTEGER NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
    photo_id   TEXT NOT NULL,                     -- file_id Telegram или 'file:uploads/...'
    title      TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_portfolio_artist ON portfolio(artist_id);

-- Выходные конкретного мастера: в этот день он не принимает записи
CREATE TABLE IF NOT EXISTS artist_days_off (
    artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
    date      TEXT NOT NULL,                     -- YYYY-MM-DD
    PRIMARY KEY (artist_id, date)
);
CREATE INDEX IF NOT EXISTS idx_artist_days_off_date ON artist_days_off(date);

-- Отдельные занятые часы: клиент записался по телефону, мастер занят и т.п.
CREATE TABLE IF NOT EXISTS blocked_slots (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    date    TEXT NOT NULL,                           -- YYYY-MM-DD
    time    TEXT NOT NULL,                           -- HH:MM
    reason  TEXT,
    UNIQUE (date, time)
);
CREATE INDEX IF NOT EXISTS idx_blocked_date ON blocked_slots(date);
