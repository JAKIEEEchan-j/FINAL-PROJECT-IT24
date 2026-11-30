/* =========================================
   EventCast - script.js
   Weather data: Open-Meteo (no API key needed)
   Maps: Leaflet + OpenStreetMap / Esri
   Saved data: localStorage
========================================= */
"use strict";

/* ---------- SETTINGS & STATE ---------- */

const STORAGE_KEYS = {
    theme: "eventcast-theme",
    locations: "eventCastSavedLocations",
    events: "eventCastSavedEvents"
};

const DEFAULT_LOCATION = {
    latitude: 14.5995,
    longitude: 120.9842,
    name: "Manila, Philippines"
};

let currentLocation = { ...DEFAULT_LOCATION };
let map = null;
let locationMarker = null;
let weatherRequestId = 0;      // ignores slow, outdated weather responses
let iconCounter = 0;           // gives every SVG icon its own gradient ids
let eventWeatherResult = null; // result of "Check Weather" on the Plan Event page
let toastTimer = null;
let searchTimer = null;

/* ---------- SMALL HELPERS ---------- */

function $(id) {
    return document.getElementById(id);
}

function setText(id, value) {
    const element = $(id);
    if (element) element.textContent = value;
}

// Create an element safely (textContent never runs HTML).
function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

function escapeHTML(text) {
    return String(text ?? "").replace(/[&<>"']/g, function (char) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
}

function showToast(message, type) {
    const toast = $("toast");
    if (!toast) return;

    toast.textContent = message;
    toast.className = "toast show " + (type || "");

    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
        toast.classList.remove("show");
    }, 3500);
}

// Read a list from localStorage. A broken value gives an empty list instead of a crash.
function readList(key) {
    try {
        const value = JSON.parse(localStorage.getItem(key));
        return Array.isArray(value) ? value : [];
    } catch (error) {
        return [];
    }
}

function writeList(key, list) {
    try {
        localStorage.setItem(key, JSON.stringify(list));
        return true;
    } catch (error) {
        showToast("Could not save. Browser storage may be blocked or full.", "warn");
        return false;
    }
}

// "YYYY-MM-DD" in the user's local time (what <input type="date"> uses).
function toDateInputValue(date) {
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return date.getFullYear() + "-" + month + "-" + day;
}

/* ---------- WEATHER CODES & ICONS ---------- */

const WEATHER_CODES = {
    0: ["Clear sky", "☀️"], 1: ["Mainly clear", "🌤️"], 2: ["Partly cloudy", "⛅"], 3: ["Overcast", "☁️"],
    45: ["Fog", "🌫️"], 48: ["Rime fog", "🌫️"],
    51: ["Light drizzle", "🌦️"], 53: ["Moderate drizzle", "🌦️"], 55: ["Dense drizzle", "🌧️"],
    56: ["Freezing drizzle", "🌧️"], 57: ["Dense freezing drizzle", "🌧️"],
    61: ["Slight rain", "🌦️"], 63: ["Moderate rain", "🌧️"], 65: ["Heavy rain", "🌧️"],
    66: ["Freezing rain", "🌧️"], 67: ["Heavy freezing rain", "🌧️"],
    71: ["Slight snow", "🌨️"], 73: ["Moderate snow", "🌨️"], 75: ["Heavy snow", "❄️"], 77: ["Snow grains", "🌨️"],
    80: ["Slight rain showers", "🌦️"], 81: ["Moderate rain showers", "🌧️"], 82: ["Violent rain showers", "⛈️"],
    85: ["Slight snow showers", "🌨️"], 86: ["Heavy snow showers", "❄️"],
    95: ["Thunderstorm", "⛈️"], 96: ["Thunderstorm with hail", "⛈️"], 99: ["Thunderstorm with heavy hail", "⛈️"]
};

function getWeatherInfo(code) {
    return WEATHER_CODES[code] || ["Weather unavailable", "🌤️"];
}

// 0 = calm ... 4 = thunderstorm. Used to pick the "worst" hour of an event.
function weatherSeverity(code) {
    if (code >= 95) return 4;
    if ([65, 67, 82].includes(code)) return 3;
    if ([51, 53, 55, 56, 57, 61, 63, 66, 80, 81].includes(code)) return 2;
    if (code === 3 || code === 45 || code === 48) return 1;
    return 0;
}

// Picks a weather "mood" (sunny / cloudy / rainy / stormy). The big weather card uses it to change color.
function getWeatherTheme(code) {
    if (code >= 95) return "stormy";
    if (weatherSeverity(code) >= 2) return "rainy";
    if (code === 0 || code === 1) return "sunny";
    return "cloudy";
}

// Draw a soft, 3D-looking weather icon as inline SVG (no image files needed).
// Want your own 3D images later? Replace this function with <img src="assets/images/...">.
function getWeatherIcon(code) {
    const id = ++iconCounter;
    const sunGradient = "ecSun" + id;
    const cloudGradient = "ecCloud" + id;

    const defs =
        '<defs>' +
        '<radialGradient id="' + sunGradient + '" cx="35%" cy="30%" r="75%">' +
        '<stop offset="0" stop-color="#FFF3A8"/><stop offset=".55" stop-color="#FFC82E"/><stop offset="1" stop-color="#F59E0B"/>' +
        '</radialGradient>' +
        '<linearGradient id="' + cloudGradient + '" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#B7C9E2"/>' +
        '</linearGradient></defs>';

    function sun(cx, cy, radius) {
        let rays = "";
        for (let angle = 0; angle < 360; angle += 45) {
            rays += '<line x1="' + cx + '" y1="' + (cy - radius - 6) + '" x2="' + cx + '" y2="' + (cy - radius - 12) +
                '" transform="rotate(' + angle + " " + cx + " " + cy + ')"/>';
        }
        return '<g stroke="#FFC82E" stroke-width="4" stroke-linecap="round">' + rays + '</g>' +
            '<circle cx="' + cx + '" cy="' + cy + '" r="' + radius + '" fill="url(#' + sunGradient + ')"/>';
    }

    const cloud =
        '<g fill="url(#' + cloudGradient + ')">' +
        '<circle cx="36" cy="58" r="14"/><circle cx="54" cy="50" r="18"/><circle cx="70" cy="60" r="12"/>' +
        '<rect x="30" y="60" width="46" height="14" rx="7"/></g>';

    const rain = '<path d="M38 80l-3 9M52 80l-3 9M66 80l-3 9" stroke="#4FB3FF" stroke-width="4" stroke-linecap="round" fill="none"/>';
    const snow = '<g fill="#9EC9F5"><circle cx="38" cy="84" r="3"/><circle cx="52" cy="90" r="3"/><circle cx="66" cy="84" r="3"/></g>';
    const fog = '<path d="M24 80h52M32 88h40" stroke="#9FB4CE" stroke-width="4" stroke-linecap="round" fill="none"/>';
    const bolt = '<path d="M54 66L42 84h9l-4 12 16-20h-9z" fill="#FFC82E"/>';

    let art;

    if (code === 0) {
        art = sun(50, 50, 20);
    } else if (code === 1 || code === 2) {
        art = sun(36, 36, 14) + cloud;
    } else if (code === 45 || code === 48) {
        art = cloud + fog;
    } else if ([71, 73, 75, 77, 85, 86].includes(code)) {
        art = cloud + snow;
    } else if (code >= 95) {
        art = cloud + bolt;
    } else if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(code)) {
        art = cloud + rain;
    } else {
        art = cloud;
    }

    return '<svg class="weather-svg" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
        defs + art + "</svg>";
}

