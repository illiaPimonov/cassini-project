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
