/*
 * EV Charge Card for Home Assistant
 * One borderless card: battery, time to target, a single bar that shows the
 * battery level and the draggable "stop charging at" target, alerts and the
 * monthly charging cost.
 * No external dependencies.
 */
const EVC_VERSION = '0.1.0';

const EVC_STRINGS = {
  en: {
    battery: 'Battery',
    charging: 'Charging',
    done: 'Done',
    at_target: 'At target',
    no_estimate: 'No estimate',
    by: 'by {t}',
    stop_at: 'Stop charging at',
    now: 'now',
    to_charge: 'to charge',
    above: 'Already at or above the target',
    not_plugged: 'Not plugged in. The estimate assumes you plug in now',
    stop_first: 'Your stop time comes first: ≈ {p} % by then',
    lowered: 'Lowered to {a} % by the stop time. Back to {b} % when you unplug',
    cost: 'Charging cost',
    this_month: 'This month',
    estimate: 'Month estimate',
    last_month: 'Last month',
    at_price: 'At €{p}/kWh',
    unavailable: 'Unavailable',
  },
  pt: {
    battery: 'Bateria',
    charging: 'A carregar',
    done: 'Concluído',
    at_target: 'No alvo',
    no_estimate: 'Sem estimativa',
    by: 'até às {t}',
    stop_at: 'Parar de carregar aos',
    now: 'agora',
    to_charge: 'a carregar',
    above: 'Já está no alvo ou acima',
    not_plugged: 'Não está ligado. A estimativa assume que ligas agora',
    stop_first: 'A hora de paragem vem primeiro: ≈ {p} % nessa altura',
    lowered: 'Baixado para {a} % pela hora de paragem. Volta a {b} % quando desligares',
    cost: 'Custo do carregamento',
    this_month: 'Este mês',
    estimate: 'Estimativa do mês',
    last_month: 'Mês passado',
    at_price: 'A {p} €/kWh',
    unavailable: 'Indisponível',
  },
};

const EVC_LABELS = {
  title: 'Title',
  battery: 'Battery level sensor',
  target: 'Target charge level (number)',
  time_to_target: 'Time to target sensor (minutes)',
  plug: 'Plug sensor',
  charging: 'Charging sensor',
  stop_at_time: 'Stop at time switch',
  stop_time: 'Stop time (minutes after midnight)',
  battery_at_stop_time: 'Battery at stop time sensor',
  target_overridden: 'Target overridden switch',
  saved_target: 'Saved target',
  monthly_energy: 'Monthly energy (utility meter)',
  price: 'Price per kWh (€)',
};

const evcEsc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

class EvChargeCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._sig = '';
    this._drag = null;
    this._pending = null;
    this._keyTimer = null;
    this._bindEvents();
  }

  static getStubConfig(hass) {
    const ids = Object.keys((hass && hass.states) || {});
    return {
      battery: ids.find((e) => e.startsWith('sensor.') && e.endsWith('_battery')) || 'sensor.car_battery',
      target: ids.find((e) => e.startsWith('number.') && e.includes('charge')) || 'number.car_target_charge_level',
    };
  }

  static getConfigForm() {
    const ent = (domain) => ({ entity: { domain } });
    return {
      schema: [
        { name: 'title', selector: { text: {} } },
        { name: 'battery', required: true, selector: ent('sensor') },
        { name: 'target', required: true, selector: ent(['number', 'input_number']) },
        { name: 'time_to_target', selector: ent('sensor') },
        { name: 'plug', selector: ent('binary_sensor') },
        { name: 'charging', selector: ent('binary_sensor') },
        {
          name: 'stop_section',
          type: 'expandable',
          flatten: true,
          title: 'Stop time',
          schema: [
            { name: 'stop_at_time', selector: ent('input_boolean') },
            { name: 'stop_time', selector: ent(['input_number', 'number']) },
            { name: 'battery_at_stop_time', selector: ent('sensor') },
            { name: 'target_overridden', selector: ent('input_boolean') },
            { name: 'saved_target', selector: ent(['input_number', 'number']) },
          ],
        },
        {
          name: 'cost_section',
          type: 'expandable',
          flatten: true,
          title: 'Cost',
          schema: [
            { name: 'monthly_energy', selector: ent('sensor') },
            { name: 'price', selector: { number: { min: 0, max: 5, step: 0.001, mode: 'box' } } },
          ],
        },
      ],
      computeLabel: (s) => EVC_LABELS[s.name],
    };
  }

  setConfig(config) {
    if (!config || !config.battery) throw new Error('Set "battery" to your battery level sensor');
    if (!config.target) throw new Error('Set "target" to your target charge level number entity');
    this._config = { title: 'Charging', ...config };
    this._sig = '';
    if (this._hass) this._update();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  getCardSize() {
    return 8;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }

  connectedCallback() {
    // "by 11:03" and the month estimate depend on the clock.
    this._tick = setInterval(() => this._update(), 30000);
  }

  disconnectedCallback() {
    clearInterval(this._tick);
  }

  // ---------- helpers ----------
  _t(key, vars = {}) {
    const lang = ((this._hass && (this._hass.locale?.language || this._hass.language)) || 'en').slice(0, 2);
    const table = EVC_STRINGS[lang] || EVC_STRINGS.en;
    let s = table[key] ?? EVC_STRINGS.en[key] ?? key;
    for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, v);
    return s;
  }

  _st(id) {
    return id && this._hass ? this._hass.states[id] : undefined;
  }

  _num(id, fallback = NaN) {
    const s = this._st(id);
    const v = s ? parseFloat(s.state) : NaN;
    return Number.isFinite(v) ? v : fallback;
  }

  _on(id) {
    const s = this._st(id);
    return !!s && s.state === 'on';
  }

  _fmt(v, digits) {
    const lang = this._hass?.locale?.language || this._hass?.language || 'en';
    try {
      return v.toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    } catch (e) {
      return v.toFixed(digits);
    }
  }

  _range() {
    const s = this._st(this._config.target);
    const a = (s && s.attributes) || {};
    const min = Number.isFinite(+a.min) ? +a.min : 0;
    const max = Number.isFinite(+a.max) ? +a.max : 100;
    const step = Number.isFinite(+a.step) && +a.step > 0 ? +a.step : 1;
    return { min, max, step, scale: Math.max(100, max) };
  }

  _snap(v) {
    const { min, max, step } = this._range();
    const snapped = min + Math.round((v - min) / step) * step;
    return Math.min(max, Math.max(min, +snapped.toFixed(4)));
  }

  _targetValue() {
    const actual = this._num(this._config.target);
    if (this._drag) return this._drag.value;
    if (this._pending) {
      if (actual === this._pending.value || Date.now() > this._pending.until) this._pending = null;
      else return this._pending.value;
    }
    return actual;
  }

  _batteryColor(soc) {
    if (soc >= 70) return 'var(--state-sensor-battery-high-color, var(--success-color, #43a047))';
    if (soc >= 30) return 'var(--state-sensor-battery-medium-color, var(--warning-color, #ff9800))';
    return 'var(--state-sensor-battery-low-color, var(--error-color, #db4437))';
  }

  _batteryIcon(soc, charging) {
    const lvl = Math.round(soc / 10) * 10;
    if (charging) return lvl >= 100 ? 'mdi:battery-charging-100' : lvl <= 0 ? 'mdi:battery-charging-outline' : `mdi:battery-charging-${lvl}`;
    return lvl >= 100 ? 'mdi:battery' : lvl <= 0 ? 'mdi:battery-outline' : `mdi:battery-${lvl}`;
  }

  _more(entityId) {
    if (!entityId) return;
    this.dispatchEvent(new CustomEvent('hass-more-info', { detail: { entityId }, bubbles: true, composed: true }));
  }

  // ---------- rendering ----------
  _update() {
    if (!this._hass || !this._config || this._drag) return;
    const c = this._config;
    const ids = [c.battery, c.target, c.time_to_target, c.plug, c.charging, c.stop_at_time, c.stop_time,
      c.battery_at_stop_time, c.target_overridden, c.saved_target, c.monthly_energy];
    const parts = ids.map((id) => {
      const s = this._st(id);
      return s ? `${s.state}|${s.last_updated}` : '-';
    });
    const sig = parts.join(';') + Math.floor(Date.now() / 60000) + JSON.stringify(c) +
      (this._pending ? this._pending.value : '') + (this._hass.locale?.language || '');
    if (sig === this._sig) return;
    this._sig = sig;
    this._render();
  }

  _render() {
    const c = this._config;
    const soc = this._num(c.battery);
    const hasSoc = Number.isFinite(soc);
    const charging = this._on(c.charging);
    const over = this._on(c.target_overridden);
    const actualTarget = this._num(c.target);
    const shownTarget = over ? this._num(c.saved_target, actualTarget) : actualTarget;
    const mins = Math.trunc(this._num(c.time_to_target, -1));
    const stop = Math.trunc(this._num(c.stop_time, 0));
    const now = new Date();
    const toStop = (((stop - (now.getHours() * 60 + now.getMinutes())) % 1440) + 1440) % 1440;

    // Tiles
    const batColor = hasSoc ? this._batteryColor(soc) : 'var(--disabled-color, #888)';
    const batTile = `
      <div class="tile" data-more="${evcEsc(c.battery)}" role="button" tabindex="0">
        <ha-icon icon="${hasSoc ? this._batteryIcon(soc, charging) : 'mdi:battery-unknown'}" style="color:${batColor}"></ha-icon>
        <div class="big">${hasSoc ? Math.round(soc) + ' %' : '—'}</div>
        <div class="small">${charging ? this._t('charging') : this._t('battery')}</div>
      </div>`;

    let timeTile = '';
    if (c.time_to_target) {
      let icon = 'mdi:timer-sand';
      let big = '—';
      let small = this._t('no_estimate');
      if (mins === 0) {
        icon = 'mdi:check-circle-outline';
        big = this._t('done');
        small = this._t('at_target');
      } else if (mins > 0) {
        big = (mins >= 60 ? `${Math.floor(mins / 60)}h ` : '') + `${mins % 60}m`;
        const end = new Date(now.getTime() + mins * 60000);
        const hhmm = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
        small = this._t('by', { t: hhmm });
      }
      timeTile = `
        <div class="tile" data-more="${evcEsc(c.time_to_target)}" role="button" tabindex="0">
          <ha-icon icon="${icon}"></ha-icon>
          <div class="big">${big}</div>
          <div class="small">${small}</div>
        </div>`;
    }

    // Alerts
    const alerts = [];
    if (c.plug && this._st(c.plug) && this._st(c.plug).state === 'off') {
      alerts.push(['mdi:power-plug-off-outline', this._t('not_plugged'), '']);
    }
    if (c.stop_at_time && this._on(c.stop_at_time) && mins > toStop) {
      const p = this._st(c.battery_at_stop_time) ? this._st(c.battery_at_stop_time).state : '—';
      alerts.push(['mdi:clock-alert-outline', this._t('stop_first', { p: evcEsc(p) }), 'warn']);
    }
    if (over && Number.isFinite(actualTarget)) {
      alerts.push(['mdi:information-outline', this._t('lowered', { a: Math.round(actualTarget), b: Math.round(shownTarget) }), '']);
    }
    const alertsHtml = alerts.length
      ? `<div class="alerts">${alerts
          .map(([icon, text, cls]) => `<div class="alert ${cls}"><ha-icon icon="${icon}"></ha-icon><span>${text}</span></div>`)
          .join('')}</div>`
      : '';

    // Cost
    let costHtml = '';
    if (c.monthly_energy) {
      const kwh = this._num(c.monthly_energy, 0);
      const ms = this._st(c.monthly_energy);
      const last = ms ? parseFloat(ms.attributes.last_period) || 0 : 0;
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      const frac = (now - start) / (end - start);
      const est = now.getDate() >= 3 && frac > 0 ? kwh / frac : null;
      const price = c.price !== undefined && c.price !== null && c.price !== '' ? parseFloat(c.price) : NaN;
      const hasPrice = Number.isFinite(price);
      const eur = (v) => (v === null ? '—' : this._fmt(v * price, 2));
      const row = (label, v, d) =>
        `<span>${label}</span><span class="n">${v === null ? '—' : this._fmt(v, d)}</span>${hasPrice ? `<span class="n">${eur(v)}</span>` : ''}`;
      costHtml = `
        <div class="cost" data-more="${evcEsc(c.monthly_energy)}" role="button" tabindex="0">
          <div class="section">${this._t('cost')}</div>
          <div class="grid ${hasPrice ? 'three' : 'two'}">
            <span></span><span class="n head">kWh</span>${hasPrice ? '<span class="n head">€</span>' : ''}
            ${row(this._t('this_month'), kwh, 1)}
            ${row(this._t('estimate'), est, 0)}
            ${row(this._t('last_month'), last, 1)}
          </div>
          ${hasPrice ? `<div class="foot">${this._t('at_price', { p: this._fmt(price, Math.round(price * 1000) % 10 ? 3 : 2) })}</div>` : ''}
        </div>`;
    }

    this.shadowRoot.innerHTML = `
      <style>${EvChargeCard.styles}</style>
      <ha-card style="--evc-bat:${batColor}">
        ${c.title ? `<div class="title">${evcEsc(c.title)}</div>` : ''}
        <div class="tiles ${timeTile ? '' : 'one'}">${batTile}${timeTile}</div>
        <div class="slider">
          <div class="slider-head">
            <span class="label">${this._t('stop_at')}</span>
            <span class="value" id="value"></span>
          </div>
          <div class="bar" id="bar" role="slider" tabindex="0" aria-label="${evcEsc(this._t('stop_at'))}">
            <div class="fill-bat" id="fillBat"></div>
            <div class="fill-plan" id="fillPlan"></div>
            <div class="handle" id="handle"></div>
          </div>
          <div class="legend" id="legend"></div>
        </div>
        ${alertsHtml}
        ${costHtml}
      </ha-card>`;
    this._paintBar();
  }

  // Only the bar parts: used on every drag move without rebuilding the card.
  _paintBar() {
    const root = this.shadowRoot;
    const bar = root.getElementById('bar');
    if (!bar) return;
    const c = this._config;
    const { min, max, scale } = this._range();
    const soc = this._num(c.battery);
    const hasSoc = Number.isFinite(soc);
    const target = this._targetValue();
    const hasTarget = Number.isFinite(target);
    const pct = (v) => Math.max(0, Math.min(100, (v / scale) * 100));
    const socP = hasSoc ? pct(soc) : 0;
    const tgtP = hasTarget ? pct(target) : 0;

    root.getElementById('fillBat').style.width = `${socP}%`;
    const plan = root.getElementById('fillPlan');
    plan.style.left = `${socP}%`;
    plan.style.width = `${Math.max(0, tgtP - socP)}%`;
    const handle = root.getElementById('handle');
    handle.style.left = `clamp(6px, calc(${tgtP}% - 2px), calc(100% - 10px))`;
    handle.style.display = hasTarget ? '' : 'none';

    const unit = this._st(c.target)?.attributes?.unit_of_measurement || '%';
    root.getElementById('value').textContent = hasTarget ? `${Math.round(target)} ${unit}` : this._t('unavailable');
    bar.setAttribute('aria-valuemin', min);
    bar.setAttribute('aria-valuemax', max);
    if (hasTarget) bar.setAttribute('aria-valuenow', target);
    bar.classList.toggle('pending', !!this._pending && !this._drag);

    const legend = root.getElementById('legend');
    if (!hasSoc) {
      legend.innerHTML = '';
    } else if (hasTarget && target > soc) {
      legend.innerHTML = `<span><i class="sw bat"></i>${Math.round(soc)} % ${this._t('now')}</span>` +
        `<span><i class="sw plan"></i>+${Math.round(target - soc)} % ${this._t('to_charge')}</span>`;
    } else {
      legend.innerHTML = `<span><i class="sw bat"></i>${Math.round(soc)} % ${this._t('now')}</span>` +
        `<span>${this._t('above')}</span>`;
    }
  }

  // ---------- interaction ----------
  _bindEvents() {
    const root = this.shadowRoot;
    root.addEventListener('click', (ev) => {
      const el = ev.target.closest && ev.target.closest('[data-more]');
      if (el) this._more(el.dataset.more);
    });
    root.addEventListener('keydown', (ev) => {
      const more = ev.target.closest && ev.target.closest('[data-more]');
      if (more && (ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault();
        this._more(more.dataset.more);
        return;
      }
      if (ev.target.id !== 'bar') return;
      const { min, max, step } = this._range();
      const cur = this._targetValue();
      if (!Number.isFinite(cur)) return;
      let next = null;
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') next = cur + step;
      else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') next = cur - step;
      else if (ev.key === 'PageUp') next = cur + 10;
      else if (ev.key === 'PageDown') next = cur - 10;
      else if (ev.key === 'Home') next = min;
      else if (ev.key === 'End') next = max;
      if (next === null) return;
      ev.preventDefault();
      next = this._snap(next);
      this._pending = { value: next, until: Date.now() + 15000 };
      this._paintBar();
      clearTimeout(this._keyTimer);
      this._keyTimer = setTimeout(() => this._send(next), 700);
    });
    root.addEventListener('pointerdown', (ev) => {
      const bar = ev.target.closest && ev.target.closest('#bar');
      if (!bar || ev.button > 0) return;
      const start = this._num(this._config.target);
      if (!Number.isFinite(start) && !this._pending) return;
      bar.setPointerCapture(ev.pointerId);
      this._drag = { id: ev.pointerId, value: this._valueAt(bar, ev.clientX), startX: ev.clientX };
      bar.classList.add('dragging');
      this._paintBar();
    });
    root.addEventListener('pointermove', (ev) => {
      if (!this._drag || ev.pointerId !== this._drag.id) return;
      const bar = root.getElementById('bar');
      this._drag.value = this._valueAt(bar, ev.clientX);
      this._paintBar();
    });
    const end = (ev, cancelled) => {
      if (!this._drag || ev.pointerId !== this._drag.id) return;
      const bar = root.getElementById('bar');
      const value = this._drag.value;
      this._drag = null;
      bar.classList.remove('dragging');
      if (!cancelled) {
        this._pending = { value, until: Date.now() + 15000 };
        this._send(value);
      }
      this._sig = '';
      this._update();
    };
    root.addEventListener('pointerup', (ev) => end(ev, false));
    root.addEventListener('pointercancel', (ev) => end(ev, true));
  }

  _valueAt(bar, clientX) {
    const r = bar.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    return this._snap(f * this._range().scale);
  }

  _send(value) {
    const id = this._config.target;
    if (!this._hass || !id) return;
    if (value === this._num(id)) {
      this._pending = null;
      this._sig = '';
      this._update();
      return;
    }
    const domain = id.split('.')[0];
    this._hass.callService(domain, 'set_value', { entity_id: id, value });
    // If the car never confirms, drop the pending value and show the real one again.
    clearTimeout(this._pendingTimer);
    this._pendingTimer = setTimeout(() => {
      this._sig = '';
      this._update();
    }, 15500);
  }
}