/* ---------- LOCATION SEARCH (Open-Meteo geocoding) ---------- */

// Find places in the Philippines by name.
async function geocodePlace(query, count) {
    const params = new URLSearchParams({
        name: query,
        count: String(count || 8),
        language: "en",
        format: "json",
        countryCode: "PH"
    });

    const response = await fetch("https://geocoding-api.open-meteo.com/v1/search?" + params);

    if (!response.ok) {
        throw new Error("Location service is unavailable.");
    }

    const data = await response.json();
    return Array.isArray(data.results) ? data.results : [];
}

function formatPlaceName(place) {
    const parts = [place.name];
    if (place.admin1 && place.admin1 !== place.name) parts.push(place.admin1);
    return parts.join(", ");
}

async function searchLocation(isTyping) {
    const input = $("location-search");
    const results = $("location-results");
    if (!input || !results) return;

    const query = input.value.trim();

    if (query.length < 2) {
        results.replaceChildren();
        if (!isTyping && query.length > 0) showToast("Type at least 2 letters to search.", "warn");
        return;
    }

    results.replaceChildren(createElement("p", "", "Searching locations..."));

    try {
        const places = await geocodePlace(query, 8);

        // Ignore this answer if the person kept typing.
        if (input.value.trim() !== query) return;

        results.replaceChildren();

        if (places.length === 0) {
            results.appendChild(createElement("p", "", "No matching Philippine locations found."));
            return;
        }

        places.forEach(function (place) {
            const button = createElement("button", "location-result-item", formatPlaceName(place));
            button.type = "button";

            if (place.admin2 || place.admin1) {
                button.appendChild(createElement("small", "", [place.admin2, place.admin1].filter(Boolean).join(", ")));
            }

            button.addEventListener("click", async function () {
                input.value = formatPlaceName(place);
                results.replaceChildren();
                updateSearchBoxState();
                await setLocation(place.latitude, place.longitude, formatPlaceName(place));
            });

            results.appendChild(button);
        });
    } catch (error) {
        console.error("Location search error:", error);
        results.replaceChildren(createElement("p", "", "Search failed. Please check your internet connection."));
    }
}

function updateSearchBoxState() {
    const input = $("location-search");
    const box = $("search-box");
    if (input && box) box.classList.toggle("has-text", input.value.length > 0);
}

function setupLocationSearch() {
    const input = $("location-search");
    const results = $("location-results");
    if (!input) return;

    $("search-location").addEventListener("click", function () {
        searchLocation(false);
    });

    input.addEventListener("keydown", function (event) {
        if (event.key === "Enter") {
            clearTimeout(searchTimer);
            searchLocation(false);
        }
    });

    // Search a moment after the person stops typing.
    input.addEventListener("input", function () {
        updateSearchBoxState();
        clearTimeout(searchTimer);
        searchTimer = setTimeout(function () {
            searchLocation(true);
        }, 400);
    });

    $("clear-location-search").addEventListener("click", function () {
        input.value = "";
        results.replaceChildren();
        updateSearchBoxState();
        input.focus();
    });

    // Close the results list when clicking elsewhere.
    document.addEventListener("click", function (event) {
        if (!event.target.closest(".search-wrap")) results.replaceChildren();
    });
}

/* ---------- MAP ---------- */

function initializeMap() {
    const mapElement = $("map");
    if (!mapElement) return;

    if (typeof L === "undefined") {
        mapElement.textContent = "The map could not load. Please check your internet connection.";
        return;
    }

    map = L.map("map").setView([currentLocation.latitude, currentLocation.longitude], 8);

    const satellite = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { attribution: "Tiles &copy; Esri", maxZoom: 19 }
    );

    const streets = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 19
    });

    satellite.addTo(map);
    L.control.layers({ "Satellite": satellite, "Street Map": streets }, null, { position: "topright" }).addTo(map);

    updateMapMarker(currentLocation.latitude, currentLocation.longitude, currentLocation.name, false);

    map.on("click", function (event) {
        pinLocation(event.latlng.lat, event.latlng.lng);
    });

    // Leaflet needs a nudge when its container changes size.
    setTimeout(function () { map.invalidateSize(); }, 300);
    window.addEventListener("resize", function () { map.invalidateSize(); });
}

function updateMapMarker(latitude, longitude, name, animate) {
    if (!map) return;

    if (locationMarker) map.removeLayer(locationMarker);

    locationMarker = L.marker([latitude, longitude]).addTo(map);
    locationMarker.bindPopup(createElement("strong", "", name)).openPopup();

    if (animate === false) {
        map.setView([latitude, longitude], 9);
    } else {
        map.flyTo([latitude, longitude], 11, { duration: 1.2 });
    }
}

// Name a clicked map point using OpenStreetMap (also checks it is in the Philippines).
async function pinLocation(latitude, longitude) {
    try {
        const url = "https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=en" +
            "&lat=" + latitude + "&lon=" + longitude;

        const response = await fetch(url);
        if (!response.ok) throw new Error("Reverse lookup failed.");

        const result = await response.json();
        const address = result.address || {};

        if (address.country_code !== "ph") {
            showToast("Please select a location within the Philippines.", "warn");
            return;
        }

        const place = address.neighbourhood || address.suburb || address.village ||
            address.town || address.city || address.municipality || result.name || "Selected Location";
        const area = address.city || address.town || address.municipality || address.province || address.state;
        const name = area && area !== place ? place + ", " + area : place;

        await setLocation(latitude, longitude, name);
    } catch (error) {
        console.error("Map location error:", error);
        showToast("Unable to verify this location. Please try again.", "warn");
    }
}

