# `@unilarva/translator`

<p align="center">
  <img
    src="./assets/icons/unilarva-translator-logo-adaptive.svg"
    alt="@unilarva/translator logo"
    width="160"
  >
</p>

Load translations from JavaScript or JSON, look up messages by key, and switch languages at runtime.
`@unilarva/translator` works without a framework or runtime dependencies. Use it in browsers,
servers, and workers, or add the optional browser binding to translate existing markup.

## Quick Start

```sh
npm install @unilarva/translator
```

Create a translator and import a small catalog. In `multilingual-data`, each message key contains
its translations by language. The `translator-i18n` wrapper is required.

```ts
import { Translator } from "@unilarva/translator";

const translator = new Translator({
  language: "fi",
  fallbackLanguage: "en",
  missingTranslationPolicy: "key",
});

const report = translator.importTranslations({
  "translator-i18n": {
    "multilingual-data": {
      greeting: { en: "Hello {name}", fi: "Hei {name}" },
    },
  },
});
if (report.issues.length) console.warn("Translation import issues", report.issues);

translator.translateKey("greeting", { values: { name: "Ada" } }); // "Hei Ada"
```

The package is ESM-only. Use an ES2022-capable runtime with `Intl`, or Node.js 22.13.0 or newer.
See the [TypeScript setup](./USAGE.md#setup-and-entry-points) for the required libraries. No catalog
build step is needed.

## Browser Binding

To render the greeting and offer a language choice, add this markup:

```html
<label>
  Language
  <select id="language"></select>
</label>
<p id="greeting" data-i18n="greeting"></p>
```

Continue in the same module as the quick start, using a bundler or another setup that resolves npm
imports. Run the binding after the markup exists.

```ts
import { bindLanguageSelect, bindTranslator } from "@unilarva/translator/dom";

translator.addLanguage({ code: "fi", nativeName: "Suomi" });
// English is registered by default. Registrations supply picker choices, not translations.
const binding = bindTranslator(translator, document.documentElement, {
  updateDocumentLanguage: true,
});
const languageSelect = bindLanguageSelect(
  translator,
  document.querySelector<HTMLSelectElement>("#language")!,
);

const greeting = document.querySelector("#greeting")!;
binding.setValues(greeting, { name: "Ada" }); // "Hei Ada"

// Call this when the owning UI is destroyed.
function disposeTranslations() {
  languageSelect.dispose();
  binding.dispose();
}
```

Pick **English** to see `Hello Ada` and update `<html lang>` to `en`. The binding renders plain
text, not HTML. For translated attributes, rich text, or markup added after setup, see the
[browser guide](./USAGE.md#dom-binding).

## Is It A Fit?

Use this package if you want runtime catalogs, language fallbacks, and locale-aware formatting
while keeping control of rendering and language selection. It does not provide ICU MessageFormat,
source key extraction, or framework components.

## Next Steps

- [Load JSON catalogs](./USAGE.md#loading-files), including files loaded on demand when a user selects
  a language.
- [Type-check translation keys](./USAGE.md#typed-keys) or
  [format dates, numbers, and more](./USAGE.md#locale-formatting).
- Browse the full [usage guide](./USAGE.md) or the [maintainer architecture](./ARCHITECTURE.md).

The package is pre-1.0. Pin the version you integrate with and check the
[changelog](./CHANGELOG.md) before upgrading. If your package registry viewer doesn't resolve
relative links, use the guides included with your installation or browse the matching release tag
in the [GitHub repository](https://github.com/unilarva/translator/tags).

## License

Copyright © 2020-2026 Lari Natri. [Apache License, Version 2.0](./LICENSE).
