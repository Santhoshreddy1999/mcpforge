# REST API (weather)

The starter template for wrapping HTTP APIs. It turns four public [Open-Meteo](https://open-meteo.com)
APIs into MCP tools, so an assistant can answer "will it rain in Freiburg tomorrow afternoon?" or
"was last July unusually hot?". No API key or account is needed, so the generated server works
the moment it starts.

## Tools

| Tool | API | What it does |
| --- | --- | --- |
| `find_location` | geocoding | Place name to coordinates, country, region, time zone and population. |
| `get_current_weather` | forecast | Temperature, feels-like, humidity, precipitation, clouds, wind, weather code. |
| `get_daily_forecast` | forecast | Up to 16 days: min/max temperature, precipitation, wind, UV, sunrise/sunset. |
| `get_hourly_forecast` | forecast | Up to 168 hours of temperature, precipitation probability, wind and gusts. |
| `get_historical_weather` | archive | Observed daily weather for any date range since 1940. |
| `get_air_quality` | air quality | European and US AQI, PM10, PM2.5, ozone, NO₂, SO₂, CO, UV index. |

Resources: `weather://wmo-codes` (weather code meanings) and `weather://aqi-scale` (European AQI
bands). Prompts: `plan_outdoor_activity` and `compare_with_history`.

## What it demonstrates

- **Several integrations in one server.** Each Open-Meteo API is its own REST integration with its
  own base URL, timeout and egress allow-list entry. Base URLs can be overridden per environment
  with `GEOCODING_BASE_URL`, `FORECAST_BASE_URL`, `ARCHIVE_BASE_URL` and `AIR_QUALITY_BASE_URL`.
- **Optional credentials.** `forecast` uses `api_key_query` auth marked `optional`: the `apikey`
  parameter is only sent when `FORECAST_API_KEY` is set, which is how the commercial
  `customer-api.open-meteo.com` endpoint is used.
- **Typed query parameters.** Coordinates are range-checked, units are enums and dates are
  validated as `YYYY-MM-DD` before any request leaves the server.
- **Response shaping.** `find_location` returns the `results` array and falls back to `[]` when the
  API omits it (`responseDefault`). Outputs are trimmed to the declared schema.
- **Readable upstream errors.** An invalid date range comes back as
  `Open-Meteo historical weather returned HTTP 400: End-date must be larger or equals than start-date`.

## Adapting it to your API

Change an integration's `baseUrl` and `auth`, then edit each tool's `path`, `query`, `headers` and
`body`. Values written as `'{param}'` are filled from the tool arguments and keep their JSON type;
optional arguments that were not provided are left out of the request. You can also import an
OpenAPI document from the Integrations page to create the tools automatically.

Open-Meteo's free API is for non-commercial use; see their terms before using it in a product.