function setupLocateButton() {
    const button = $("locate-me");
    if (!button) return;

    button.addEventListener("click", function () {
        if (!navigator.geolocation) {
            showToast("Your browser does not support location.", "warn");
            return;
        }

        navigator.geolocation.getCurrentPosition(
            function (position) {
                pinLocation(position.coords.latitude, position.coords.longitude);
            },
            function () {
                showToast("Unable to get your location. Please allow location access.", "warn");
            },
            { timeout: 10000 }
        );
    });
}

// One place to change the selected location everywhere.
async function setLocation(latitude, longitude, name) {
    currentLocation = { latitude: Number(latitude), longitude: Number(longitude), name: name };

    setText("selected-location-name", name);
    updateMapMarker(currentLocation.latitude, currentLocation.longitude, name);

    return fetchCurrentWeather(currentLocation.latitude, currentLocation.longitude);
}

/* ---------- CURRENT WEATHER + 7-DAY FORECAST ---------- */

function setTemperature(id, value) {
    const element = $(id);
    if (element) element.innerHTML = Math.round(value) + "<small>°C</small>";
}

function renderForecast(daily, targetId) {
    const list = $(targetId);
    if (!list || !daily || !Array.isArray(daily.time)) return;

    list.replaceChildren();

    daily.time.forEach(function (date, index) {
        const [description] = getWeatherInfo(daily.weather_code[index]);
        const day = new Date(date + "T12:00:00Z"); // noon UTC avoids timezone date shifts

        const card = createElement("article", "forecast-card");
        card.title = description;

        const weekday = index === 0
            ? "Today"
            : new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(day);

        const dateLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(day);

        const icon = createElement("span", "forecast-icon");
        icon.innerHTML = getWeatherIcon(daily.weather_code[index]);

        card.append(
            createElement("p", "forecast-day", weekday),
            createElement("p", "forecast-date", dateLabel),
            icon,
            createElement("p", "forecast-temperature",
                Math.round(daily.temperature_2m_max[index]) + "° / " + Math.round(daily.temperature_2m_min[index]) + "°"),
            createElement("p", "forecast-rain", "💧 " + (daily.precipitation_probability_max[index] ?? 0) + "%")
        );

        list.appendChild(card);
    });
}

async function fetchCurrentWeather(latitude, longitude) {
    const requestId = ++weatherRequestId;

    const loading = $("weather-loading");
    const retryButton = $("retry-weather");
    const forecastList = $("forecast-list");

    setText("weather-description", "Loading weather data...");
    if (loading) loading.hidden = false;
    if (retryButton) retryButton.hidden = true;

    if (forecastList) {
        forecastList.classList.remove("is-error");
        forecastList.classList.add("is-loading");
        forecastList.textContent = "Loading 7-day forecast...";
    }

    const params = new URLSearchParams({
        latitude: latitude,
        longitude: longitude,
        current: "temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation",
        daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max",
        temperature_unit: "celsius",
        wind_speed_unit: "kmh",
        timezone: "Asia/Manila",
        forecast_days: "7"
    });

    try {
        const response = await fetch("https://api.open-meteo.com/v1/forecast?" + params);
        if (!response.ok) throw new Error("Unable to get weather data.");

        const data = await response.json();

        // A newer request was made while this one was loading.
        if (requestId !== weatherRequestId) return false;

        if (!data.current || !data.daily) throw new Error("Invalid weather data received.");

        const current = data.current;
        const rainChance = data.daily.precipitation_probability_max?.[0] ?? 0;
        const [conditionText] = getWeatherInfo(current.weather_code);
        const icon = getWeatherIcon(current.weather_code);

        // Dashboard hero card
        setText("weather-location", currentLocation.name);
        setTemperature("current-temperature", current.temperature_2m);
        setText("weather-description", conditionText);
        setText("current-humidity", current.relative_humidity_2m + "%");
        setText("current-wind", Math.round(current.wind_speed_10m) + " km/h");
        setText("current-rain", rainChance + "%");
        if ($("weather-icon")) $("weather-icon").innerHTML = icon;
        if ($("dashboard-weather-card")) $("dashboard-weather-card").className = "card weather-card theme-" + getWeatherTheme(current.weather_code);

        // Home page card
        setText("home-location", currentLocation.name);
        setTemperature("home-temperature", current.temperature_2m);
        setText("home-condition", conditionText);
        setText("home-humidity", current.relative_humidity_2m + "%");
        setText("home-wind", Math.round(current.wind_speed_10m) + " km/h");
        setText("home-rain", rainChance + "%");
        if ($("home-weather-icon")) $("home-weather-icon").innerHTML = getWeatherIcon(current.weather_code); // own copy: ids must be unique

        // Weather page
        setText("detail-weather-location", currentLocation.name);
        setTemperature("detail-temperature", current.temperature_2m);
        setText("detail-weather-description", conditionText);
        setText("detail-feels-like", Math.round(current.apparent_temperature) + "°C");
        setText("detail-humidity", current.relative_humidity_2m + "%");
        setText("detail-wind", Math.round(current.wind_speed_10m) + " km/h");
        setText("detail-rain", rainChance + "%");
        if ($("detail-weather-icon")) $("detail-weather-icon").innerHTML = getWeatherIcon(current.weather_code);

        if (loading) loading.hidden = true;
        if (forecastList) forecastList.classList.remove("is-loading", "is-error");

        renderForecast(data.daily, "forecast-list");
        renderForecast(data.daily, "weather-page-forecast");
        renderWeatherAlerts(current, data.daily);

        return true;

    } catch (error) {
        console.error("Open-Meteo weather error:", error);

        if (requestId === weatherRequestId) {
            setText("weather-location", currentLocation.name);
            setText("weather-description", "Weather unavailable. Please check your internet connection.");
            setText("home-condition", "Weather unavailable");
            if ($("dashboard-weather-card")) $("dashboard-weather-card").className = "card weather-card";
            if ($("home-weather-icon")) $("home-weather-icon").innerHTML = getWeatherIcon(-1);
            if ($("weather-icon")) $("weather-icon").innerHTML = getWeatherIcon(-1);
            if (loading) loading.hidden = true;
            if (retryButton) retryButton.hidden = false;

            if (forecastList) {
                forecastList.classList.remove("is-loading");
                forecastList.classList.add("is-error");
                forecastList.textContent = "Forecast unavailable. Please try again.";
            }
        }

        return false;
    }
}

function setupWeatherRetry() {
    const button = $("retry-weather");
    if (!button) return;

    button.addEventListener("click", function () {
        fetchCurrentWeather(currentLocation.latitude, currentLocation.longitude);
    });
}

