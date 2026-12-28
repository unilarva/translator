# Changelog

## Unreleased

## 0.6.0 - 2026-12-28

- DOM bindings now warn via the optional logger when `data-i18n-attrs` (or its custom-prefix
  equivalent) has no non-empty translation key, even if it is the only marker on the element.
  The shared attribute list is still ignored.
- If a getter throws while `importTranslations()` reads an in-memory bundle, the method now returns
  a validation issue with zero imported counts instead of throwing. It leaves the catalog and
  language registry unchanged in every mode. When the usual replacement guards apply, it appends
  `destructive-import-aborted` after the underlying issue. Callers that caught these exceptions
  should check `report.issues` instead. Parsed JSON and getters that return valid data still work.
  A throwing getter in a custom file loader response still rejects the batch with the original error.
- **Programmatic bundle change:** A bundle whose only catalog is non-enumerable now reports
  `invalid-root` without changing the catalog or language registry, instead of silently clearing
  translations in `replace-all` mode. Make the catalog property enumerable to import it, or use an
  explicit empty catalog to clear translations. A catalog deleted or hidden by an earlier getter
  is skipped; if no catalog is read, the import is rejected. Parsed JSON is unaffected.
- **Programmatic bundle change:** String-array translations now use the length and fragment values
  read on the first pass, without calling a custom `join()`. Array proxies reporting invalid lengths
  are rejected. If you relied on custom concatenation, pass the resulting string instead. Parsed JSON
  is unaffected.
- Cleanup functions from `subscribe()`, `subscribeLanguages()`, and `subscribeCatalog()` no longer
  remove a newer registration of the same callback. To remove the new registration, use the
  cleanup function returned when you re-subscribed. Duplicate subscriptions while a callback is
  active still share one registration.
- **DOM observer behavior:** Refreshes no longer replace already-matching plain text from
  `intlDomExtension()` or rewrite unchanged opt-in `<html lang>` and `<html dir>` attributes.
  Same-looking child markup is still replaced with text, and in-scope custom extensions still run.
  If you used mutation records as refresh notifications, use translator subscriptions for language
  or catalog changes instead.
- **DOM scan behavior:** Matched descendants outside the scan root when their turn comes no
  longer trigger translation lookups or extension callbacks. Missing keys on those nodes no
  longer block later siblings under the `throw` policy; missing keys still in scope remain
  fail-fast. To render a node outside the scan root intentionally, call `binding.updateElement()`.
- Language controls update labels in place when the ordered choices are unchanged, so relabeling
  no longer blurs and refocuses a choice. Native-name labels use registered direction or `dir="auto"`
  without changing which language the choice selects. Formatters can return `{ text, lang, dir }`
  to describe localized labels. Existing string formatters still work unchanged. TypeScript code
  that calls a formatter read from a control's options must now handle both return forms. Rebinding
  a details control preserves its authored summary direction without locking the label to the
  previous language's rendered direction. Refreshed generated select options still discard direct
  edits to the native `label` attribute. Use the binding's `label` formatter or `populate: false`
  for custom labels.
- Add the optional Node command `unilarva-translator-catalog` to generate a deterministic
  `TranslationKey` declaration and report missing or extra locale keys across local JSON bundles.
  Both commands require UTF-8, accept a leading BOM, and reject malformed bytes without emitting an
  artifact. Coverage gaps are informational; existing imports and runtime behavior are unchanged.

## 0.5.0 - 2026-10-27

- **Breaking:** Make all four `formatDate*` APIs calendar-only, rejecting Date instants and clock/zone
  options. Move instants to `formatDateTime*` with a required explicit `timeZone` and medium-date/
  short-time defaults unless styles or display components are defined. Weekdays also reject zone
  options. TypeScript now requires `ES2023` libraries or `ES2022` plus `ES2023.Intl`; the DOM-free root,
  ES2022 JavaScript target and Node `22.13.0` minimum are unchanged. See the usage guide's temporal migration.
