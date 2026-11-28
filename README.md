# CASSINI MVP

Гражданский демонстрационный MVP: карта Украины с синтетическими зонами изменений снега, воды и растительности, ручная проверка зон и тестовый датчик влажности. Все данные синтетические.

Спецификация: [docs/cassini-architecture-v2.md](docs/cassini-architecture-v2.md).

## Образ PostGIS

Используется `imresamu/postgis:16-3.4` — мультиархитектурная (amd64 + arm64) сборка PostGIS 3.4 на PostgreSQL 16 от одного из мейнтейнеров docker-postgis. Официальный `postgis/postgis:16-3.4` публикуется только для amd64 и на Apple Silicon работает через эмуляцию. Один и тот же образ используется в `docker-compose.yml` и в интеграционных тестах (Testcontainers).

## Конфигурация

Строка подключения api берётся только из окружения: `ConnectionStrings__Cassini`.

```bash
cp .env.example .env   # задайте свой POSTGRES_PASSWORD
docker compose up -d db
```

## API (.NET)

```bash
cd api
dotnet build
dotnet test            # интеграционные тесты поднимают PostGIS через Testcontainers (нужен Docker)
```

Миграции EF Core лежат в `api/src/Cassini.Api/Data/Migrations` и применяются отдельным шагом до старта api:

```bash
ConnectionStrings__Cassini="Host=...;Database=cassini;Username=...;Password=..." \
  dotnet run --project api/src/Cassini.Api -- migrate
```

Создание новой миграции: `cd api && dotnet tool restore && dotnet ef migrations add <Name> -p src/Cassini.Api -o Data/Migrations`.

`GET /health/ready` возвращает 200, если БД доступна и все миграции применены, иначе 503.

### Zones

| Метод | Маршрут | Описание |
|---|---|---|
| GET | `/zones?bbox=west,south,east,north[&status=pending\|confirmed\|rejected\|inconclusive][&sort=newest\|oldest]` | `FeatureCollection` зон, пересекающих окно (в том числе частично). Сортировка по `observedAt`, по умолчанию `newest`. Не более 500 объектов; при превышении `truncated: true`. |
| POST | `/zones` | Тело `{ "bbox": [w, s, e, n], "kind": "snow\|water\|vegetation", "observedAt": "2026-03-01T10:00:00Z", "hypothesis": "..." }`. Сервер строит прямоугольный Polygon; ответ 201 с `Feature`, `status: pending`, `version: 1`. |
| GET | `/zones/{id}` | `Feature` с гипотезой, текущими `status` и `version` и историей проверок `properties.reviews`. |

Ответы с геометрией — `application/geo+json`, координаты `[долгота, широта]`, SRID 4326. Ошибки — `application/problem+json`: 400 для неверного bbox, геометрии, kind, status, sort или времени без часового пояса; 404 для неизвестной зоны.

Миграция `SeedDemoZones` добавляет три синтетические демонстрационные зоны в Украине (снег — Карпаты, вода — Киевское водохранилище, растительность — поля под Полтавой). Они помечены `isDemo: true` и префиксом `[ДЕМО]` в гипотезе.