/* ---------- WEATHER RISK (Low / Moderate / High / Severe) ---------- */

function assessWeatherRisk(current, daily) {
    const code = Number(current.weather_code);
    const wind = Number(current.wind_speed_10m) || 0;
    const rain = Number(daily.precipitation_probability_max?.[0] ?? 0);

    const isThunderstorm = code >= 95;
    const isHeavyRain = [65, 67, 82].includes(code);
    const isRain = [51, 53, 55, 56, 57, 61, 63, 66, 80, 81].includes(code);

    let risk = {
        level: "Low",
        icon: "🌤️",
        title: "No Severe Weather",
        description: "Conditions are favorable for outdoor events.",
        tip: "Great weather for outdoor activities! Stay hydrated and keep an eye on updates.",
        recommendations: [
            "Continue monitoring the weather.",
            "Stay hydrated during outdoor activities.",
            "Keep an eye on updated forecasts."
        ]
    };

    if (isThunderstorm || wind >= 75) {
        risk = {
            level: "Severe",
            icon: "⛈️",
            title: "Severe Weather Risk",
            description: isThunderstorm ? "Thunderstorm conditions are detected." : "Very strong winds are detected.",
            tip: "Avoid outdoor activities and follow official PAGASA advisories.",
            recommendations: [
                "Avoid outdoor activities.",
                "Move to a safe indoor location.",
                "Secure loose outdoor equipment.",
                "Monitor official PAGASA weather advisories."
            ]
        };
    } else if (isHeavyRain || rain >= 80 || wind >= 50) {
        risk = {
            level: "High",
            icon: "🌧️",
            title: "High Weather Risk",
            description: isHeavyRain
                ? "Heavy rain or intense showers are detected."
                : rain >= 80 ? "There is a high chance of rain." : "Strong winds are expected.",
            tip: "Consider postponing outdoor activities and avoid flood-prone areas.",
            recommendations: [
                "Consider postponing outdoor activities.",
                "Prepare rain protection and secure equipment.",
                "Avoid flood-prone areas.",
                "Monitor official weather advisories."
            ]
        };
    } else if (isRain || rain >= 60 || wind >= 30) {
        risk = {
            level: "Moderate",
            icon: "🌦️",
            title: "Moderate Weather Risk",
            description: "Rain or stronger winds may affect outdoor activities.",
            tip: "Bring an umbrella or raincoat and have an indoor backup plan.",
            recommendations: [
                "Bring umbrellas or raincoats.",
                "Secure tents and lightweight equipment.",
                "Prepare an alternative indoor location.",
                "Continue monitoring weather updates."
            ]
        };
    }

    return {
        ...risk,
        windSpeed: wind,
        rainChance: rain,
        temperature: current.temperature_2m,
        humidity: current.relative_humidity_2m
    };
}

function applyRiskBadge(id, level) {
    const badge = $(id);
    if (!badge) return;

    badge.textContent = level + " Risk";
    badge.className = "alert-status alert-" + level.toLowerCase();
}

function renderWeatherAlerts(current, daily) {
    const risk = assessWeatherRisk(current, daily);

    // Dashboard
    applyRiskBadge("dashboard-alert-status", risk.level);
    setText("dashboard-alert-icon", risk.icon);
    setText("dashboard-alert-title", risk.title);
    setText("dashboard-alert-description", risk.description);
    setText("dashboard-alert-risk", risk.level);
    setText("weather-tip", risk.tip);
    if ($("dashboard-alert-card")) $("dashboard-alert-card").className = "card alert-card risk-" + risk.level.toLowerCase();

    // Home page "Be Weather Ready!" card
    applyRiskBadge("home-risk-status", risk.level);
    setText("home-ready-tip", risk.tip);

    // Alerts page
    applyRiskBadge("alerts-status", risk.level);
    setText("alerts-location", currentLocation.name);
    setText("alerts-icon", risk.icon);
    setText("alerts-risk-title", risk.title);
    setText("alerts-risk-description", risk.description);
    setText("alerts-risk-level", risk.level + " Risk");

    const details = $("alerts-weather-details");
    if (details) {
        details.replaceChildren();
        [
            "Temperature: " + Math.round(risk.temperature) + "°C",
            "Humidity: " + risk.humidity + "%",
            "Wind Speed: " + Math.round(risk.windSpeed) + " km/h",
            "Rain Chance: " + risk.rainChance + "%"
        ].forEach(function (line) {
            details.appendChild(createElement("p", "", line));
        });
    }

    const recommendations = $("alerts-recommendations");
    if (recommendations) {
        const list = createElement("ul");
        risk.recommendations.forEach(function (text) {
            list.appendChild(createElement("li", "", text));
        });
        recommendations.replaceChildren(list);
    }
}

/* ---------- THEME ---------- */

function applyTheme(isLight) {
    document.body.classList.toggle("light-mode", isLight);

    const button = $("theme-toggle");
    if (button) button.setAttribute("aria-pressed", String(isLight));
}

function setupThemeToggle() {
    const button = $("theme-toggle");
    if (!button) return;

    let saved = null;
    try {
        saved = localStorage.getItem(STORAGE_KEYS.theme);
    } catch (error) {
        console.error("Unable to load theme preference:", error);
    }

    applyTheme(saved === "light");

    button.addEventListener("click", function () {
        const isLight = !document.body.classList.contains("light-mode");
        applyTheme(isLight);

        try {
            localStorage.setItem(STORAGE_KEYS.theme, isLight ? "light" : "dark");
        } catch (error) {
            console.error("Unable to save theme preference:", error);
        }
    });
}

/* ---------- NAVIGATION ---------- */

const PAGE_TITLES = {
    home: "Home",
    dashboard: "Dashboard",
    weather: "Weather",
    locations: "Locations",
    "plan-event": "Plan Event",
    "my-events": "My Events",
    alerts: "Weather Alerts",
    settings: "Settings"
};

function navigateToPage(pageName) {
    if (!PAGE_TITLES[pageName]) pageName = "home";

    document.querySelectorAll(".page-view").forEach(function (view) {
        view.hidden = view.id !== pageName + "-view";
    });

    document.querySelectorAll("#main-navigation a").forEach(function (link) {
        const isActive = link.dataset.page === pageName;
        link.classList.toggle("active", isActive);

        if (isActive) {
            link.setAttribute("aria-current", "page");
        } else {
            link.removeAttribute("aria-current");
        }
    });

    document.title = PAGE_TITLES[pageName] + " - EventCast";
    window.scrollTo(0, 0);

    if (pageName === "dashboard" && map) setTimeout(function () { map.invalidateSize(); }, 100);
    if (pageName === "locations") renderSavedLocations();
    if (pageName === "my-events") renderMyEvents();
}