- Add native structured parts for every formatting family and string/parts ranges for numbers,
  currencies, calendars, datetimes, clocks and weekdays, through helpers and Translator methods.
  Preserve caller-owned parts, native source metadata and operation-specific capability errors.
  Clock ranges use same-day ordering and pair-aware seconds; weekday spans wrap forward through
  Sunday, with equality meaning one weekday. Harden calendar/clock getter and style validation,
  using single-read clock fields without exposing synthetic dates/zones.
- Extend opt-in `intlDomExtension()` with text-only ranges and temporal styles, including custom
  prefixes. Datetime pairs privately parse strict offset-bearing timestamps, require an explicit
  output zone and independently default to medium date plus short time. Preserve native strings,
  binding refreshes, old content on invalid input and valid siblings. No public parser, single-datetime
  marker or parts/HTML rendering is added.
- Fix Proxy-backed relative-time/plural options hiding native reads or errors: only package-owned
  defaults are cached; supplied options retain native getter/coercion behavior.

## 0.4.0 - 2026-10-05

- Add ordered multiple fallback languages through `TranslatorOptions.additionalFallbackLanguages`
  (default `[]`), `setAdditionalFallbackLanguages()`, `getAdditionalFallbackLanguages()`, and
  `getFallbackLanguages()`. Lookup expands requested, active, primary, and each additional tag to
  parents in order with stable candidate deduplication, before optional first-stored arbitrary
  fallback and missing policy. Frozen canonical snapshots retain primary matches within extras;
  the combined getter uniquely lists primary then extras without parent expansion or active/requested
  candidates. Dense string arrays are fully validated and snapshotted before assignment, with
  `TypeError` for invalid array shapes/types and `RangeError` for invalid tags. Existing singular
  fallback APIs remain primary-only; changing primary retains extras, and `[]` resets only extras.
- Add independent `copyFrom()` option `additionalFallbackLanguages` (default `false`); the existing
  `fallbackLanguage` flag copies only primary. Selected lists copy exactly regardless of catalog/registry
  merge or replace mode and commit before active-language events. Display-name lookup uses additional
  fallback parent chains without separately inserting active language for explicit requests. Fallback
  changes emit no existing events and require `binding.update()` even with catalog autorefresh enabled.
  Formatting locale, exact-active registry direction, and language controls remain independent of
  translation fallback. Missing-log details add `additionalFallbackLanguages` only for nonempty extras,
  preserving the old details shape otherwise.
- Add root-exported `createTypedTranslate()` for opt-in compile-time key checking from an explicit
  string union or key-first catalog type witness. The witness is not read, validated, imported, or
  retained; envelope imports keep full runtime validation. Calls delegate with unmodified options
  to the live translator, preserving lookup behavior and exact errors. Existing string-key APIs
  remain unchanged; no generated tooling, runtime dependency, module, or subpath is added.
- Add DOM-free `formatRelativeTime()` and `selectPlural()` helpers and matching Translator methods,
  with root-exported `RelativeTimeFormatOptions` and `PluralSelectOptions` types. Methods use the
  active language or a per-call override and log original failures as `relative-time-format-failed`
  and `plural-select-failed` before rethrowing. Finite number inputs are required without coercion;
  native Intl defaults, unit/option validation, locale support, and rounding behavior are preserved.
  Plural results are category labels, not compiled messages. Per-family caches remain bounded under
  the shared cache policy, with object coercions bypassing caching. No runtime dependencies or DOM
  markers are added, and existing lookup and formatting contracts remain unchanged.
- Apply `bindLanguageDetails`'s `currentLabel` formatter to unregistered active languages
  with `{ code }` metadata, rather than bypassing it and displaying the raw code.
- With population enabled, `bindLanguageSelect` now displays an unregistered active language
  using a temporary option and the configured `label` strategy with `{ code }` metadata,
  rather than clearing the selection. Consumer-owned options remain unchanged.

## 0.3.0 - 2026-10-04

- First public release.
