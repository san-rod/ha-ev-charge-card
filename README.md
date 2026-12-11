# EV Charge Card

One borderless Home Assistant card for charging an electric car:

- **Battery** and **time to target** side by side.
- **One bar** that shows the battery level (solid) and how much is still to charge (light) up to the **stop charging at** target. Drag or tap the bar to change the target. It follows the number entity's min, max and step.
- **Alerts**: not plugged in, stop time comes first, target lowered by the stop time.
- **Monthly cost** in kWh and € (this month, estimate for the whole month, last month) from a Utility Meter helper.
- English and Portuguese, chosen from your Home Assistant language. No external dependencies.
- Also includes the **EV Monthly Cost Card** (see below).

## Installation

### Marketplace (Home Assistant 2026.11 and later)

1. Open **Settings → Marketplace**.
2. Choose **Add from link** and paste the URL of this repository.
3. Install **EV Charge Card** and reload the browser.

### HACS (before 2026.11)

1. HACS → ⋮ → **Custom repositories**.
2. Paste the URL of this repository, category **Dashboard**.
3. Install **EV Charge Card** and reload the browser.

## Configuration

```yaml
type: custom:ev-charge-card
title: Stop charging at percentage
battery: sensor.car_battery                      # required
target: number.car_target_charge_level           # required (number or input_number)
time_to_target: sensor.ev_time_to_target         # minutes; 0 = done
plug: binary_sensor.car_plug
charging: binary_sensor.car_charging
stop_at_time: input_boolean.ev_stop_at_time
stop_time: input_number.ev_stop_time             # minutes after midnight
battery_at_stop_time: sensor.ev_battery_at_stop_time
target_overridden: input_boolean.ev_target_overridden
saved_target: input_number.ev_saved_target
monthly_energy: sensor.ev_charging_monthly       # Utility Meter, monthly cycle
price: 0.24                                      # € per kWh
```

Only `battery` and `target` are required. Each part of the card appears only when its entities are set. Leave `title` empty to hide it.

The monthly cost needs a **Utility Meter** helper (Settings → Devices & services → Helpers → Create helper → Utility Meter) on your charger's energy sensor (kWh), with **Meter reset cycle: Monthly**. The month estimate appears from the 3rd day of the month.

## EV Monthly Cost Card

A second card in the same file: energy per month as bars, with the cost in € above each bar. It reads the sensor's long-term statistics directly, so it also shows the months before you installed it. No helper needed.

```yaml
type: custom:ev-monthly-cost-card
title: Charging per month
entity: sensor.charger_energy    # required: energy sensor in kWh (total / total_increasing)
price: 0.24                      # € per kWh
months: 12                       # optional, default 12
```

- The current month has a dashed outline because it is still in progress.
- Tap a bar to see that month's kWh and cost at the top. Tap it again to go back to the total.
- Numbers follow your Home Assistant number format.
