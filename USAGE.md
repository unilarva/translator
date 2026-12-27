# `@unilarva/translator` Usage Guide

Start with the [README quick start](./README.md#quick-start) to install the package and translate a
message. Most snippets below assume you already have a `translator` instance.

This guide covers the current checkout, including changes listed under
[Unreleased](./CHANGELOG.md#unreleased). For a published version, use its bundled guide or the
guide at the [matching release tag](https://github.com/unilarva/translator/tags).

## Contents

| To...                                     | Read                                                                                                                                                      |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Check runtime and TypeScript requirements | [Setup and entry points](#setup-and-entry-points)                                                                                                         |
| Organize and load translations            | [Translation bundles and imports](#translation-bundles-and-imports), [loading files](#loading-files)                                                      |
| Look up a message or manage languages     | [Translation lookup](#translation-lookup), [languages](#languages), [server and worker integration](#server-and-worker-integration)                       |
| Check keys at build time                  | [Typed keys](#typed-keys), [catalog CLI](#catalog-cli)                                                                                                    |
| Format numbers, dates, and times          | [Locale formatting](#locale-formatting), [temporal API migration](#temporal-api-migration)                                                                |
| Translate a web page                      | [DOM binding](#dom-binding), [markers](#markers), [language controls](#language-controls)                                                                 |
| Render more than plain messages           | [Formatting extension](#formatting-extension), [semantic rich translations](#semantic-rich-translations), [custom DOM extensions](#custom-dom-extensions) |
| Debug an integration                      | [Logging](#logging), [security model](#security-model), [public API index](#public-api-index)                                                             |

## Setup and Entry Points

See the [README](./README.md#quick-start) for installation and runtime requirements. Browser support
for individual formatting operations depends on the host's `Intl` implementation and locale data.

| Import                              | Use it for                                                                               |
| ----------------------------------- | ---------------------------------------------------------------------------------------- |
| `@unilarva/translator`              | Translation, catalog loading, locale formatting, and rich-text parsing. No DOM required. |
| `@unilarva/translator/dom`          | Browser bindings, language controls, and DOM extensions.                                 |
| `@unilarva/translator/package.json` | Package metadata for tooling.                                                            |

Use only these entry points. For TypeScript, set `lib` to `['ES2023']` or
`['ES2022', 'ES2023.Intl']`. Add `DOM` when using the browser entry. The root entry does not require
DOM or Node ambient types. TypeScript libraries supply types, not runtime polyfills.

### Constructor Defaults

| Option                        | Default                   | What it controls                                                 |
| ----------------------------- | ------------------------- | ---------------------------------------------------------------- |
| `language`                    | `"en"`                    | Active language for translation and formatting.                  |
| `fallbackLanguage`            | `"en"`                    | Primary translation fallback.                                    |
| `additionalFallbackLanguages` | `[]`                      | Other translation fallbacks, in order.                           |
| `fallbackToAnyLanguage`       | `true`                    | Try the key's first stored language before declaring it missing. |
| `missingTranslationPolicy`    | `"empty"`                 | What happens when lookup finds no translation.                   |
| `missingTranslationText`      | `"MISSING"`               | Text for the `"text"` missing policy.                            |
| `logger`                      | None                      | Optional diagnostic callback.                                    |
| `fetch`                       | Global fetch when loading | Default fetch-compatible function for catalog requests.          |

The translator starts with no translations and one registered language choice, English. If you
do not want English in the picker, call `clearLanguages()` before adding your own choices.

## Translation Bundles and Imports

Choose the layout that fits how you edit or load catalogs. In both cases pass the whole
`translator-i18n` wrapper to `translator.importTranslations(bundle)`.

**By message key (`multilingual-data`):** keep translations of the same message together.

```json
{
  "translator-i18n": {
    "multilingual-data": {
      "greeting": { "en": "Hello {name}", "fi": "Hei {name}" }
    }
  }
}
```

**By language (`language-data`):** keep messages for one language together, for example in `fi.json`.

```json
{
  "translator-i18n": {
    "language-data": {
      "fi": {
        "greeting": "Hei {name}",
        "long-message": ["Ensimmäinen osa. ", "Toinen osa."]
      }
    },
    "languages": {
      "fi": { "nativeName": "Suomi", "englishName": "Finnish" }
    }
  }
}
```

Keys must be nonempty strings; whitespace is significant. Values can be strings or arrays of
strings with no gaps. Array fragments are joined without a separator, so include any spaces you
want in the output. Language tags are normalized as described under [Languages](#languages).

`languages` is optional picker metadata, not translation data. Each language can specify
`nativeName`, `englishName`, and `direction` (`"ltr"` or `"rtl"`). Other fields are not accepted.
A bundle needs at least one catalog property declared directly on `translator-i18n` and enumerable,
as JSON properties are. Both layouts can appear in the same wrapper; if they supply the same key
and language, the later property wins. Bundle records must be plain objects, not class instances.
When constructing a bundle in code, prefer ordinary properties over getters.

### Import Reports

```ts
const report = translator.importTranslations(bundle);
for (const { code, path, message } of report.issues) {
  console.warn(code, path, message);
}
```

Check `issues` even when the import call succeeds. With a valid envelope, a merge can accept valid
entries and report invalid ones. The counts (`importedKeys`, `importedValues`, `importedLanguages`)
describe accepted input, not net changes: a key counts once, while accepted values or metadata
can count even when a later entry overwrites them. An invalid or unreadable envelope applies
nothing and reports only `invalid-root`. A getter that throws while the importer reads data inside
a valid envelope also applies nothing, with zero imported counts. If the catalog property itself
cannot be read or no catalog remains to be read, the issue is `invalid-data-bundle`. The
[replacement guards](#import-options) still apply to issues inside a valid envelope. Invalid
import options throw instead of returning issues.

### Import Options

| `mode`            | Effect on translations                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| `merge` (default) | Replace matching key/language pairs; leave other values alone. An empty language map changes nothing.     |
| `replace-keys`    | Replace all languages for each supplied key. `{ "old-key": {} }` in `multilingual-data` removes that key. |
| `replace-all`     | Replace the whole catalog. Use an explicit empty catalog such as `"multilingual-data": {}` to clear it.   |

For example, importing just Finnish for an existing English/Finnish key leaves English intact in
`merge` mode but removes it in `replace-keys` mode.

`languageMode` controls only the optional `languages` metadata: `merge` (the default) adds or updates
choices, `replace` replaces the entire registry, and `ignore` skips the property without validating
it. If `languages` is absent, the registry is unchanged in every mode.

After the envelope passes validation, any issue blocks `replace-keys`, `replace-all` on a nonempty
catalog, or `languageMode: "replace"` on a nonempty registry when the bundle supplies `languages`.
If any guard applies, **neither** store changes and the report adds `destructive-import-aborted`
with zero imported counts. Replacing an empty catalog or registry can accept valid entries because
nothing is lost. See [loading files](#loading-files) for how modes apply to a batch.

Use `replacements` for fixed text that should be substituted once at import:

```ts
translator.importTranslations(bundle, {
  replacements: { "%CURRENT_YEAR%": 2026 },
});
```

Replacement tokens are literal and nonempty. Longer tokens run first, and a later replacement can
affect text inserted by an earlier one. Values become strings; `null` and `undefined` become empty
text. Reimport to change a stored replacement. For values that vary per render, use
[lookup interpolation](#translation-lookup) instead.

### Direct Updates and Snapshots

- `setTranslation(key, languages)` replaces all values for one key. Pass a language record or
  `ReadonlyMap`; an empty one deletes the key. Invalid language tags or values are reported and
  leave the key unchanged. An invalid key or input shape throws.
- `clearTranslations()` clears translations without clearing language choices.
- `getTranslationData()` returns detached maps. Editing them does not change the translator.
- `subscribeCatalog(callback)` observes effective catalog changes; see
  [Subscriptions](#subscriptions). A changed language order within one key can affect
  first-available fallback and counts as a change. Reordering keys alone does not.

### Copying Between Translators

Use `target.copyFrom(source, options?)` when a preview or request needs its own translator, but not
its own initial data. This is a one-time copy, not a live link.

```ts
const preview = new Translator({ language: "fi" });
preview.copyFrom(translator, { fallbackLanguage: true });
```

| Option                        | Default   | What to copy                                                                                 |
| ----------------------------- | --------- | -------------------------------------------------------------------------------------------- |
| `translations`                | `true`    | Stored translations, as-is.                                                                  |
| `languageMetadata`            | `true`    | Registered choices and their metadata.                                                       |
| `activeLanguage`              | `false`   | The current language.                                                                        |
| `fallbackLanguage`            | `false`   | The primary fallback.                                                                        |
| `additionalFallbackLanguages` | `false`   | The additional fallbacks, exactly as configured.                                             |
| `mode`                        | `"merge"` | Merge matching entries, or use `"replace"` to take an exact snapshot of each selected store. |

Merging preserves the order of existing entries and appends new ones; replacement follows source
order and can clear a selected store if its source is empty. The mode does not affect how language
settings are copied. The primary and additional fallback flags are independent. Missing policies,
arbitrary-language fallback, fetch, loggers, subscriptions, and DOM bindings are not copied.

An invalid source or options throw before changing the target. For a normal copy, selected data is
available before callbacks run; any active-language notification comes before catalog and registry
notifications. A copy made inside a language callback still queues its active-language change like
`setLanguage()`. Refresh a DOM binding manually after a fallback-only copy.

## Loading Files

Use `loadTranslationFiles()` for JSON served by your application. Pass URLs in the order you want
them applied; each must serve a [bundle](#translation-bundles-and-imports).

```ts
const reports = await translator.loadTranslationFiles(["/i18n/common.json", "/i18n/page.json"]);
for (const report of reports) {
  if (report.issues.length) console.warn("Catalog issues", report.issues);
}
```

Browser fetch accepts relative URLs. Node's native fetch needs absolute URLs. For a local file in
Node, read and parse it in application code and pass the result to `importTranslations()`.

Requests can run concurrently, but files apply in caller order, including repeated URLs. A thrown
failure (such as a network, HTTP, JSON, or custom bundle-read error) rejects the whole load without
changing either store. Validation issues, by contrast, are returned as per-file reports. A file can
be partly accepted or blocked by a destructive import guard without preventing later files from
committing. Subscribers see the final committed state, not the intermediate file results.

`replace-all` and `languageMode: "replace"` apply only to the first file. Later files merge even if
the first file was blocked. `replace-keys`, if selected, applies to every file. Options and
replacement values are captured when the load starts.

Pass `{ signal: controller.signal }` from an `AbortController` to prevent an aborted load from
committing; a pre-aborted signal starts no requests. The load rejects with the abort reason when
provided. A custom fetch or JSON reader that ignores cancellation may delay rejection. Independent
overlapping loads commit in completion order, so serialize requests or cancel obsolete ones if
only the latest request should win.

You can inject `{ fetch }` on the call or the constructor, in that order of precedence, before the
global fetch. Requests use `cache: "no-cache"`. A custom response must provide `json()` and may omit
`ok`; `ok: false` is a failure. The root entry's `TranslatorFetch` and `TranslationAbortSignal`
types also work without DOM declarations; use a native signal with native fetch.

**Load on demand.** Merge an allowlisted catalog before activating its language. A bound native
picker switches immediately; use your own selection handler for this asynchronous flow.

```ts
const languageFiles = new Map([
  ["en", "/i18n/en.json"],
  ["fi", "/i18n/fi.json"],
]);

async function loadAndSelectLanguage(language: string) {
  const url = languageFiles.get(language);
  if (!url) throw new RangeError("Unsupported language");
  const [report] = await translator.loadTranslationFiles([url]);
  if (!report || report.issues.length) throw new Error("Review the catalog import issues");
  translator.setLanguage(language);
}
```

The check prevents language selection, not the partial merge of valid entries. Handle rejections
and coordinate overlapping selections in your application.

## Translation Lookup

```ts
translator.translateKey("greeting", { language: "fi-FI", values: { name: "Ada" } });
```

Lookup tries these candidates in order, stopping even if the stored string is empty:

1. The requested `language`, if valid and supplied.
2. The translator's active language.
3. The primary `fallbackLanguage`.
4. Each `additionalFallbackLanguages` entry in order.
5. The key's first stored language, if `fallbackToAnyLanguage` is enabled.
6. The missing policy.

Each language tag is tried with progressively less specific parents before moving on (`fi-FI`, then
`fi`). A tag is tried only once. The registry does not affect this order.

Set `fallbackToAnyLanguage: false` in the constructor if you want to show missing messages rather
than fall back to an arbitrary stored language. `missingTranslationPolicy` can be `empty` (blank
text), `key` (the key itself), `bracketed` (for example `[greeting]`), `text` (your configured text),
or `throw`. Change the last two settings with `setMissingTranslationPolicy()` and
`setMissingTranslationText()`. Missing-policy output is not interpolated.

### Interpolation

`{name}` inserts a `values` entry for this call. Names can contain ASCII letters, digits,
underscores, dots, and hyphens. An absent own value leaves the placeholder visible; a supplied
`null` or `undefined` becomes empty text. Values are inserted as text, not parsed a second time.

| Stored text      | Result with `{ name: "Ada" }` |
| ---------------- | ----------------------------- |
| `Hello {name}`   | `Hello Ada`                   |
| `Hello {{name}}` | `Hello {name}`                |
| `{{{name}}}`     | `{Ada}`                       |
| `{{ a, b }}`     | `{ a, b }`                    |

Doubled braces also work without `values`. Use `{ interpolate: false }` for the raw resolved string,
without value substitution or brace decoding. For catalog-wide substitutions, see
[import options](#import-options).

Ordinary strings aren't HTML. Write the Unicode character itself, or a source escape such as
`"inter\u00ADnational"` for a soft hyphen; the built-in DOM binding displays `&shy;` literally.

### Typed Keys

`createTypedTranslate()` checks keys in TypeScript without changing the translator's runtime behavior.
For a local catalog, use the key-first `multilingual-data` record, not the full bundle or a map of
languages:

```ts
import { createTypedTranslate, Translator, type MultilingualData } from "@unilarva/translator";

const catalog = {
  greeting: { en: "Hello {name}", fi: "Hei {name}" },
  farewell: { en: "Goodbye", fi: "Hei hei" },
} satisfies MultilingualData;

const translator = new Translator({ language: "fi" });
const report = translator.importTranslations({
  "translator-i18n": { "multilingual-data": catalog },
});
if (report.issues.length) console.warn("Catalog issues", report.issues);

const translate = createTypedTranslate(translator, catalog);
translate("greeting", { values: { name: "Ada" } }); // "Hei Ada"
// translate("greting"); // TypeScript error.
```

For downloaded catalogs, use `createTypedTranslate<AppKey>(translator)` with a string union such
as `type AppKey = "greeting" | "farewell"`, or derive the keys from one language's key/value record.
Do not pass the entire `language-data` record: it would infer locale names. Use `satisfies` rather
than annotating the catalog as `MultilingualData`, which widens its keys to `string`.

The helper does not import the catalog. It looks up messages on the live translator and only checks
calls through the wrapper. It does not check interpolation names, catalog coverage, or DOM markers.
Still inspect runtime import reports, and use `translateKey()` for dynamic keys.

### Catalog CLI

The optional Node command `unilarva-translator-catalog` generates a key union or reports locale
gaps before deployment. It is listed under [Unreleased](./CHANGELOG.md#unreleased) in this checkout
and is not in the published 0.5.0 package or earlier versions. Use these commands from your app
directory only after installing a version that includes the executable:

```sh
npx unilarva-translator-catalog keys --reference en i18n/common.json i18n/extra.json > catalog-keys.d.ts
npx unilarva-translator-catalog coverage --reference en --locale fi i18n/common.json i18n/extra.json
```

To try it from a source checkout, run `npm ci` and `npm run build` in the package directory, then
use `node scripts/translator-catalog.mjs` in place of `npx unilarva-translator-catalog`. Supply the
paths to your app's JSON files.

- `keys` writes a declaration exporting `TranslationKey`. Import it as a type and pass it to
  `createTypedTranslate<TranslationKey>(translator)`. It contains only keys with an exact value
  in the reference locale. Regenerate it when catalogs change; load translations as usual at runtime.
- `coverage` emits JSON with `referenceLocale` and `locales` rows (`locale`, `missingKeys`,
  `extraKeys`). It includes non-reference locales with values; repeat `--locale` to also check
  expected locales without values. Gaps and extras do not fail the command.

Both commands merge local UTF-8 JSON bundles in file order. They canonicalize tags, sort keys and
locales, and count stored empty strings as values. They ignore `languages` metadata, including
invalid metadata, and do not look at fallbacks, source code, DOM markers, or remote catalogs.
Invalid arguments or data, unreadable input, or a reference locale with no values produce a nonzero
exit and no artifact on standard output. When replacing an existing declaration, redirect to a
temporary file and move it into place only on success.

## Languages

`normalizeLanguageTag()` trims whitespace, changes underscores to hyphens, and canonicalizes
BCP 47 tags (`zh_hant_tw` becomes `zh-Hant-TW`). Invalid tags throw. A valid active language does
not have to be registered or have any translations.

`setLanguage(tag)` returns `false` for an unchanged canonical tag unless you pass `{ force: true }`.
It returns `true` when it accepts a change or forced refresh, including one queued during a callback.
If another change is already queued, it compares against the last queued tag, not the active tag.

Change the primary fallback with `setFallbackLanguage(tag)` and the extras with
`setAdditionalFallbackLanguages(tags)`. The additional list must be an array of valid language tags
with no gaps. An invalid list throws without changing the old list. `getFallbackLanguage()` returns
the primary only; `getAdditionalFallbackLanguages()` returns the canonical, deduplicated extras;
`getFallbackLanguages()` returns both, primary first, without repeats. Neither list expands parent
tags. Setting the primary does not remove a matching extra, and clearing extras does not disable
the primary. These setters and the missing-policy setters do not notify subscribers.

### Language Choices

```ts
translator.addLanguage({ code: "fi", nativeName: "Suomi", englishName: "Finnish" });
translator.addLanguage({ code: "ar", direction: "rtl" });
translator.getLanguageDisplayName("fi"); // "Suomi"
```

Use `getLanguages()` for an immutable snapshot in registration order. `addLanguage()`,
`removeLanguage()`, and `clearLanguages()` change only this registry, not translation values or
language settings. In particular, removing the active choice does not change the active language.

`getLanguageDisplayName(tag?)` defaults to the active tag. It tries the requested tag and its
parents, then the primary and additional fallbacks and their parents. Unlike message lookup, it
does not separately try the active language when you pass an explicit tag. The first registered
match supplies its native name, English name, or code, in that order. Without a registered match,
the result is the canonical requested tag; invalid input throws if no registered match was found.

### Subscriptions

| Method                 | When it notifies                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `subscribe()`          | Active language changes or a forced refresh.                                           |
| `subscribeLanguages()` | The registry changes; the event includes its current `languages` snapshot.             |
| `subscribeCatalog()`   | Stored translations change; the event carries an increasing `revision` per translator. |

```ts
const unsubscribe = translator.subscribe(({ language }) => renderLanguage(language));
renderLanguage(translator.getLanguage()); // Subscribing does not render initial state.
// On teardown:
unsubscribe();
```

All three channels notify synchronously with read-only events. Registering the same callback twice
on one channel shares a registration; either cleanup removes it. Use different callbacks for
separate lifetimes. Language changes requested in a callback queue until the current transition
finishes. Catalog and registry callbacks can skip intermediate reentrant states and receive the
latest one. Callback failures are isolated; returned promises are not awaited, though rejections
are logged when configured. Coordinate asynchronous work in your application.

### Browser Language Example

The package does not read browser preferences, persist choices, or negotiate supported languages.
For example, after registering choices, an app can try each browser preference and then its base
language before using its configured fallback:

```ts
import { normalizeLanguageTag } from "@unilarva/translator";

function chooseBrowserLanguage(preferences: readonly string[]) {
  const supported = new Set(translator.getLanguages().map(({ code }) => code));
  for (const preference of preferences) {
    let tag: string;
    try {
      tag = normalizeLanguageTag(preference);
    } catch {
      continue;
    }
    const [base] = tag.split("-");
    if (supported.has(tag)) return tag;
    if (base && supported.has(base)) return base;
  }
  return translator.getFallbackLanguage();
}

translator.setLanguage(chooseBrowserLanguage(navigator.languages));
```

### Server and Worker Integration

Don't switch a shared translator's active language for each request. Negotiate the request locale
in application code, then look up messages with `{ language, values }` and format with
`{ language }`. Lookup overrides still use the ordinary fallback chain; use separate instances
when requests need different catalogs or policies. Escape text at the final render boundary, as
described in the [security model](#security-model).

## Locale Formatting

Choose a formatter based on what the value represents, not just how you want it to look. In
particular, a birthday is a calendar date, opening hours are clock times, and a scheduled event
with an instant needs an output time zone.

| Family               | Input                                               | Options type                                     |
| -------------------- | --------------------------------------------------- | ------------------------------------------------ |
| `formatNumber`       | Finite number                                       | `NumberFormatOptions`                            |
| `formatCurrency`     | Finite number                                       | `CurrencyFormatOptions` with required `currency` |
| `formatDate`         | `YYYY-MM-DD` or a `CalendarDate` record             | `DateFormatOptions`                              |
| `formatDateTime`     | Valid `Date` instant                                | `DateTimeFormatOptions` with required `timeZone` |
| `formatTime`         | `HH:MM`, `HH:MM:SS`, or a `ClockTime` record        | `TimeFormatOptions`                              |
| `formatWeekday`      | Integer from Monday `0` to Sunday `6`               | `WeekdayFormatOptions`                           |
| `formatRelativeTime` | Finite number plus an `Intl.RelativeTimeFormatUnit` | `RelativeTimeFormatOptions`                      |
| `selectPlural`       | Finite number                                       | `PluralSelectOptions`                            |

These are both root exports and methods on `Translator`. Standalone functions take a language
after the input(s) and before options; methods use the active language. In either form,
`options.language` overrides the locale. The catalog and its fallback chain play no part in
formatting. Pass ordinary options objects; valid options and output depend on the host's `Intl`.

```ts
import { formatCurrency } from "@unilarva/translator";

formatCurrency(12.5, "fi-FI", { currency: "EUR" });
translator.formatNumber(1234.5, { language: "en-US" });
translator.formatDate("2026-09-30", { dateStyle: "long" });
translator.formatTime({ hour: 9, minute: 30 });
```

Numeric inputs are not coerced: strings, boxed numbers, `NaN`, and infinities are invalid. Currency
codes must be three ASCII letters, normalized to uppercase. This is a syntax check, not a check
against a maintained currency list. Invalid recognized options can throw native errors. Methods log
the original error when configured and rethrow it; standalone calls do not log. Formatting never
changes translator state or sends change events.

### Structured Formatting Parts

All `format*` families above support a `ToParts` suffix. All except relative time also support
`Range` and `RangeToParts`. These variants take the same family options; ranges take two endpoints.
There is no plural-range API.

```ts
const price = translator.formatCurrencyToParts(12.5, { currency: "EUR" });
const priceRange = translator.formatCurrencyRangeToParts(8, 12, { currency: "EUR" });
```

Parts are new, mutable native arrays and records. They preserve native order and literals;
range parts include `source` (`startRange`, `endRange`, or `shared`). Relative-time literals may
not have a `unit`. Don't assume joined parts match the string result exactly, especially for date
and time whitespace. Parts are structured text, not HTML. Render and escape them in your app.

Each call requires only its own native method (`formatToParts`, `formatRange`, or
`formatRangeToParts`). Number and currency use `Intl.NumberFormat`; calendar, clock, weekday, and
datetime use `Intl.DateTimeFormat`; relative-time parts use `Intl.RelativeTimeFormat`. A missing
method throws a `TypeError` that names it without breaking imports or unrelated operations. Use a
supporting runtime or provide a polyfill; the package does not simulate missing methods.

### Number and Currency Ranges

```ts
translator.formatNumberRange(10, 20, { maximumFractionDigits: 0 });
translator.formatCurrencyRange(8, 12, { currency: "EUR" });
```

Both endpoints must be finite numbers. The package does not sort them or reject descending pairs.
The host decides rounding, approximation for equal or rounded-equal values, and shared affixes.
It also supplies the range punctuation; the package does not join two formatted strings.

### Calendar Dates and Clock Times

These families preserve supplied fields rather than converting time zones:

- **Calendar dates** accept strict Gregorian `YYYY-MM-DD` strings or integer `{ year, month, day }`
  records. Without `dateStyle`, the defaults are numeric year, month, and day. An explicit calendar
  component overrides its default, even if set to `undefined`. Do not pass `timeStyle`, `hour`,
  `minute`, `second`, `fractionalSecondDigits`, `dayPeriod`, `hour12`, `hourCycle`, `timeZone`, or
  `timeZoneName`.
- **Clock times** accept strict `HH:MM` / `HH:MM:SS` strings or integer `{ hour, minute, second? }`
  records. Defaults show hour and minute, plus seconds if provided, including `:00`. Defined
  component options can override defaults; `timeStyle` can be `short` or `medium` instead. Do not
  pass `dateStyle`, `era`, `year`, `month`, `day`, `weekday`, `timeZone`, or `timeZoneName`. Long
  and full clock styles are rejected because they can include zone labels.

Omit forbidden properties entirely; supplying one as `undefined` still fails. Native rules for
combining style and component options apply.

### Date and Clock Ranges

```ts
translator.formatDateRange("2026-09-30", { year: 2026, month: 10, day: 2 });
translator.formatTimeRange("09:30", "10:45:00"); // Default output includes seconds.
```

Date ranges can mix strings and calendar records. Clock ranges are within the same day and show
seconds by default if either endpoint supplies them. Both families reject reversed endpoints with
`RangeError` and leave equal endpoints to native range formatting. Use actual instants and
`formatDateTimeRange()` for dated intervals across midnight; recurring overnight schedules need
application-owned presentation.

### Datetime Instants

Use the four `formatDateTime*` operations for real instants. They accept valid `Date` objects, not
timestamps, numbers, or calendar fields. Ranges reject a start after the end.

```ts
const start = new Date("2026-09-30T23:30:00Z");
const end = new Date("2026-10-01T01:00:00Z");

translator.formatDateTimeRange(start, end, { timeZone: "Europe/Helsinki" });
translator.formatDateTime(start, { timeZone: "UTC", dateStyle: "long" }); // Date only.
```

Each call requires a nonblank string `timeZone` supported by the host. A timestamp's offset
identifies an instant, not an output zone, and choosing a language does not choose a zone. Prefer
a named IANA zone for locations with seasonal offsets. There is no implicit default zone.

With no display options the defaults are medium date and short time. Setting either style or a
display component (such as `year` or `hour`) drops both defaults. Set both styles to keep both.
Modifiers such as `calendar` or `hourCycle` alone do not drop the defaults; neither do display
options set to `undefined`. The [DOM datetime range](#datetime-dom-ranges) has different style
defaults when you specify just one style.

### Temporal API Migration

Since 0.5.0, `formatDate`, `formatDateToParts`, `formatDateRange`, and `formatDateRangeToParts`
are calendar-only. For actual `Date` instants, use the corresponding `formatDateTime*` operation
with an explicit `timeZone`. If you used a `Date` to store only calendar fields, recover those
fields according to your storage convention; neither local getters nor slicing an ISO string
is universally correct. Remove clock/zone options from calendar calls and zone options from weekday
calls. See [TypeScript setup](#setup-and-entry-points) for the updated `Intl` libraries.

### Weekday Ranges

`formatWeekday()` accepts Monday `0` through Sunday `6`. For singles and ranges, `width` defaults
to `long` and can be `short` or `narrow`. Neither `timeZone` nor `timeZoneName` is accepted, even
if set to `undefined`.

```ts
translator.formatWeekdayRange(0, 4); // Monday through Friday.
translator.formatWeekdayRange(4, 0, { width: "short" }); // Friday through Monday.
```

A range is a contiguous, inclusive, recurring weekly span. A descending pair wraps through Sunday;
equal endpoints mean one day, not a week. This is not a date range, a duration, or a way to list
nonconsecutive days. The host chooses how to format the span; narrow names can be ambiguous.

### Relative Time and Plural Selection

```ts
import { formatRelativeTime, selectPlural } from "@unilarva/translator";

formatRelativeTime(-1, "day", "en", { numeric: "auto" }); // "yesterday"
selectPlural(2, "en", { type: "ordinal" }); // "two"
```

Relative time uses a signed number (negative for the past) and a native unit, singular or plural,
from years down to seconds. Defaults are `style: "long"` and `numeric: "always"`. Your app
calculates the difference, chooses the unit, and decides when to update the display.

`selectPlural()` defaults to cardinal rules and returns an `Intl.LDMLPluralRule` category, such as
`one`, `few`, or `other`. Rounding options can affect the category. It neither chooses a key nor
translates a phrase. When selecting a key by category, use the rules for the language the message
will actually be rendered in. A lookup language override is not enough on its own, because
missing translations can still fall back to another language.

## DOM Binding

Use [`bindTranslator()` from the README](./README.md#browser-binding) to render a document or
subtree. Rendering runs once at setup and again when the active language or catalog changes.

| When you want to...                                                                          | Do this                                                                                                                                       |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Refresh after inserting nodes, editing markers, or changing fallback or missing-value policy | Call `binding.update()`, or pass a specific root with `binding.update(root)`. There is no mutation observer.                                  |
| Refresh just one element                                                                     | Call `binding.updateElement(element)`.                                                                                                        |
| Batch catalog imports without rendering between them                                         | Bind with `updateOnCatalogChange: false`, then call `update()` after the imports. Language changes are still automatic.                       |
| Supply values for one element                                                                | Call `binding.setValues(element, { count: 5 })`; call it again when the data changes, or use `clearValues(element)`. Both render immediately. |
| Stop automatic updates                                                                       | Call `binding.dispose()`. It leaves the rendered DOM in place.                                                                                |

Values are kept separately for each element and reused on later refreshes. They apply to ordinary
content and attributes, and are available to extensions. Editing the supplied values object does
not change the binding's snapshot.

Both document metadata options are off by default. `updateDocumentLanguage` sets `<html lang>`
to the active tag. `updateDocumentDirection` sets `<html dir>` from the registry metadata for the
**exact** active tag, or `ltr` when no direction is registered. For example, `ar-EG` does not use
`ar` metadata by fallback. Direction also reacts to registry updates. Both options act on the
document of the original binding root, even for a targeted `update(otherRoot)`.

An ordinary lookup under the missing policy `throw` stops the current scan; earlier targets may
already have updated. Use a nonthrowing policy when you need the rest of the page to render.
Unchanged text and document metadata may not produce mutation records; use translator
[subscriptions](#subscriptions) to observe changes.

### Markers

```html
<span data-i18n="greeting"></span>
<button data-i18n="save" data-i18n-attrs="title,aria-label"></button>
<button data-i18n-title="save" data-i18n-aria-label="save">
  <svg><!-- Application-owned icon. --></svg>
</button>
<img src="/images/cover.jpg" data-i18n-alt="cover.alt" alt="" />
```

| Marker                                                                              | Effect                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-i18n`                                                                         | Renders plain text; replaces child markup even if the visible text matches.                                                                                                                                 |
| `data-i18n-attrs`                                                                   | Uses the same key as `data-i18n` for a comma- or whitespace-separated list of allowed attributes. Without a nonblank key, the list is ignored and the optional logger gets an `invalid-dom-marker` warning. |
| `data-i18n-title`, `data-i18n-aria-label`, `data-i18n-placeholder`, `data-i18n-alt` | Translate attributes without replacing children. A nonblank explicit key overrides the shared key for that attribute.                                                                                       |

The shared list accepts `title`, `aria-label`, `placeholder`, and `alt` by default. The option
`additionalTranslatedAttributes` can enable `aria-description`, `aria-placeholder`,
`aria-roledescription`, and `aria-valuetext` in the shared list only; it does not add explicit
markers. For URLs or other behavior, use your own integration, such as the
[localized resources example](#localized-resources).

### Scoped and Nested Bindings

Automatic updates stay within the bound root. You can manually scan another root with
`update(root)` or update any one element with `updateElement(element)`. A root element is included
in its scan. Scans do not cross into shadow roots or `<template>` contents; bind a shadow root
directly or pass `template.content` or a cloned fragment to `update()`. Bind to a persistent
container for updates after fragment insertion: appending a fragment moves its children and
leaves the fragment empty.

For example, render a cloned card before inserting it beneath the body binding:

```ts
const binding = bindTranslator(translator, document.body);
const template = document.querySelector<HTMLTemplateElement>("#translated-card")!;
const fragment = template.content.cloneNode(true) as DocumentFragment;
binding.update(fragment);
document.querySelector("#cards")!.append(fragment);
```

If roots overlap, use different `attributePrefix` values so each binding has its own markers.
For example, `preview` changes `data-i18n` to `data-preview` and `data-i18n-title` to
`data-preview-title`. A prefix must start with an ASCII letter; the rest can be ASCII letters,
digits, or hyphens. Built-in extensions and the details control have their own prefix options; set
those too if they should use the same markers.

```html
<h1 data-i18n="title"></h1>
<section id="preview"><h1 data-preview="title"></h1></section>
```

```ts
const preview = new Translator({ language: "fi" });
preview.copyFrom(translator);

const pageBinding = bindTranslator(translator, document.documentElement, {
  updateDocumentLanguage: true,
});
const previewRoot = document.querySelector<HTMLElement>("#preview")!;
previewRoot.lang = preview.getLanguage();
const unsubscribe = preview.subscribe(({ language }) => {
  previewRoot.lang = language;
});
const previewBinding = bindTranslator(preview, previewRoot, { attributePrefix: "preview" });

// When tearing down this UI:
unsubscribe();
previewBinding.dispose();
pageBinding.dispose();
```

The preview owns its section's language and direction. Enable document metadata options only on
the binding responsible for the whole page. See [copy options](#copying-between-translators) for
syncing catalogs without changing the preview language.

## Language Controls

Bind a native select or details dropdown to the active language and registered choices. Multiple
controls can [share a translator](#multiple-language-controls). Both provide `update()` for manual
synchronization, `dispose()` for cleanup, and an optional `logger`.
Disposal does not restore old DOM. Translation fallback does not affect these controls.

### Native Language Select

Use `bindLanguageSelect(translator, select, options?)` with a single-value native `<select>`, as in
the [README](./README.md#browser-binding). By default it owns the options and uses the registry to
populate them. If the active language is not registered, it shows a temporary selected option
without adding it to the registry. Customize generated labels with `label`, not by editing their
text or native `label` attribute.

With `{ populate: false }`, provide your own options with valid language tags as values. Matching
uses canonical tags without rewriting values. The first equivalent option wins; no match clears
selection. Changing the select value in code does not change the translator until the select
emits a `change` event. Use `translator.setLanguage()` for programmatic switches.

### Details Language Dropdown

Use `bindLanguageDetails()` for a native disclosure. Provide exactly one direct `<summary>` with
one owned HTML current-label marker inside it, plus one separate owned HTML options container
outside it. Neither marker may be on `script` or `style`, or belong to a nested details control.

```html
<details id="language-details">
  <summary>Language: <span data-i18n-language-current></span></summary>
  <div data-i18n-language-options></div>
</details>
```

```ts
import { bindLanguageDetails } from "@unilarva/translator/dom";

const details = document.querySelector<HTMLDetailsElement>("#language-details")!;
const control = bindLanguageDetails(translator, details, { choiceClass: "language-option" });
// On teardown: control.dispose();
```

By default the binding owns the choice container and generates buttons. With `populate: false`,
provide your own native buttons with valid `data-i18n-language` tags. Declare `type="button"` so
they cannot submit a form before binding or after disposal. The binding does not rewrite their
types or labels. A custom `attributePrefix` applies to all three marker names.

The current choice gets `aria-current="true"`; `hideCurrent: true` also hides it. Activating an
accepted choice prevents its default action, switches language, closes the disclosure, and focuses
the summary. Disabled, invalid, unrelated, and nested controls' choices are not activated. Label
updates preserve focus. If a rebuilt list no longer offers the focused choice, focus goes to the
summary, including inside shadow roots. This is native disclosure and button behavior, not an ARIA
menu.

### Language Labels

Generated labels use the native name when present, or the canonical code. Keeping names such as
`Suomi` helps people find their language even when the page is unfamiliar. Your app supplies the
surrounding heading or label.

The select's `label` and the details control's `choiceLabel` and `currentLabel` accept `"code"`
or a formatter. A string changes only the displayed text, not the selected tag. A formatter
also runs for an unregistered active language using `{ code }` metadata. For translated labels,
return `{ text, lang, dir }` to describe the label itself:

```ts
const control = bindLanguageSelect(translator, select, {
  label: language => ({ text: language.englishName || language.code, lang: "en", dir: "ltr" }),
});
```

Here an English label can still select `fi`. `lang` defaults to the choice tag, and `dir` can be
`ltr`, `rtl`, or `auto`. Built-in native names use registry direction or `auto`; code labels and
plain string formatters do not set a direction. The details current marker keeps an authored
`dir` unless a formatter explicitly overrides it. For generated labels that depend on other app
state, call `update()` when that state changes.

### Multiple Language Controls

Bind each select or disclosure to the same translator to keep all of them synchronized. Disposing
one does not affect the others. Use separate translators for independently selected languages,
such as a page and a preview.

## Formatting Extension

Use `intlDomExtension()` when you want the binding to format values written in markup:

```ts
import { bindTranslator, intlDomExtension } from "@unilarva/translator/dom";

const binding = bindTranslator(translator, document.documentElement, {
  extensions: [intlDomExtension()],
});
```

```html
<span data-i18n-currency="12" data-i18n-currency-code="EUR"></span>
<span
  data-i18n-date-range-start="2026-09-30"
  data-i18n-date-range-end="2026-10-02"
  data-i18n-date-style="long"
></span>
```

| Kind             | Single value         | Range start                      | Range end                      |
| ---------------- | -------------------- | -------------------------------- | ------------------------------ |
| Number           | `data-i18n-number`   | `data-i18n-number-range-start`   | `data-i18n-number-range-end`   |
| Currency         | `data-i18n-currency` | `data-i18n-currency-range-start` | `data-i18n-currency-range-end` |
| Calendar date    | `data-i18n-date`     | `data-i18n-date-range-start`     | `data-i18n-date-range-end`     |
| Clock time       | `data-i18n-time`     | `data-i18n-time-range-start`     | `data-i18n-time-range-end`     |
| Weekday          | `data-i18n-weekday`  | `data-i18n-weekday-range-start`  | `data-i18n-weekday-range-end`  |
| Datetime instant | Not supported        | `data-i18n-datetime-range-start` | `data-i18n-datetime-range-end` |

Use exactly one single marker or one complete nonempty range pair per element. Options alone
do not make a target. Values are literal attribute text, not translation keys or interpolation
values. Number, currency, and weekday markers accept nonblank finite `Number()` strings; weekdays
must also be integers from `0` to `6`. Calendar and clock markers use the strict string formats and
ordering rules from [locale formatting](#locale-formatting).

| Option marker                                                            | Use                                                                                                                              |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `data-i18n-format-language`                                              | Override the active locale for any kind.                                                                                         |
| `data-i18n-currency-code`                                                | Required for currency.                                                                                                           |
| `data-i18n-minimum-fraction-digits`, `data-i18n-maximum-fraction-digits` | Unsigned decimal integers `0` to `20`, without spaces or signs. Validated for all kinds but applied only to number and currency. |
| `data-i18n-year`                                                         | Calendar: `numeric` or `2-digit`. Cannot be combined with `date-style`. Forbidden on datetime.                                   |
| `data-i18n-weekday-width`                                                | Weekday: `long` (default), `short`, or `narrow`.                                                                                 |
| `data-i18n-date-style`                                                   | Calendar or datetime: `full`, `long`, `medium`, or `short`.                                                                      |
| `data-i18n-time-style`                                                   | Clock: `short` or `medium`. Datetime: `full`, `long`, `medium`, or `short`.                                                      |
| `data-i18n-time-zone`                                                    | Required output zone for datetime.                                                                                               |

Styles are exact, case-sensitive tokens without surrounding spaces. A clock style replaces the
usual clock defaults, including the default based on whether seconds were supplied. Calendar
forbids time style and zone; clock forbids date style and zone; weekday forbids both styles and
zone. These rules and `year` conflicts apply by attribute presence, even for empty attributes.
Number and currency ignore the temporal styles and zone.

The extension writes one native formatted string as plain text, replacing child markup. It has no
custom separator, parts rendering, relative-time marker, or plural-selection marker. Invalid input
is logged through the binding and the formatter leaves the target unchanged; other renderers on
the same element may still write. Give each element one content renderer. Refreshes, scope and
disposal follow the [binding lifecycle](#dom-binding); configure the extension's prefix separately
if using [custom prefixes](#scoped-and-nested-bindings).

### Datetime DOM Ranges

```html
<span
  data-i18n-datetime-range-start="2026-09-30T23:30Z"
  data-i18n-datetime-range-end="2026-10-01T04:00:00+03:00"
  data-i18n-time-zone="Europe/Helsinki"
></span>
```

Endpoints must use this grammar, where brackets denote optional fields:

```text
YYYY-MM-DDTHH:MM[:SS[.f{1,3}]](Z|+HH:MM|-HH:MM)
```

Use ASCII digits, uppercase `T` and `Z`, and no whitespace. The wall date must be valid Gregorian
in years `0001` through `9999`; hours are `00` through `23`, and minutes and seconds are `00`
through `59`. Seconds default to zero. A fraction requires seconds and one to three digits
(`.1` means 100 ms). Offsets may be up to `23:59` in either direction; `+00:00` and `-00:00` both
mean UTC. Ranges compare instants, not written times, so endpoints can use different offsets.

Provide a nonblank `data-i18n-time-zone` supported by the host. It is not inferred from endpoint
offsets. Unlike core datetime formatting, this extension defaults **each** style independently:
date to `medium` and time to `short`. Supplying only `date-style="long"` still displays short time.
The core [datetime methods](#datetime-instants) accept `Date` objects, not these markup strings.

## Semantic Rich Translations

Use named tokens when translators need to position emphasis or a link within a sentence, but your
app should still decide what elements and URLs to use. For example, give `museum.more-info` the
value `Read more on the <website>museum website</website>.` and bind it to a renderer:

```html
<p data-i18n-rich="museum.more-info"></p>
```

```ts
import { bindTranslator, richTextDomExtension } from "@unilarva/translator/dom";

const binding = bindTranslator(translator, document.documentElement, {
  extensions: [
    richTextDomExtension({
      renderers: {
        website(children, { document }) {
          const link = document.createElement("a");
          link.href = "/museum"; // The app chooses the URL, not the translation.
          link.appendChild(children);
          return link;
        },
      },
    }),
  ],
});
```

Names are case-sensitive and match an ASCII letter followed by letters, digits, or hyphens.
Only exact `<name>` and `</name>` spellings are recognized, and they must be approved and balanced.
Nesting is limited to 256 tags. This is not HTML: `<website href="...">` is literal text, and a
following exact `</website>` is still an unmatched closing token. Inserted interpolation values
always stay text, even when they look like approved tokens. Use `binding.setValues()` to supply
them on an element.

Renderers must return DOM nodes synchronously. When parsing or rendering fails, the extension logs
the failure and falls back to ordinary text if lookup succeeds. If the ordinary lookup throws, the
binding reports an extension failure instead. A blank rich marker is ignored and can be logged.

Without a DOM, use `parseRichText()` on a string or `translateRichText()` for lookup and parsing:

```ts
import { parseRichText, translateRichText } from "@unilarva/translator";

const nodes = translateRichText(translator, "museum.more-info", { allowedTags: ["website"] });
const example = parseRichText("Hello <strong>{name}</strong>", ["strong"], { name: "Ada" });
```

The core helpers return text nodes (`type: "text"`, `value`) and tag nodes (`type: "tag"`, `name`,
`children`); invalid exact token structure throws. The helpers do not serialize HTML. Use your own
renderer with the same token policy in the browser and on the server.

## Custom DOM Extensions

A `TranslatorDomExtension` supplies an element-local CSS `selector` and a synchronous `update()`
callback. It runs on matching elements during normal and targeted refreshes. The binding applies
ordinary markers first, then matching extensions in configuration order. One extension failure is
logged and does not stop other extensions or elements. Selectors using `:scope` are not supported.
Async callbacks are not awaited or canceled on disposal; handle async work in your app instead.

```ts
import type { TranslatorDomExtension } from "@unilarva/translator/dom";

const statusExtension: TranslatorDomExtension = {
  selector: "[data-status-label]",
  update(element, { translator, values }) {
    const key = element.getAttribute("data-status-label");
    if (key) element.textContent = translator.translateKey(key, { values });
  },
};
```

Pass the extension in the binding's `extensions` array. The context also exposes a `log` function.
Custom callbacks have the same privileges as other application code, not the limits of the
built-in markers. See the [security model](#security-model).

## Localized Resources

To switch an image by language, store a resource ID in `hero.image` (for example, `hero-en` or
`hero-fi`) and ordinary text in `hero.alt`. Translate the alt text with a marker; let app code map
the resource ID to an approved URL. Unknown IDs leave the image unchanged.

```html
<img id="hero" src="/images/hero-en.webp" data-i18n-alt="hero.alt" alt="" />
```

```ts
const heroImages: ReadonlyMap<string, string> = new Map([
  ["hero-en", "/images/hero-en.webp"],
  ["hero-fi", "/images/hero-fi.webp"],
]);

function updateHeroImage(): void {
  const resourceId = translator.translateKey("hero.image");
  const source = heroImages.get(resourceId);
  if (source) document.querySelector<HTMLImageElement>("#hero")!.src = source;
}

updateHeroImage();
const unsubscribeImage = translator.subscribe(updateHeroImage);
const unsubscribeImageCatalog = translator.subscribeCatalog(updateHeroImage);
```

Call `unsubscribeImage()` and `unsubscribeImageCatalog()` when the UI is destroyed.

## Logging

Pass `logger` to the translator (or use `setLogger()` later) for catalog, lookup, and formatting
diagnostics. Pass it separately to `bindTranslator()` or a language control for its diagnostics.
Nothing is logged by default.

```ts
import { Translator, type TranslatorLogger } from "@unilarva/translator";

const logger: TranslatorLogger = ({ level, component, event, message, details, error }) => {
  console.log(level, component, event, message, details, error);
};
const translator = new Translator({ logger });
```

Entries include a stable event identifier, message, severity, and component, with optional details
and original error. Plain detail records and arrays are detached and immutable; opaque objects
and errors are not copied or frozen. Treat keys, paths, URLs, and errors like other application
diagnostics. Logger failures do not change translator behavior; callbacks are not awaited.

## Security Model

- **Treat translations as text.** The built-in binding writes text and allowlisted textual
  attributes, not HTML, URLs, styles, handlers, or navigation behavior. It skips content and
  extensions on `script` and `style` elements, including SVG versions of those elements.
- **Keep resource choice and rich markup in the app.** Tokens do not carry attributes. Renderers
  and custom extensions are trusted application code and own validation of their nodes, attributes,
  and URLs. For translated resource IDs, map to approved URLs as shown above.
- **Escape where you render.** For SSR, use a framework's text escaping or escape for the final
  HTML context yourself, including rich-text text nodes. Do not pre-escape the catalog.
- **Limit remote inputs.** Choose approved sources and set request, origin, and size policies in
  your app. Bundle validation is not a resource-limit or network security policy.

## Public API Index

| Where    | APIs                                                                                                                                                                          |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Root     | `Translator`, `normalizeLanguageTag()`, [typed keys](#typed-keys), [standalone formatting and plural selection](#locale-formatting), `parseRichText()`, `translateRichText()` |
| `/dom`   | `bindTranslator()`, `bindLanguageSelect()`, `bindLanguageDetails()`, `intlDomExtension()`, `richTextDomExtension()`                                                           |
| Node CLI | [`unilarva-translator-catalog`](#catalog-cli)                                                                                                                                 |

The package's TypeScript declarations list exact signatures and exported types. See
[Architecture](./ARCHITECTURE.md) for source organization and maintainer tasks.