// The sidebar links change the URL hash (#weather, #alerts...) and we react to it.
function setupNavigation() {
    window.addEventListener("hashchange", function () {
        navigateToPage(window.location.hash.substring(1));
    });

    navigateToPage(window.location.hash.substring(1) || "home");
}

function setupMobileNavigation() {
    const menuButton = $("mobile-menu-toggle");
    const sidebar = $("main-sidebar");
    const backdrop = $("sidebar-backdrop");
    if (!menuButton || !sidebar || !backdrop) return;

    function setMenu(isOpen) {
        sidebar.classList.toggle("mobile-open", isOpen);
        backdrop.classList.toggle("visible", isOpen);
        menuButton.setAttribute("aria-expanded", String(isOpen));
        menuButton.setAttribute("aria-label", isOpen ? "Close navigation menu" : "Open navigation menu");
    }

    menuButton.addEventListener("click", function () {
        setMenu(!sidebar.classList.contains("mobile-open"));
    });

    backdrop.addEventListener("click", function () { setMenu(false); });

    $("main-navigation").addEventListener("click", function (event) {
        if (event.target.closest("a")) setMenu(false);
    });

    document.addEventListener("keydown", function (event) {
        if (event.key === "Escape") setMenu(false);
    });
}

/* ---------- SAVED LOCATIONS ---------- */

function renderSavedLocations() {
    const list = $("saved-locations-list");
    if (!list) return;

    const locations = readList(STORAGE_KEYS.locations);

    setText("selected-location-name", currentLocation.name);
    setText("saved-location-count", locations.length + (locations.length === 1 ? " Location" : " Locations"));
    setText("location-count", locations.length);

    const emptyMessage = $("no-saved-locations");
    if (emptyMessage) emptyMessage.hidden = locations.length > 0;

    list.replaceChildren();

    locations.forEach(function (location) {
        const card = createElement("article", "saved-location-card");

        const useButton = createElement("button", "btn use-location-btn", "Use Location");
        useButton.type = "button";
        useButton.dataset.locationId = location.id;

        const removeButton = createElement("button", "btn btn-danger remove-location-btn", "Remove");
        removeButton.type = "button";
        removeButton.dataset.locationId = location.id;

        const actions = createElement("div", "saved-location-actions");
        actions.append(useButton, removeButton);

        card.append(
            createElement("h3", "", location.name),
            createElement("p", "", "Lat " + Number(location.latitude).toFixed(4) + " | Lon " + Number(location.longitude).toFixed(4)),
            actions
        );

        list.appendChild(card);
    });
}

function setupLocationManager() {
    const saveButton = $("save-current-location");
    const list = $("saved-locations-list");
    if (!saveButton || !list) return;

    saveButton.addEventListener("click", function () {
        const locations = readList(STORAGE_KEYS.locations);

        const alreadySaved = locations.some(function (item) {
            return Math.abs(Number(item.latitude) - currentLocation.latitude) < 0.0001 &&
                Math.abs(Number(item.longitude) - currentLocation.longitude) < 0.0001;
        });

        if (alreadySaved) {
            showToast("This location is already saved.", "warn");
            return;
        }

        locations.push({
            id: Date.now().toString(),
            name: currentLocation.name,
            latitude: currentLocation.latitude,
            longitude: currentLocation.longitude
        });

        if (writeList(STORAGE_KEYS.locations, locations)) {
            renderSavedLocations();
            showToast("Location saved!", "success");
        }
    });

    list.addEventListener("click", async function (event) {
        const button = event.target.closest("button");
        if (!button) return;

        const id = button.dataset.locationId;
        const locations = readList(STORAGE_KEYS.locations);

        if (button.classList.contains("use-location-btn")) {
            const location = locations.find(function (item) { return item.id === id; });
            if (!location) return;

            await setLocation(location.latitude, location.longitude, location.name);
            renderSavedLocations();
            showToast("Now monitoring " + location.name, "success");
        }

        if (button.classList.contains("remove-location-btn")) {
            writeList(STORAGE_KEYS.locations, locations.filter(function (item) { return item.id !== id; }));
            renderSavedLocations();
        }
    });
}

/* ---------- EVENTS: STORAGE & FORMATTING ---------- */

function getSavedEvents() {
    return readList(STORAGE_KEYS.events);
}

function storeSavedEvents(events) {
    return writeList(STORAGE_KEYS.events, events);
}

function getEventStatus(event) {
    const now = new Date();
    const end = new Date(event.date + "T" + event.endTime);

    if (now > end) return "Completed";
    if (toDateInputValue(now) === event.date) return "Today";
    return "Upcoming";
}

function formatEventDate(dateString, short) {
    return new Date(dateString + "T00:00:00").toLocaleDateString("en-US", {
        month: short ? "short" : "long",
        day: "numeric",
        year: "numeric"
    });
}

