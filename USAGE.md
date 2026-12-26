# `@unilarva/translator` Usage Guide

This guide documents the public consumer contract. Start with the
[README quick start](./README.md#quick-start) if you only need basic translation lookup and DOM
updates. Package internals and contributor workflows are documented in
[ARCHITECTURE.md](./ARCHITECTURE.md).

## Contents

- [Setup And Entry Points](#setup-and-entry-points)
  - [Constructor Defaults](#constructor-defaults)
- [Server And Worker Integration](#server-and-worker-integration)
- [Translation Bundles And Imports](#translation-bundles-and-imports)
  - [Import Reports](#import-reports)
  - [Import Options](#import-options)
  - [Direct Updates And Snapshots](#direct-updates-and-snapshots)
  - [Copying Between Translators](#copying-between-translators)
- [Translation Lookup](#translation-lookup)
  - [Typed Keys](#typed-keys)
  - [Catalog CLI](#catalog-cli)
- [Languages](#languages)
  - [Browser Language Example](#browser-language-example)
- [Loading Files](#loading-files)
- [Locale Formatting](#locale-formatting)
  - [Temporal API Migration](#temporal-api-migration)
  - [Datetime Instants](#datetime-instants)
  - [Structured Formatting Parts](#structured-formatting-parts)
  - [Number And Currency Ranges](#number-and-currency-ranges)
  - [Date And Clock Ranges](#date-and-clock-ranges)
  - [Weekday Ranges](#weekday-ranges)
  - [Relative Time And Plural Selection](#relative-time-and-plural-selection)
- [Logging](#logging)
- [DOM Binding](#dom-binding)
  - [Native Language Select](#native-language-select)
  - [Details Language Dropdown](#details-language-dropdown)
  - [Language Labels](#language-labels)
  - [Multiple Language Controls](#multiple-language-controls)
  - [Scoped And Nested Bindings](#scoped-and-nested-bindings)
  - [Markers](#markers)
- [Formatting Extension](#formatting-extension)
  - [Datetime DOM Ranges](#datetime-dom-ranges)
- [Semantic Rich Translations](#semantic-rich-translations)
- [Custom DOM Extensions](#custom-dom-extensions)
- [Localized Resources](#localized-resources)
- [Security Model](#security-model)
- [Public API Index](#public-api-index)

## Setup And Entry Points

```sh
npm install @unilarva/translator
```

The package is ESM-only, targets ES2022, and has no runtime dependencies. Node.js consumers require
Node `22.13.0` or newer. Browser and worker support depends on the host's ES2022 and `Intl` support.

TypeScript consumers require `lib: ["ES2023"]` or `lib: ["ES2022", "ES2023.Intl"]` for the root
declarations, without DOM or Node ambient types. Add `DOM` only for browser integration. This
declaration-library requirement does not raise the emitted ES2022 target or the Node minimum.
Libraries supply types, not runtime polyfills; native Intl methods and options still require host
support.

The root entry is DOM-free:

```ts
import { Translator, formatDate, normalizeLanguageTag, parseRichText } from "@unilarva/translator";
```

Import browser integration separately:

```ts
import { bindTranslator, intlDomExtension, richTextDomExtension } from "@unilarva/translator/dom";
```

Only `@unilarva/translator`, `@unilarva/translator/dom`, and the metadata subpath
`@unilarva/translator/package.json` are public exports. Do not import implementation files from
`dist/`.

### Constructor Defaults

`new Translator()` starts with an empty translation catalog and the following configuration:

| Option                        | Default                   | Purpose                                                 |
| ----------------------------- | ------------------------- | ------------------------------------------------------- |
| `language`                    | `"en"`                    | Active lookup and formatting language.                  |
| `fallbackLanguage`            | `"en"`                    | Primary fallback lookup language.                       |
| `additionalFallbackLanguages` | `[]`                      | Ordered additional fallback lookup languages.           |
| `missingTranslationPolicy`    | `"empty"`                 | Result after all lookup candidates fail.                |
| `missingTranslationText`      | `"MISSING"`               | Text used only with the `"text"` missing policy.        |
| `fallbackToAnyLanguage`       | `true`                    | Use the key's first stored language as a last fallback. |
| `logger`                      | None                      | Optional structured diagnostic callback.                |
| `fetch`                       | Global fetch when loading | Optional default fetch-compatible implementation.       |

English display metadata is registered initially, even when another active language is configured.
Use `clearLanguages()` before adding your own choices if English should not appear in the registry.
No translations are supplied automatically. For visible missing keys during development, choose
`missingTranslationPolicy: "key"` or `"bracketed"`.

## Server And Worker Integration

Use per-call language overrides when sharing a catalog between requests; avoid changing a shared
translator's active language for each request:

```ts
import { Translator } from "@unilarva/translator";

const translator = new Translator({ fallbackLanguage: "en" });
translator.importTranslations({
  "translator-i18n": {
    "multilingual-data": {
      greeting: { en: "Hello {name}", fi: "Hei {name}" },
    },
  },
});

export function greetingFor(language: string, name: string): string {
  return translator.translateKey("greeting", { language, values: { name } });
}

greetingFor("fi", "Ada"); // "Hei Ada", without changing the active language.
```

This override still uses the ordinary requested, active, and fallback lookup chain. Validate or
negotiate request languages in the application. An invalid lookup override is skipped rather than
throwing; it is not a language-negotiation API. Use separate instances when requests need different
catalogs or policies. Escape returned strings at the final HTML output boundary, or let a framework
render them as text. Workers use the same DOM-free entry.

## Translation Bundles And Imports

Every input requires a `translator-i18n` root namespace with at least one recognized data bundle.
`multilingual-data` maps each key to its language values, which keeps translations for a manually
edited key adjacent:

```json
{
  "translator-i18n": {
    "multilingual-data": {
      "greeting": { "en": "Hello", "fi": "Hei" },
      "farewell": { "en": "Goodbye", "fi": "Näkemiin" }
    }
  }
}
```

`language-data` maps each language to its key/value record. It can contain one language for
on-demand loading or several language-oriented resources:

```json
{
  "translator-i18n": {
    "language-data": {
      "fi": {
        "greeting": "Hei",
        "long-message": ["Ensimmäinen osa. ", "Toinen osa."]
      },
      "sv": {
        "greeting": "Hej"
      }
    }
  }
}
```

Values are strings or dense arrays of strings. Arrays are concatenated during import, which lets JSON
authors split long source lines without introducing separators. Sparse arrays are rejected. For
in-memory arrays, the importer reads the length once and reads each fragment once. A custom `join()`
is ignored; pass a string if you need custom concatenation. Plain records from another JavaScript
realm are accepted; class instances are not plain bundle records.

Optional `languages` metadata registers selectable language names and direction independently of
translation values:

```json
{
  "translator-i18n": {
    "languages": {
      "en": { "nativeName": "English", "englishName": "English" },
      "fi": { "nativeName": "Suomi", "englishName": "Finnish" },
      "ar": { "englishName": "Arabic", "direction": "rtl" }
    },
    "multilingual-data": {
      "greeting": { "en": "Hello", "fi": "Hei" }
    }
  }
}
```

Language codes are map keys so imports can merge by canonical BCP 47 code. Registry metadata does
not create translations, and catalog languages do not automatically become selectable registry
entries.

Both bundle forms may occur in the same namespace. At least one catalog property must be own and
enumerable; a namespace with only hidden or inherited catalogs reports `invalid-root` and does not
change either store. Catalog properties are processed in their JavaScript object enumeration order,
which preserves JSON source order for `multilingual-data` and `language-data`. Later values for the
same key and canonical language overwrite earlier values under the default merge behavior:

```json
{
  "translator-i18n": {
    "multilingual-data": {
      "greeting": { "en": "Hello", "fi": "Hei" }
    },
    "language-data": {
      "fi": { "greeting": "Terve" }
    }
  }
}
```

Here the final Finnish `greeting` is `Terve`. Reversing the two properties reverses their
precedence. Standard parsed objects cannot represent duplicate properties, so split repeated data
across the two recognized forms or across separately loaded files instead of repeating a property
name.

### Import Reports

`importTranslations()` accepts parsed or otherwise untrusted input and returns a report with
imported key, value, and registry-language counts plus non-fatal validation issues:

```ts
const report = translator.importTranslations(bundle);

for (const issue of report.issues) {
  console.warn(issue.code, issue.path, issue.message);
}
```

Unwrapped translation objects, namespaces without recognized data, malformed bundle records,
language tags, and values are rejected or reported before they enter the store. The parser never
infers one schema from another. Use the report rather than assuming every entry from a partially
valid input was accepted. Translation keys must be nonempty strings; whitespace within a nonempty
key is significant.

For bundles built in code, prefer plain data properties. Getters on plain bundle records still
work if they return valid data. If a getter throws while the importer reads bundle data,
`importTranslations()` returns an issue at the affected property or enclosing record, with all
import counts set to zero. That call applies none of the bundle in any mode and emits no catalog
or registry change notifications. This is different from ordinary validation issues, which can
allow a partial merge. Check `report.issues` rather than catching a getter exception. If your
application needs to handle getter errors itself, evaluate the getters when building a plain data
bundle before calling `importTranslations()`.

If an earlier getter deletes or hides a catalog property before it is read, that property is
skipped. If no catalog is read after envelope validation, the bundle is rejected with
`invalid-data-bundle`; the replacement guards below still apply. Import does not undo getter side
effects or guarantee that it can inspect arbitrary proxies. Errors from invalid import options
still throw.

### Import Options

Use named options for update behavior and source substitutions:

```ts
translator.importTranslations(bundle, {
  mode: "merge",
  languageMode: "merge",
  replacements: { "%CURRENT_YEAR%": 2026 },
});
```

`replacements` performs literal source-token substitution across every value in that import before
the strings enter the translation store. Replacement values are stringified, nullish values become
empty strings, and longer source tokens are applied first. The stored strings then work with normal
lookup and automatic DOM language changes without passing replacement data again. To change an
import-time replacement, reimport the affected translations. Replacement text is literal: `$&`,
`$$`, and other JavaScript replacement-string sequences have no special meaning.

Import replacements are distinct from lookup-time interpolation: the replacement keys are arbitrary
literal strings such as `%CURRENT_YEAR%`, while lookup `values` fill named `{name}` placeholders
for one translation call.

Import modes are explicit:

- `merge` is the default. Imported languages overwrite matching values while other languages and
  keys remain.
- `replace-keys` replaces the complete language map of every valid key present in the bundle. Keys
  absent from the bundle remain.
- `replace-all` replaces all existing keys with the imported catalog. An explicit empty catalog
  (`"multilingual-data": {}` or `"language-data": {}`) clears the store; a missing or hidden catalog
  does not.

Once the bundle envelope passes validation, an issue-bearing `replace-keys` import is not applied.
An issue-bearing `replace-all` import is not applied when the translator already contains
translations; it may import its valid subset when the store was empty, because no existing data can
be lost. These guards and the registry replacement guard below add a `destructive-import-aborted`
issue after the underlying issues and report zero counts. The same rules apply to getters that throw
after envelope validation. An invalid or unreadable envelope reports only `invalid-root`.

For example, importing `multilingual-data` containing `{ greeting: { fi: "Terve" } }` over data
containing `{ greeting: { en: "Hello", fi: "Hei" } }` keeps English in `merge` mode and removes
English in `replace-keys` mode.

The independent `languageMode` applies only when the bundle contains `languages`:

- `merge` is the default. Supplied metadata is added or replaced by canonical code while other
  registry entries remain.
- `replace` replaces the complete registry with valid supplied metadata. An issue-bearing replace
  cannot erase an existing registry.
- `ignore` skips the `languages` property entirely, including validation. Use it for third-party
  bundles whose language choices must not affect the application UI.

If `languages` is absent, the registry remains unchanged in every mode. Translation modes never
clear registry entries, and language modes never change translation values. When loading several
files with `loadTranslationFiles()`, `replace` applies to the first file and later files merge, just
as `replace-all` applies only to the first translation file.

### Direct Updates And Snapshots

Use `setTranslation()` to replace the complete language map for one key and
`clearTranslations()` to empty the store. `getTranslationData()` returns a detached snapshot;
changing the returned maps does not mutate the translator. `setTranslation()` accepts a language
record or a `ReadonlyMap`, including maps created in another realm. An empty language map deliberately
removes that key; malformed input must not be used as a deletion mechanism.

Observe catalog changes independently of active-language and registry changes:

```ts
import type { TranslationCatalogChangeEvent } from "@unilarva/translator";

const unsubscribeCatalog = translator.subscribeCatalog((event: TranslationCatalogChangeEvent) => {
  console.log("Catalog revision", event.revision);
  renderTranslations(translator.getTranslationData());
});

translator.setTranslation("greeting", { en: "Welcome" });
translator.setTranslation("obsolete-key", {});
unsubscribeCatalog();
```

The immutable event has a readonly, monotonically increasing `revision` per translator instance,
not per subscriber. Subscribing does not emit an initial event. Notifications run synchronously,
once per effective catalog change from import, copy, set, or clear. Identical updates, absent-key removal
through an empty language map, empty-store clearing, and rejected updates are silent. A successful
multi-file load emits at most one catalog event after the complete transaction commits. Reentrant
catalog mutations coalesce and finish with the current revision, potentially skipping intermediate
revision notifications; callback failures are isolated.
Catalog events do not emit active-language or registry events.
Per-key language ordering is part of effective content because first-available fallback uses that
order; changing only top-level key ordering is not a catalog change.

DOM bindings subscribe to catalog changes by default. To manually batch synchronous imports without
intermediate DOM refreshes, opt out when creating the binding:

```ts
const binding = bindTranslator(translator, document.documentElement, {
  updateOnCatalogChange: false,
});
translator.importTranslations(commonBundle);
translator.importTranslations(pageBundle);
binding.update();
```

The option affects only this binding's catalog subscription; language changes still update it,
enabled document-direction synchronization still reacts to registry changes, and
other catalog subscribers still receive events. `setFallbackLanguage()`, `setAdditionalFallbackLanguages()`,
`setMissingTranslationPolicy()`, and `setMissingTranslationText()` emit neither catalog nor
active-language or registry events. Call `binding.update()` after changing those lookup policies,
even when automatic catalog refresh is enabled. Newly inserted
markup likewise needs an explicit update; the package does not install a mutation observer. Use
`setLanguage(translator.getLanguage(), { force: true })` only when all language subscribers also need
to refresh.

### Copying Between Translators

Use `copyFrom(source, options?)` to reuse an existing translator's data without linking the two
instances. By default it merges translation values and registered language metadata, preserving the
receiving translator's active language, primary fallback, and additional fallback list:

```ts
const previewTranslator = new Translator({ language: "pt" });
previewTranslator.copyFrom(appTranslator);
```

The exported `TranslatorCopyOptions` type describes the independent selections:

| Option                        | Default   | Meaning                                                          |
| ----------------------------- | --------- | ---------------------------------------------------------------- |
| `translations`                | `true`    | Copy all stored translation keys and language values.            |
| `languageMetadata`            | `true`    | Copy the registered language codes and display metadata.         |
| `activeLanguage`              | `false`   | Copy the source's current active language.                       |
| `fallbackLanguage`            | `false`   | Copy only the source's primary fallback language.                |
| `additionalFallbackLanguages` | `false`   | Copy the source's additional fallback list exactly.              |
| `mode`                        | `"merge"` | Merge or replace each selected translation catalog and registry. |

In `merge` mode, source values overwrite matching key/language pairs while other target keys and
values remain. Source metadata replaces the complete metadata entry for a matching language code;
other target registry entries remain. Existing language order is preserved, and new entries append
in source order. In `replace` mode, each selected catalog or registry becomes an exact snapshot of
the source, including its ordering; an empty source clears that selected target store. Unselected
categories remain unchanged in either mode.

The `fallbackLanguage` and `additionalFallbackLanguages` flags are independent: copying the primary
does not copy or clear the target's extras, and copying extras does not change the primary. Selected
language settings are copied exactly in either mode; `mode` controls only catalog and registry
merge/replacement, never concatenation or merging of fallback lists. An empty copied additional list
clears extras without disabling the primary fallback.

```ts
// Replace both data stores, but keep the preview's independently selected active language.
previewTranslator.copyFrom(appTranslator, {
  mode: "replace",
  fallbackLanguage: true,
});

// Copy only language settings, without changing translations or metadata.
previewTranslator.copyFrom(appTranslator, {
  translations: false,
  languageMetadata: false,
  activeLanguage: true,
  fallbackLanguage: true,
  additionalFallbackLanguages: true,
});
```

Copies are detached, one-time snapshots. Later catalog, registry, or language changes do not
propagate in either direction. `copyFrom()` does not copy missing-value policies, arbitrary-language
fallback policy, loggers, fetch implementations, subscriptions, DOM bindings, or interpolation
values. It copies stored strings as-is, without reapplying import replacements or interpolation.
The method returns `void` and throws `TypeError` for an invalid source instance or options before
changing target state.

Selected stores and fallback settings commit before callbacks run. An active-language change is
notified first, followed by at most one catalog event and one registry event for effective changes;
unchanged categories are silent. Existing callback-failure isolation and reentrant notification
rules apply. Callbacks can mutate the target; their changes are not rolled back, and a category
already notified by a callback is not notified again for the same final state. A copy requested
inside an active-language subscriber queues its selected active-language transition through the
ordinary FIFO mechanism, while data and fallback changes commit immediately.

DOM bindings refresh automatically on catalog or active-language changes. A fallback-only change
does not emit an event; call `binding.update()` if its rendered output needs refreshing. See
[scoped and nested bindings](#scoped-and-nested-bindings) for a complete independent-preview setup.

## Translation Lookup

```ts
translator.translateKey("greeting", {
  language: "fi-FI",
  values: { name: "Ada" },
});
```

Translation strings are plain text: HTML entities such as `&amp;`, `&nbsp;`, and `&shy;`
are not decoded and appear verbatim in the built-in DOM binding. Use the Unicode characters
themselves, or Unicode escapes in JavaScript/TypeScript or JSON source. For example, the soft hyphen
(`&shy;` in HTML) is `\u00AD` and allows an optional word break, displaying a hyphen when that break
is used:

```ts
const label = "inter\u00ADnational";
```

The source parser converts `\u00AD` into the character before the translator receives the string;
the translator does not decode literal backslash escapes. Soft hyphens are useful for wrapping long
words in narrow UI labels without a permanently visible hyphen.

Lookup-time interpolation uses `{name}` placeholders and the `values` supplied to that individual
`translateKey()` call. Values are stringified and remain ordinary text; they are never parsed as
HTML. A placeholder without a matching own property remains unchanged, while a nullish supplied
value becomes an empty string. Use this for request- or component-specific values such as names and
counts; use import-time `replacements` for catalog-wide source substitutions.

Double braces escape placeholder-shaped text on every lookup, including calls without `values`.
`{{name}}` renders as the literal text `{name}` even when a `name` value exists.
`{{{name}}}` renders an interpolated value surrounded
by literal braces. Other brace text, such as `{ a, b }`, is not placeholder syntax and remains
unchanged.

For an application-owned parsing or message-compilation pipeline, use
`translateKey(key, { interpolate: false })` to obtain the resolved raw string without decoding braces
or applying `values`. The default is `true`. Rich-text helpers use raw lookup internally, recognize
tokens first, and then interpolate text nodes exactly once; inserted values never become tokens.

Lookup checks, in order:

1. The explicitly requested language and progressively less-specific subtags.
2. The current language and progressively less-specific subtags.
3. The primary fallback language and progressively less-specific subtags.
4. Each additional fallback language in configured order, with its progressively less-specific
   subtags before moving to the next additional language.
5. The key's first stored language value when `fallbackToAnyLanguage` is enabled.
6. The configured missing-translation policy.

For example, `fi-FI` falls back to `fi`. Candidate deduplication is stable across the entire chain:
duplicate tags are checked only once, at their first position. Arbitrary fallback uses per-key stored
language order, not the registry or fallback-list order.

Configure and inspect fallback policy independently of the active language:

```ts
const translator = new Translator({
  language: "fi-FI",
  fallbackLanguage: "en",
  additionalFallbackLanguages: [" sv_SE ", "en", "sv-SE", "de"],
});

translator.getFallbackLanguage(); // "en": primary only, unchanged contract.
translator.getAdditionalFallbackLanguages(); // ["sv-SE", "en", "de"]
translator.getFallbackLanguages(); // ["en", "sv-SE", "de"]
translator.setFallbackLanguage("fr"); // Retains all configured extras.
translator.getFallbackLanguages(); // ["fr", "sv-SE", "en", "de"]
translator.setAdditionalFallbackLanguages([]); // Resets extras, not the primary.
translator.getFallbackLanguages(); // ["fr"]
```

`TranslatorOptions.additionalFallbackLanguages?: readonly string[]` defaults to `[]`.
`setAdditionalFallbackLanguages(languages: readonly string[])` validates the entire array before
assigning any state, snapshots the caller's array, and emits no events. All entries use the same strict
BCP 47 normalization as other configured language tags: trim whitespace, replace underscores with
hyphens, and canonicalize. Non-array input, non-string entries, and sparse arrays throw `TypeError`;
invalid string tags throw `RangeError`. A failed setter leaves the previous list unchanged.

`getAdditionalFallbackLanguages(): readonly string[]` returns a frozen canonical snapshot with stable
deduplication **within the additional list only**. A match with the primary is retained so it remains
an additional fallback if the primary later changes. `getFallbackLanguages(): readonly string[]`
returns a frozen detached unique list with the primary first, followed by the extras. Neither getter
expands parent tags or includes the active or requested language merely because it is active/requested.
Previously returned snapshots are unaffected by later changes.

The existing `fallbackLanguage` constructor default (`"en"`), getter, and setter remain primary-only;
`setFallbackLanguage()` retains extras. Both fallback setters are lookup-policy changes and emit no
active-language, catalog, or registry events. Call `binding.update()` to refresh translated DOM after
changing either, even if the binding automatically refreshes on catalog changes.

`fallbackToAnyLanguage` defaults to `true`, because an available translation is often preferable
to no translation. Disable it when missing values must remain visible:

```ts
const strictTranslator = new Translator({
  language: "fi",
  fallbackLanguage: "en",
  fallbackToAnyLanguage: false,
  missingTranslationPolicy: "text",
  missingTranslationText: "MISSING",
});
```

Missing policies are `empty`, `key`, `bracketed`, `text`, and `throw`. They can also be changed at
runtime with `setMissingTranslationPolicy()` and `setMissingTranslationText()`. Invalid policies,
non-string missing text, and invalid programmer options throw rather than silently changing policy.

### Typed Keys

The DOM-free root export `createTypedTranslate()` creates an opt-in TypeScript key-checking wrapper
around an existing translator. Its overloads are:

```ts
function createTypedTranslate<Key extends string>(
  translator: Translator,
): (key: Key, options?: TranslateOptions) => string;
function createTypedTranslate<Catalog extends MultilingualData>(
  translator: Translator,
  catalog: Catalog,
): (key: Extract<keyof Catalog, string>, options?: TranslateOptions) => string;
```

For a local catalog, infer translation keys from the **key-first `multilingual-data` record**, not
from the bundle envelope. Import the envelope separately through the ordinary runtime API:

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
if (report.issues.length > 0) console.warn("Catalog issues", report.issues);

const translate = createTypedTranslate(translator, catalog);
translate("greeting", { values: { name: "Ada" } }); // "Hei Ada"
// translate("greting"); // TypeScript error: not "greeting" | "farewell".

translator.setLanguage("en");
translate("farewell"); // "Goodbye", using the same wrapper.
```

A literal typed object preserves its property keys without `as const`; `as const` is optional,
and `satisfies MultilingualData` checks the shape without widening the keys. In contrast, an explicit
broad annotation such as `const catalog: MultilingualData = ...` loses literal key checking: the
wrapper accepts `string`. Calling `createTypedTranslate(translator)` without either an explicit
generic key union or a catalog witness likewise infers `string` and imposes no key restrictions.
The `translator-i18n` envelope is not accepted as a catalog witness.

For downloaded catalogs, declare the application's expected vocabulary independently:

```ts
import { createTypedTranslate, Translator } from "@unilarva/translator";

type AppKey = "greeting" | "farewell";
const translator = new Translator({ language: "en" });
const translate = createTypedTranslate<AppKey>(translator);

const response = await fetch("/i18n/common.json");
if (!response.ok) throw new Error(`Catalog request failed: ${response.status}`);
const bundle: unknown = await response.json();
const report = translator.importTranslations(bundle);
if (report.issues.length > 0) console.warn("Catalog issues", report.issues);

translate("greeting", { values: { name: "Ada" } });
```

Typed keys are an authoring aid, not a trust guarantee for downloaded data. `importTranslations()`
continues to accept `unknown` and perform full runtime validation; inspect its report. The wrapper
does not guarantee that an expected key was imported or has a value in any particular locale.

Language-oriented `LanguageData` records are structurally indistinguishable from key-first records.
**Do not pass the `language-data` map itself as the witness:** that would infer language names as
keys, not translation keys. Use an explicit union or `keyof` a single language's key map instead:

```ts
const languageData = { en: { greeting: "Hello", farewell: "Goodbye" } };
translator.importTranslations({ "translator-i18n": { "language-data": languageData } });
const translateEnglishKeys = createTypedTranslate<keyof typeof languageData.en>(translator);
translateEnglishKeys("greeting");
```

The catalog argument is **only a type witness**: the factory does not read, validate, import, or
retain it. Every wrapper call delegates to the original translator's `translateKey()` with options
forwarded unmodified. It uses live state after imports, direct mutations, `copyFrom()`, file loading,
and language or policy changes; ordinary interpolation, fallback, and missing-value behavior remain
unchanged. Errors propagate exactly, without catching or replacing them. The wrapper neither
snapshots the translator nor subscribes to changes, and it does not automatically rerender a UI.

Only calls through that wrapper receive compile-time key checking. It does not infer required
interpolation names, guarantee key existence or locale coverage, block JavaScript runtime keys, or
constrain the translator's other methods, DOM markers, or rich-text APIs. `Translator` remains
nongeneric and its existing string-key API remains available. No build step is required.

### Catalog CLI

Use the optional `unilarva-translator-catalog` command in Node.js when the application ships JSON
catalogs and needs a typed key vocabulary or wants to catch locale drift before deployment. After
installing `@unilarva/translator`, run it in the application directory:

```sh
npx unilarva-translator-catalog keys --reference en i18n/common.json i18n/extra.json > catalog-keys.d.ts
npx unilarva-translator-catalog coverage --reference en --locale fi i18n/common.json i18n/extra.json
```

`keys` writes a `.d.ts`-ready `TranslationKey` union using only keys with a value in the exact
reference locale. Import it as a type when creating a wrapper:

```ts
import { createTypedTranslate, Translator } from "@unilarva/translator";
import type { TranslationKey } from "./catalog-keys.js";

const translator = new Translator({ language: "en" });
const translate = createTypedTranslate<TranslationKey>(translator);
```

Load catalogs as usual at runtime. Use `translator.translateKey()` for dynamically supplied keys
or keys intentionally outside the reference locale. Regenerate the declaration when its input
catalogs change.

`coverage` writes JSON with `referenceLocale` and a `locales` array. Each row has a `locale`,
`missingKeys` (reference keys absent in that locale), and `extraKeys` (its keys absent in the
reference). It reports each non-reference locale with at least one translation. Repeat `--locale`
to also report expected locales with no entries. Gaps and extras do not fail the command;
applications can apply their own coverage policy to the JSON.

Both commands accept one or more local UTF-8 JSON files with the usual `translator-i18n` envelope.
A leading UTF-8 byte order mark (BOM) is allowed. The commands merge `multilingual-data` and
`language-data` using runtime import rules. Language tags are canonicalized; locales and keys
are sorted by string code units. Coverage counts exact stored values, including empty strings and
string arrays that join to empty text. It does not consult the language registry or fallback chains,
compare translation text, or inspect source code, DOM markers, or remote catalogs.

Invalid arguments or tags, unreadable files, malformed UTF-8, invalid JSON or translation data,
and a reference locale with no translations cause a nonzero exit with a diagnostic on stderr and
no artifact on stdout. The command does not create or update files itself. When replacing an
existing artifact, redirect to a temporary file and move it into place only on success to avoid
truncating it on error.

## Languages

Public language tags use canonical, hyphenated BCP 47 form. `normalizeLanguageTag()` also accepts
underscore separators and returns the canonical form or throws for an invalid tag.

Change the active and fallback languages through the translator:

```ts
translator.setLanguage("fi-FI");
translator.setFallbackLanguage("en");
```

Register optional language metadata with plain values:

```ts
translator.addLanguage({
  code: "fi",
  nativeName: "Suomi",
  englishName: "Finnish",
});

translator.getLanguageDisplayName("fi"); // "Suomi"
```

`getLanguageDisplayName(language?)` checks the requested tag and its parents (defaulting to the active
tag when omitted), then the primary fallback and its parents, then each additional fallback and its
parents. An explicit request does **not** separately insert the active language. The original
display-name semantics remain: return the first registered candidate's nonempty native name, English
name, or canonical code; if no candidate is registered, return the canonical requested tag. Invalid
input throws only if no registered candidate was found. This registry lookup does not use arbitrary
catalog fallback.

`LanguageInfo` extends `LanguageMetadata` with a canonical `code`. Both `addLanguage()` and bundle
`languages` entries accept optional `direction?: "ltr" | "rtl"` metadata, for example
`translator.addLanguage({ code: "ar", direction: "rtl" })`. Omitted direction is effectively
`"ltr"`; snapshots retain the optional shape rather than inserting a default `direction` field.

The registry is observable and preserves registration order:

```ts
const languages = translator.getLanguages(); // Detached immutable snapshot.

const unsubscribeLanguages = translator.subscribeLanguages(({ languages }) => {
  renderAvailableLanguages(languages);
});

translator.removeLanguage("fi");
translator.clearLanguages();
unsubscribeLanguages();
```

`addLanguage()`, `removeLanguage()`, and `clearLanguages()` affect only registry metadata. They never
add or remove translations, change the active or fallback language, or constrain `setLanguage()`.
Removing the active language leaves it active. `setLanguage()` accepts any valid BCP 47 tag whether
or not it is registered. Registry codes use the same canonicalization as active and catalog
languages: for example, `EN_us` becomes `en-US` and `zh_hant_tw` becomes `zh-Hant-TW`.

Subscriptions return their cleanup function:

```ts
const unsubscribe = translator.subscribe(({ language }) => {
  console.log("Language changed", language);
});

translator.setLanguage("fi");
unsubscribe();
```

Subscriber failures are reported through the optional structured logger and do not prevent later
subscribers from updating. Pass `{ force: true }` to `setLanguage()` only when consumers need a
refresh notification even though the canonical language did not change.

Subscriber callbacks run synchronously. Returned promises are not awaited, but their rejections are
observed and reported through the same failure diagnostics. Asynchronous work has no event-ordering
or cancellation guarantee; coordinate it in the application rather than relying on subscriptions to
wait for it.

Event objects are immutable. Reentrant active-language changes are delivered in FIFO order, so every
subscriber receives each transition before the next state becomes active. Calling `setLanguage()`
inside a subscriber queues the transition; `getLanguage()` still returns the current event's language
until that event finishes notifying subscribers. Registry changes coalesce reentrant
updates and finish with the current immutable registry snapshot.

For `subscribe()`, `subscribeLanguages()`, and `subscribeCatalog()`, registering the same callback
again on the same channel while it is active shares one registration. Either cleanup function can
remove it. If you subscribe again after removal, old cleanup functions cannot remove the new
registration. Use separate callbacks for independent lifetimes on the same channel. Changes to
subscriptions during a notification affect only later notifications.

The core does not read browser preferences, persist language choices, render a language picker, or
decide which languages an application should expose. Those are application policies. The optional
DOM helpers below bind a consumer-owned native select or details dropdown after the application
makes those decisions.

### Browser Language Example

After populating the registry, a browser consumer can treat it as the application's supported list.
This example tries each browser preference as a normalized full tag first, then as its two-letter
primary language, and finally uses the translator's configured fallback:

```ts
import { normalizeLanguageTag, type Translator } from "@unilarva/translator";

function applyBrowserLanguage(translator: Translator): string {
  const registered = new Set(translator.getLanguages().map(language => language.code));
  const requested =
    typeof navigator === "undefined"
      ? []
      : navigator.languages.length > 0
        ? navigator.languages
        : [navigator.language];

  for (const rawLanguage of requested) {
    let full: string;
    try {
      full = normalizeLanguageTag(rawLanguage);
    } catch {
      continue;
    }

    const primary = full.split("-")[0]!;
    const candidates = primary !== full && /^[a-z]{2}$/.test(primary) ? [full, primary] : [full];

    for (const candidate of candidates) {
      if (!registered.has(candidate)) continue;
      translator.setLanguage(candidate);
      return candidate;
    }
  }

  const fallback = translator.getFallbackLanguage();
  translator.setLanguage(fallback);
  return fallback;
}
```

Call this only after `addLanguage()` calls or bundle imports have established the registry. The
fallback does not need to be registered because the registry controls selectable application
choices rather than restricting `setLanguage()`.

## Loading Files

`loadTranslationFiles()` loads one or more JSON URLs:

```ts
const abortController = new AbortController();
const reports = await translator.loadTranslationFiles(["/i18n/common.json", "/i18n/page.json"], {
  signal: abortController.signal,
  mode: "replace-all",
});

for (const report of reports) {
  if (report.issues.length > 0) console.warn("Catalog issues", report.issues);
}
```

These URLs must serve JSON in the [bundle envelope](#translation-bundles-and-imports), not bare
key/value records. Browser-relative URLs resolve through browser fetch; Node's native fetch needs
absolute URLs. For local Node files, read and parse the JSON in application code and pass it to
`importTranslations()` instead.

For language-on-demand loading, add the selected language to the existing catalog before activating
it, rather than clearing other loaded languages:

```ts
// Application-owned allowlist; do not construct source URLs from arbitrary user input.
const languageFiles = new Map([
  ["en", "/i18n/en.json"],
  ["fi", "/i18n/fi.json"],
]);

async function loadAndSelectLanguage(language: string): Promise<void> {
  const url = languageFiles.get(language);
  if (!url) throw new RangeError("Unsupported language");
  const reports = await translator.loadTranslationFiles([url], { mode: "merge" });
  if (reports.some(report => report.issues.length > 0)) {
    throw new Error("Review the catalog import issues before selecting this language");
  }
  translator.setLanguage(language);
}

await loadAndSelectLanguage("fi");
```

Accepted entries may already have committed when reports contain issues; the check above prevents
selection, not partial import. Serialize calls to this recipe or add application-owned cancellation
if users can request another language while a file is still loading. A native language-control
binding changes the language immediately; this asynchronous recipe is for an application-owned
selection handler, not an automatic loader installed by those controls.

Requests may complete concurrently, but their results are imported in caller order, including
duplicate URLs. All responses must be fetched, pass the HTTP status check, and parse as JSON before
imports begin. A request or JSON failure therefore leaves existing translations unchanged.

When the requested first mode is `replace-all`, only the first file uses that mode; later files
merge into its result. Imports are staged as one transaction: catalog and registry subscribers see
only the successfully committed final state, never intermediate file results. A thrown import failure leaves
both the catalog and registry unchanged. Validation issues returned by `importTranslations()` remain
report data and are returned to the caller; inspect every report. A transaction with validation
issues may still commit the accepted data under the ordinary import-mode guards.
Unlike a direct `importTranslations()` call, if a custom fetch response's `json()` returns an
in-memory bundle with a getter that throws during import, the load still rejects with the original
error and does not commit any file. Parsed JSON does not contain getters.

The loader snapshots import options and replacement values before its first asynchronous wait.
Mutating the caller's options while requests are pending does not change their import policy.
Independent overlapping loads commit in completion order; applications that require latest-request
wins should cancel or serialize requests themselves.

The loader supports `AbortSignal` and an injected fetch-compatible function, supplied either to the
method or the `Translator` constructor. It sends requests with `cache: "no-cache"`. The application
owns URL selection, origin policy, authentication, retry behavior, and resource limits.

An already-aborted signal rejects before any request starts. The signal is checked again before
commit, so cancellation during response parsing or staging leaves both catalog and registry
unchanged and emits no change events, even if injected fetching ignores cancellation. Rejections
preserve the signal's abort reason when supplied.

The exported `TranslationAbortSignal` is a DOM-free structural type compatible with native signals
and native `fetch`; it is not a signal implementation or polyfill. Pass a genuine platform
`AbortSignal` when using platform fetching. No DOM or Node ambient types are needed merely to consume
the core declarations.

## Locale Formatting

The DOM-free entry provides strict `Intl`-backed formatting. Translator methods use the active
language unless an option overrides it; neither primary nor additional translation fallbacks select
the formatter locale:

```ts
translator.formatNumber(1234.5);
translator.formatCurrency(12, {
  currency: "EUR",
  minimumFractionDigits: 0,
});
translator.formatDate("2026-09-30", { year: "2-digit" });
translator.formatDateTime(new Date("2026-09-30T23:30:00Z"), { timeZone: "Europe/Helsinki" });
translator.formatTime("09:30");
translator.formatWeekday(0, { width: "short" }); // Monday = 0
translator.formatRelativeTime(-1, "day");
translator.selectPlural(2); // A plural-category label, not a phrase.
```

The root entry also exports standalone `formatNumber()`, `formatCurrency()`, `formatDate()`, `formatDateTime()`,
`formatTime()`, `formatWeekday()`, `formatRelativeTime()`, and `selectPlural()` functions for code
that does not need a translator instance. They take the language as an explicit argument.

```ts
import { formatCurrency, formatDate } from "@unilarva/translator";

formatCurrency(12.5, "fi-FI", { currency: "EUR" });
formatDate("2026-09-30", "en-GB", { dateStyle: "long" });
translator.formatNumber(1234.5, { language: "en-US" }); // Per-call locale override.
```

Contracts are intentionally narrow:

- Currency identifiers are required and use three ASCII letters, normalized to uppercase. Validation
  follows `Intl` syntax, not membership in a maintained ISO currency registry.
- Calendar inputs are strict Gregorian `YYYY-MM-DD` strings or integer `{ year, month, day }`
  records (`CalendarDate`), never Date objects. They preserve calendar fields without zone conversion.
- `DateFormatOptions` allows native date styles/components, calendar and numbering-system controls,
  and `language`. Numeric year/month/day defaults apply unless `dateStyle` is defined; allowed
  components override those defaults. Native style/component incompatibility errors remain native.
- Calendar options forbid `timeStyle`, `hour`, `minute`, `second`, `fractionalSecondDigits`,
  `dayPeriod`, `hour12`, `hourCycle`, `timeZone`, and `timeZoneName`. Forbidden properties are rejected
  even if inherited, non-enumerable, or explicitly `undefined`; they are not silently ignored.
- Time strings use `HH:MM` or `HH:MM:SS` and are formatted as clock times without local time-zone
  shifts. Clock records read each field once per endpoint, then validate and anchor those same values.
- Clock-time options cannot request date components or a time-zone label; no synthetic date or zone
  is exposed in the formatted result.
- Clock `timeStyle` accepts only `short` or `medium`; `long` and `full` implicitly include a zone and
  are rejected, including when produced by native option coercion.
- Supplying seconds, including `:00`, preserves seconds in the default formatted output.
- Weekdays are integers from Monday `0` through Sunday `6`. `WeekdayFormatOptions` explicitly forbids
  `timeZone` and `timeZoneName`, including inherited or explicitly `undefined` properties.
- Standard `dateStyle` and `timeStyle` options replace the corresponding default fields.

These restrictions apply to strings, parts, and ranges, including matching Translator methods.
Forbidden properties are modeled in public types, but optional-property TypeScript settings can
permit explicit `undefined`; runtime enforcement is definitive. Calendar UTC anchoring is private,
not a caller-selectable zone or a way to expose fabricated midnight.

Invalid inputs and invalid recognized `Intl` option values throw. Unknown option names can be ignored
by `Intl`; the adapters do not validate every future platform option. Translator methods log failures
first when a logger is configured, then rethrow them. Exact locale output depends on the host's
`Intl` implementation and installed locale data.

### Temporal API Migration

**Breaking:** The four `formatDate*` functions and matching Translator methods are calendar-only.
Replace Date-based calls with the corresponding `formatDateTime*` operation and explicitly choose
an output zone. No deprecated overloads, aliases, or mixed-input dispatch remain.

```ts
const instant = new Date("2026-09-30T23:30:00Z");
// Before: translator.formatDate(instant, { dateStyle: "medium", timeStyle: "short" });
translator.formatDateTime(instant, { timeZone: "Europe/Helsinki" });
// Before: translator.formatDateRange(startInstant, endInstant, oldOptions);
translator.formatDateTimeRange(instant, new Date("2026-10-01T01:00:00Z"), {
  timeZone: "Europe/Helsinki",
});
// Calendars stay calendars; remove formerly ignored zone/time options.
translator.formatDate("2026-09-30", { dateStyle: "medium" });
```

The same rename applies to `formatDateToParts()` and `formatDateRangeToParts()` when their inputs
are instants. Audit intent first: a legacy Date used merely as a calendar surrogate must be recovered
according to its original storage/editing contract. Neither local getters nor
`toISOString().slice(0, 10)` is universally safe. Do not turn calendar strings into `new Date()` as
a generic migration. Calendar calls must remove forbidden options, even properties set to
`undefined`; weekday calls must remove `timeZone` and `timeZoneName` too.

If host-zone presentation is genuinely intended, the application can resolve its chosen zone and
pass it explicitly. Do not automatically replace an intended location's zone with the viewer's zone.
The opt-in [formatting extension](#formatting-extension) supports field-based singles/ranges and
explicitly zoned datetime ranges, with strict timestamp parsing only at the DOM boundary.

### Datetime Instants

The root exports four Date-only helpers and `DateTimeFormatOptions`; matching Translator methods
omit the explicit language parameter but still require options:

```ts
type DateTimeFormatOptions = Omit<Intl.DateTimeFormatOptions, "timeZone"> &
  LocaleFormatOptions & { timeZone: string };

function formatDateTime(value: Date, language: string, options: DateTimeFormatOptions): string;
function formatDateTimeToParts(
  value: Date,
  language: string,
  options: DateTimeFormatOptions,
): Intl.DateTimeFormatPart[];
function formatDateTimeRange(
  start: Date,
  end: Date,
  language: string,
  options: DateTimeFormatOptions,
): string;
function formatDateTimeRangeToParts(
  start: Date,
  end: Date,
  language: string,
  options: DateTimeFormatOptions,
): Intl.DateTimeRangeFormatPart[];
```

Inputs must be valid native-slot Date objects, including cross-realm Dates, not strings, numeric
timestamps, calendar records, or forged lookalikes. Invalid Dates throw `RangeError`; non-Date inputs
throw `TypeError`. Overridden `getTime()`, `valueOf()`, or coercion methods are not used. Ranges reject
reversed instants explicitly; equal endpoints retain native range behavior.

Every call requires options with a primitive, nonblank `timeZone` string. Missing, `undefined`,
`null`, blank, boxed, or other nonstring zone values throw `RangeError`; Intl validates the supplied
identifier. `UTC` and other host-supported identifiers are accepted. Prefer a named IANA zone for
locations with seasonal offsets, rather than a permanent numeric offset. There is no implicit host,
UTC, or translator-wide zone default. A Date stores an instant, not its source offset/zone; an input
timestamp's offset identifies the instant but does not choose the output zone. Language selection
does not select a geographical zone.

With no defined styles or display components, the defaults are `dateStyle: "medium"` and
`timeStyle: "short"`. A defined `dateStyle` or `timeStyle`, or any defined `weekday`, `era`, `year`,
`month`, `day`, `hour`, `minute`, `second`, `fractionalSecondDigits`, `dayPeriod`, or `timeZoneName`,
replaces both implicit styles. Undefined fields do not erase defaults. Modifiers alone (`language`,
`localeMatcher`, `formatMatcher`, `calendar`, `numberingSystem`, `hour12`, `hourCycle`, and the
required `timeZone`) preserve the defaults. Native style/component incompatibilities still throw.
Date-only and time-only projections remain explicitly zoned instant operations:

```ts
import { formatDateTime, formatDateTimeRangeToParts } from "@unilarva/translator";

const instant = new Date("2026-09-30T23:30:00Z");
formatDateTime(instant, "en-GB", { timeZone: "Europe/Helsinki" });
translator.formatDateTimeToParts(instant, { timeZone: "UTC", dateStyle: "long" });
translator.formatDateTime(instant, {
  timeZone: "Europe/Helsinki",
  hour: "numeric",
  minute: "2-digit",
});
formatDateTimeRangeToParts(instant, new Date("2026-10-01T01:00:00Z"), "fi-FI", {
  timeZone: "Europe/Helsinki",
});
```

Input and option observation order is deliberate: detach the Date timestamp (both timestamps for a
range) before reading options; read and validate `timeZone` once; read `language`; snapshot the
remaining enumerable own string-keyed options in enumeration order, excluding `timeZone` and
`language`; then prepare defaults and allow Intl option coercion. Inherited and non-enumerable zone
properties are honored, and the same captured primitive zone is used for Intl and cache preparation.
Other inherited/non-enumerable Intl options are not copied into that snapshot. Later getters or
coercions cannot mutate the detached input instants used for the call. Object-valued native options
bypass cache reuse so observable coercion is not hidden.

Each helper delegates to the corresponding native `format`, `formatToParts`, `formatRange`, or
`formatRangeToParts` operation, without synthesized output or a polyfill. Parts are fresh, mutable,
caller-owned native arrays/records, preserving literals, order, and range `source` metadata. Strings
and joined parts may differ in native whitespace. Each datetime call checks only its requested
native method at call time; missing support throws an actionable `TypeError` without affecting
imports or other operations. Locale override and no-state-event rules match other formatters.

Standalone helpers throw without logging. Translator methods safely log the original error as
`datetime-format-failed`, `datetime-format-to-parts-failed`, `datetime-range-format-failed`, or
`datetime-range-format-to-parts-failed`, then rethrow the identical error even if logging fails.
Calendar failures retain the existing date diagnostics. Datetime DOM ranges are described in the
[formatting extension](#formatting-extension); they do not broaden these Date-only core inputs.

### Structured Formatting Parts

The root entry exports these native parts helpers alongside the string formatters (datetime parts
are described [above](#datetime-instants)):

```ts
function formatNumberToParts(
  value: number,
  language: string,
  options?: NumberFormatOptions,
): Intl.NumberFormatPart[];
function formatCurrencyToParts(
  value: number,
  language: string,
  options: CurrencyFormatOptions,
): Intl.NumberFormatPart[];
function formatRelativeTimeToParts(
  value: number,
  unit: Intl.RelativeTimeFormatUnit,
  language: string,
  options?: RelativeTimeFormatOptions,
): Intl.RelativeTimeFormatPart[];
function formatDateToParts(
  value: string | CalendarDate,
  language: string,
  options?: DateFormatOptions,
): Intl.DateTimeFormatPart[];
function formatTimeToParts(
  value: string | ClockTime,
  language: string,
  options?: TimeFormatOptions,
): Intl.DateTimeFormatPart[];
function formatWeekdayToParts(
  weekday: number,
  language: string,
  options?: WeekdayFormatOptions,
): Intl.DateTimeFormatPart[];
```

Matching Translator methods omit the explicit language argument:

```ts
translator.formatNumberToParts(1234.5);
translator.formatCurrencyToParts(12.5, { currency: "eur", language: "fi-FI" });
translator.formatRelativeTimeToParts(-1, "day", { numeric: "auto" });
translator.formatDateToParts("2026-09-30", { dateStyle: "long" });
translator.formatTimeToParts("09:30:00");
translator.formatWeekdayToParts(0, { width: "short" }); // Monday = 0
```

Standalone calls take an explicit language, while methods default to the active language. For both,
`options.language` overrides that language; tags are trimmed, underscore-normalized, and canonicalized.
Formatting never uses the catalog or primary/additional translation fallback to choose its locale.

```ts
import {
  formatCurrencyToParts,
  formatDateToParts,
  formatNumberToParts,
  formatRelativeTimeToParts,
  formatTimeToParts,
  formatWeekdayToParts,
} from "@unilarva/translator";

const numberParts = formatNumberToParts(1234.5, "en-US");
const currencyParts = formatCurrencyToParts(12.5, "fi-FI", { currency: "EUR" });
const relativeParts = formatRelativeTimeToParts(-1, "day", "en", { numeric: "auto" });
const dateParts = formatDateToParts({ year: 2026, month: 9, day: 30 }, "en-GB");
const timeParts = formatTimeToParts({ hour: 9, minute: 30, second: 0 }, "fi-FI");
const weekdayParts = formatWeekdayToParts(6, "en", { width: "narrow" });
```

These helpers use the same parsed values, effective options, and defaults as their string counterparts.
Number options default to `{}` and preserve native number defaults. Currency options are required:
the three-ASCII-letter code is uppercased, currency style is forced, and native currency defaults
apply. Relative-time options default to `{}`, retaining `style: "long"` and `numeric: "always"`;
singular and plural units retain native validation and coercion. The application still chooses the
unit and computes the difference.

Number, currency, and relative-time parts require finite JavaScript numbers. `NaN`, infinities,
numeric strings, bigint, and other non-number inputs throw `RangeError` without numeric coercion.
Invalid effective locales, currency
codes, and recognized options throw under the same strict/native rules as string formatting;
native option/coercion errors propagate unchanged. Newer TypeScript Intl options are passed through,
but declarations do not guarantee that every host implements them.

Calendar, clock-time, and weekday parts reuse their string counterparts' strict parsing and option
types; their options default to `{}`. Date parts accept only strict `YYYY-MM-DD` strings or
`{ year, month, day }` calendar records, rejecting Date objects and all clock/zone options. Numeric
year/month/day defaults are merged unless `dateStyle` is defined. Instants belong to
`formatDateTimeToParts()` with required explicit-zone options.

Clock parts accept strict `HH:MM` / `HH:MM:SS` strings or `{ hour, minute, second? }` records, without
time-zone conversion. Unless `timeStyle` is supplied, hour/minute defaults include seconds only when
the input supplied them, including explicit zero; allowed component options can override these
defaults. Only `short` and `medium` styles are supported. The `dateStyle`, `era`, `year`, `month`,
`day`, `weekday`, `timeZone`, and `timeZoneName` options are forbidden even when explicitly
`undefined`; `long` and `full` time styles are rejected. Neither synthetic calendar fields nor a
time-zone label appear in clock parts. Weekday parts accept only integers from Monday `0` through
Sunday `6`, with `width: "long"` by default or `"short"` / `"narrow"` on request. They reject
`timeZone` and `timeZoneName`, even inherited or explicitly `undefined` properties.

Results are fresh, mutable, caller-owned native arrays with fresh part records, not frozen snapshots.
The package caches formatters, never result arrays or records; mutating a result cannot affect later
calls. Native order, part types, and literal text are preserved, not reconstructed by splitting a
formatted string. Relative-time literal parts, including an entire word such as `"yesterday"`, may
lack `unit`; check the part's shape before reading it.

Native `Intl.DateTimeFormat.format()` and `formatToParts()` can differ in literal whitespace.
Joining date, clock-time, or weekday parts is therefore not guaranteed to reproduce the corresponding
string helper byte-for-byte; use the native parts as returned rather than normalizing their literals.

Parts are structured text, not HTML or a safe-HTML representation. Consumers own rendering and
context-appropriate escaping. These APIs add no DOM markers or automatic UI updates. All seven
single-value parts APIs and number/currency/calendar/datetime/clock/weekday ranges are available. Existing string return
types are unchanged.

Each parts call checks only its required native method at call time:
`Intl.NumberFormat.prototype.formatToParts` for number/currency,
`Intl.RelativeTimeFormat.prototype.formatToParts` for relative time, or
`Intl.DateTimeFormat.prototype.formatToParts` for calendar/datetime/clock-time/weekday. If unavailable, it throws an
actionable `TypeError` identifying the missing method and the need for a supporting runtime or a
consumer-provided polyfill. Imports and unrelated operations do not probe or require that method;
there is no string-splitting fallback or package-installed polyfill.

Standalone helpers throw without logging. Translator methods log the original failure through the
safe logger adapter as `number-format-to-parts-failed`, `currency-format-to-parts-failed`,
`relative-time-format-to-parts-failed`, `date-format-to-parts-failed`, `time-format-to-parts-failed`, or
`weekday-format-to-parts-failed`, then rethrow the identical error, including option-coercion
and missing-method failures. Logger failures do not replace that error. Parts calls do not mutate
translator settings or emit language, catalog, or registry events.

### Number And Currency Ranges

The DOM-free root exports native numeric range strings and structured range parts:

```ts
function formatNumberRange(
  start: number,
  end: number,
  language: string,
  options?: NumberFormatOptions,
): string;
function formatNumberRangeToParts(
  start: number,
  end: number,
  language: string,
  options?: NumberFormatOptions,
): Intl.NumberRangeFormatPart[];
function formatCurrencyRange(
  start: number,
  end: number,
  language: string,
  options: CurrencyFormatOptions,
): string;
function formatCurrencyRangeToParts(
  start: number,
  end: number,
  language: string,
  options: CurrencyFormatOptions,
): Intl.NumberRangeFormatPart[];
```

Matching Translator methods omit the language argument and retain the same endpoint, option, and
return types. Number options default to `{}`; currency options are required. Both families reuse
their single-value option types, defaults, preparation, and bounded formatter caches. Currency codes
must contain three ASCII letters and are normalized to uppercase; currency style is forced.

```ts
import { formatNumberRange, formatCurrencyRangeToParts } from "@unilarva/translator";

const range = formatNumberRange(10, 20, "en-US", { maximumFractionDigits: 0 });
const parts = formatCurrencyRangeToParts(12, 18, "fi-FI", { currency: "eur" });
translator.formatNumberRange(10, 20);
translator.formatNumberRangeToParts(1.01, 1.02, { maximumFractionDigits: 0 });
translator.formatCurrencyRange(12, 18, { currency: "EUR", language: "fi-FI" });
translator.formatCurrencyRangeToParts(12, 18, { currency: "EUR" });
```

Both endpoints must be finite JavaScript numbers. `NaN`, infinities, numeric strings, bigint, boxed
numbers, and other non-number inputs throw `RangeError` without numeric coercion. Native option and
coercion errors propagate unchanged. Standalone helpers use the explicit language and methods use
the active language, unless `options.language` overrides it; normal tag normalization applies.
Neither catalog availability nor primary/additional translation fallbacks choose the formatter locale.

The host's native range operation owns descending ranges, signed zero, rounding, equal or
equal-after-rounding endpoint approximation, and shared affixes such as a currency symbol. Endpoints
are not sorted, descending numeric ranges are not rejected by the package, and equal endpoints are
not collapsed into a single-value call. No package-selected separator joins two formatted strings.
Newer rounding options are passed through, but typed options still require host support.

Range parts are direct, fresh, mutable, caller-owned native arrays with fresh records. They preserve
native order, literals, part types (including `approximatelySign`), and each part's `source`:
`"startRange"`, `"endRange"`, or `"shared"`. Shared parts and approximation signs need not belong to
one endpoint. Only formatters are cached, never endpoints or results; mutating a result cannot affect
later calls. Parts are structured text, not HTML or a safe-HTML representation. Rendering and escaping
for parts remain application-owned, with no parts-rendering DOM markers or automatic updates.
String ranges can instead use the opt-in [formatting extension](#formatting-extension).

Each string range call checks only `Intl.NumberFormat.prototype.formatRange`; each range-parts call
checks only `Intl.NumberFormat.prototype.formatRangeToParts`. Checks occur at call time, never at
import. A missing method throws an actionable `TypeError` naming that exact method and directing the
consumer to a supporting runtime or consumer-provided polyfill. A missing string method does not
disable supported range-parts calls, or vice versa; imports, ordinary strings, and single-value parts
remain independent. There is no fallback implementation, package-installed polyfill, or runtime
dependency.

Standalone helpers throw without logging. Translator methods report the original failure through the
safe logger adapter with the operation-specific event `number-range-format-failed`,
`number-range-format-to-parts-failed`, `currency-range-format-failed`, or
`currency-range-format-to-parts-failed`, then rethrow the identical error. This includes option-coercion
and missing-method errors; logger failures cannot replace them. Calls do not mutate translator
settings or emit language, catalog, or registry events.

### Date And Clock Ranges

The DOM-free root exports these native range operations, with matching Translator methods that omit
the explicit language argument:

```ts
function formatDateRange(
  start: string | CalendarDate,
  end: string | CalendarDate,
  language: string,
  options?: DateFormatOptions,
): string;
function formatDateRangeToParts(
  start: string | CalendarDate,
  end: string | CalendarDate,
  language: string,
  options?: DateFormatOptions,
): Intl.DateTimeRangeFormatPart[];
function formatTimeRange(
  start: string | ClockTime,
  end: string | ClockTime,
  language: string,
  options?: TimeFormatOptions,
): string;
function formatTimeRangeToParts(
  start: string | ClockTime,
  end: string | ClockTime,
  language: string,
  options?: TimeFormatOptions,
): Intl.DateTimeRangeFormatPart[];
```

```ts
import { formatDateRange, formatTimeRangeToParts } from "@unilarva/translator";

formatDateRange("2026-09-30", { year: 2026, month: 10, day: 2 }, "en-GB");
formatTimeRangeToParts("09:30", "10:45:00", "fi-FI"); // Both endpoints show seconds by default.
translator.formatDateRange("2026-09-30", "2026-10-02", { dateStyle: "long" });
translator.formatDateTimeRangeToParts(
  new Date("2026-03-08T06:30:00Z"),
  new Date("2026-03-08T08:30:00Z"),
  {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/New_York",
  },
);
translator.formatTimeRange("09:30", "10:45", { timeStyle: "short", language: "en-US" });
translator.formatTimeRangeToParts({ hour: 9, minute: 30, second: 0 }, "10:45");
```

Date endpoints must both be calendar-only inputs (strict `YYYY-MM-DD` strings and integer
`{ year, month, day }` records may mix). Every Date endpoint is rejected, including a Date paired
with a calendar. All calendar clock/zone option prohibitions apply. Numeric year/month/day defaults
are applied once to the pair unless `dateStyle` is defined. Use the separate
[datetime range APIs](#datetime-instants) for Date pairs with an explicit output zone.
Reversed date pairs throw `RangeError` consistently, including on
newer hosts that accept reversed native date ranges. Equal endpoints retain native range behavior,
not a package-selected single-value fallback.

Clock endpoints accept strict `HH:MM` / `HH:MM:SS` strings or integer `{ hour, minute, second? }`
records and share one synthetic UTC day, without time-zone conversion or overnight inference.
A start later than the end throws `RangeError`, including when only seconds differ. For cross-midnight
dated intervals, supply real Date instants to `formatDateTimeRange()` with an explicit zone instead.
Recurring overnight schedules require application-owned day-aware presentation, not fabricated
instants to bypass clock ordering. Without `timeStyle`, default
hour/minute fields include seconds if **either** endpoint supplied them, including explicit zero;
an omitted or `undefined` second does not request seconds. Defined allowed components override
defaults; `undefined` components do not erase them. `short` / `medium` styles replace the defaults.
All single-clock date/zone prohibitions apply, including inherited or explicitly undefined fields
and long/full styles. Clock range strings and parts expose no synthetic calendar fields or zones.

Both families reuse their single-value option types and bounded date-time formatter cache; options
default to `{}`. Object-valued option coercions bypass caching. Standalone helpers use the explicit locale and
methods the active locale, unless `options.language` overrides it; translation fallback is not used.

Range-parts arrays and records are fresh, mutable, caller-owned native results, preserving order,
literal text, and `source` (`startRange`, `endRange`, `shared`). Formatters alone are cached, never
endpoints or results. No string splitting, filtering, concatenation, HTML, or state
events are added. String ranges also have opt-in [DOM markers](#formatting-extension), not a parts
rendering mode. Equal date/clock ranges can retain native string-versus-parts whitespace
differences; do not normalize returned literals or assume joining parts reproduces strings byte-for-byte.

Each call checks only its requested `Intl.DateTimeFormat.prototype.formatRange` or
`formatRangeToParts` method, at call time, never at import. A missing method throws an actionable
`TypeError` naming that method and requiring a supporting runtime or consumer-provided polyfill.
Imports, ordinary formatting, single-value parts, numeric ranges, and the other supported range
operation remain available. No fallback or polyfill is installed by the package.

Standalone helpers throw without logging. Methods log original failures safely as
`date-range-format-failed`, `date-range-format-to-parts-failed`, `time-range-format-failed`, or
`time-range-format-to-parts-failed`, then rethrow the identical error, including option coercion,
invalid endpoint pairs and unavailable native methods. Logger failures cannot replace that error.
Ranges do not add relative-time or plural-range APIs.

### Weekday Ranges

The DOM-free root exports weekday range strings and parts, reusing `WeekdayFormatOptions`:

```ts
function formatWeekdayRange(
  start: number,
  end: number,
  language: string,
  options?: WeekdayFormatOptions,
): string;
function formatWeekdayRangeToParts(
  start: number,
  end: number,
  language: string,
  options?: WeekdayFormatOptions,
): Intl.DateTimeRangeFormatPart[];
```

Matching Translator methods omit the explicit language argument and retain the same optional options
and return types. Both endpoints must be integers from Monday `0` through Sunday `6`; invalid
endpoints throw `RangeError` without coercing strings, boxed numbers, or other values.

These ranges describe an **inclusive, recurring, contiguous forward weekly span**, not real calendar
dates, elapsed duration, or arbitrary weekday sets. Descending indices wrap through Sunday: Friday
`4` to Monday `0` includes Friday, Saturday, Sunday, and Monday. Equal endpoints mean one weekday,
not a full week. Applications own selecting/grouping noncontiguous days and assigning schedule rules.

```ts
import { formatWeekdayRange, formatWeekdayRangeToParts } from "@unilarva/translator";

formatWeekdayRange(0, 4, "en-GB"); // Monday through Friday.
formatWeekdayRange(4, 0, "fi-FI", { width: "short" }); // Friday through Monday, wrapping.
formatWeekdayRangeToParts(2, 2, "en-US"); // Wednesday only, using the native range operation.
translator.formatWeekdayRange(0, 4);
translator.formatWeekdayRangeToParts(4, 0, { width: "narrow", language: "ja-JP" });
```

Width defaults to `"long"`; `"short"` and `"narrow"` are also supported. Narrow weekday labels can
be ambiguous and are preserved as supplied by Intl, not expanded or disambiguated. Standalone helpers
use the explicit language and methods use the active language unless `options.language` overrides
it. Catalog availability and translation fallbacks do not select the formatting locale. As with
single weekdays, `timeZone` and `timeZoneName` are forbidden by property presence, including
inherited, non-enumerable, or explicitly `undefined` fields. No zone conversion is performed.

For native formatting, Monday is anchored privately to `1970-01-05` UTC, with the end in that same
synthetic week plus seven days when `end < start`. Only weekday output is requested; these anchors
are not schedule dates. Each helper delegates to its corresponding native date-time range operation,
including equal endpoints. Strings are byte-for-byte native output for the prepared inputs/options,
not concatenated endpoint names. Intl owns punctuation, spacing, shared fields, and equality patterns;
there is no guarantee of a separator, a particular dash, or compact output.

Parts are direct, fresh, mutable, caller-owned native arrays and records, retaining order, literals,
and `source` (`startRange`, `endRange`, `shared`). Mutations cannot affect later results. The shared
bounded date-time cache stores formatters only, never endpoints or results; observable object-valued
option coercions bypass reuse. Joined parts need not reproduce the string operation byte-for-byte
because native whitespace can differ. Do not filter or normalize literals. Parts are structured text,
not HTML; consumers own rendering and escaping.

String calls check only `Intl.DateTimeFormat.prototype.formatRange`; parts calls check only
`Intl.DateTimeFormat.prototype.formatRangeToParts`, at call time even with a cached formatter, never
at import. Missing support throws an actionable `TypeError` naming the precise method and requiring
a supporting runtime or consumer-provided polyfill. Missing one method does not disable the other,
ordinary formatting, or single-value parts. The package supplies no fallback, polyfill, or runtime
dependency.

Standalone helpers throw without logging. Methods safely log original failures as
`weekday-range-format-failed` or `weekday-range-format-to-parts-failed`, then rethrow the identical
error even if logging fails. Calls do not change translator settings or emit language, catalog, or
registry events. Core calls do not refresh UIs; the opt-in [formatting extension](#formatting-extension)
provides weekday range string markers, not parts rendering.

### Relative Time And Plural Selection

The root entry exports these additive APIs and option types:

```ts
type RelativeTimeFormatOptions = Intl.RelativeTimeFormatOptions & LocaleFormatOptions;
type PluralSelectOptions = Intl.PluralRulesOptions & LocaleFormatOptions;

function formatRelativeTime(
  value: number,
  unit: Intl.RelativeTimeFormatUnit,
  language: string,
  options?: RelativeTimeFormatOptions,
): string;
function selectPlural(
  value: number,
  language: string,
  options?: PluralSelectOptions,
): Intl.LDMLPluralRule;
```

Both functions default `options` to `{}`. The corresponding Translator methods are
`formatRelativeTime(value, unit, options = {})` and `selectPlural(value, options = {})`, with the
same value, unit, option, and return types. They use the active language unless `options.language`
overrides it. `LocaleFormatOptions` supplies that shared language override.

```ts
import { formatRelativeTime, selectPlural } from "@unilarva/translator";

formatRelativeTime(-1, "day", "en"); // "1 day ago"
formatRelativeTime(-1, "days", "en", { numeric: "auto" }); // "yesterday"
translator.formatRelativeTime(2, "week", { language: "en", style: "short" });
selectPlural(1, "en"); // "one"
translator.selectPlural(2, { language: "en" }); // "other"
selectPlural(2, "en", { type: "ordinal" }); // "two"
selectPlural(1.2, "en", { maximumFractionDigits: 0 }); // "one" after rounding
```

`formatRelativeTime()` delegates to `Intl.RelativeTimeFormat`, preserving its native defaults:
`style: "long"` and `numeric: "always"`. Negative values describe the past and positive values the
future. Native singular and plural unit names are supported: `year(s)`, `quarter(s)`, `month(s)`,
`week(s)`, `day(s)`, `hour(s)`, `minute(s)`, and `second(s)`. The application chooses the unit and
computes any date difference; the helper does not choose units, read a clock, or install timers.

`selectPlural()` delegates to `Intl.PluralRules`, defaulting to `type: "cardinal"`. It returns an
`Intl.LDMLPluralRule` category: `zero`, `one`, `two`, `few`, `many`, or `other`. These are rule labels,
not translated phrases or a universal singular/plural distinction; languages use different subsets.
Native digit and rounding options affect which category is selected. The helper does not compile
plural messages or select translation keys automatically.

If you use a category to choose a message key, the plural-rule language must match the language of
the resolved message. Ordinary translation fallback can resolve a different language and therefore
produce a mismatch. Use complete category-message coverage for the intended language and explicitly
use that same language for both rule selection and message lookup; an override alone does not disable
the ordinary lookup fallback chain.

Both helpers require a finite JavaScript number. `NaN`, infinities, numeric strings, and other
non-number inputs throw `RangeError`, with no numeric string coercion. Units and native `Intl`
options retain native validation and coercion rather than a separate package allowlist. Translator
methods log the original error through `relative-time-format-failed` or `plural-select-failed`,
respectively, then rethrow that same error. Standalone helpers throw without translator logging.

Locale support and exact results depend on the host's `Intl` implementation and locale data, not on
the translation catalog or its fallback policy. Relative-time strings/parts and plural helpers cache
only calls with omitted/undefined options, using package-owned defaults and bounded per-family caches.
Every supplied options object, including `{}`, bypasses those caches: a Proxy can report ordinary
data-property descriptors while returning different values or throwing on native reads. Passing the
original object to Intl preserves native getter/coercion order, inherited/non-enumerable options and
unknown-option non-reading, rather than eagerly snapshotting fields. Other formatter families retain
their documented snapshot/cache policies. These helpers remain DOM-free and add no runtime
dependencies or DOM markers.

## Logging

No logging occurs by default. Supply a structured callback to adapt diagnostics to any logging
facility:

```ts
const translator = new Translator({
  logger(entry) {
    appLogger[entry.level](entry.message, {
      component: entry.component,
      event: entry.event,
      ...entry.details,
      error: entry.error,
    });
  },
});
```

Entries contain a stable `event`, severity, package component, message, optional details, and an
optional original error. Consumer logger failures are ignored and never alter translation
behavior. Pass the same logger to `bindTranslator()` to receive binding and extension diagnostics,
or replace the translator logger later with `setLogger()`.

Log entries and their array/plain-record detail containers are detached and deeply frozen. Opaque
objects, including the optional original `error`, retain their identity and are not copied or frozen.

Missing-translation diagnostics include `additionalFallbackLanguages` in their details only when
the configured additional list is nonempty. With no extras, existing diagnostic details are unchanged.

Logger callbacks run synchronously. Returned promises are not awaited; their rejections are silently
ignored like synchronous logger exceptions, without recursive diagnostics or unhandled rejections.

Logger details may contain keys, import issue data, URL lists, or original errors. Apply the same
data-handling policy used for other application diagnostics.

## DOM Binding

```ts
import { bindTranslator } from "@unilarva/translator/dom";

const binding = bindTranslator(translator, document.documentElement, {
  updateDocumentLanguage: true,
  updateDocumentDirection: true,
  logger,
});

const counter = document.querySelector("[data-i18n='penny-count']")!;
binding.setValues(counter, { count: 5 });
binding.setValues(counter, { count: 6 });
binding.clearValues(counter);
binding.update(newlyInsertedPanel);
binding.dispose();
```

The binding performs an initial update and automatically updates its scope after language changes
and, by default, effective catalog changes. Set `updateOnCatalogChange: false` for manual catalog
refresh with `update()`, without disabling automatic language updates.
`update(root)` includes the supplied root element and its descendants. A matched descendant that
is outside the scan root when its turn comes is skipped, including its translation markers and
extension callbacks. `updateElement(element)` updates only that element, even outside the binding's
scope. `dispose()` removes its language and optional catalog and registry subscriptions; it does not
remove translated text.

Fallback-policy changes emit no existing change events. After changing the primary or additional
fallbacks, call `binding.update()` even when `updateOnCatalogChange` is enabled.

`updateDocumentDirection` defaults to `false`, independently of `updateDocumentLanguage`. When
enabled, it writes the owning document's `html.dir` using the exact active canonical language's
registry entry: `direction ?? "ltr"`. An unregistered active language also uses `"ltr"`. There is
no script detection, progressive-subtag lookup, or translation fallback chain: an active `ar-EG`
does not inherit direction from an `ar` entry.

Direction refreshes on the initial update, manual updates, language updates, and registry changes,
even when `updateOnCatalogChange` is `false`. The registry subscription is released on disposal.
This is document-level direction only, not per-string bidi isolation or CSS mirroring; applications
own those concerns.

Refreshes leave enabled `lang` and `dir` attributes alone when they already match the desired values.
Ordinary and Intl text rendering also preserve a matching single text node (or an already empty
target for empty output). A refresh may therefore produce no mutation records. Use translator
subscriptions for language or catalog notifications, not a `MutationObserver` on rendered output.
Matching custom extension callbacks still run on refresh for elements in scope.

Ordinary content updates and extension callbacks are skipped on `script` and `style` elements,
including SVG elements: their text is an active code/style sink, not inert display text. Safe textual
attribute markers can still update those elements. Failed factory initialization removes any
installed subscriptions and DOM listeners before rethrowing, so callers can safely correct the
configuration and retry.

The missing-translation `throw` policy is deliberately fail-fast for ordinary DOM scans: a failed
lookup on an element still in scope stops that scan, and earlier elements may already have updated.
Automatic subscriber failures are isolated from other subscribers, not converted into per-element
missing-value recovery. Prefer a nonthrowing missing policy when a production binding must update
every ordinary element.

`setValues(element, values)` stores a detached snapshot for that element and updates it immediately.
Later automatic language or catalog updates render the selected translation with the same values, so
the application does not need its own language-change listener. Call `setValues()` again when the
dynamic values change. `clearValues(element)` removes the snapshot and immediately renders without
lookup values. Element-scoped storage uses weak references, allowing different instances of the same
translation key to hold different values without retaining removed elements.

### Native Language Select

`bindLanguageSelect()` connects an existing single-value native `HTMLSelectElement` to the active
language and registry. Selects with `multiple` are rejected because one translator has one active
language:

```html
<label>
  Language
  <select id="language"></select>
</label>
```

```ts
import { bindLanguageSelect } from "@unilarva/translator/dom";

const selectBinding = bindLanguageSelect(
  translator,
  document.querySelector<HTMLSelectElement>("#language")!,
);

// When the owning UI is destroyed:
selectBinding.dispose();
```

Population defaults to `true`. The binding owns all options and updates them from the registry.
If the ordered list of language tags is unchanged, it updates labels in place. Registry changes and
`update()` remove any native `label` attribute on generated options, including the temporary option,
so the browser uses the generated text. Labels use `nativeName`, then the canonical code. To override
that text, set `label: "code"` or supply a formatter callback instead of editing the option's `label`
attribute. Each option receives its canonical tag as its value. Consumer code owns the surrounding
label, styles, persistence, browser-language detection, URLs, and which entries it adds to the registry.

For uppercase UI codes such as `EN`, `FI`, and `SV`, opt in with a formatter:

```ts
const selectBinding = bindLanguageSelect(translator, select, {
  label: language => language.code.toUpperCase(),
});
```

`"code"` alone preserves canonical casing. A formatter returning a string changes only the display
text and also applies to unregistered active languages. See [Language Labels](#language-labels) for
formatters that specify the language or direction of the displayed text.

The binding calls `setLanguage()` for non-empty user selections and updates the selection after
external language changes. With population enabled, an unregistered active language gets a selected
temporary option appended after the registry options. Its label uses the same strategy with only
`{ code }` metadata: native-name labels fall back to the code, while custom formatters still run.
The temporary option is removed when the active language changes and replaced with a registry option
if that language is registered; no registry entry is created by the binding. Setting a select value
programmatically does not change the translator until a `change` event is dispatched.

For consumer-owned options, disable population:

```ts
const selectBinding = bindLanguageSelect(translator, select, { populate: false });
```

In this mode the binding never adds, removes, or relabels options. It only synchronizes the selected
option and forwards valid non-empty changes. Option values may contain canonicalizable language tags,
such as `EN_us`; comparison uses canonical tags without rewriting the values. Invalid tags are ignored.
If several option values normalize to the same language, the first matching option is selected.
If no option matches the active language, the selection is cleared (`selectedIndex` is `-1`).
`update()` performs an explicit synchronization in either mode. `dispose()` removes both translator
subscriptions and the DOM listener without altering the select.

Both language-control factories accept an optional `logger` for diagnostics such as ignored invalid
choice tags or malformed choice elements. Logger failures remain isolated.

Language controls follow the active language and registry, not the translation fallback chain;
configuring additional fallbacks neither adds choices nor changes the selected language.

### Details Language Dropdown

`bindLanguageDetails()` connects a consumer-styled native `<details>` disclosure to the same active
language and registry state. It requires a direct-child summary, a current-language marker, and a
choice-container marker owned by that control, not by a nested details control:

```html
<details id="language-details">
  <summary>
    Language:
    <span data-i18n-language-current></span>
  </summary>
  <div data-i18n-language-options></div>
</details>
```

```ts
import { bindLanguageDetails } from "@unilarva/translator/dom";

const languageDetails = document.querySelector<HTMLDetailsElement>("#language-details")!;
const detailsBinding = bindLanguageDetails(translator, languageDetails, {
  choiceClass: "button dropdown-item",
  choiceLabel: "code",
  currentLabel: "code",
});

// When the owning UI is destroyed:
detailsBinding.dispose();
```

Population defaults to `true`. The binding owns the choice container and refreshes it from the
registry. Generated choices are native `button` elements with canonical `data-i18n-language`
attributes. `choiceClass` supplies consumer presentation classes. Choice
labels use `nativeName`, then the canonical code; set `choiceLabel: "code"` to show codes for every
generated choice instead. A formatter callback can implement application rules for individual
entries.

The current summary label also uses the native name by default. Set `currentLabel: "code"` or supply
a formatter to change it. For an unregistered active language, the same strategy receives only
`{ code }`, with optional metadata absent: native-name labels fall back to the code, while custom
formatters still run. To display uppercase codes in both the generated choices and current summary,
configure both formatters:

```ts
const detailsBinding = bindLanguageDetails(translator, languageDetails, {
  choiceLabel: language => language.code.toUpperCase(),
  currentLabel: language => language.code.toUpperCase(),
});
```

As with the select, uppercasing is opt-in and changes display text only, not canonical language codes
or `lang` attributes. The active choice remains clickable and carries
`aria-current="true"` so consumer CSS can distinguish it; set
`hideCurrent: true` only when the current choice should be omitted.

Activating an accepted choice prevents the button's default action (including form submission),
changes the translator language, closes the disclosure, and returns focus to its summary.
The helper deliberately uses ordinary disclosure and button semantics rather than ARIA
`menu` roles, which would require a different keyboard interaction model. Label-only refreshes
keep the same buttons without moving focus. If a changed choice list must be rebuilt, focus is
restored to the same language when available. If a focused choice is removed or hidden, focus goes
to the summary.

These focus guarantees also apply when the control is inside a shadow root. Each binding handles
only native button choices within its marked choice container whose nearest details control is its
own. Nested language controls do not activate or restyle one another's choices.

For consumer-owned buttons, use `populate: false` and place canonicalizable language tags in
`data-i18n-language`. Set `type="button"` explicitly so the choices cannot submit an enclosing form
before binding or after disposal. The binding does not rewrite consumer button types or cancel
default actions for ignored or unrelated choices. It synchronizes only the current label, button
visibility, and `aria-current` state. `update()` synchronizes explicitly, while `dispose()` removes
the click and translator subscriptions without changing the markup.

Tags are canonicalized consistently for activation and current-choice comparisons, without
rewriting consumer attributes. Invalid tags and non-button choices are ignored rather than changing
the language.

The default `attributePrefix` is `i18n`, matching `bindTranslator()`. A custom prefix changes the
complete details marker set: `attributePrefix: "preview"` uses `data-preview-language-current`,
`data-preview-language-options`, and generated or consumer-owned `data-preview-language` choices.

### Language Labels

Keep native names such as `Suomi`, `English`, and `العربية` in the picker so people can recognize
their language even when the rest of the page is unfamiliar. The binding does not translate the
surrounding heading or label. Choose a stable heading or another recognizable cue for your app.

Native-name labels use the choice's tag and use its registered `direction`, or `dir="auto"` when
no direction is registered. Code labels and string formatters keep the choice's tag and do not infer
direction. If the formatter uses a different language from the choice, return a
`TranslatorLanguageLabelText` object instead:

```ts
const binding = bindLanguageSelect(translator, select, {
  label: language => ({
    text: language.englishName || language.code,
    lang: "en",
    dir: "ltr",
  }),
});
```

For example, this labels the `fi` option “Finnish” and tags that text as English. Selecting it
still activates `fi`. `lang` is optional and defaults to the choice tag; an explicit tag is
canonicalized. `dir` can be `"ltr"`, `"rtl"`, or `"auto"`; omit it to use ordinary HTML direction
behavior. Text is never interpreted as HTML. The details options `choiceLabel` and `currentLabel`
accept the same format. On the current-label marker, an authored `dir` takes precedence over the
built-in direction; an explicit formatter `dir` can override it until the formatter stops supplying
one. Disposing a details binding leaves the rendered label intact. Rebinding the same marker
does not treat its previous rendered direction as authored. If you change or remove `dir` between
bindings, the new binding uses that edit instead. Labels and metadata on consumer-owned choices
(`populate: false`) are not changed.
Generated choice formatters run on initialization and registry or manual refresh. If their output
depends on other application state, call `update()` after that state changes.

### Multiple Language Controls

Any number and combination of select and details bindings may share one `Translator`. Each binding
subscribes independently to active-language and registry changes. A choice made through one control,
an external `setLanguage()` call, or later registry mutation synchronously updates all live
bindings. Disposing one binding does not affect the others.

### Scoped And Nested Bindings

Every binding owns only its supplied root and reacts only to its own `Translator`. Bind the main
translator to the document for application-wide translation, or bind a translator to any subtree
for an independently selected language.

When roots overlap, use a distinct `attributePrefix` for the nested binding. The prefix changes its
complete marker namespace: `preview` produces `data-preview`, `data-preview-title`,
`data-preview-aria-label`, and the other documented marker suffixes. The outer binding then ignores
the nested markers, so both translators may safely contain identical key names.

```html
<h1 data-i18n="title"></h1>

<section id="preview">
  <h1 data-preview="title"></h1>
</section>
```

```ts
import { Translator } from "@unilarva/translator";
import { bindTranslator } from "@unilarva/translator/dom";

// appTranslator already contains the application's translations and language metadata.
const previewTranslator = new Translator({ language: "pt" });
previewTranslator.copyFrom(appTranslator, { fallbackLanguage: true });

const appBinding = bindTranslator(appTranslator, document.documentElement, {
  updateDocumentLanguage: true,
});
const previewRoot = document.querySelector<HTMLElement>("#preview")!;
previewRoot.lang = previewTranslator.getLanguage();
const unsubscribePreviewLanguage = previewTranslator.subscribe(({ language }) => {
  previewRoot.lang = language;
});
const previewBinding = bindTranslator(previewTranslator, previewRoot, {
  attributePrefix: "preview",
});

appTranslator.setLanguage("fi"); // App title changes; preview stays Portuguese.
previewTranslator.setLanguage("en"); // Only the preview changes.
```

The copy includes registered language metadata and, here, explicitly opts into the app's fallback
language while preserving the preview's active language. Later app changes do not propagate into
the preview. Call `previewTranslator.copyFrom(appTranslator)` again to merge updated data, or pass
`mode: "replace"` to also remove data absent from the app; neither changes the preview's language
settings by default. See [copying between translators](#copying-between-translators) for all options.
On teardown, dispose both DOM bindings and call `unsubscribePreviewLanguage()`.

Bindings on disjoint roots can reuse the same prefix because neither scan reaches the other root.
Nested or otherwise overlapping roots should not reuse a prefix: both bindings would match and write
the same elements. Enable `updateDocumentLanguage` and `updateDocumentDirection` only for the binding
that owns the corresponding document state; a localized preview should manage its own root `lang`
and `dir` attributes. Both options target the owning document's HTML element, not the binding root.

DOM extensions have their own marker selectors. When the nested binding uses a prefix different from
the outer binding, configure its built-in extensions to match that nested prefix. In this example,
the outer namespace is `i18n`, while the nested binding and both nested extensions use `preview`:

```ts
bindTranslator(previewTranslator, previewRoot, {
  attributePrefix: "preview",
  extensions: [
    intlDomExtension({ attributePrefix: "preview" }),
    richTextDomExtension({ attributePrefix: "preview", renderers }),
  ],
});
```

Keep the binding on a document or another persistent container. Normal root scans do not enter
`<template>` contents, but explicitly passing `template.content` or a cloned `DocumentFragment` to
`update()` translates that fragment before insertion. Inserting a fragment moves its children and
leaves the fragment empty, so a binding created on the fragment itself cannot follow the moved
nodes. Once inserted below a persistent binding root, later language changes update them normally.
Shadow roots are supported as binding and update scopes.

```ts
const binding = bindTranslator(translator, document.body);
const template = document.querySelector<HTMLTemplateElement>("#translated-card")!;
const fragment = template.content.cloneNode(true) as DocumentFragment;

binding.update(fragment);
document.querySelector("#cards")!.append(fragment);

translator.setLanguage("fi"); // Updates the inserted card through the body binding.
```

### Markers

```html
<span data-i18n="greeting"></span>
<button data-i18n="save" data-i18n-attrs="title,aria-label"></button>
<button data-i18n-title="save" data-i18n-aria-label="save">
  <svg><!-- Application-owned icon. --></svg>
</button>
<img data-i18n-alt="cover.alt" src="/validated-cover.jpg" alt="" />
```

- `data-i18n` renders plain text through `textContent`, replacing child markup even if its text matches.
- `data-i18n-attrs` applies the same key to comma- or whitespace-separated allowlisted attributes
  in addition to content. Without a non-empty `data-i18n` key, the binding ignores the shared list
  and emits an `invalid-dom-marker` warning if a DOM logger is configured. This also applies to
  custom prefixes.
- `data-i18n-title`, `data-i18n-aria-label`, `data-i18n-placeholder`, and `data-i18n-alt` support
  distinct keys and attribute-only elements. Explicit markers win over `data-i18n-attrs`.
- The default shared-attribute allowlist is `title`, `aria-label`, `placeholder`, and `alt`.
- `additionalTranslatedAttributes` can opt into the known inert textual attributes
  `aria-description`, `aria-placeholder`, `aria-roledescription`, and `aria-valuetext`.
- Identifiers, form and navigation behavior, event handlers, styles, and URL-bearing attributes are
  never accepted by the built-in binding.

Without element values, built-in DOM markers leave `{name}` placeholders unchanged. Values installed
through `binding.setValues()` apply to content, explicit translated attributes, shared translated
attributes, and DOM extensions. Import-time `replacements` need no special DOM handling because they
are already part of every stored language.

## Formatting Extension

Formatting markers are opt-in:

```ts
import { bindTranslator, intlDomExtension } from "@unilarva/translator/dom";

const binding = bindTranslator(translator, document.documentElement, {
  extensions: [intlDomExtension()],
});
```

```html
<span data-i18n-number="1234.5"></span>
<span
  data-i18n-currency="12"
  data-i18n-currency-code="EUR"
  data-i18n-minimum-fraction-digits="0"
></span>
<span data-i18n-date="2026-09-30" data-i18n-year="2-digit"></span>
<span data-i18n-time="09:30"></span>
<span data-i18n-weekday="0" data-i18n-weekday-width="short"></span>
```

The same `intlDomExtension()` supports these single markers and complete endpoint pairs:

| Kind             | Single value         | Range start                      | Range end                      |
| ---------------- | -------------------- | -------------------------------- | ------------------------------ |
| Number           | `data-i18n-number`   | `data-i18n-number-range-start`   | `data-i18n-number-range-end`   |
| Currency         | `data-i18n-currency` | `data-i18n-currency-range-start` | `data-i18n-currency-range-end` |
| Calendar date    | `data-i18n-date`     | `data-i18n-date-range-start`     | `data-i18n-date-range-end`     |
| Clock time       | `data-i18n-time`     | `data-i18n-time-range-start`     | `data-i18n-time-range-end`     |
| Weekday          | `data-i18n-weekday`  | `data-i18n-weekday-range-start`  | `data-i18n-weekday-range-end`  |
| Datetime instant | None                 | `data-i18n-datetime-range-start` | `data-i18n-datetime-range-end` |

```html
<span data-i18n-number-range-start="1000" data-i18n-number-range-end="2000"></span>
<span
  data-i18n-currency-range-start="8"
  data-i18n-currency-range-end="12"
  data-i18n-currency-code="EUR"
></span>
<span
  data-i18n-date-range-start="2026-09-30"
  data-i18n-date-range-end="2026-10-02"
  data-i18n-date-style="long"
></span>
<span
  data-i18n-time-range-start="09:00"
  data-i18n-time-range-end="17:00"
  data-i18n-time-style="short"
></span>
<span data-i18n-weekday-range-start="4" data-i18n-weekday-range-end="0"></span>
<span
  data-i18n-datetime-range-start="2026-09-30T23:30Z"
  data-i18n-datetime-range-end="2026-10-01T04:00:00+03:00"
  data-i18n-time-zone="Europe/Helsinki"
></span>
```

An element must select **exactly one single-value kind or one complete range pair**. A pair is one
kind, not two independent values. Missing or empty endpoints, orphan ends, mixed range families,
multiple singles, and any single-plus-range combination are errors. Both start and end attributes
participate in matching, so an end-only range is diagnosed. Option attributes alone do not create a
formatting target. Validation/formatting failures leave that element's existing content unchanged,
are reported through the binding logger, and do not prevent valid sibling targets from updating.

Number/currency values use nonblank finite Number-compatible strings at this DOM boundary (unlike
the number-only core APIs). Calendars require strict valid `YYYY-MM-DD`, never timestamps. Clocks
require `HH:MM` or `HH:MM:SS`; reversed clock ranges fail, with no overnight inference. Calendar
ranges also reject reversed endpoints. Weekdays use Monday-zero indices `0` through `6`; descending
pairs wrap forward through Sunday, and equal endpoints mean one weekday, not a whole week.

Options are shared between singles and ranges; there are no range-only option spellings:

| Attribute                                                                 | Applies to                                               | Contract                                                                                                                                 |
| ------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `data-i18n-format-language`                                               | All kinds                                                | Overrides the active formatting language, not translation fallback.                                                                      |
| `data-i18n-currency-code`                                                 | Currency                                                 | Required three-letter currency identifier.                                                                                               |
| `data-i18n-minimum-fraction-digits` / `data-i18n-maximum-fraction-digits` | Validated for all kinds; applied only to number/currency | Unsigned decimal integer strings `0` through `20`, including leading zeros.                                                              |
| `data-i18n-year`                                                          | Calendar date                                            | `numeric` or `2-digit`; incompatible by presence with `date-style`; forbidden by presence on datetime.                                   |
| `data-i18n-weekday-width`                                                 | Weekday                                                  | `long`, `short`, or `narrow`; default `long`.                                                                                            |
| `data-i18n-date-style`                                                    | Calendar date, datetime                                  | Exact `full`, `long`, `medium`, or `short`; datetime default `medium`.                                                                   |
| `data-i18n-time-style`                                                    | Clock time, datetime                                     | Clock: exact `short` or `medium`, replacing component/seconds defaults. Datetime: `full`, `long`, `medium`, or `short`, default `short`. |
| `data-i18n-time-zone`                                                     | Datetime                                                 | Required nonblank output zone supported by host Intl; forbidden by presence on calendar, clock, and weekday.                             |

Style tokens are case-sensitive and untrimmed; empty, blank, padded, and unknown tokens fail.
Calendar `date-style` and legacy `year` are mutually exclusive by **attribute presence**, including
empty attributes. Without a style, calendars retain numeric year/month/day defaults; clocks retain
hour/minute defaults plus seconds when the single value or either range endpoint explicitly supplies
seconds, including `:00`. Clock `time-style="short"` omits seconds and `"medium"` includes them,
replacing those defaults. Calendar styles and clock styles apply equally to singles and ranges.

Calendar targets forbid `time-style` and `time-zone`; clock targets forbid `date-style` and
`time-zone`; weekday targets forbid both styles and `time-zone`. These prohibitions also use
presence, including empty attributes. Number/currency targets **ignore and do not read** all three
new temporal options, even malformed ones. Fraction markers retain their legacy validation for every
kind: blanks, whitespace, signs, exponents, and hexadecimal notation fail, even on a temporal target
where fractions are not applied. This `0`-`20` limit is narrower than some newer Intl implementations.
Other legacy kind-specific attributes retain their existing reads only for their own kind; unrelated
legacy options do not become new validation errors, except datetime's explicit `year` prohibition.

### Datetime DOM Ranges

Only the complete `data-i18n-datetime-range-start` / `data-i18n-datetime-range-end` pair is supported,
not a single datetime marker. Each endpoint accepts exactly this grammar (brackets denote optional
fields, and `f{1,3}` means one to three ASCII fraction digits):

```text
YYYY-MM-DDTHH:MM[:SS[.f{1,3}]](Z|+HH:MM|-HH:MM)
```

Use ASCII digits, fixed-width fields, literal punctuation and uppercase `T`/`Z`. No whitespace
anywhere, lowercase, trailing junk, signed/expanded years, date-only values, zone-less timestamps or
natural-language dates are accepted. Wall years must be `0001` through `9999`, with valid proleptic
Gregorian month/day fields, including the divisible-by-4/100/400 leap-year rules. Hours are `00`-`23`
and minutes/seconds `00`-`59`: no `24:00`, leap seconds or overflow normalization. Omitted seconds
are zero. Fractions require explicit seconds and exactly 1-3 digits, right-padded to milliseconds
(`.1` is 100 ms, `.12` is 120 ms), never rounded or truncated.

Numeric offset hours are `00`-`23` and minutes `00`-`59`, through magnitude `23:59`. Both `+00:00`
and `-00:00` mean UTC, not an unknown-offset sentinel. These numeric offsets identify instants, not
necessarily geographical zones. After validating wall fields, the private parser subtracts the
signed offset from the UTC-anchored fields. The converted instant may cross the input day/year
bounds, including years outside `0001`-`9999`. Endpoints may use different offsets; ordering is by
converted instant, with reversed pairs rejected and equal pairs retaining native range behavior.

`data-i18n-time-zone` is required: a primitive nonblank string supported by host Intl, passed without
DOM trimming or normalization. Missing, blank or unsupported zones fail without fallback. The output
zone is never inferred from the browser/host, locale, translator language or endpoint offsets.
Prefer a named IANA zone for locations with seasonal rules.

DOM datetime always supplies **both** `dateStyle` and `timeStyle`: absent `date-style` means `medium`,
absent `time-style` means `short`. Each exact, untrimmed, case-sensitive `full`/`long`/`medium`/`short`
token replaces only its own default. Supplying only `date-style="long"` still includes short time;
supplying only `time-style="medium"` still includes medium date. This differs intentionally from
core datetime APIs, where one explicit style replaces both defaults and can project date-only or
time-only output. Legacy `year` is forbidden by attribute presence, even empty. Other unrelated
legacy options remain ignored/not read; fraction markers are still validated for every kind.

Parsing is private to this DOM adapter, which delegates Dates to `formatDateTimeRange()`. There is
no public timestamp parser, and no widening of core Date-only datetime inputs or calendar/clock
string grammars. Resolving local editor fields into instants, DST gaps/overlaps and scheduling remain
application-owned.

Values come from attributes, not catalog keys or interpolation values. Each range delegates to its
matching Translator range method and renders the **one native range string** as plain text.
Single values and ranges preserve a matching text node but replace child markup even if its text matches.
Native punctuation, spacing, shared fields/affixes, and equal/rounded-equal behavior are preserved;
there is no custom separator, HTML interpretation, parts mode, or generated part elements. Use core
parts APIs with an application-owned renderer when structured output is needed.

Every value, endpoint, and option marker supports a custom prefix. The extension and binding prefixes
are configured independently; configure both when they should share a prefix:

```ts
const binding = bindTranslator(translator, root, {
  attributePrefix: "preview",
  extensions: [intlDomExtension({ attributePrefix: "preview" })],
});
```

```html
<span
  data-preview-datetime-range-start="2026-09-30T23:30Z"
  data-preview-datetime-range-end="2026-10-01T01:00Z"
  data-preview-time-zone="Europe/Helsinki"
  data-preview-date-style="long"
  data-preview-time-style="medium"
></span>
```

Initial, manual, language, and enabled catalog refreshes reuse the ordinary binding lifecycle.
Call `binding.update()` after editing markers or inserting targets; there is no mutation observer.
Disposal stops later updates. Script/style exclusions, prefix ownership, and template/fragment/shadow
root boundaries remain those of the binding. There are no single-datetime, relative-time,
plural-selection, or parts-rendering DOM markers.

## Semantic Rich Translations

Rich translations use named semantic tokens without HTML attributes:

```json
{
  "translator-i18n": {
    "multilingual-data": {
      "museum.more-info": {
        "en": "Read more on the <website>museum website</website>.",
        "fi": "Lue lisää <website>museon verkkosivuilta</website>."
      }
    }
  }
}
```

The consumer explicitly maps every admitted token to a DOM node and owns all resulting attributes
and URLs:

```ts
import { bindTranslator, richTextDomExtension } from "@unilarva/translator/dom";

const richText = richTextDomExtension({
  renderers: {
    website(children, { document }) {
      const link = document.createElement("a");
      link.href = validatedMuseumUrl;
      link.appendChild(children);
      return link;
    },
    strong(children, { document }) {
      const strong = document.createElement("strong");
      strong.appendChild(children);
      return strong;
    },
  },
});

bindTranslator(translator, document.documentElement, {
  extensions: [richText],
});
```

```html
<p data-i18n-rich="museum.more-info"></p>
```

Only exact, balanced token names with configured renderers are interpreted. Token-like text with
attributes or self-closing syntax remains literal text, not HTML. The parser requires an array of
approved string tag names and rejects unknown exact tokens, unbalanced nesting, and nesting deeper
than 256 tags. Translation tokens cannot create attributes. `translateRichText()` accepts lookup-time
`values`; interpolation is applied to
parsed text nodes, so an interpolated `<script>` string remains text. Values installed with
`binding.setValues()` are also supplied to `richTextDomExtension()` and consumer extensions through
`TranslatorDomExtensionContext.values`. If parsing or a renderer fails, the DOM extension falls back
to the ordinary translated string through `textContent` and logs the failure.

Renderer callbacks must synchronously return a DOM node; do not pass an `async` renderer. An accidental
promise is not rendered or awaited: its rejection is observed for diagnostics and the rendering
failure uses the ordinary text fallback. This does not provide asynchronous rendering support.

The root entry exports `parseRichText()` and `translateRichText()` for applications that render
the semantic node tree themselves, including SSR. These functions do not serialize HTML or escape
for an output context; the final renderer owns that responsibility.

```ts
import { parseRichText, translateRichText } from "@unilarva/translator";

const nodes = translateRichText(translator, "museum.more-info", {
  language: "fi",
  allowedTags: ["website"],
});

const example = parseRichText("Hello <strong>{name}</strong>", ["strong"], { name: "Ada" });
// [
//   { type: "text", value: "Hello " },
//   { type: "tag", name: "strong", children: [{ type: "text", value: "Ada" }] },
// ]
```

Walk `nodes` using an application-owned renderer that admits the same token names as the browser
renderer. Never serialize arbitrary token names or interpolate text nodes into HTML without escaping.
Unlike the DOM extension's text fallback, the core parser throws for invalid exact token structure.

## Custom DOM Extensions

`TranslatorDomExtension` adds explicit selectors and consumer-defined update callbacks to the
binding lifecycle. Extensions receive the translator and structured log function, run during the
initial update, language changes, enabled catalog updates, and targeted subtree updates, and are isolated so one callback
failure does not stop other elements.

Selectors must be valid, element-local CSS selectors. Scope-dependent `:scope` selectors are rejected
at construction because discovery and targeted element updates cannot share their root-relative
meaning. Extension callbacks are synchronous: do not pass an `async` function. Accidentally returned
promises are observed for rejection diagnostics, but are not awaited and have no ordering,
cancellation, or post-disposal update guarantee.

```ts
import type { TranslatorDomExtension } from "@unilarva/translator/dom";

const statusExtension: TranslatorDomExtension = {
  selector: "[data-status-label]",
  update(element, { translator }) {
    const key = element.getAttribute("data-status-label");
    if (key) element.textContent = translator.translateKey(key);
  },
};
```

Extensions are privileged application code, not a sandbox. The built-in attribute restrictions do
not constrain what a custom callback can do. Validate selectors at development time and apply the
application's normal DOM and URL security rules inside every extension.

## Localized Resources

The built-in DOM binding deliberately does not assign translations to `src`, `href`, or other
URL-bearing attributes. Translate a stable resource identifier and let application code map it to
a validated URL:

```json
{
  "translator-i18n": {
    "multilingual-data": {
      "hero.image": {
        "en": "hero-en",
        "fi": "hero-fi"
      },
      "hero.alt": {
        "en": "People visiting the exhibition",
        "fi": "Ihmisiä näyttelyssä"
      }
    }
  }
}
```

```html
<img id="hero" data-i18n-alt="hero.alt" src="/images/hero-en.webp" alt="" />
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

This keeps deployment paths and URL validation in application code while the package translates
the resource's textual alternative. Only explicitly mapped identifiers can select a URL; unknown
identifiers leave the existing image unchanged. On teardown, call both `unsubscribeImage()` and
`unsubscribeImageCatalog()` to release the language-change and catalog-change subscriptions.

## Security Model

The package stores context-neutral strings. It does not sanitize arbitrary HTML because ordinary
translations are never treated as HTML in the first place.

The built-in DOM binding:

- assigns ordinary content through `textContent`;
- limits translated attributes to a fixed set of inert textual attributes;
- never assigns translated URLs, styles, event handlers, identifiers, or form/navigation behavior;
- skips content updates and extensions on active `script` and `style` text sinks;
- does not enter template contents during ordinary ancestor scans.

Semantic rich-text parsing recognizes only consumer-approved, attribute-free tokens. Consumer
renderers create every resulting node and therefore own element choice, attributes, classes,
behavior, and URL validation. Custom DOM extensions have the same application-level trust as any
other DOM code and are not restricted by the built-in binding policy.

The package does not impose catalog size limits, URL origin rules, or retry policies. Consumers of
untrusted or remote catalogs should constrain resource sizes and approved origins before import.

Server renderers must escape ordinary translations and rich-text text nodes for their final output
context. Do not pre-escape stored values: the correct escaping depends on where the application
eventually emits them.

## Public API Index

The root entry exports:

- `Translator` and `normalizeLanguageTag()`;
- `createTypedTranslate()` for opt-in [typed key wrappers](#typed-keys);
- standalone number, currency, calendar-date, clock-time, weekday, and relative-time formatters,
  plus `selectPlural()` returning `Intl.LDMLPluralRule`;
- `formatNumberToParts()`, `formatCurrencyToParts()`, `formatRelativeTimeToParts()`,
  `formatDateToParts()`, `formatTimeToParts()`, and `formatWeekdayToParts()`, also available as
  Translator methods, returning native mutable parts arrays;
- `formatNumberRange()`, `formatNumberRangeToParts()`, `formatCurrencyRange()`, and
  `formatCurrencyRangeToParts()`, also available as Translator methods, returning native range
  strings or mutable `Intl.NumberRangeFormatPart[]` with source metadata;
- `formatDateRange()`, `formatDateRangeToParts()`, `formatTimeRange()`, and
  `formatTimeRangeToParts()`, also available as Translator methods, returning native range strings
  or mutable `Intl.DateTimeRangeFormatPart[]` with source metadata;
- `formatWeekdayRange()` and `formatWeekdayRangeToParts()`, also available as Translator methods,
  for recurring contiguous forward weekday spans, returning native strings or mutable
  `Intl.DateTimeRangeFormatPart[]` with source metadata;
- `formatDateTime()`, `formatDateTimeToParts()`, `formatDateTimeRange()`, and
  `formatDateTimeRangeToParts()`, also available as Translator methods, for Date instants with
  required `DateTimeFormatOptions` containing an explicit `timeZone`;
- `RelativeTimeFormatOptions` and `PluralSelectOptions`, combining their native `Intl` options
  with `LocaleFormatOptions`;
- `parseRichText()` and `translateRichText()`;
- `TranslationCatalogChangeEvent`, `TranslatorCopyOptions`, and the TypeScript types used by translation bundles, language registries, imports, loading, logging,
  formatting, and semantic rich-text nodes.

The DOM entry exports:

- `bindTranslator()` and DOM binding option, binding, context, and extension types;
- `bindLanguageSelect()` and its option and binding types;
- `bindLanguageDetails()` and its option and binding types;
- `intlDomExtension()` and its options;
- `richTextDomExtension()` and its renderer, context, and options types.

Use package-generated TypeScript declarations for the complete signatures. The exports map is the
compatibility boundary; unexported source and `dist/` modules are internal.
