FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY tools/battle-collector tools/battle-collector
COPY tools/zoo-platform tools/zoo-platform
RUN dotnet publish tools/zoo-platform/src/Zoo.Parser.Worker/Zoo.Parser.Worker.csproj -c Release -o /out --no-self-contained
FROM mcr.microsoft.com/dotnet/runtime:10.0
WORKDIR /app
COPY --from=build /out ./
USER $APP_UID
ENTRYPOINT ["dotnet", "Zoo.Parser.Worker.dll"]
