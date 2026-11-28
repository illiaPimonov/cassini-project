# syntax=docker/dockerfile:1
FROM mcr.microsoft.com/dotnet/sdk:9.0 AS build
WORKDIR /src
COPY global.json ./
COPY src/Cassini.Api/Cassini.Api.csproj src/Cassini.Api/
RUN dotnet restore src/Cassini.Api/Cassini.Api.csproj
COPY src/ src/
RUN dotnet publish src/Cassini.Api/Cassini.Api.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:9.0
WORKDIR /app
COPY --from=build /app .
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
USER $APP_UID
# The runtime image has no curl/wget: the API probes its own /health/ready.
HEALTHCHECK --interval=5s --timeout=5s --start-period=5s --retries=20 CMD ["dotnet", "Cassini.Api.dll", "healthcheck"]
# `migrate` applies EF Core migrations and exits; no argument starts the API.
ENTRYPOINT ["dotnet", "Cassini.Api.dll"]