EvChargeCard.styles = `
  :host { display: block; }
  ha-card {
    border: none;
    box-shadow: none;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .title {
    font-size: var(--ha-card-header-font-size, 22px);
    font-weight: 600;
    line-height: 1.25;
    color: var(--ha-card-header-color, var(--primary-text-color));
  }
  .tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .tiles.one { grid-template-columns: 1fr; }
  .tile, .cost {
    background: rgba(127, 127, 127, 0.08);
    border-radius: 14px;
    cursor: pointer;
    outline: none;
    -webkit-tap-highlight-color: transparent;
  }
  .tile:focus-visible, .cost:focus-visible, .bar:focus-visible {
    box-shadow: 0 0 0 2px var(--primary-color);
  }
  .tile {
    padding: 14px 8px;
    display: flex; flex-direction: column; align-items: center; gap: 4px;
    text-align: center;
  }
  .tile ha-icon { --mdc-icon-size: 28px; color: var(--state-icon-color, var(--primary-text-color)); margin-bottom: 4px; }
  .big { font-size: 20px; font-weight: 600; color: var(--primary-text-color); }
  .small { font-size: 14px; color: var(--secondary-text-color); }

  .slider-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 8px; }
  .slider-head .label { font-size: 15px; color: var(--secondary-text-color); }
  .slider-head .value { font-size: 22px; font-weight: 600; color: var(--primary-text-color); }
  .bar {
    position: relative;
    height: 44px;
    border-radius: 12px;
    overflow: hidden;
    background: rgba(127, 127, 127, 0.18);
    cursor: pointer;
    touch-action: pan-y;
    user-select: none;
    -webkit-user-select: none;
    -webkit-tap-highlight-color: transparent;
    outline: none;
  }
  .fill-bat, .fill-plan { position: absolute; top: 0; bottom: 0; left: 0; }
  .fill-bat { background: var(--evc-bat); }
  .fill-plan { background: var(--evc-bat); opacity: 0.35; }
  .handle {
    position: absolute; top: 25%; bottom: 25%; width: 4px; border-radius: 2px;
    background: var(--primary-text-color);
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25);
  }
  .bar:not(.dragging) .fill-plan, .bar:not(.dragging) .handle { transition: left 0.2s ease, width 0.2s ease; }
  .bar.pending .handle { animation: evc-pulse 1s ease-in-out infinite; }
  @keyframes evc-pulse { 50% { opacity: 0.35; } }
  .legend { display: flex; justify-content: space-between; gap: 8px; margin-top: 8px; font-size: 13px; color: var(--secondary-text-color); }
  .legend span { display: inline-flex; align-items: center; gap: 6px; }
  .sw { display: inline-block; width: 10px; height: 10px; border-radius: 3px; background: var(--evc-bat); }
  .sw.plan { opacity: 0.35; }

  .alerts { display: flex; flex-direction: column; gap: 10px; }
  .alert { display: flex; gap: 10px; align-items: flex-start; font-size: 14px; line-height: 1.4; color: var(--primary-text-color); }
  .alert ha-icon { --mdc-icon-size: 20px; flex: none; color: var(--secondary-text-color); }
  .alert.warn ha-icon { color: var(--warning-color, #ff9800); }

  .cost { padding: 14px 16px; }
  .section { font-size: 15px; font-weight: 600; color: var(--primary-text-color); margin-bottom: 10px; }
  .grid { display: grid; row-gap: 8px; column-gap: 12px; font-size: 14px; color: var(--primary-text-color); }
  .grid.three { grid-template-columns: 1fr auto auto; }
  .grid.two { grid-template-columns: 1fr auto; }
  .grid .n { text-align: right; font-variant-numeric: tabular-nums; }
  .grid .head { color: var(--secondary-text-color); font-size: 13px; }
  .foot { margin-top: 10px; font-size: 12px; color: var(--secondary-text-color); }
`;

if (!customElements.get('ev-charge-card')) {
  customElements.define('ev-charge-card', EvChargeCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: 'ev-charge-card',
    name: 'EV Charge Card',
    description: 'Battery, time to target, one bar for battery level and stop-at target, alerts and monthly cost.',
    preview: false,
    documentationURL: 'https://github.com/san-rod/ha-ev-charge-card',
  });
  console.info(`%c EV-CHARGE-CARD %c ${EVC_VERSION} `, 'background:#43a047;color:#fff;font-weight:600', 'background:#333;color:#fff');
}
