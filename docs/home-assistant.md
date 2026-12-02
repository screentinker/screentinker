# Home Assistant on your screens

Connect a **Home Assistant** and show the state of the entities you choose on a slide or a widget:
the kitchen temperature, today's weather, who is home, what the living room speaker is playing.
The screens pick up a change on the next sync. That's every 5 minutes by default, or straight away
when you press **Sync now**.

This is a **read-only** connection. It reads the states of the entities you list and nothing else:
it never switches anything, never calls a Home Assistant service, and never reads entities that are
not on your list.

It is set up under **Advanced → Data sources → Home Assistant**. You need to be a workspace editor
or admin. People with view-only access can see the values but not the token, and can't change
anything.

- [Before you start](#before-you-start)
- [Step by step](#step-by-step)
- [The fields you get](#the-fields-you-get)
- [Example: a kitchen slide](#example-a-kitchen-slide)
- [How often it updates](#how-often-it-updates)
- [Security](#security)
- [Troubleshooting](#troubleshooting)

---

## Before you start

The server has to be able to reach your Home Assistant.

- **Home Assistant on your own network** (the usual case, e.g. `http://homeassistant.local:8123` or
  `http://192.168.1.20:8123`): the server refuses private addresses until an administrator allows
  them. Add the Home Assistant host or address to `OUTBOUND_ALLOW_HOSTS` in the server's
  environment and restart, for example:

  ```bash
  OUTBOUND_ALLOW_HOSTS=homeassistant.local,192.168.1.20
  ```

  Allow just that host rather than setting `OUTBOUND_ALLOW_PRIVATE`. See
  [Outbound requests and private addresses](outbound-requests.md).
- **Home Assistant reachable from the internet** (Nabu Casa remote access, or your own domain with
  https): nothing to set up, use that address.

A hosted instance can only reach a Home Assistant that is reachable from the internet.

## Step by step

1. In Home Assistant, open your **profile** (your name, bottom left), go to the **Security** tab and,
   under **Long-lived access tokens**, choose **Create token**. Name it, e.g. *Screens*, and copy
   it. Home Assistant shows it only once.
2. In the dashboard, open **Advanced → Data sources → Connect data → Home Assistant**.
3. Enter the **Home Assistant address**, the one you open Home Assistant at, e.g.
   `http://homeassistant.local:8123`. Paste the **token**.
4. List the **entities to show**, one entity id per line, up to 40. You find the ids in Home
   Assistant under **Settings → Devices & services → Entities**, e.g.
   `sensor.kitchen_temperature`, `weather.home`, `person.alex`, `media_player.living_room`.
5. Press **Test & preview**. You see each entity with its state and the field names to use. Then
   **Save & connect**.

Give the source a short **slug**, e.g. `home`. That is the first part of every tag:
`{{ds:home.…}}`.

## The fields you get

Each entity id becomes a prefix by replacing its dot with an underscore:
`sensor.kitchen_temperature` becomes `sensor_kitchen_temperature`. For each entity:

| Field | What it holds | Example |
|---|---|---|
| `<prefix>` | the state with its unit, ready to show; empty when the entity is unavailable | `21.5 °C` |
| `<prefix>_state` | the raw state | `21.5`, `on`, `home`, `playing` |
| `<prefix>_unit` | the unit of measurement, or empty | `°C` |
| `<prefix>_name` | the friendly name from Home Assistant | `Kitchen temperature` |
| `<prefix>_available` | `yes`, or `no` when the entity is unavailable, unknown or not found | `yes` |
| `<prefix>_changed` | when the state last changed (ISO time) | `2026-12-02T08:15:03+00:00` |
| `<prefix>_<attribute>` | some attributes, see below | `sensor_kitchen_temperature_device_class` |

And for the whole source: `entity_count` (how many of the listed entities were found), `missing`
(the ids Home Assistant did not know, comma-separated) and `updated`.

**Attributes.** Only these are passed on, and only when the entity has them:
`device_class`, `icon`, `battery_level`, `battery`, `action`, `current_temperature`, `temperature`,
`target_temp_high`, `target_temp_low`, `current_humidity`, `humidity`, `hvac_action`, `hvac_mode`,
`preset_mode`, `fan_mode`, `pressure`, `wind_speed`, `wind_bearing`, `wind_gust_speed`, `visibility`,
`dew_point`, `cloud_coverage`, `uv_index`, `apparent_temperature`, `temperature_unit`,
`pressure_unit`, `wind_speed_unit`, `visibility_unit`, `precipitation_unit`, `ozone`, `attribution`,
`media_title`, `media_artist`, `media_album_name`, `media_series_title`, `media_season`,
`media_episode`, `media_channel`, `app_name`, `source`, `volume_level`, `is_volume_muted`,
`brightness`, `color_temp_kelvin`, `current_position`, `percentage`, `message`, `start_time`,
`end_time`, `all_day`, `event_type`, `next_rising`, `next_setting`, `next_dawn`, `next_dusk`,
`rising`, `elevation`, `azimuth`, `remaining`, `duration`, `finishes_at`, `minimum`, `maximum`,
`step`, `min`, `max`.

Some useful ones by kind of entity:

| Entity | Fields |
|---|---|
| A sensor | `<prefix>` (`21.5 °C`), `_unit`, `_device_class` |
| Weather | `_state` (the condition, e.g. `partlycloudy`), `_temperature`, `_humidity`, `_wind_speed`, `_temperature_unit` |
| A thermostat (climate) | `_current_temperature`, `_temperature` (the target), `_target_temp_low` / `_target_temp_high`, `_hvac_action` |
| A light | `_state` (`on`/`off`), `_brightness` (0 to 255) |
| A media player | `_media_title`, `_media_artist`, `_media_album_name`, `_app_name` |
| A calendar | `_state` (`on` during an event), `_message` (the current or next event's title), `_start_time`, `_end_time`, `_all_day` |
| A person | `_state` (`home`, `not_home` or a zone's name) |
| A zone | `_state` (how many people are in it) |
| A binary sensor | `_state` (`on`/`off`), `_device_class` (`door`, `motion`, `moisture`...) |
| The sun | `_next_rising`, `_next_setting`, `_next_dawn`, `_next_dusk` |

Other attributes are left out on purpose: cameras and media players carry access tokens and
picture links with tokens in them, people and device trackers carry GPS coordinates, and a zone
carries the coordinates of the place it marks. A calendar event's description and location (often
a meeting link, a dial-in code or an address) and a media player's content id (a path or URL) are
left out too. None of that belongs on a screen. For presence, use the state:
`{{ds:home.person_alex_state}}` is `home` or `not_home` (or the name of a zone).

**Forecasts.** Home Assistant no longer puts the weather forecast on the weather entity (since
2024.3 it is only answered to a service call, which this read-only source never makes). For a
forecast on a slide, use ScreenTinker's built-in **Weather** data source.

The data source's **Variables** drawer lists every field with its current value; click one to copy
its tag.

## Example: a kitchen slide

With a source named **Home** (slug `home`) listing:

```text
sensor.kitchen_temperature
sensor.kitchen_humidity
weather.home
person.alex
media_player.kitchen_speaker
```

open a deck under **Slides**, add four text boxes and type the tags straight into them:

| Text box | Text |
|---|---|
| 1 (large) | `Kitchen {{ds:home.sensor_kitchen_temperature}}` |
| 2 | `Humidity {{ds:home.sensor_kitchen_humidity}} · Outside {{ds:home.weather_home_temperature}}{{ds:home.weather_home_temperature_unit}}, {{ds:home.weather_home_state}}` |
| 3 | `Alex is {{ds:home.person_alex_state}}` |
| 4 | `Now playing: {{ds:home.media_player_kitchen_speaker_media_title}} by {{ds:home.media_player_kitchen_speaker_media_artist}}` |

The same tags work in any widget or template field that accepts `{{ds:…}}`.

On the screen that reads, for example:

> **Kitchen 21.5 °C**
> Humidity 48 % · Outside 7.2°C, cloudy
> Alex is home
> Now playing: Clair de Lune by Claude Debussy

When the temperature changes in Home Assistant, the slide shows the new value after the next sync.
A tag whose entity is missing or unavailable shows nothing, so a slide never shows `unavailable`
by accident; `{{ds:home.sensor_kitchen_temperature_state}}` shows the raw state if you want it.

## How often it updates

Every 5 minutes by default. You can choose every minute, 5, 15 or 60 minutes; it is never more often
than once a minute. Each sync asks Home Assistant for each listed entity, one request per entity,
so with more than 10 entities on the list it is never more often than every 5 minutes. A sync that
takes longer than 20 seconds in total (8 seconds per entity at most) stops, and the screens keep
the last values until the next one.
Only slides that show a field that changed reload.

## Security

- **Read-only.** The only request made is `GET /api/states/<entity id>` for each entity on your
  list. No service calls, no `GET /api/states` (which would return every entity), no websocket.
- **The token** is stored encrypted, is never returned by the API (not even to you, the form shows
  it blank), never written to a log or the activity log, and never copied to a replica server.
  It is only ever sent to the address you entered: a redirect is refused rather than followed.
  If you change the address to a different host, port or scheme (http/https), the saved token is
  dropped and you paste it again. Changing only the path after the host keeps it.
- A Home Assistant long-lived token can do everything its user can. Consider creating a separate,
  non-administrator Home Assistant user for your screens and making the token as that user.
- **Values are shown as text.** Whatever an entity's state or name contains is escaped where it is
  shown, so it can never become markup or a link on a screen.
- Every request goes through the server's outbound guard (`OUTBOUND_ALLOW_HOSTS`, see
  [outbound-requests.md](outbound-requests.md)), with an 8 second timeout and a 256 KB answer limit
  per entity, and 20 seconds for the whole sync. Cloud metadata addresses stay blocked whatever is
  configured.
- On a self-hosted server shared by several organizations, a host added to `OUTBOUND_ALLOW_HOSTS`
  can be reached by every member of every organization on that server, not just yours.

## Troubleshooting

| Message | What to do |
|---|---|
| The address is not allowed | Home Assistant is on a private network. An administrator adds it to `OUTBOUND_ALLOW_HOSTS` and restarts the server. |
| Home Assistant did not accept the access token | The token was deleted or mistyped. Create a new one in your Home Assistant profile and paste it. |
| Home Assistant answered with a redirect | Enter the exact address you open Home Assistant at, often `https://` rather than `http://`. |
| Home Assistant does not know any of these entities | Check the ids under Settings → Devices & services → Entities. If they are right, check the address: it is the Home Assistant base address, e.g. `http://homeassistant.local:8123`, not a dashboard page. |
| Home Assistant answered too slowly | Home Assistant (or the network to it) took more than 20 seconds for the whole list. The screens keep the last values; shorten the list or check Home Assistant's load. |
| A field stays empty | The entity is unavailable, or not found: see `missing` in the Variables drawer. |
