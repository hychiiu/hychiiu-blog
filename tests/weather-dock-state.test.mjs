import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';
import { bindWeather } from '../src/scripts/weather/controller.ts';
import { createWeatherService } from '../src/scripts/weather/service.ts';
import { dockWeatherIcon } from '../src/scripts/weather/dock-icons.ts';
import { createWeatherDock } from '../src/scripts/weather/dock-state.ts';
const current = {
  provider: 'weatherapi',
  temperature: 18,
  code: 1000,
  isDay: true,
  high: 21,
  low: 14,
  time: Math.floor(Date.now() / 1000),
  timezone: 'Asia/Shanghai',
  humidity: 60,
  windKph: 12,
  windDegree: 90,
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const normalized = (svg) => parseHTML(`<div>${svg}</div>`).document.querySelector('div').innerHTML;
function setup({ weather = async () => current, service, stored = null, now } = {}) {
  const { document, window } = parseHTML(
    `<html data-lang="zh"><body><nav data-dock><span data-dock-floating-tip></span><ul data-dock-list><li><button data-weather-toggle class="dock-btn" aria-expanded="false" data-label-zh="天气" data-label-en="Weather" aria-label="天气">${dockWeatherIcon()}</button><span class="dock-tip">天气</span></li><li><button data-theme-toggle><svg id="theme-sun"></svg></button></li></ul></nav><section id="weather-panel" hidden></section></body></html>`,
  );
  window.HTMLElement.prototype.focus = function () {
    document._active = this;
  };
  Object.defineProperty(document, 'activeElement', { get: () => document._active });
  window.innerWidth = 800;
  const requests = { weather: 0, search: 0, locate: 0, writes: 0 };
  bindWeather({
    document,
    window,
    service: service ?? {
      search: async (query) => {
        requests.search++;
        return [
          {
            name: query,
            latitude: query === '北京' ? 39.9 : 51.5,
            longitude: query === '北京' ? 116.4 : -0.12,
            detail: 'region',
          },
        ];
      },
      weather: async (...args) => {
        requests.weather++;
        return weather(...args);
      },
    },
    geolocation: {
      getCurrentPosition() {
        requests.locate++;
      },
    },
    storage: {
      getItem: () => stored,
      setItem() {
        requests.writes++;
      },
      removeItem() {
        requests.writes++;
      },
    },
    now,
  });
  const click = (selector) => {
    const el = document.querySelector(selector);
    assert.ok(el, selector);
    el.dispatchEvent(new window.Event('click', { bubbles: true }));
  };
  const event = (type) => document.dispatchEvent(new window.Event(type));
  const button = () => document.querySelector('[data-weather-toggle]');
  const glyph = () => button().innerHTML;
  const open = () => {
    click('[data-weather-toggle]');
  };
  const select = async (name) => {
    if (!document.querySelector('input')) click('[data-weather-action="manual"]');
    document.querySelector('input').value = name;
    document.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    click('[data-weather-city]');
    await tick();
  };
  return { document, window, requests, click, event, button, glyph, open, select };
}
const expectGlyph = (s, key) => assert.equal(s.glyph(), normalized(dockWeatherIcon(key)));
test('neutral SSR/initialization and first open do not request weather/location or change theme', () => {
  const s = setup(),
    theme = s.document.querySelector('[data-theme-toggle]').innerHTML;
  expectGlyph(s, 'unknown');
  s.open();
  expectGlyph(s, 'unknown');
  assert.equal(s.button().getAttribute('aria-label'), '天气');
  assert.deepEqual(s.requests, { weather: 0, search: 0, locate: 0, writes: 0 });
  assert.equal(s.document.querySelector('[data-theme-toggle]').innerHTML, theme);
  assert.equal(s.button().hasAttribute('aria-current'), false);
});
const savedCity = JSON.stringify({
  provider: 'weatherapi',
  id: 458816,
  name: '北京',
  latitude: 39.9,
  longitude: 116.4,
});
test('a saved city prefetches weather into the Dock icon without opening the panel', async () => {
  const s = setup({ stored: savedCity });
  assert.equal(s.document.querySelector('#weather-panel').hidden, true);
  assert.equal(s.button().getAttribute('aria-expanded'), 'false');
  expectGlyph(s, 'unknown');
  await tick();
  expectGlyph(s, 'sun');
  assert.equal(s.button().getAttribute('aria-label'), '北京 · 晴 · 天气');
  assert.equal(s.document.querySelector('.dock-tip').textContent, '北京 · 晴 · 天气');
  assert.equal(s.document.querySelector('#weather-panel').hidden, true);
  assert.equal(s.button().getAttribute('aria-expanded'), 'false');
  assert.equal(s.requests.weather, 1);
  assert.equal(s.requests.locate, 0);
});
test('no saved city keeps the default Dock icon and does not request weather or location', async () => {
  const s = setup();
  await tick();
  expectGlyph(s, 'unknown');
  assert.deepEqual(s.requests, { weather: 0, search: 0, locate: 0, writes: 0 });
});
test('prefetch failure marks the Dock unavailable without opening the panel', async () => {
  const s = setup({
    stored: savedCity,
    weather: async () => {
      throw Error('offline');
    },
  });
  await tick();
  expectGlyph(s, 'unknown');
  assert.equal(s.button().getAttribute('aria-label'), '天气暂不可用');
  assert.equal(s.document.querySelector('#weather-panel').hidden, true);
  assert.equal(s.button().getAttribute('aria-expanded'), 'false');
  assert.equal(s.requests.locate, 0);
});
test('opening the panel during prefetch reuses the in-flight result instead of starting a second request', async () => {
  let release;
  const s = setup({
    stored: savedCity,
    weather: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  assert.equal(s.requests.weather, 1, 'prefetch must already be in flight');
  s.open();
  assert.equal(s.requests.weather, 1, 'opening the panel must reuse the in-flight prefetch');
  release(current);
  await tick();
  expectGlyph(s, 'sun');
  assert.match(s.document.querySelector('#weather-panel').textContent, /北京/);
  assert.equal(s.requests.weather, 1);
});
test('navigation during prefetch does not cancel a useful background request or open the panel', async () => {
  let release;
  const s = setup({
    stored: savedCity,
    weather: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  assert.equal(s.requests.weather, 1);
  s.event('astro:before-preparation');
  s.event('astro:after-swap');
  release(current);
  await tick();
  expectGlyph(s, 'sun');
  assert.equal(s.document.querySelector('#weather-panel').hidden, true);
  assert.equal(s.button().getAttribute('aria-expanded'), 'false');
  assert.equal(s.requests.weather, 1);
});
test('stale prefetch observations do not stay on the Dock, and a later open may fetch again', async () => {
  let now = 1_700_000_000_000,
    fetches = 0;
  const clock = () => now;
  const service = createWeatherService({
    now: clock,
    fetcher: async () => ({
      ok: true,
      json: async () => {
        fetches++;
        return {
          provider: 'weatherapi',
          weather: {
            provider: 'weatherapi',
            temperature: 18,
            code: fetches === 1 ? 1000 : 1183,
            isDay: true,
            high: 21,
            low: 14,
            time: Math.floor(now / 1000) - (fetches === 1 ? 3601 : 0),
            timezone: 'Asia/Shanghai',
            humidity: 60,
            windKph: 12,
            windDegree: 90,
          },
        };
      },
    }),
  });
  const s = setup({ service, stored: savedCity, now: clock });
  await tick();
  expectGlyph(s, 'unknown');
  assert.equal(s.button().getAttribute('aria-label'), '天气暂不可用');
  assert.equal(fetches, 1);
  now += 600001;
  s.open();
  await tick();
  expectGlyph(s, 'rain');
  assert.equal(fetches, 2);
});
for (const isDay of [true, false])
  test(`successful clear ${isDay ? 'day' : 'night'} updates Dock and both localized labels atomically`, async () => {
    const s = setup({ weather: async () => ({ ...current, isDay }) });
    s.open();
    await s.select('北京');
    expectGlyph(s, isDay ? 'sun' : 'moon');
    assert.equal(s.button().getAttribute('aria-label'), '北京 · 晴 · 天气');
    assert.equal(s.button().dataset.labelEn, isDay ? '北京 · Sunny · Weather' : '北京 · Clear · Weather');
    assert.equal(s.document.querySelector('.dock-tip').textContent, '北京 · 晴 · 天气');
  });
test('pending new city keeps old successful pair, failure falls back, retry updates only on success', async () => {
  let fail,
    attempt = 0;
  const s = setup({
    weather: async (place) => {
      if (place.name === '北京') return current;
      if (++attempt === 1)
        return new Promise((_ok, reject) => {
          fail = reject;
        });
      return { ...current, code: 1189 };
    },
  });
  s.open();
  await s.select('北京');
  await s.select('London');
  expectGlyph(s, 'sun');
  assert.match(s.button().getAttribute('aria-label'), /^北京/);
  assert.equal(s.button().getAttribute('aria-label').includes('London'), false);
  fail(Error('offline'));
  await tick();
  expectGlyph(s, 'unknown');
  assert.equal(s.button().getAttribute('aria-label'), '天气暂不可用');
  s.click('[data-weather-action="retry"]');
  await tick();
  expectGlyph(s, 'rain');
  assert.match(s.button().getAttribute('aria-label'), /^London · 中雨/);
});
test('successful snapshot survives ClientRouter navigation and language synchronization without requests', async () => {
  const s = setup();
  s.open();
  await s.select('北京');
  const before = { ...s.requests };
  s.event('astro:before-preparation');
  s.document.documentElement.dataset.lang = 'en';
  s.button().setAttribute('aria-label', 'Weather');
  s.document.querySelector('.dock-tip').textContent = 'Weather';
  s.event('astro:after-swap');
  s.event('astro:page-load');
  expectGlyph(s, 'sun');
  assert.equal(s.button().getAttribute('aria-label'), '北京 · Sunny · Weather');
  assert.equal(s.document.querySelector('.dock-tip').textContent, '北京 · Sunny · Weather');
  assert.deepEqual(s.requests, before);
  s.document.documentElement.dataset.lang = 'zh';
  s.event('astro:after-swap');
  assert.equal(s.button().getAttribute('aria-label'), '北京 · 晴 · 天气');
});
test('a snapshot older than 60 minutes is prefetched again on after-swap and restores the Dock icon', async () => {
  let now = 1_700_000_000_000,
    fetches = 0;
  const s = setup({
    stored: savedCity,
    now: () => now,
    weather: async () => {
      fetches++;
      return { ...current, code: fetches === 1 ? 1000 : 1183, time: Math.floor(now / 1000) };
    },
  });
  await tick();
  expectGlyph(s, 'sun');
  assert.equal(fetches, 1);
  now += 60 * 60 * 1000 + 1;
  s.event('astro:before-preparation');
  s.event('astro:after-swap');
  expectGlyph(s, 'unknown');
  assert.equal(s.button().getAttribute('aria-label'), '天气');
  await tick();
  expectGlyph(s, 'rain');
  assert.equal(fetches, 2);
  assert.equal(s.document.querySelector('#weather-panel').hidden, true);
  assert.equal(s.button().getAttribute('aria-expanded'), 'false');
});
test('toggle-close during prefetch does not abort the selected city, and after-swap still recovers', async () => {
  const pending = [];
  const s = setup({
    stored: savedCity,
    weather: () => new Promise((resolve) => pending.push(resolve)),
  });
  assert.equal(s.requests.weather, 1);
  s.open();
  s.open();
  assert.equal(s.document.querySelector('#weather-panel').hidden, true);
  assert.equal(s.requests.weather, 1, 'closing the panel must not abort the selected city forecast');
  s.event('astro:after-swap');
  assert.equal(s.requests.weather, 1, 'after-swap must reuse the in-flight selected-city request');
  pending[0](current);
  await tick();
  expectGlyph(s, 'sun');
  assert.equal(s.document.querySelector('#weather-panel').hidden, true);
  assert.equal(s.button().getAttribute('aria-expanded'), 'false');
});
test('out-of-order success cannot roll back the Dock snapshot, and navigation still lets the current request finish', async () => {
  const pending = [];
  const s = setup({ weather: (place) => new Promise((resolve) => pending.push({ name: place.name, resolve })) });
  s.open();
  await s.select('北京');
  await s.select('London');
  pending[1].resolve({ ...current, code: 1225 });
  await tick();
  expectGlyph(s, 'snow');
  assert.match(s.button().getAttribute('aria-label'), /^London/);
  pending[0].resolve(current);
  await tick();
  expectGlyph(s, 'snow');
  assert.match(s.button().getAttribute('aria-label'), /^London/);
  await s.select('北京');
  s.event('astro:before-preparation');
  pending[2].resolve(current);
  await tick();
  expectGlyph(s, 'sun');
  assert.match(s.button().getAttribute('aria-label'), /^北京/);
  assert.equal(s.document.querySelector('#weather-panel').hidden, true);
});
test('unknown code is neutral with honest localized conditions rather than fake clear sky', async () => {
  const s = setup({ weather: async () => ({ ...current, code: 999 }) });
  s.open();
  await s.select('北京');
  expectGlyph(s, 'unknown');
  assert.equal(s.button().getAttribute('aria-label'), '北京 · 天气未知 · 天气');
});
test('existing real service cache is used on reopen and refreshed only on expired open; a new session prefetches again', async () => {
  let now = 1_700_000_000_000,
    fetches = 0;
  const clock = () => now;
  const service = createWeatherService({
    now: clock,
    fetcher: async () => ({
      ok: true,
      json: async () => {
        fetches++;
        return {
          provider: 'weatherapi',
          weather: {
            provider: 'weatherapi',
            temperature: 18,
            code: fetches === 1 ? 1000 : 1183,
            isDay: true,
            high: 21,
            low: 14,
            time: Math.floor(now / 1000),
            timezone: 'Asia/Shanghai',
            humidity: 60,
            windKph: 12,
            windDegree: 90,
          },
        };
      },
    }),
  });
  const stored = JSON.stringify({ name: '北京', latitude: 39.9, longitude: 116.4 });
  const s = setup({ service, stored, now: clock });
  await tick();
  expectGlyph(s, 'sun');
  assert.equal(fetches, 1);
  s.open();
  s.open();
  await tick();
  expectGlyph(s, 'sun');
  assert.equal(fetches, 1);
  now += 600001;
  assert.equal(fetches, 1, 'no polling or closed-panel refresh');
  s.open();
  await tick();
  expectGlyph(s, 'rain');
  assert.equal(fetches, 2);
  const fresh = setup({ service, stored, now: clock });
  await tick();
  expectGlyph(fresh, 'rain');
  assert.equal(fetches, 2, 'a new session in the same service reuses the ten-minute cache');
});

test('dock snapshot of an observation older than 60 minutes is cleared on sync without fetching', async () => {
  let now = 1_795_146_300_000;
  const { document } = parseHTML(
    `<html data-lang="zh"><body><nav data-dock><span data-dock-floating-tip></span><ul data-dock-list><li><button data-weather-toggle class="dock-btn" aria-expanded="false" data-label-zh="天气" data-label-en="Weather" aria-label="天气"></button><span class="dock-tip">天气</span></li></ul></nav></body></html>`,
  );
  const dock = createWeatherDock(document, { now: () => now });
  dock.success({ name: '上海', latitude: 31.23, longitude: 121.47 }, { ...current, time: 1_795_146_300 });
  assert.match(document.querySelector('[data-weather-toggle]').getAttribute('aria-label'), /^上海/);
  now += 60 * 60 * 1000 + 1;
  dock.sync();
  assert.equal(document.querySelector('[data-weather-toggle]').getAttribute('aria-label'), '天气');
});
