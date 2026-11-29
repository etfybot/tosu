# Индикатор osu!mania для tosu

Локальная сборка tosu v4.26.3 для Windows x64. Индикатор работает в osu!stable и OBS, поддерживает вручную выбранные 4K и 7K. Настройки и профиль оформления общие для обоих способов показа. Встроенный Raw Input обрабатывает только назначенные клавиши активной игры в mania с проверкой foreground PID. При паузе, реплее, потере фокуса, выходе и рестарте play состояние очищается. Данные клавиатуры не сохраняются. Текущие API и другие режимы tosu сохраняют поведение.

## Контракт

- Профили 4K и 7K на сервере, отдельно от штатных настроек tosu. JSON: `{enabled:boolean, layout:4|7, profiles:{"4":Profile,"7":Profile}}`. `Profile = {codes:string[], theme:Theme|null}`. codes — DOM KeyboardEvent.code, в порядке колонок, без повторов. По умолчанию выключено, 4K KeyD/KeyF/KeyJ/KeyK, 7K KeyS/KeyD/KeyF/Space/KeyJ/KeyK/KeyL.
- `Theme = {labels:string[], width:number, height:number, gap:number, radius:number, fontSize:number, textColor:string, keyColor:string, pressedColor:string, backgroundColor:string, font?:string, keyTexture?:string, pressedTexture?:string, backgroundTexture?:string}`. Цвет в CSS hex RGBA; размеры в px. Ресурсы — локально выбранные PNG/JPEG/WebP/GIF и TTF/OTF/WOFF/WOFF2 как data URL, без внешних ссылок. Импорт JKPS.cfg меняет только theme выбранной раскладки, подставляет стандартные значения для отсутствующих полей и перечисляет отсутствующие ресурсы.
- `GET /api/mania-keys/settings` отдаёт настройки, `PUT` атомарно заменяет валидный документ. Запись только same-origin. Маршруты настройки и WS доступны только для loopback-соединения и localhost/loopback Host; WS требует same-origin, включая проверку порта. Ограничить тело настройки 16 MiB, сохранять только валидные поля.
- `/websocket/v2/mania-keys` отдаёт `{active:boolean, layout:4|7, session:number, revision:number, keys:{pressed:boolean,count:number}[]}`. Снимок при подключении, изменение состояния — до 60 Гц; count считается от начала игрового сеанса и сохраняет короткие нажатия между снимками. Оверлей кратко подсвечивает такие нажатия. При деактивации pressed сбрасывается; новый сеанс/раскладка сбрасывает счётчики. При отключении WS подсветка гаснет, оверлей переподключается с задержкой. Оформление можно перечитать при изменении серверного профиля.
- Оверлей поставляется в `static/mania-keys`. Настройки по пути `/mania-keys/settings.html`, отображение по `/mania-keys/`.

## Сдача

Исходники, Windows x64-комплект с оверлеем и отключённым штатным автообновлением, инструкция для игры и OBS. Владелец проводит игровую приёмку 4K/7K, импорта профиля и нагрузки.
