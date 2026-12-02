// API addresses
const GEO_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";

// cached forecasts younger than this are used without a new request
const CACHE_MAX_AGE = 30 * 60 * 1000;
const RECENT_LIMIT = 5;

// localStorage keys
const UNIT_KEY = "unit";
const RECENT_KEY = "recentCities";

// WMO weather codes -> persian text + icon (used by both the main card and the forecast)
const WEATHER_CODES = [
  { codes: [0], text: "صاف", icon: "☀️" },
  { codes: [1, 2], text: "کمی ابری", icon: "🌤️" },
  { codes: [3], text: "ابری", icon: "☁️" },
  { codes: [45, 48], text: "مه", icon: "🌫️" },
  { codes: [51, 53, 55, 56, 57], text: "نم‌نم باران", icon: "🌦️" },
  { codes: [61, 63, 65, 66, 67], text: "باران", icon: "🌧️" },
  { codes: [71, 73, 75, 77], text: "برف", icon: "❄️" },
  { codes: [80, 81, 82], text: "رگبار باران", icon: "🌧️" },
  { codes: [85, 86], text: "رگبار برف", icon: "🌨️" },
  { codes: [95, 96, 99], text: "رعد و برق", icon: "⛈️" },
];

// elements
const form = document.getElementById("search-form");
const input = document.getElementById("city-input");
const searchBtn = document.getElementById("search-btn");
const messageBox = document.getElementById("message");
const resultsSection = document.getElementById("results");
const resultsList = document.getElementById("results-list");
const currentCard = document.getElementById("current");
const forecastSection = document.getElementById("forecast");
const dataNote = document.getElementById("data-note");
const unitToggle = document.getElementById("unit-toggle");
const recentBox = document.getElementById("recent");
const recentList = document.getElementById("recent-list");

// what is on screen right now, so a unit change can redraw without fetching
let shown = null;
let unit = readStorage(UNIT_KEY) === "F" ? "F" : "C";

// look up a weather code, falls back to "unknown"
function getWeatherInfo(code) {
  const item = WEATHER_CODES.find((w) => w.codes.includes(code));
  return item || { text: "نامشخص", icon: "❔" };
}

// localStorage can throw (private mode etc.), so wrap it
function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // nothing to do, the app still works without storage
  }
}

// show a message in the page (never alert)
function showMessage(text, isError = false) {
  messageBox.textContent = text;
  messageBox.classList.toggle("error", isError);
  messageBox.hidden = false;
}

function clearMessage() {
  messageBox.hidden = true;
  messageBox.textContent = "";
}

// disable the search button while waiting for a response
function setLoading(isLoading) {
  searchBtn.disabled = isLoading;
  searchBtn.textContent = isLoading ? "در حال دریافت..." : "جستجو";
}

// fetch + json, throws if the network fails or status is not ok
async function getJSON(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("HTTP " + response.status);
  }
  return response.json();
}

// first API: city name -> list of places (empty array if nothing found)
async function searchCity(name) {
  const url = `${GEO_URL}?name=${encodeURIComponent(name)}&count=5&language=fa`;
  const data = await getJSON(url);
  return data.results || [];
}

// second API: coordinates -> current weather + 7 day forecast
async function fetchForecast(lat, lon) {
  const url =
    `${FORECAST_URL}?latitude=${lat}&longitude=${lon}` +
    "&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
    "&timezone=auto&forecast_days=7";
  return getJSON(url);
}

// cache key is built from coordinates, not from what the user typed
function cacheKey(city) {
  return `weather:${Number(city.latitude).toFixed(3)},${Number(city.longitude).toFixed(3)}`;
}

