const obsidian = require("obsidian");
const en = require("../i18n/en");
const es = require("../i18n/es");

const SUPPORTED_LANGUAGES = ["auto", "en", "es"];
const LOCALE_DICTIONARIES = { en, es };

let activeLocale = "en";

function normalizeLanguageSetting(value) {
  const clean = String(value || "").trim().toLowerCase();
  return SUPPORTED_LANGUAGES.includes(clean) ? clean : "auto";
}

function normalizeLocaleCode(raw) {
  const clean = String(raw || "").trim().toLowerCase();
  return clean === "es" || clean.startsWith("es-") || clean.startsWith("es_") ? "es" : "en";
}

function detectObsidianLocale(obsidianGetLanguage) {
  const getter = typeof obsidianGetLanguage === "function"
    ? obsidianGetLanguage
    : (obsidian && typeof obsidian.getLanguage === "function" ? obsidian.getLanguage : null);

  if (getter) {
    try {
      const lang = getter();
      if (lang && String(lang).trim()) return normalizeLocaleCode(lang);
    } catch (error) {
      // Ignore and try legacy Obsidian fallbacks.
    }
  }

  if (typeof window !== "undefined" && window) {
    try {
      if (window.localStorage && typeof window.localStorage.getItem === "function") {
        const stored = window.localStorage.getItem("language");
        if (stored && String(stored).trim()) return normalizeLocaleCode(stored);
      }
    } catch (error) {
      // Ignore restricted storage access.
    }

    try {
      if (window.moment && typeof window.moment.locale === "function") {
        const momentLocale = window.moment.locale();
        if (momentLocale && String(momentLocale).trim()) return normalizeLocaleCode(momentLocale);
      }
    } catch (error) {
      // Ignore missing moment instance.
    }
  }

  return "en";
}

function resolveLocale(setting, detectedLocale) {
  const clean = normalizeLanguageSetting(setting);
  if (clean === "en" || clean === "es") return clean;
  const detected = detectedLocale !== undefined ? detectedLocale : detectObsidianLocale();
  return normalizeLocaleCode(detected);
}

function setLocale(locale) {
  activeLocale = normalizeLocaleCode(locale);
  return activeLocale;
}

function getLocale() {
  return activeLocale;
}

function t(key, params) {
  const dictionary = LOCALE_DICTIONARIES[activeLocale] || LOCALE_DICTIONARIES.en;
  const template = Object.prototype.hasOwnProperty.call(dictionary, key)
    ? dictionary[key]
    : (Object.prototype.hasOwnProperty.call(LOCALE_DICTIONARIES.en, key)
      ? LOCALE_DICTIONARIES.en[key]
      : String(key));

  if (!params || typeof params !== "object") return template;

  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, token) => {
    if (!Object.prototype.hasOwnProperty.call(params, token)) return "";
    const value = params[token];
    return value === undefined || value === null ? "" : String(value);
  });
}

module.exports = {
  SUPPORTED_LANGUAGES,
  LOCALE_DICTIONARIES,
  normalizeLanguageSetting,
  normalizeLocaleCode,
  detectObsidianLocale,
  resolveLocale,
  setLocale,
  getLocale,
  t,
};