function formatEventTime(timeString) {
    const [hour, minute] = timeString.split(":");
    const date = new Date();
    date.setHours(Number(hour), Number(minute));
    return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function getEventEmoji(type) {
    const emojis = {
        "Concert / Festival": "🎵",
        "Sports": "🏃",
        "Community Gathering": "🤝",
        "Picnic": "🧺",
        "School Event": "🎓"
    };
    return emojis[type] || "📅";
}

// A CSS class per event type, so each thumbnail gets its own color (see .event-thumb in styles.css).
function getEventThemeClass(type) {
    const classes = {
        "Concert / Festival": "type-music",
        "Sports": "type-sports",
        "Community Gathering": "type-community",
        "Picnic": "type-picnic",
        "School Event": "type-school"
    };
    return classes[type] || "type-other";
}

function describeEventWeather(weather) {
    return weather.emoji + " " + weather.condition + " · " + weather.temperature + "°C · Rain " +
        weather.rain + "% · Wind " + weather.wind + " km/h · Score " + weather.score + "/100 · " +
        weather.riskLevel + " risk";
}

/* ---------- EVENTS: DASHBOARD PREVIEW ---------- */

// Saved events that have not ended yet, soonest first (used by Dashboard AND Home).
function getUpcomingEvents() {
    const now = new Date();

    return getSavedEvents()
        .filter(function (event) {
            const end = new Date(event.date + "T" + (event.endTime || event.startTime));
            return !isNaN(end.getTime()) && end >= now;
        })
        .sort(function (a, b) {
            return new Date(a.date + "T" + a.startTime) - new Date(b.date + "T" + b.startTime);
        });
}

// One small event row: emoji, name, place, date/time and weather (used by Dashboard AND Home).
function createEventRow(event) {
    const row = createElement("article", "event-row");

    const info = createElement("div", "event-info");
    info.append(
        createElement("h4", "", event.name),
        createElement("p", "", "📍 " + event.location),
        createElement("p", "", "📅 " + formatEventDate(event.date, true) + " • " + formatEventTime(event.startTime))
    );

    row.append(createElement("div", "event-thumb " + getEventThemeClass(event.type), getEventEmoji(event.type)), info);

    if (event.weather) {
        const temp = createElement("div", "event-temp");
        const icon = createElement("span");
        icon.innerHTML = getWeatherIcon(event.weather.code);
        temp.append(icon, createElement("span", "", event.weather.temperature + "°C"));
        row.appendChild(temp);
    }

    return row;
}

function renderDashboardUpcomingEvents() {
    const container = $("dashboard-upcoming-events");
    const message = $("upcoming-events-message");
    if (!container || !message) return;

    const upcoming = getUpcomingEvents();

    setText("event-count", upcoming.length);
    container.replaceChildren();

    const planLink = $("dash-plan-link");
    if (planLink) planLink.hidden = upcoming.length > 0;

    if (upcoming.length === 0) {
        message.hidden = false;
        message.textContent = "No upcoming events yet. Plan one to see it here.";
        return;
    }

    message.hidden = true;

    // The dashboard shows the next 3 events. "View All" shows the rest.
    upcoming.slice(0, 3).forEach(function (event) {
        container.appendChild(createEventRow(event));
    });
}

// Home page: the next 2 upcoming events.
function renderHomeUpcomingEvents() {
    const container = $("home-upcoming-events");
    const message = $("home-events-message");
    const planLink = $("home-plan-link");
    if (!container || !message) return;

    const upcoming = getUpcomingEvents();
    container.replaceChildren();

    // With no events we show the message and the "Plan an Event" button.
    message.hidden = upcoming.length > 0;
    if (planLink) planLink.hidden = upcoming.length > 0;

    upcoming.slice(0, 2).forEach(function (event) {
        container.appendChild(createEventRow(event));
    });
}

/* ---------- EVENTS: MY EVENTS PAGE ---------- */

function renderMyEvents() {
    renderDashboardUpcomingEvents();
    renderHomeUpcomingEvents();

    const list = $("myEventsList");
    const emptyMessage = $("noEventsMessage");
    if (!list || !emptyMessage) return;

    const events = getSavedEvents().sort(function (a, b) {
        return new Date(a.date + "T" + a.startTime) - new Date(b.date + "T" + b.startTime);
    });

    const searchText = ($("searchMyEvents")?.value || "").trim().toLowerCase();
    const filterValue = $("filterMyEvents")?.value || "all";

    const filtered = events.filter(function (event) {
        const matchesSearch =
            event.name.toLowerCase().includes(searchText) ||
            event.location.toLowerCase().includes(searchText) ||
            event.type.toLowerCase().includes(searchText);

        return matchesSearch && (filterValue === "all" || getEventStatus(event).toLowerCase() === filterValue);
    });

    list.replaceChildren();
    emptyMessage.hidden = filtered.length > 0;

    if (filtered.length === 0) {
        const hasEvents = events.length > 0;
        emptyMessage.querySelector("h3").textContent = hasEvents ? "No Matching Events" : "No Events Yet";
        emptyMessage.querySelector("p").textContent = hasEvents
            ? "Try changing your search or filter."
            : "Your saved events will appear here after you create one.";
        return;
    }

    filtered.forEach(function (event) {
        const status = getEventStatus(event);
        const id = escapeHTML(event.id);

        const weatherLine = event.weather
            ? '<p class="my-event-weather">' + escapeHTML(describeEventWeather(event.weather)) + "</p>"
            : "";

        const card = createElement("article", "card my-event-card");
        card.innerHTML =
            '<span class="event-status ' + status.toLowerCase() + '">' + status + "</span>" +
            "<h3>" + escapeHTML(event.name) + "</h3>" +
            "<p>📍 " + escapeHTML(event.location) + "</p>" +
            "<p>📅 " + escapeHTML(formatEventDate(event.date)) + "</p>" +
            "<p>🕒 " + escapeHTML(formatEventTime(event.startTime)) + " – " + escapeHTML(formatEventTime(event.endTime)) + "</p>" +
            "<p>🏷️ " + escapeHTML(event.type) + "</p>" +
            weatherLine +
            '<div class="my-event-actions">' +
            '<button type="button" class="btn" data-action="view" data-event-id="' + id + '">View Details</button>' +
            '<button type="button" class="btn" data-action="edit" data-event-id="' + id + '">Edit</button>' +
            '<button type="button" class="btn btn-danger" data-action="delete" data-event-id="' + id + '">Delete</button>' +
            "</div>";

        list.appendChild(card);
    });
}

// One click listener handles every View / Edit / Delete button ("event delegation").
function setupMyEvents() {
    const list = $("myEventsList");
    if (!list) return;

    list.addEventListener("click", function (event) {
        const button = event.target.closest("button[data-action]");
        if (!button) return;

        const id = button.dataset.eventId;

        if (button.dataset.action === "view") openEventModal(id, false);
        if (button.dataset.action === "edit") openEventModal(id, true);

        if (button.dataset.action === "delete") {
            if (!confirm("Are you sure you want to delete this event?")) return;

            storeSavedEvents(getSavedEvents().filter(function (item) { return String(item.id) !== String(id); }));
            renderMyEvents();
            showToast("Event deleted.");
        }
    });

    $("searchMyEvents")?.addEventListener("input", renderMyEvents);
    $("filterMyEvents")?.addEventListener("change", renderMyEvents);

    setupEventModal();
}

/* ---------- EVENTS: PLAN EVENT (real Open-Meteo forecast) ---------- */

function calculateEventScore(weather) {
    let score = 100;

    score -= Math.min(50, weather.rain * 0.5);
    if (weather.wind > 20) score -= Math.min(30, (weather.wind - 20) * 0.6);
    if (weather.temperature > 33) score -= Math.min(15, (weather.temperature - 33) * 3);

    const severity = weatherSeverity(weather.code);
    if (severity >= 4) score -= 25;
    else if (severity === 3) score -= 10;

    return Math.max(0, Math.round(score));
}

// Get the hourly forecast for the event date and combine the hours of the event.
async function fetchEventForecast(place, date, startTime, endTime) {
    const params = new URLSearchParams({
        latitude: place.latitude,
        longitude: place.longitude,
        hourly: "temperature_2m,relative_humidity_2m,precipitation_probability,weather_code,wind_speed_10m",
        wind_speed_unit: "kmh",
        timezone: "Asia/Manila",
        forecast_days: "16"
    });

    const response = await fetch("https://api.open-meteo.com/v1/forecast?" + params);
    if (!response.ok) throw new Error("Unable to get the forecast.");

    const data = await response.json();
    const hourly = data.hourly;
    if (!hourly || !Array.isArray(hourly.time)) throw new Error("Invalid forecast data.");

    const startHour = parseInt(startTime.slice(0, 2), 10);
    let endHour = parseInt(endTime.slice(0, 2), 10);
    if (parseInt(endTime.slice(3, 5), 10) === 0) endHour -= 1; // 10:00 end means last hour is 9:00-10:00
    endHour = Math.max(startHour, endHour);

    const indexes = [];
    hourly.time.forEach(function (time, index) {
        const hour = parseInt(time.slice(11, 13), 10);
        if (time.startsWith(date) && hour >= startHour && hour <= endHour) indexes.push(index);
    });

    if (indexes.length === 0) {
        throw new Error("Forecasts are only available for the next 16 days.");
    }

    const values = function (key) {
        return indexes.map(function (i) { return hourly[key][i]; })
            .filter(function (v) { return v !== null && v !== undefined; });
    };
    const average = function (list) {
        return list.length ? list.reduce(function (a, b) { return a + b; }, 0) / list.length : 0;
    };

    // Use the most severe weather code during the event.
    const code = values("weather_code").reduce(function (worst, c) {
        return weatherSeverity(c) > weatherSeverity(worst) ? c : worst;
    }, values("weather_code")[0] ?? 0);

    const [condition, emoji] = getWeatherInfo(code);

    const weather = {
        placeName: formatPlaceName(place),
        temperature: Math.round(average(values("temperature_2m"))),
        humidity: Math.round(average(values("relative_humidity_2m"))),
        wind: Math.round(Math.max(0, ...values("wind_speed_10m"))),
        rain: Math.round(Math.max(0, ...values("precipitation_probability"))),
        code: code,
        condition: condition,
        emoji: emoji
    };

    weather.score = calculateEventScore(weather);

    const risk = assessWeatherRisk(
        { weather_code: code, wind_speed_10m: weather.wind, temperature_2m: weather.temperature, relative_humidity_2m: weather.humidity },
        { precipitation_probability_max: [weather.rain] }
    );

    weather.riskLevel = risk.level;
    weather.riskReason = risk.description;
    weather.recommendations = risk.recommendations.slice();

    if (weather.temperature >= 35) {
        weather.recommendations.unshift("It will be very hot: provide shade and plenty of drinking water.");
    }

    return weather;
}

// Open-Meteo only forecasts 16 days ahead (today + 15).
function isBeyondForecast(date) {
    const lastDay = new Date();
    lastDay.setDate(lastDay.getDate() + 15);
    return date > toDateInputValue(lastDay);
}

function resetEventPreview() {
    eventWeatherResult = null;

    setText("evEmoji", "🌤️");
    setText("evTemp", "--°C");
    setText("evState", "Choose date and location");
    setText("evHumidity", "--%");
    setText("evWind", "-- km/h");
    setText("evRain", "--%");
    setText("evNote", "Weather preview will appear after checking the event location and date.");
    setText("evScore", "-- / 100");
    setText("evScoreNote", "Check the weather to see if conditions are suitable for your event.");
    setText("eventRiskReason", "Check the weather first to assess possible outdoor event risks.");

    const progress = $("evProgress");
    if (progress) progress.style.width = "0%";

    const level = $("eventRiskLevel");
    if (level) {
        level.textContent = "Not Assessed";
        level.className = "risk-level neutral";
    }

    const list = $("eventRecommendations");
    if (list) list.replaceChildren(createElement("li", "", "Check the weather before planning."));
}

function showEventWeather(weather, date) {
    setText("evEmoji", weather.emoji);
    setText("evTemp", weather.temperature + "°C");
    setText("evState", weather.condition + " · " + weather.placeName);
    setText("evHumidity", weather.humidity + "%");
    setText("evWind", weather.wind + " km/h");
    setText("evRain", weather.rain + "%");
    setText("evNote", "Live forecast for " + formatEventDate(date) + " during your event hours.");

    setText("evScore", weather.score + " / 100");
    $("evProgress").style.width = weather.score + "%";

    const rating = weather.score >= 75 ? "Good for outdoor events"
        : weather.score >= 50 ? "Fair - have a backup plan" : "Poor for outdoor events";
    setText("evScoreNote", rating + ".");

    const level = $("eventRiskLevel");
    level.textContent = weather.riskLevel + " Risk";
    level.className = "risk-level " + weather.riskLevel.toLowerCase();
    setText("eventRiskReason", weather.riskReason);

    const list = $("eventRecommendations");
    list.replaceChildren();
    weather.recommendations.forEach(function (text) {
        list.appendChild(createElement("li", "", text));
    });
}

async function checkEventWeather() {
    const location = $("eventLocation").value.trim();
    const date = $("eventDate").value;
    const startTime = $("eventStart").value || "08:00";
    const endTime = $("eventEnd").value || "17:00";
    const button = $("checkWeather");

    if (!location || !date) {
        showToast("Please enter an event location and date first.", "warn");
        return;
    }

    if (endTime <= startTime) {
        showToast("End time must be later than the start time.", "warn");
        return;
    }

    if (isBeyondForecast(date)) {
        resetEventPreview();
        setText("evNote", "Forecast not available yet for this date. You can still save the event and check the weather when it is closer.");
        showToast("Forecast not available yet. You can still save this event.", "warn");
        return;
    }

    button.disabled = true;
    button.textContent = "Checking...";

    try {
        const places = await geocodePlace(location, 1);

        if (places.length === 0) {
            showToast("We couldn't find that place. Try a city or town name in the Philippines.", "warn");
            return;
        }

        const weather = await fetchEventForecast(places[0], date, startTime, endTime);

        eventWeatherResult = weather;
        showEventWeather(weather, date);
        showToast("Forecast loaded!", "success");

    } catch (error) {
        console.error("Event weather error:", error);
        showToast(error.message || "Unable to check the weather. Please try again.", "warn");
    } finally {
        button.disabled = false;
        button.textContent = "Check Weather";
    }
}

function validateEvent(values) {
    if (!values.name || !values.type || !values.location || !values.date || !values.startTime || !values.endTime) {
        return "Please complete all required event information.";
    }

    if (values.endTime <= values.startTime) {
        return "End time must be later than the start time.";
    }

    if (new Date(values.date + "T" + values.startTime) < new Date()) {
        return "Please choose a future date and time.";
    }

    return "";
}

function setupEventPlanner() {
    const form = $("eventForm");
    if (!form) return;

    // Past dates are not allowed. Far-future dates are fine (they just have no forecast yet).
    const today = new Date();
    $("eventDate").min = toDateInputValue(today);
    $("editEventDate").min = toDateInputValue(today);

    $("checkWeather").addEventListener("click", checkEventWeather);

    // If these change, the old forecast no longer matches the event.
    ["eventLocation", "eventDate", "eventStart", "eventEnd"].forEach(function (id) {
        $(id).addEventListener("input", function () { eventWeatherResult = null; });
    });

    form.addEventListener("reset", resetEventPreview);

    $("saveEvent").addEventListener("click", function () {
        const values = {
            name: $("eventName").value.trim(),
            type: $("eventType").value,
            location: $("eventLocation").value.trim(),
            date: $("eventDate").value,
            startTime: $("eventStart").value,
            endTime: $("eventEnd").value,
            description: $("eventDesc").value.trim()
        };

        const problem = validateEvent(values);
        if (problem) {
            showToast(problem, "warn");
            return;
        }

        // Dates inside the forecast range need a weather check. Far dates can be saved without one.
        if (!eventWeatherResult && !isBeyondForecast(values.date)) {
            showToast("Please click Check Weather before saving your event.", "warn");
            return;
        }

        const weather = eventWeatherResult;

        const events = getSavedEvents();
        events.push({
            id: Date.now(),
            ...values,
            createdAt: new Date().toISOString(),
            weather: weather ? {
                temperature: weather.temperature,
                humidity: weather.humidity,
                wind: weather.wind,
                rain: weather.rain,
                code: weather.code,
                condition: weather.condition,
                emoji: weather.emoji,
                score: weather.score,
                riskLevel: weather.riskLevel,
                checkedAt: new Date().toISOString()
            } : null
        });

        if (!storeSavedEvents(events)) return;

        form.reset(); // also clears the weather preview
        renderMyEvents();
        showToast("Your event has been saved!", "success");
        window.location.hash = "my-events";
    });
}

/* ---------- EVENTS: VIEW DETAILS + EDIT MODAL ---------- */

function openEventModal(eventId, editMode) {
    const modal = $("eventModal");
    const form = $("editEventForm");
    if (!modal || !form) return;

    const event = getSavedEvents().find(function (item) { return String(item.id) === String(eventId); });
    if (!event) return;

    $("editEventId").value = event.id;
    $("editEventName").value = event.name;
    $("editEventType").value = event.type;
    $("editEventLocation").value = event.location;
    $("editEventDate").value = event.date;
    $("editEventStart").value = event.startTime;
    $("editEventEnd").value = event.endTime;
    $("editEventDesc").value = event.description || "";

    form.querySelectorAll("input:not([type=hidden]), select, textarea").forEach(function (field) {
        field.disabled = !editMode;
    });

    setText("eventModalTitle", editMode ? "Edit Event" : "Event Details");
    setText("cancelEditEvent", editMode ? "Cancel" : "Close");
    $("updateEventBtn").hidden = !editMode;

    setText("eventModalWeather", event.weather
        ? "Weather when saved: " + describeEventWeather(event.weather)
        : "No weather saved yet. The forecast was not available when this event was created.");

    modal.hidden = false;
}

function closeEventModal() {
    $("eventModal").hidden = true;
}

function setupEventModal() {
    $("closeEventModal").addEventListener("click", closeEventModal);
    $("cancelEditEvent").addEventListener("click", closeEventModal);

    $("eventModal").addEventListener("click", function (event) {
        if (event.target === $("eventModal")) closeEventModal();
    });

    document.addEventListener("keydown", function (event) {
        if (event.key === "Escape" && !$("eventModal").hidden) closeEventModal();
    });

    $("editEventForm").addEventListener("submit", function (submitEvent) {
        submitEvent.preventDefault();

        const id = $("editEventId").value;
        const updated = {
            name: $("editEventName").value.trim(),
            type: $("editEventType").value,
            location: $("editEventLocation").value.trim(),
            date: $("editEventDate").value,
            startTime: $("editEventStart").value,
            endTime: $("editEventEnd").value,
            description: $("editEventDesc").value.trim()
        };

        const problem = validateEvent(updated);
        if (problem) {
            showToast(problem, "warn");
            return;
        }

        const events = getSavedEvents().map(function (saved) {
            if (String(saved.id) !== String(id)) return saved;

            // A changed place or time means the saved forecast is out of date.
            const weatherChanged = ["location", "date", "startTime", "endTime"].some(function (key) {
                return saved[key] !== updated[key];
            });

            return { ...saved, ...updated, weather: weatherChanged ? null : saved.weather };
        });

        if (!storeSavedEvents(events)) return;

        closeEventModal();
        renderMyEvents();
        showToast("Event updated.", "success");
    });
}

/* ---------- SETTINGS ---------- */

function setupSettings() {
    $("clear-events")?.addEventListener("click", function () {
        if (!confirm("Delete ALL saved events? This cannot be undone.")) return;
        storeSavedEvents([]);
        renderMyEvents();
        showToast("All events cleared.");
    });

    $("clear-locations")?.addEventListener("click", function () {
        if (!confirm("Remove ALL saved locations?")) return;
        writeList(STORAGE_KEYS.locations, []);
        renderSavedLocations();
        showToast("All locations cleared.");
    });
}

/* ---------- HOME PAGE ---------- */

// The "Explore Features" button scrolls down to the 4 shortcut cards.
function setupHomeBanner() {
    const button = $("explore-features");
    const cards = $("home-features");
    if (!button || !cards) return;

    button.addEventListener("click", function () {
        cards.scrollIntoView({ behavior: "smooth", block: "start" });
    });
}

/* ---------- START THE APP ---------- */

function initializeEventCast() {
    // Fill the small decorative weather icons (e.g. the logo).
    document.querySelectorAll("[data-weather-icon]").forEach(function (element) {
        element.innerHTML = getWeatherIcon(Number(element.dataset.weatherIcon));
    });

    setupThemeToggle();
    setupNavigation();
    setupMobileNavigation();
    setupHomeBanner();
    initializeMap();
    setupLocateButton();
    setupLocationSearch();
    setupLocationManager();
    setupWeatherRetry();
    setupEventPlanner();
    setupMyEvents();
    setupSettings();

    renderSavedLocations();
    renderMyEvents();
    fetchCurrentWeather(currentLocation.latitude, currentLocation.longitude);
}

document.addEventListener("DOMContentLoaded", initializeEventCast);