function readCache(city) {
  const raw = readStorage(cacheKey(city));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function saveCache(city, data) {
  writeStorage(cacheKey(city), JSON.stringify({ savedAt: Date.now(), data }));
}

// how old a cache entry is, in whole minutes
function minutesAgo(time) {
  return Math.floor((Date.now() - time) / 60000);
}

function agoText(minutes) {
  return minutes < 1 ? "کمتر از یک دقیقه پیش" : `${formatNumber(minutes)} دقیقه پیش`;
}

// numbers in persian digits, at most one decimal
function formatNumber(n) {
  return Number(n).toLocaleString("fa-IR", { maximumFractionDigits: 1 });
}

// temperatures come in celsius, convert if needed
function formatTemp(celsius) {
  const value = unit === "F" ? celsius * 9 / 5 + 32 : celsius;
  return `${formatNumber(Math.round(value * 10) / 10)}°${unit}`;
}

// "Tabriz، East Azerbaijan، Iran" without empty parts
function placeLabel(city, withProvince = true) {
  const parts = [city.name, withProvince ? city.admin1 : null, city.country];
  return parts.filter(Boolean).join("، ");
}

// get weather for a chosen city, using the cache when it is fresh
async function loadWeather(city) {
  resultsSection.hidden = true;
  clearMessage();

  const cached = readCache(city);
  if (cached && Date.now() - cached.savedAt < CACHE_MAX_AGE) {
    const note = `این داده از حافظه‌ی موقت آمده و ${agoText(minutesAgo(cached.savedAt))} گرفته شده است.`;
    showWeather(city, cached.data, note);
    return;
  }

  setLoading(true);
  try {
    const data = await fetchForecast(city.latitude, city.longitude);
    saveCache(city, data);
    showWeather(city, data, "");
  } catch {
    if (cached) {
      showMessage("ارتباط با سرویس هواشناسی برقرار نشد. آخرین داده‌ی ذخیره‌شده نشان داده می‌شود.", true);
      const note = `داده‌ی قدیمی — ${agoText(minutesAgo(cached.savedAt))} گرفته شده است.`;
      showWeather(city, cached.data, note);
    } else {
      showMessage("ارتباط با سرویس هواشناسی برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.", true);
    }
  } finally {
    setLoading(false);
  }
}

// remember what's shown, draw it and add the city to the recent list
function showWeather(city, data, note) {
  shown = { city, data, note };
  renderWeather();
  addRecent(city);
}

// draw the main card and the forecast from `shown`
function renderWeather() {
  if (!shown) return;
  const { city, data, note } = shown;
  const now = data.current;
  const units = data.current_units || {};
  const info = getWeatherInfo(now.weather_code);

  // day/night look is only a class, colors live in the css
  currentCard.classList.toggle("day", now.is_day === 1);
  currentCard.classList.toggle("night", now.is_day !== 1);

  document.getElementById("current-city").textContent = placeLabel(city, false);
  document.getElementById("current-desc").textContent = info.text;
  document.getElementById("current-icon").textContent = info.icon;
  document.getElementById("current-temp").textContent = formatTemp(now.temperature_2m);
  document.getElementById("current-feels").textContent = formatTemp(now.apparent_temperature);
  document.getElementById("current-humidity").textContent =
    `${formatNumber(now.relative_humidity_2m)}٪`;
  document.getElementById("current-wind").textContent =
    `${formatNumber(now.wind_speed_10m)} ${units.wind_speed_10m || "km/h"}`;
  dataNote.textContent = note;
  currentCard.hidden = false;

  renderForecast(data.daily);
}

// seven small cards, daily is an object of arrays so index i is day i
function renderForecast(daily) {
  forecastSection.replaceChildren();

  daily.time.forEach((date, i) => {
    const info = getWeatherInfo(daily.weather_code[i]);
    const card = document.createElement("article");
    card.className = "day-card";

    const name = document.createElement("p");
    name.className = "day-name";
    // "T00:00" makes it parse as local time so the weekday doesn't shift
    name.textContent = i === 0
      ? "امروز"
      : new Date(date + "T00:00").toLocaleDateString("fa-IR", { weekday: "long" });

    const icon = document.createElement("div");
    icon.className = "day-icon";
    icon.textContent = info.icon;
    icon.title = info.text;

    const temps = document.createElement("p");
    temps.className = "day-temps";
    const max = document.createElement("strong");
    max.textContent = formatTemp(daily.temperature_2m_max[i]);
    const min = document.createElement("span");
    min.className = "min";
    min.textContent = formatTemp(daily.temperature_2m_min[i]);
    temps.append(max, " / ", min);

    const rain = document.createElement("p");
    rain.className = "day-rain";
    const chance = daily.precipitation_probability_max[i];
    rain.textContent = `احتمال بارش: ${chance == null ? "—" : formatNumber(chance) + "٪"}`;

    card.append(name, icon, temps, rain);
    forecastSection.append(card);
  });

  forecastSection.hidden = false;
}

// list of places so the user can pick the right one
function showResults(results) {
  resultsList.replaceChildren();
  results.forEach((city) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    const strong = document.createElement("strong");
    strong.textContent = city.name;
    const small = document.createElement("small");
    small.textContent = [city.admin1, city.country].filter(Boolean).join("، ");
    btn.append(strong, small);
    btn.addEventListener("click", () => loadWeather(city));
    li.append(btn);
    resultsList.append(li);
  });
  resultsSection.hidden = false;
}

// recent cities, newest first, no duplicates
function getRecent() {
  try {
    return JSON.parse(readStorage(RECENT_KEY)) || [];
  } catch {
    return [];
  }
}

function addRecent(city) {
  const item = {
    name: city.name,
    admin1: city.admin1,
    country: city.country,
    latitude: city.latitude,
    longitude: city.longitude,
  };
  const list = getRecent().filter((c) => cacheKey(c) !== cacheKey(item));
  list.unshift(item);
  writeStorage(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_LIMIT)));
  renderRecent();
}

// buttons under the form, clicking one skips the geocoding request
function renderRecent() {
  const list = getRecent();
  recentList.replaceChildren();
  list.forEach((city) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = city.name;
    btn.title = placeLabel(city);
    btn.addEventListener("click", () => {
      if (!searchBtn.disabled) loadWeather(city);
    });
    recentList.append(btn);
  });
  recentBox.hidden = list.length === 0;
}

// button label shows the unit you'd switch to
function updateUnitButton() {
  unitToggle.textContent = unit === "C" ? "نمایش به فارنهایت" : "نمایش به سلسیوس";
}

// search form handler
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = input.value.trim();

  if (!name) {
    showMessage("لطفاً نام یک شهر را وارد کنید.", true);
    return;
  }

  clearMessage();
  resultsSection.hidden = true;
  setLoading(true);

  let results;
  try {
    results = await searchCity(name);
  } catch {
    showMessage("ارتباط با سرویس جستجوی شهر برقرار نشد. اتصال اینترنت را بررسی کنید.", true);
    return;
  } finally {
    setLoading(false);
  }

  if (results.length === 0) {
    showMessage("شهری با این نام پیدا نشد", true);
  } else if (results.length === 1) {
    loadWeather(results[0]);
  } else {
    showResults(results);
  }
});

// switch °C/°F and redraw from memory, no new request
unitToggle.addEventListener("click", () => {
  unit = unit === "C" ? "F" : "C";
  writeStorage(UNIT_KEY, unit);
  updateUnitButton();
  renderWeather();
});

// initial state
updateUnitButton();
renderRecent();
