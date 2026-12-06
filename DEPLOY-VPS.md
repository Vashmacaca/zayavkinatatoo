# Деплой без GitHub-предупреждения

На Codespaces ссылка `*.app.github.dev` всегда показывает страницу
«You are about to access a development port…» — так GitHub защищает порты.
Убрать её нельзя. Зато на своём хостинге ссылка открывается сразу.

Ниже — два рабочих варианта. Оба используют один и тот же проект.

---

## Вариант A. VPS + Docker + Caddy (рекомендую)

Нужно: VPS с Ubuntu 22.04/24.04 (~200–400 ₽/мес, 1 ГБ RAM хватает).
Домен покупать **не нужно** — используем бесплатный `sslip.io`.

### 1. Подготовка сервера

```bash
ssh root@IP
apt update && apt install -y docker.io docker-compose-v2 git
```

### 2. Код и настройки

```bash
git clone https://github.com/Vashmacaca/zayavkinatatoo.git /opt/tatubot
cd /opt/tatubot
cp .env.example .env
nano .env
```

Заполните `BOT_TOKEN`, `ADMIN_IDS`, данные салона. `WEBAPP_URL` пока пустой.

### 3. Сборка и запуск

```bash
docker build -t tatubot .
docker run -d --name tatubot --restart=always \
  --env-file .env \
  -p 127.0.0.1:8080:8080 \
  -v /opt/tatubot/data:/app/data \
  tatubot
```

`-v` обязателен: база и загруженные референсы останутся при пересборке.

### 4. HTTPS-домен без покупки

`sslip.io` превращает IP в домен: `203.0.113.5` → `203-0-113-5.sslip.io`.

```bash
apt install -y caddy
nano /etc/caddy/Caddyfile
```

```
bot.203-0-113-5.sslip.io {
    reverse_proxy 127.0.0.1:8080
}
```

```bash
systemctl reload caddy
```

Caddy сам получит сертификат Let's Encrypt. Проверьте:
`https://bot.203-0-113-5.sslip.io` — должна открыться страница приложения.

### 5. Прописать адрес и перезапустить бота

```bash
cd /opt/tatubot
nano .env      # WEBAPP_URL=https://bot.203-0-113-5.sslip.io
docker rm -f tatubot
docker run -d --name tatubot --restart=always \
  --env-file .env -p 127.0.0.1:8080:8080 \
  -v /opt/tatubot/data:/app/data tatubot
```

Готово: бот живёт 24/7, ссылка открывается без предупреждений.

### 6. Обновление версии

```bash
cd /opt/tatubot
git pull
docker build -t tatubot .
docker rm -f tatubot
docker run -d --name tatubot --restart=always \
  --env-file .env -p 127.0.0.1:8080:8080 \
  -v /opt/tatubot/data:/app/data tatubot
```

### 7. Бэкап

```bash
mkdir -p /var/backups/tatubot
cp /opt/tatubot/data/tattoo.db /var/backups/tatubot/tattoo-$(date +%F).db
```

Добавьте в `crontab -e`:

```
0 4 * * * cp /opt/tatubot/data/tattoo.db /var/backups/tatubot/tattoo-$(date +\%F).db
```

---

## Вариант B. Railway (быстро, ~$5/мес)

1. railway.app → **New Project → Deploy from GitHub repo** →
   `Vashmacaca/zayavkinatatoo`.
2. Railway сам найдёт `Dockerfile`.
3. Variables:
   - `BOT_TOKEN`
   - `ADMIN_IDS`
   - `WEBAPP_URL` — заполните после получения домена
   - остальное по желанию
4. **Volumes → Add Volume**, mount path `/app/data` (иначе база пропадёт
   при перезапуске).
5. **Settings → Networking → Generate Domain** — получите
   `https://tatubot-production-xxxx.up.railway.app`.
6. Впишите этот адрес в `WEBAPP_URL` и перезапустите сервис.
7. В боте нажмите `/start`.

Бесплатный тариф Render/Railway-подобных сервисов «засыпает» — бот будет
недоступен. На Railway минимальный платный план держит сервис постоянно.

---

## Что важно в обоих вариантах

- **Один экземпляр бота.** Перед запуском на сервере остановите Codespace
  и локальный бот, иначе Telegram выдаст `Conflict: getUpdates`.
- **Не коммитьте `.env`** — токен должен жить только на сервере.
- **Проверка после запуска:**
  `https://ваш-домен/` → 200, `https://ваш-домен/api/bootstrap` → 401.
- Если приложение не открывается в Telegram, но открывается в браузере —
  проверьте, что `WEBAPP_URL` начинается с `https://` и без слэша в конце,
  затем отправьте `/start` заново.
