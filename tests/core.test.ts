// SPDX-FileCopyrightText: 2020-2026 Lari Natri <lari.natri@iki.fi>
// SPDX-License-Identifier: Apache-2.0

/**
 * Package-private tests for catalog validation, lookup, snapshots, and notifications.
 * @packageDocumentation
 * @module core.test
 * @author Lari Natri
 */

import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createTypedTranslate, Translator, translateRichText } from "../src/index.ts";
import type { TranslationCatalogChangeEvent, TranslatorCopyOptions } from "../src/index.ts";
import { interpolate } from "../src/interpolation.ts";
import type {
  LanguageChangeEvent,
  LanguageRegistryChangeEvent,
  TranslationLoadOptions,
  TranslatorLogEntry,
} from "../src/types.ts";

test("additional fallbacks expand each tag in order after requested, active, and primary chains", () => {
  const translator = new Translator({
    language: "de-AT",
    fallbackLanguage: "en-GB",
    additionalFallbackLanguages: ["pt-BR", "en", "es-AR"],
    fallbackToAnyLanguage: false,
    missingTranslationPolicy: "key",
  });
  const chain = ["fr-CA", "fr", "de-AT", "de", "en-GB", "en", "pt-BR", "pt", "es-AR", "es"];
  for (let index = 0; index < chain.length; index++) {
    translator.setTranslation(
      "order",
      Object.fromEntries(chain.slice(index).map(tag => [tag, tag])),
    );
    assert.equal(translator.translateKey("order", { language: "fr-CA" }), chain[index]);
  }
  translator.setTranslation("order", { pt: "Portuguese", es: "Spanish" });
  assert.equal(translator.translateKey("order", { language: "invalid!" }), "Portuguese");
  translator.setAdditionalFallbackLanguages(["es-AR", "pt-BR"]);
  assert.equal(translator.translateKey("order"), "Spanish");
  translator.setFallbackLanguage("pt-PT");
  assert.equal(translator.translateKey("order"), "Portuguese");
  translator.setLanguage("es-MX");
  assert.equal(translator.translateKey("order"), "Spanish");
  translator.setLanguage("ja");
  translator.setFallbackLanguage("en");
  translator.setAdditionalFallbackLanguages([]);
  assert.equal(translator.translateKey("order"), "order");
});

test("additional fallback snapshots canonicalize, deduplicate, and preserve independent primary configuration", () => {
  const input = [" pt_br ", "PT-BR", "en_gb", "es"];
  const translator = new Translator({
    fallbackLanguage: "en-GB",
    additionalFallbackLanguages: input,
  });
  input.reverse();
  input.push("fi");
  const additional = translator.getAdditionalFallbackLanguages();
  const effective = translator.getFallbackLanguages();
  assert.deepEqual(additional, ["pt-BR", "en-GB", "es"]);
  assert.deepEqual(effective, ["en-GB", "pt-BR", "es"]);
  assert.ok(Object.isFrozen(additional));
  assert.ok(Object.isFrozen(effective));
  assert.throws(() => (additional as string[]).push("fi"), TypeError);
  translator.setFallbackLanguage("fi");
  assert.equal(translator.getFallbackLanguage(), "fi");
  assert.deepEqual(translator.getFallbackLanguages(), ["fi", "pt-BR", "en-GB", "es"]);
  assert.deepEqual(effective, ["en-GB", "pt-BR", "es"]);
  const setterInput = [" de_at ", "de-AT"];
  translator.setAdditionalFallbackLanguages(setterInput);
  setterInput[0] = "ar";
  assert.deepEqual(translator.getAdditionalFallbackLanguages(), ["de-AT"]);
  assert.deepEqual(additional, ["pt-BR", "en-GB", "es"]);
  translator.setAdditionalFallbackLanguages(runInNewContext('["pt_br", "pt-BR"]'));
  assert.deepEqual(translator.getAdditionalFallbackLanguages(), ["pt-BR"]);
  const defaults = new Translator();
  assert.deepEqual(defaults.getAdditionalFallbackLanguages(), []);
  assert.deepEqual(defaults.getFallbackLanguages(), ["en"]);
});

test("invalid additional chains are rejected before mutation, notification, or lookup changes", () => {
  const translator = new Translator({ additionalFallbackLanguages: ["fi"] });
  translator.setTranslation("value", { fi: "Retained" });
  let events = 0;
  translator.subscribe(() => events++);
  translator.subscribeCatalog(() => events++);
  translator.subscribeLanguages(() => events++);
  const sparse = new Array(2);
  sparse[1] = "fi";
  const invalid: [unknown, typeof TypeError | typeof RangeError][] = [
    [null, TypeError],
    [undefined, TypeError],
    ["fi", TypeError],
    [{ 0: "fi", length: 1 }, TypeError],
    [["ar", 1], TypeError],
    [["ar", null], TypeError],
    [["ar", new String("fi")], TypeError],
    [sparse, TypeError],
    [["ar", ""], RangeError],
    [["ar", "invalid!"], RangeError],
  ];
  for (const [languages, error] of invalid) {
    assert.throws(() => translator.setAdditionalFallbackLanguages(languages as string[]), error);
    if (languages !== undefined)
      assert.throws(
        () => new Translator({ additionalFallbackLanguages: languages as string[] }),
        error,
      );
    assert.deepEqual(translator.getAdditionalFallbackLanguages(), ["fi"]);
    assert.equal(translator.translateKey("value"), "Retained");
  }
  translator.setAdditionalFallbackLanguages(["ar"]);
  translator.setAdditionalFallbackLanguages([]);
  translator.setFallbackLanguage("de");
  assert.equal(events, 0);
});

test("additional fallback values precede arbitrary languages and retain empty-string and missing policies", () => {
  const translator = new Translator({ language: "ja", additionalFallbackLanguages: ["pt-BR"] });
  translator.setTranslation("value", { zh: "Arbitrary", pt: "Preferred" });
  assert.equal(translator.translateKey("value"), "Preferred");
  translator.setTranslation("value", { zh: "Arbitrary", pt: "" });
  assert.equal(translator.translateKey("value"), "");
  translator.setAdditionalFallbackLanguages([]);
  assert.equal(translator.translateKey("value"), "Arbitrary");
  const strict = new Translator({
    language: "ja",
    additionalFallbackLanguages: ["pt-BR"],
    fallbackToAnyLanguage: false,
    missingTranslationPolicy: "throw",
  });
  strict.setTranslation("value", { zh: "Arbitrary" });
  assert.throws(() => strict.translateKey("value"), /Missing translation/);
});

test("display-name fallback uses the requested and configured chains without an unrelated active language", () => {
  const translator = new Translator({
    language: "de",
    fallbackLanguage: "en-GB",
    additionalFallbackLanguages: ["pt-BR", "es-AR"],
  });
  translator.removeLanguage("en");
  translator.addLanguage({ code: "de", nativeName: "Active" });
  translator.addLanguage({ code: "pt", nativeName: "Portuguese" });
  translator.addLanguage({ code: "es", nativeName: "Spanish" });
  assert.equal(translator.getLanguageDisplayName(), "Active");
  assert.equal(translator.getLanguageDisplayName("fr-CA"), "Portuguese");
  translator.addLanguage({ code: "fr", nativeName: "Requested" });
  assert.equal(translator.getLanguageDisplayName("fr-CA"), "Requested");
  translator.addLanguage({ code: "en", nativeName: "Primary" });
  assert.equal(translator.getLanguageDisplayName("ar"), "Primary");
  translator.removeLanguage("en");
  translator.setAdditionalFallbackLanguages(["es-AR", "pt-BR"]);
  assert.equal(translator.getLanguageDisplayName("ar"), "Spanish");
});

test("copying additional fallback configuration is independent, exact, detached, and committed before events", () => {
  const source = new Translator({
    language: "ja",
    fallbackLanguage: "en-GB",
    additionalFallbackLanguages: ["pt-BR", "es"],
  });
  source.setTranslation("value", { pt: "Copied" });
  const target = new Translator({
    language: "fi",
    fallbackLanguage: "de",
    additionalFallbackLanguages: ["ar"],
  });
  target.copyFrom(source);
  assert.deepEqual(target.getAdditionalFallbackLanguages(), ["ar"]);
  target.copyFrom(source, { translations: false, languageMetadata: false, fallbackLanguage: true });
  assert.equal(target.getFallbackLanguage(), "en-GB");
  assert.deepEqual(target.getAdditionalFallbackLanguages(), ["ar"]);
  target.setFallbackLanguage("de");
  let events = 0;
  target.subscribe(() => {
    events++;
    assert.deepEqual(target.getFallbackLanguages(), ["de", "pt-BR", "es"]);
    assert.equal(target.translateKey("value"), "Copied");
  });
  target.copyFrom(source, {
    additionalFallbackLanguages: true,
    activeLanguage: true,
    mode: "replace",
  });
  assert.equal(events, 1);
  assert.equal(target.getFallbackLanguage(), "de");
  source.setAdditionalFallbackLanguages(["ar"]);
  assert.deepEqual(target.getAdditionalFallbackLanguages(), ["pt-BR", "es"]);
  target.copyFrom(new Translator(), {
    translations: false,
    languageMetadata: false,
    additionalFallbackLanguages: true,
  });
  assert.deepEqual(target.getAdditionalFallbackLanguages(), []);
  assert.throws(
    () => target.copyFrom(source, { additionalFallbackLanguages: "yes" as unknown as boolean }),
    TypeError,
  );
  assert.deepEqual(target.getAdditionalFallbackLanguages(), []);
});

test("missing diagnostics include additional configuration only when present, as an immutable snapshot", () => {
  const entries: TranslatorLogEntry[] = [];
  const translator = new Translator({ logger: entry => entries.push(entry) });
  translator.translateKey("missing");
  assert.deepEqual(entries.at(-1)?.details, {
    key: "missing",
    language: "en",
    fallbackLanguage: "en",
  });
  translator.setAdditionalFallbackLanguages(["pt_br"]);
  translator.translateKey("missing");
  const details = entries.at(-1)!.details!;
  assert.deepEqual(details.additionalFallbackLanguages, ["pt-BR"]);
  assert.ok(Object.isFrozen(details.additionalFallbackLanguages));
  translator.setAdditionalFallbackLanguages(["fi"]);
  assert.deepEqual(details.additionalFallbackLanguages, ["pt-BR"]);
});

test("copied extras commit before catalog/registry callbacks and preserve reentrant callback writes", () => {
  const source = new Translator({ additionalFallbackLanguages: ["pt"] });
  source.setTranslation("value", { pt: "Copied", es: "Callback preference" });
  source.addLanguage({ code: "pt", nativeName: "Portuguese" });
  const target = new Translator({ fallbackToAnyLanguage: false });
  const order: string[] = [];
  target.subscribeCatalog(() => {
    order.push("catalog");
    assert.deepEqual(target.getAdditionalFallbackLanguages(), ["pt"]);
    assert.equal(target.translateKey("value"), "Copied");
    target.setAdditionalFallbackLanguages(["es"]);
  });
  target.subscribeLanguages(() => {
    order.push("registry");
    assert.deepEqual(target.getAdditionalFallbackLanguages(), ["es"]);
    assert.equal(target.translateKey("value"), "Callback preference");
  });
  target.copyFrom(source, { additionalFallbackLanguages: true });
  assert.deepEqual(order, ["catalog", "registry"]);
  assert.deepEqual(target.getAdditionalFallbackLanguages(), ["es"]);
});

test("reentrant active-language copies commit extras without changing the current queued language", () => {
  const source = new Translator({ language: "fi", additionalFallbackLanguages: ["pt"] });
  const target = new Translator({ language: "en" });
  const seen: string[] = [];
  target.subscribe(event => {
    seen.push(event.language);
    assert.equal(target.getLanguage(), event.language);
    if (event.language === "de") {
      target.copyFrom(source, {
        translations: false,
        languageMetadata: false,
        additionalFallbackLanguages: true,
        activeLanguage: true,
      });
      assert.equal(target.getLanguage(), "de");
      assert.deepEqual(target.getAdditionalFallbackLanguages(), ["pt"]);
      target.setLanguage("ar");
    }
  });
  target.setLanguage("de");
  assert.deepEqual(seen, ["de", "fi", "ar"]);
  assert.deepEqual(target.getAdditionalFallbackLanguages(), ["pt"]);
});

test("file loads never restore stale extras after in-flight changes, failures, or cancellation", async () => {
  for (const outcome of ["success", "failure", "abort"]) {
    const translator = new Translator({
      additionalFallbackLanguages: ["pt"],
      fallbackToAnyLanguage: false,
    });
    translator.setTranslation("value", { fi: "Existing" });
    const controller = new AbortController();
    const error = new Error(outcome);
    let release!: () => void;
    const wait = new Promise<void>(resolve => {
      release = resolve;
    });
    const pending = translator.loadTranslationFiles(["catalog.json"], {
      signal: controller.signal,
      fetch: async () => {
        await wait;
        if (outcome === "failure") throw error;
        return {
          json: async () => ({
            "translator-i18n": { "language-data": { fi: { value: "Loaded" } } },
          }),
        };
      },
    });
    translator.setAdditionalFallbackLanguages(["fi"]);
    if (outcome === "abort") controller.abort(error);
    release();
    if (outcome === "success") await pending;
    else await assert.rejects(pending, thrown => thrown === error);
    assert.deepEqual(translator.getFallbackLanguages(), ["en", "fi"]);
    assert.equal(translator.translateKey("value"), outcome === "success" ? "Loaded" : "Existing");
  }
});

test("file transactions retain fallback policy and typed lookup uses the live additional chain", async () => {
  const translator = new Translator({ additionalFallbackLanguages: ["pt-BR"] });
  const typed = createTypedTranslate<"value">(translator);
  await translator.loadTranslationFiles(["catalog.json"], {
    fetch: async () => ({
      json: async () => ({ "translator-i18n": { "language-data": { pt: { value: "Loaded" } } } }),
    }),
  });
  assert.deepEqual(translator.getFallbackLanguages(), ["en", "pt-BR"]);
  assert.equal(typed("value"), "Loaded");
});

test("typed lookup delegates to live state without importing or retaining its type witness", () => {
  const translator = new Translator({
    language: "fi",
    fallbackLanguage: "en",
    missingTranslationPolicy: "key",
  });
  const catalog = {
    greeting: { en: "Hello {name}", fi: "Hei {name}" },
    empty: { en: "" },
  } as const;
  const t = createTypedTranslate(translator, catalog);
  assert.equal(t("greeting"), "greeting");
  translator.importTranslations({ "translator-i18n": { "multilingual-data": catalog } });
  const detached = t;
  assert.equal(detached("greeting", { values: { name: "Ada" } }), "Hei Ada");
  assert.equal(t("greeting", { language: "en", values: { name: "Ada" } }), "Hello Ada");
  assert.equal(t("greeting", { interpolate: false }), "Hei {name}");
  assert.equal(t("empty"), "");
  translator.setLanguage("en");
  assert.equal(t("greeting", { values: { name: "Ada" } }), "Hello Ada");
  translator.setTranslation("greeting", { en: "Updated" });
  assert.equal(t("greeting"), "Updated");
  translator.clearTranslations();
  assert.equal(t("greeting"), "greeting");
  const inaccessible = new Proxy(catalog, {
    get() {
      throw new Error("Must not read witness");
    },
    ownKeys() {
      throw new Error("Must not scan witness");
    },
  });
  const proxyLookup = createTypedTranslate(translator, inaccessible);
  assert.equal(proxyLookup("greeting"), "greeting");
});

test("explicit typed keys preserve loading, copying, missing policy, and dynamic lookup", async () => {
  const translator = new Translator({
    language: "fi",
    fallbackLanguage: "en",
    fallbackToAnyLanguage: false,
    missingTranslationPolicy: "throw",
  });
  const t = createTypedTranslate<"greeting" | "missing">(translator);
  assert.throws(() => t("missing"), /missing/);
  await translator.loadTranslationFiles(["catalog.json"], {
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        "translator-i18n": { "language-data": { en: { greeting: "Downloaded" } } },
      }),
    }),
  });
  assert.equal(t("greeting"), "Downloaded");
  const source = new Translator();
  source.setTranslation("greeting", { en: "Copied" });
  translator.copyFrom(source);
  assert.equal(t("greeting"), "Copied");
  translator.setTranslation("dynamic", { en: "Outside typed vocabulary" });
  assert.equal(translator.translateKey("dynamic"), "Outside typed vocabulary");
  const originalError = new Error("Consumer lookup error");
  class CustomTranslator extends Translator {
    override translateKey(): string {
      throw originalError;
    }
  }
  assert.throws(
    () => createTypedTranslate<"key">(new CustomTranslator())("key"),
    error => error === originalError,
  );
});

/** Wraps untrusted key-first data for runtime validation tests. */
const bundle = (data: Record<string, unknown>) => ({
  "translator-i18n": { "multilingual-data": data },
});

/** Wraps untrusted language-first data for runtime validation tests. */
const languageBundle = (data: Record<string, Record<string, unknown>>) => ({
  "translator-i18n": { "language-data": data },
});

test("copyFrom defaults to merging detached catalogs and metadata without changing language settings", () => {
  const source = new Translator({ language: "fi", fallbackLanguage: "sv" });
  source.setTranslation("greeting", { fi: "Hei", en: "Hello" });
  source.setTranslation("source-only", { en: "Source" });
  source.addLanguage({ code: "fi", nativeName: "Suomi", englishName: "Finnish" });
  const target = new Translator({ language: "pt", fallbackLanguage: "de" });
  target.setTranslation("greeting", { pt: "Ola", en: "Old" });
  target.setTranslation("target-only", { en: "Target" });
  target.addLanguage({ code: "pt", nativeName: "Portugues" });
  target.addLanguage({ code: "fi", nativeName: "Old name" });

  target.copyFrom(source);
  assert.equal(target.getLanguage(), "pt");
  assert.equal(target.getFallbackLanguage(), "de");
  assert.deepEqual(
    [...target.getTranslationData().get("greeting")!],
    [
      ["pt", "Ola"],
      ["en", "Hello"],
      ["fi", "Hei"],
    ],
  );
  assert.equal(target.translateKey("source-only"), "Source");
  assert.equal(target.translateKey("target-only"), "Target");
  assert.deepEqual(target.getLanguages(), [
    { code: "en", nativeName: "English", englishName: "English" },
    { code: "pt", nativeName: "Portugues" },
    { code: "fi", nativeName: "Suomi", englishName: "Finnish" },
  ]);

  source.setTranslation("greeting", { fi: "Changed source" });
  source.addLanguage({ code: "fi", nativeName: "Changed source" });
  source.setLanguage("sv");
  source.setFallbackLanguage("en");
  assert.equal(target.translateKey("greeting", { language: "fi" }), "Hei");
  assert.equal(target.getLanguages().find(info => info.code === "fi")?.nativeName, "Suomi");
  assert.equal(target.getLanguage(), "pt");
  assert.equal(target.getFallbackLanguage(), "de");
  target.setTranslation("source-only", { en: "Changed target" });
  target.addLanguage({ code: "en", nativeName: "Changed target" });
  assert.equal(source.translateKey("source-only"), "Source");
  assert.equal(source.getLanguages()[0]?.nativeName, "English");
});

test("copyFrom selects each state category independently in replace mode", () => {
  const source = new Translator({ language: "fi", fallbackLanguage: "sv" });
  source.clearLanguages();
  source.addLanguage({ code: "fi", nativeName: "Suomi" });
  source.setTranslation("greeting", { fi: "Hei" });
  for (let mask = 0; mask < 16; mask++) {
    const options: TranslatorCopyOptions = {
      translations: Boolean(mask & 1),
      languageMetadata: Boolean(mask & 2),
      activeLanguage: Boolean(mask & 4),
      fallbackLanguage: Boolean(mask & 8),
      mode: "replace",
    };
    const target = new Translator({ language: "pt", fallbackLanguage: "de" });
    target.setTranslation("old", { en: "Old" });
    target.copyFrom(source, options);
    assert.deepEqual(
      target.getTranslationData(),
      options.translations
        ? source.getTranslationData()
        : new Map([["old", new Map([["en", "Old"]])]]),
    );
    assert.deepEqual(
      target.getLanguages(),
      options.languageMetadata
        ? source.getLanguages()
        : [{ code: "en", nativeName: "English", englishName: "English" }],
    );
    assert.equal(target.getLanguage(), options.activeLanguage ? "fi" : "pt");
    assert.equal(target.getFallbackLanguage(), options.fallbackLanguage ? "sv" : "de");
  }
});

test("copyFrom replace clears selected empty stores while merge preserves existing data", () => {
  const source = new Translator();
  source.clearLanguages();
  const target = new Translator();
  target.setTranslation("old", { en: "Old" });
  target.copyFrom(source);
  assert.equal(target.getTranslationData().size, 1);
  assert.equal(target.getLanguages().length, 1);
  target.copyFrom(source, { mode: "replace" });
  assert.equal(target.getTranslationData().size, 0);
  assert.deepEqual(target.getLanguages(), []);
});

test("copyFrom commits selected data before notifications and emits once per changed category", () => {
  const source = new Translator({ language: "fi", fallbackLanguage: "sv" });
  source.addLanguage({ code: "fi", nativeName: "Suomi" });
  source.setTranslation("first", { fi: "Ensimmainen" });
  source.setTranslation("second", { sv: "Andra" });
  const target = new Translator();
  const events: string[] = [];
  const observe = (category: string) => {
    events.push(category);
    assert.deepEqual(target.getTranslationData(), source.getTranslationData());
    assert.deepEqual(target.getLanguages(), source.getLanguages());
    assert.equal(target.getLanguage(), "fi");
    assert.equal(target.getFallbackLanguage(), "sv");
    assert.equal(target.translateKey("second"), "Andra");
  };
  target.subscribe(() => observe("active"));
  target.subscribeCatalog(() => observe("catalog"));
  target.subscribeLanguages(() => observe("registry"));
  const options: TranslatorCopyOptions = {
    mode: "replace",
    activeLanguage: true,
    fallbackLanguage: true,
  };
  target.copyFrom(source, options);
  assert.deepEqual(events, ["active", "catalog", "registry"]);
  target.copyFrom(source, options);
  target.copyFrom(target, options);
  target.copyFrom(source, { ...options, mode: "merge" });
  assert.equal(events.length, 3);
});

test("copyFrom preserves fallback order and ignores top-level key order for catalog events", () => {
  const source = new Translator();
  source.setTranslation("second", { en: "Second" });
  source.setTranslation("first", { sv: "Swedish", fi: "Finnish" });
  const target = new Translator({ language: "de", fallbackLanguage: "de" });
  target.setTranslation("first", { fi: "Finnish", sv: "Swedish" });
  target.setTranslation("second", { en: "Second" });
  let changes = 0;
  target.subscribeCatalog(() => changes++);
  target.copyFrom(source);
  assert.equal(target.translateKey("first"), "Finnish");
  assert.equal(changes, 0);
  target.copyFrom(source, { mode: "replace" });
  assert.equal(target.translateKey("first"), "Swedish");
  assert.equal(changes, 1);
  source.clearTranslations();
  source.setTranslation("first", { sv: "Swedish", fi: "Finnish" });
  source.setTranslation("second", { en: "Second" });
  target.copyFrom(source, { mode: "replace" });
  assert.equal(changes, 1);
});

test("copyFrom rejects invalid sources and options before mutation or notification", () => {
  const source = new Translator({ language: "fi", fallbackLanguage: "sv" });
  source.setTranslation("source", { fi: "Source" });
  const target = new Translator();
  target.setTranslation("target", { en: "Target" });
  const data = target.getTranslationData();
  const languages = target.getLanguages();
  let events = 0;
  target.subscribe(() => events++);
  target.subscribeCatalog(() => events++);
  target.subscribeLanguages(() => events++);
  for (const invalid of [null, undefined, {}, Object.create(Translator.prototype)]) {
    assert.throws(() => target.copyFrom(invalid as never), /copy source must be a Translator/);
  }
  for (const invalid of [null, [], "options"]) {
    assert.throws(
      () => target.copyFrom(source, invalid as never),
      /copy options must be a plain object/,
    );
  }
  for (const key of ["translations", "languageMetadata", "activeLanguage", "fallbackLanguage"]) {
    for (const value of [null, 0, "true"]) {
      assert.throws(
        () => target.copyFrom(source, { [key]: value } as never),
        /copy option .* must be a boolean/,
      );
    }
  }
  for (const mode of [null, "replace-all", "ignore"]) {
    assert.throws(() => target.copyFrom(source, { mode } as never), /unsupported copy mode/);
  }
  assert.deepEqual(target.getTranslationData(), data);
  assert.deepEqual(target.getLanguages(), languages);
  assert.equal(target.getLanguage(), "en");
  assert.equal(target.getFallbackLanguage(), "en");
  assert.equal(events, 0);
});

test("copyFrom preserves target policies, callbacks, logger, and fetch implementation", async () => {
  let sourceFetches = 0;
  let targetFetches = 0;
  const sourceLogs: TranslatorLogEntry[] = [];
  const targetLogs: TranslatorLogEntry[] = [];
  const source = new Translator({
    logger: entry => sourceLogs.push(entry),
    fetch: async () => {
      sourceFetches++;
      return { json: async () => bundle({}) };
    },
  });
  source.setTranslation("foreign", { fi: "Hei" });
  const target = new Translator({
    missingTranslationPolicy: "text",
    missingTranslationText: "Target missing",
    fallbackToAnyLanguage: false,
    logger: entry => targetLogs.push(entry),
    fetch: async () => {
      targetFetches++;
      return { json: async () => bundle({ loaded: { en: "Loaded" } }) };
    },
  });
  const failure = new Error("Target listener failure");
  target.subscribeCatalog(() => {
    throw failure;
  });
  const sourceLogCount = sourceLogs.length;
  target.copyFrom(source);
  assert.equal(target.translateKey("foreign"), "Target missing");
  assert.equal(target.translateKey("absent"), "Target missing");
  assert.equal(
    targetLogs.find(entry => entry.event === "catalog-change-listener-failed")?.error,
    failure,
  );
  assert.equal(sourceLogs.length, sourceLogCount);
  await target.loadTranslationFiles(["target.json"]);
  assert.equal(target.translateKey("loaded"), "Loaded");
  assert.equal(targetFetches, 1);
  assert.equal(sourceFetches, 0);
});

test("copyFrom callbacks can mutate state without rollback or duplicate final notifications", () => {
  const source = new Translator({ language: "fi" });
  source.setTranslation("value", { fi: "Copied" });
  source.addLanguage({ code: "fi" });
  const target = new Translator();
  const catalogs: string[] = [];
  const registries: string[][] = [];
  target.subscribe(() => {
    source.setTranslation("value", { fi: "Source changed after snapshot" });
    target.setTranslation("value", { fi: "Callback" });
  });
  target.subscribeCatalog(() => {
    catalogs.push(target.translateKey("value"));
    target.addLanguage({ code: "sv" });
  });
  target.subscribeLanguages(({ languages }) => registries.push(languages.map(info => info.code)));
  target.copyFrom(source, { activeLanguage: true });
  assert.deepEqual(catalogs, ["Callback"]);
  assert.deepEqual(registries, [["en", "fi", "sv"]]);
  assert.equal(target.translateKey("value"), "Callback");
});

test("reentrant copyFrom active-language changes use the existing FIFO transition queue", () => {
  const source = new Translator({ language: "pt", fallbackLanguage: "sv" });
  source.setTranslation("value", { pt: "Copied" });
  const target = new Translator();
  const transitions: string[] = [];
  target.subscribe(event => {
    if (event.language === "fi") {
      target.copyFrom(source, { activeLanguage: true, fallbackLanguage: true });
      assert.equal(target.getLanguage(), "fi");
      assert.equal(target.getFallbackLanguage(), "sv");
      assert.equal(target.translateKey("value", { language: "pt" }), "Copied");
    }
  });
  target.subscribe(event => {
    transitions.push(`${event.previousLanguage}:${event.language}:${target.getLanguage()}`);
  });
  target.setLanguage("fi");
  assert.deepEqual(transitions, ["en:fi:fi", "fi:pt:pt"]);
  assert.equal(target.getLanguage(), "pt");
});

test("catalog subscriptions notify effective mutations synchronously and independently", () => {
  const translator = new Translator();
  const events: TranslationCatalogChangeEvent[] = [];
  const unsubscribe = translator.subscribeCatalog(event => {
    assert.ok(Object.isFrozen(event));
    assert.equal(Reflect.set(event, "revision", 999), false);
    events.push(event);
  });
  assert.throws(() => translator.subscribeCatalog(null as never), /listener must be a function/);
  translator.setTranslation("first", { en: "First" });
  assert.deepEqual(
    events.map(event => event.revision),
    [1],
  );
  translator.setTranslation("first", { en: "First" });
  translator.importTranslations(bundle({ first: { en: "First" } }), { mode: "replace-all" });
  translator.importTranslations(bundle({ first: { en: 4 } }), { mode: "replace-all" });
  translator.importTranslations({});
  translator.setLanguage("fi");
  translator.addLanguage({ code: "fi" });
  translator.setFallbackLanguage("sv");
  translator.setMissingTranslationPolicy("text");
  translator.setMissingTranslationText("missing");
  assert.equal(events.length, 1);
  translator.importTranslations(bundle({ first: { fi: "Hei" }, second: { en: "Second" } }));
  assert.equal(events.length, 2);
  translator.setTranslation("absent", {});
  translator.setTranslation("second", {});
  translator.setTranslation("first", {});
  translator.clearTranslations();
  assert.deepEqual(
    events.map(event => event.revision),
    [1, 2, 3, 4],
  );
  translator.setTranslation("again", { en: "Again" });
  translator.clearTranslations();
  translator.clearTranslations();
  assert.deepEqual(
    events.map(event => event.revision),
    [1, 2, 3, 4, 5, 6],
  );
  unsubscribe();
  unsubscribe();
  translator.setTranslation("unobserved", { en: "Value" });
  assert.equal(events.length, 6);
});

test("catalog comparison includes language fallback order but not unrelated key order", () => {
  const translator = new Translator({ language: "de", fallbackLanguage: "de" });
  translator.setTranslation("first", { fi: "Finnish", sv: "Swedish" });
  translator.setTranslation("second", { en: "English" });
  const revisions: number[] = [];
  translator.subscribeCatalog(event => revisions.push(event.revision));
  translator.importTranslations(
    bundle({ second: { en: "English" }, first: { fi: "Finnish", sv: "Swedish" } }),
    { mode: "replace-all" },
  );
  assert.deepEqual(revisions, []);
  translator.setTranslation("first", { sv: "Swedish", fi: "Finnish" });
  assert.equal(translator.translateKey("first"), "Swedish");
  assert.deepEqual(revisions, [3]);
});

test("reentrant catalog changes coalesce and callback failures cannot prevent the latest event", async () => {
  const errors: unknown[] = [];
  const translator = new Translator({
    logger: entry => {
      if (entry.event === "catalog-change-listener-failed") errors.push(entry.error);
    },
  });
  const failure = new Error("sync failure");
  const asyncFailure = new Error("async failure");
  translator.subscribeCatalog(({ revision }) => {
    if (revision === 1) {
      translator.setTranslation("second", { en: "Second" });
      translator.setTranslation("third", { en: "Third" });
    }
    throw failure;
  });
  translator.subscribeCatalog(async () => {
    throw asyncFailure;
  });
  const revisions: number[] = [];
  translator.subscribeCatalog(({ revision }) => {
    revisions.push(revision);
    if (revision === 3) assert.equal(translator.translateKey("third"), "Third");
  });
  translator.setTranslation("first", { en: "First" });
  assert.deepEqual(revisions, [1, 3]);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(errors, [failure, failure, asyncFailure, asyncFailure]);
});

test("file transactions emit one final catalog event and none for unchanged or failed staging", async () => {
  const translator = new Translator();
  const snapshots: string[][] = [];
  translator.subscribeCatalog(() => snapshots.push([...translator.getTranslationData().keys()]));
  const fetch = async (url: string) => ({ json: async () => bundle({ [url]: { en: url } }) });
  await translator.loadTranslationFiles(["first", "second"], { fetch });
  assert.deepEqual(snapshots, [["first", "second"]]);
  await translator.loadTranslationFiles(["first", "second"], { fetch, mode: "replace-all" });
  assert.equal(snapshots.length, 1);
  await assert.rejects(
    translator.loadTranslationFiles(["first", "bad"], {
      mode: "replace-all",
      fetch: async url => ({
        json: async () =>
          url === "bad"
            ? {
                get "translator-i18n"() {
                  throw new Error("staging failed");
                },
              }
            : bundle({ changed: { en: "Changed" } }),
      }),
    }),
    /staging failed/,
  );
  assert.equal(snapshots.length, 1);
  assert.deepEqual([...translator.getTranslationData().keys()], ["first", "second"]);
});

test("catalog callback registry mutations do not duplicate import or file registry notifications", async () => {
  for (const loadFiles of [false, true]) {
    const translator = new Translator();
    const snapshots: string[][] = [];
    translator.subscribeLanguages(({ languages }) =>
      snapshots.push(languages.map(info => info.code)),
    );
    translator.subscribeCatalog(() => translator.addLanguage({ code: "sv" }));
    const data = {
      "translator-i18n": {
        languages: { fi: {} },
        "multilingual-data": { value: { en: "Value" } },
      },
    };
    if (loadFiles) {
      await translator.loadTranslationFiles(["bundle"], {
        languageMode: "replace",
        fetch: async () => ({ json: async () => data }),
      });
    } else {
      translator.importTranslations(data, { languageMode: "replace" });
    }
    assert.deepEqual(snapshots, [["fi", "sv"]]);
    assert.equal(translator.translateKey("value"), "Value");
  }
});

test("aborted file transactions preserve reason, catalog, registry, and subscriber state", async () => {
  for (const phase of ["entry", "json", "staging"] as const) {
    const controller = new AbortController();
    const reason = { phase };
    const translator = new Translator();
    translator.setTranslation("old", { en: "Old" });
    const notifications: unknown[] = [];
    translator.subscribeCatalog(event => notifications.push(event));
    translator.subscribeLanguages(event => notifications.push(event));
    translator.setLogger(entry => {
      if (entry.event === "translation-imported") notifications.push(entry);
    });
    let requests = 0;
    if (phase === "entry") controller.abort(reason);
    await assert.rejects(
      translator.loadTranslationFiles(["file"], {
        signal: controller.signal,
        mode: "replace-all",
        languageMode: "replace",
        fetch: async () => {
          requests++;
          return {
            json: async () => {
              if (phase === "json") controller.abort(reason);
              return {
                "translator-i18n": {
                  languages: { fi: {} },
                  get "multilingual-data"() {
                    if (phase === "staging") controller.abort(reason);
                    return { new: { en: "New" } };
                  },
                },
              };
            },
          };
        },
      }),
      error => error === reason,
    );
    assert.equal(requests, phase === "entry" ? 0 : 1);
    assert.deepEqual(notifications, []);
    assert.deepEqual([...translator.getTranslationData().keys()], ["old"]);
    assert.deepEqual(
      translator.getLanguages().map(info => info.code),
      ["en"],
    );
  }
});

test("foreign-realm plain records are accepted while class instances remain invalid", () => {
  const translator = new Translator(runInNewContext('({ language: "en" })'));
  const data = runInNewContext(
    '({ "translator-i18n": { languages: { fi: { nativeName: "Suomi" } }, "multilingual-data": { value: { en: ["For", "eign"] } } } })',
  );
  assert.deepEqual(
    translator.importTranslations(data, runInNewContext('({ mode: "merge" })')).issues,
    [],
  );
  assert.equal(translator.translateKey("value"), "Foreign");
  assert.deepEqual(
    translator.setTranslation("direct", runInNewContext('({ en: "Direct" })')).issues,
    [],
  );
  for (const instance of [
    new (class RecordLike {})(),
    runInNewContext("new (class RecordLike {})()"),
  ]) {
    assert.equal(translator.importTranslations(instance).issues[0]?.code, "invalid-root");
    assert.throws(() => translator.setTranslation("value", instance as never), TypeError);
  }
  const nullRecord = Object.assign(Object.create(null), { en: "Null prototype" });
  assert.deepEqual(translator.setTranslation("null", nullRecord).issues, []);
});

test("sparse string arrays are invalid and cannot bypass destructive guards", () => {
  const sparse = ["a", , "b"];
  const inherited = ["a", , "b"];
  Object.setPrototypeOf(
    inherited,
    Object.assign(Object.create(Array.prototype), { 1: "inherited" }),
  );
  for (const value of [sparse, inherited, new Array(2)]) {
    for (const mode of ["merge", "replace-keys", "replace-all"] as const) {
      const translator = new Translator();
      translator.setTranslation("retained", { en: "Old" });
      const events: unknown[] = [];
      translator.subscribeCatalog(event => events.push(event));
      const report = translator.importTranslations(bundle({ retained: { en: value } }), { mode });
      assert.ok(report.issues.some(issue => issue.code === "invalid-value"));
      if (mode !== "merge")
        assert.ok(report.issues.some(issue => issue.code === "destructive-import-aborted"));
      assert.equal(translator.translateKey("retained"), "Old");
      assert.deepEqual(events, []);
    }
  }
});

test("translation arrays store only the fragments read and validated once", () => {
  const translator = new Translator({ missingTranslationPolicy: "key" });
  let reads = 0;
  const changing = Object.defineProperty(["", " text"], 0, {
    get: () => (++reads === 1 ? "Valid" : 42),
  });
  const customJoin = Object.assign(["Plain", " text"], { join: () => 42 });

  const report = translator.importTranslations(
    bundle({ changing: { en: changing }, customJoin: { en: customJoin }, empty: { en: [] } }),
  );

  assert.deepEqual(report.issues, []);
  assert.equal(report.importedValues, 3);
  assert.equal(translator.translateKey("changing", { interpolate: false }), "Valid text");
  assert.equal(translator.translateKey("customJoin", { interpolate: false }), "Plain text");
  assert.equal(translator.translateKey("empty"), "");
  assert.equal(reads, 1);
});

test("translation arrays capture their length once before reading fragments", () => {
  const translator = new Translator();
  let reads = 0;
  const fragments = new Proxy(["First", " second"], {
    get(target, key, receiver) {
      if (key === "length") return ++reads === 1 ? 2 : 1;
      return Reflect.get(target, key, receiver);
    },
  });
  const report = translator.importTranslations(languageBundle({ en: { message: fragments } }));

  assert.deepEqual(report.issues, []);
  assert.equal(translator.translateKey("message"), "First second");
  assert.equal(reads, 1);
});

test("translation array proxies with invalid lengths report invalid values", () => {
  const translator = new Translator();
  for (const length of ["1", NaN, -1, 0.5, 2 ** 32]) {
    const fragments = new Proxy(["Text"], {
      get: (target, key, receiver) =>
        key === "length" ? length : Reflect.get(target, key, receiver),
    });
    const report = translator.importTranslations(bundle({ message: { en: fragments } }));
    assert.equal(report.importedValues, 0);
    assert.equal(report.issues[0]?.code, "invalid-value");
  }
});

test("interpolation preserves escaped, nested, malformed semantics with linear suffix scanning", () => {
  const cases = [
    ["{{a}}", "{a}"],
    ["{{{a}}}", "{A}"],
    ["{bad {a}}", "{bad A}"],
    ["{a{a}", "{aA"],
    ["{} { a } {a!}", "{} { a } {a!}"],
    ["{unterminated {{a", "{unterminated {{a"],
    ["{{a", "{a"],
  ];
  for (const [input, expected] of cases) assert.equal(interpolate(input, { a: "A" }), expected);
  const input = "{a".repeat(200_000) + "}";
  assert.equal(interpolate(input, { a: "A" }), "{a".repeat(199_999) + "A");
  const translator = new Translator();
  translator.setTranslation("large", { en: input });
  assert.deepEqual(
    translateRichText(translator, "large", { allowedTags: [], values: { a: "A" } }),
    [{ type: "text", value: "{a".repeat(199_999) + "A" }],
  );
});

test("canonicalizes tags and uses progressive deterministic fallback", () => {
  const translator = new Translator({ language: "zh-Hant-TW", fallbackLanguage: "en-US" });
  translator.importTranslations(
    bundle({ greeting: { "zh-Hant": "您好", zh: "你好", en: "Hello", fi: "Hei" } }),
  );

  assert.equal(translator.getLanguage(), "zh-Hant-TW");
  assert.equal(translator.translateKey("greeting"), "您好");
  assert.equal(translator.translateKey("greeting", { language: "zh-CN" }), "你好");
});

test("falls back to any language by default and supports explicit missing text", () => {
  const permissive = new Translator({ language: "fi", fallbackLanguage: "en" });
  permissive.importTranslations(bundle({ onlyPortuguese: { pt: "Olá" } }));
  assert.equal(permissive.translateKey("onlyPortuguese"), "Olá");

  const strict = new Translator({
    language: "fi",
    fallbackLanguage: "en",
    fallbackToAnyLanguage: false,
    missingTranslationPolicy: "text",
    missingTranslationText: "MISSING",
  });
  strict.importTranslations(bundle({ onlyPortuguese: { pt: "Olá" } }));
  assert.equal(strict.translateKey("onlyPortuguese"), "MISSING");
});

test("imports raw text, replacements, arrays, and interpolation without HTML semantics", () => {
  const translator = new Translator();
  const report = translator.importTranslations(
    bundle({
      raw: {
        en: [
          "<strong>",
          "{name}",
          " & %YEAR%; literal {{name}}; set { a, b }; wrapped {{{name}}}",
          "</strong>",
        ],
      },
    }),
    { replacements: { "%YEAR%": 2026 } },
  );

  assert.deepEqual(report, {
    importedKeys: 1,
    importedValues: 1,
    importedLanguages: 0,
    issues: [],
  });
  assert.equal(
    translator.translateKey("raw", { values: { name: "<Ada>" } }),
    "<strong><Ada> & 2026; literal {name}; set { a, b }; wrapped {<Ada>}</strong>",
  );
});

test("reports malformed data and keeps intentional empty strings", () => {
  const translator = new Translator({ missingTranslationPolicy: "key" });
  const report = translator.importTranslations(
    bundle({
      blank: { en: "" },
      invalidBundle: "nope" as never,
      invalidValue: { en: 4 as never },
      invalidLanguage: { "": "bad" },
    }),
  );

  assert.equal(translator.translateKey("blank"), "");
  assert.equal(report.importedKeys, 1);
  assert.equal(report.issues.length, 3);
});

test("throwing bundle getters return a report without committing staged changes", () => {
  const translator = new Translator();
  translator.setTranslation("kept", { en: "Kept", fi: "Säilytetty" });
  const catalog = translator.getTranslationData();
  const registry = translator.getLanguages();
  let notifications = 0;
  translator.subscribe(() => notifications++);
  translator.subscribeCatalog(() => notifications++);
  translator.subscribeLanguages(() => notifications++);

  const fail = (): never => {
    throw new Error("catalog getter failed");
  };
  const partiallyReadableBundle = {
    "translator-i18n": {
      languages: { fi: { nativeName: "Suomi" } },
      "language-data": { en: { earlier: "Earlier" } },
      "multilingual-data": {
        kept: { en: "Changed" },
        added: { en: "Added" },
        get broken() {
          return fail();
        },
      },
    },
  };
  const cases = [
    {
      data: {
        get "translator-i18n"() {
          return fail();
        },
      },
      path: "translator-i18n",
      code: "invalid-root",
      hasLanguageRegistry: false,
    },
    {
      data: partiallyReadableBundle,
      path: "translator-i18n.multilingual-data",
      code: "invalid-data-bundle",
      hasLanguageRegistry: true,
    },
    {
      data: {
        "translator-i18n": {
          get "multilingual-data"() {
            return fail();
          },
        },
      },
      path: "translator-i18n.multilingual-data",
      code: "invalid-data-bundle",
      hasLanguageRegistry: false,
    },
  ];
  for (const { data, path, code, hasLanguageRegistry } of cases) {
    for (const options of [
      { mode: "merge", languageMode: "merge" },
      { mode: "replace-keys", languageMode: "merge" },
      { mode: "replace-all", languageMode: "merge" },
      { mode: "merge", languageMode: "replace" },
    ] as const) {
      const { importedKeys, importedValues, importedLanguages, issues } =
        translator.importTranslations(data, options);
      const destructive =
        code !== "invalid-root" &&
        (options.mode !== "merge" || (options.languageMode === "replace" && hasLanguageRegistry));
      assert.deepEqual([importedKeys, importedValues, importedLanguages], [0, 0, 0]);
      assert.deepEqual(issues[0], {
        path,
        code,
        message: "Could not read translation bundle data.",
      });
      assert.deepEqual(
        issues.map(issue => issue.code),
        destructive ? [code, "destructive-import-aborted"] : [code],
      );
      assert.deepEqual(translator.getTranslationData(), catalog);
      assert.deepEqual(translator.getLanguages(), registry);
      assert.equal(notifications, 0);
    }
  }

  const emptyTranslator = new Translator();
  emptyTranslator.clearLanguages();
  assert.deepEqual(
    emptyTranslator.importTranslations(partiallyReadableBundle, {
      mode: "replace-all",
      languageMode: "replace",
    }),
    {
      importedKeys: 0,
      importedValues: 0,
      importedLanguages: 0,
      issues: [
        {
          path: "translator-i18n.multilingual-data",
          code: "invalid-data-bundle",
          message: "Could not read translation bundle data.",
        },
      ],
    },
  );
  assert.equal(emptyTranslator.getTranslationData().size, 0);
  assert.deepEqual(emptyTranslator.getLanguages(), []);
});

test("reports read failures inside translation values and language metadata", async () => {
  const translator = new Translator();
  const fragments = ["Text"];
  const failure = new Error("unreadable field");
  function fail(): never {
    throw failure;
  }
  Object.defineProperty(fragments, 0, { get: fail });
  const data = languageBundle({ en: { greeting: fragments } });
  const report = translator.importTranslations(data);
  assert.equal(report.issues[0]?.code, "invalid-value");
  assert.equal(report.issues[0]?.path, "translator-i18n.language-data.en.greeting");
  await assert.rejects(
    translator.loadTranslationFiles(["broken"], {
      fetch: async () => ({ json: async () => data }),
    }),
    error => error === failure,
  );

  const withMetadata = translator.importTranslations({
    "translator-i18n": {
      languages: {
        fi: {
          get nativeName() {
            return fail();
          },
        },
      },
      "multilingual-data": { greeting: { fi: "Hei" } },
    },
  });
  assert.equal(withMetadata.issues[0]?.code, "invalid-language-metadata");
  assert.equal(withMetadata.issues[0]?.path, "translator-i18n.languages.fi");
  assert.equal(translator.getTranslationData().size, 0);
});

test("imports working getters without reading ignored or unrelated namespace values", () => {
  const translator = new Translator();
  const report = translator.importTranslations(
    {
      get "translator-i18n"() {
        return {
          get languages() {
            throw new Error("ignored languages were read");
          },
          get unrelated() {
            throw new Error("unrelated data was read");
          },
          get "multilingual-data"() {
            return {
              get greeting() {
                return { en: "Hello" };
              },
            };
          },
        };
      },
    },
    { languageMode: "ignore" },
  );
  assert.deepEqual(report.issues, []);
  assert.equal(report.importedLanguages, 0);
  assert.equal(translator.translateKey("greeting"), "Hello");
});

test("replace mode and returned snapshots do not expose mutable state", () => {
  const translator = new Translator();
  translator.importTranslations(bundle({ first: { en: "First" } }));
  const snapshot = translator.getTranslationData() as Map<string, Map<string, string>>;
  snapshot.get("first")?.set("en", "Changed");
  translator.importTranslations(bundle({ second: { en: "Second" } }), {
    mode: "replace-all",
  });

  assert.equal(translator.translateKey("first"), "");
  assert.equal(translator.translateKey("second"), "Second");
});

test("setTranslation replaces every language for one existing key", () => {
  const translator = new Translator({ language: "fi", fallbackLanguage: "en" });
  translator.setTranslation("greeting", { en: "Hello", fi: "Hei" });
  translator.setTranslation("greeting", { en: "Hi" });

  assert.equal(translator.translateKey("greeting"), "Hi");
  assert.equal(translator.getTranslationData().get("greeting")?.has("fi"), false);
});

test("setTranslation preserves existing data after an invalid replacement", () => {
  const translator = new Translator();
  translator.setTranslation("greeting", { en: "Hello" });

  const report = translator.setTranslation("greeting", { en: 4 as never });

  assert.ok(report.issues.some(issue => issue.code === "destructive-import-aborted"));
  assert.equal(translator.translateKey("greeting"), "Hello");
});

test("builds a large catalog through incremental replacement calls", () => {
  const translator = new Translator();
  for (let index = 0; index < 5_000; index++) {
    translator.setTranslation(`key.${index}`, { en: `Value ${index}`, fi: `Arvo ${index}` });
  }

  assert.equal(translator.getTranslationData().size, 5_000);
  assert.equal(translator.translateKey("key.0"), "Value 0");
  assert.equal(translator.translateKey("key.4999", { language: "fi" }), "Arvo 4999");
});

test("merge, replace-keys, and replace-all have distinct explicit semantics", () => {
  const translator = new Translator();
  translator.importTranslations(
    bundle({ greeting: { en: "Hello", fi: "Hei" }, retained: { en: "Retained" } }),
  );
  translator.importTranslations(bundle({ greeting: { fi: "Terve" } }));
  assert.deepEqual(Object.fromEntries(translator.getTranslationData().get("greeting")!), {
    en: "Hello",
    fi: "Terve",
  });

  translator.importTranslations(bundle({ greeting: { fi: "Moi" } }), {
    mode: "replace-keys",
  });
  assert.deepEqual(Object.fromEntries(translator.getTranslationData().get("greeting")!), {
    fi: "Moi",
  });
  assert.equal(translator.translateKey("retained"), "Retained");

  translator.importTranslations(bundle({ final: { en: "Final" } }), { mode: "replace-all" });
  assert.deepEqual([...translator.getTranslationData().keys()], ["final"]);
});

test("invalid replace-all input does not destroy valid existing translations", () => {
  const translator = new Translator();
  translator.importTranslations(bundle({ retained: { en: "Retained" } }));
  const report = translator.importTranslations(bundle({ broken: { en: 4 as never } }), {
    mode: "replace-all",
  });

  assert.equal(report.issues[0]?.code, "invalid-value");
  assert.equal(translator.translateKey("retained"), "Retained");
});

test("a non-enumerable catalog does not satisfy the import envelope", () => {
  const translator = new Translator();
  translator.setTranslation("kept", { en: "Kept" });
  const registry = translator.getLanguages();
  let notifications = 0;
  translator.subscribeCatalog(() => notifications++);
  translator.subscribeLanguages(() => notifications++);

  const root = Object.defineProperty(
    { languages: { fi: { nativeName: "Suomi" } } },
    "multilingual-data",
    {
      value: { greeting: { en: "Hello" } },
    },
  );
  const { importedKeys, importedValues, importedLanguages, issues } = translator.importTranslations(
    { "translator-i18n": root },
    { mode: "replace-all", languageMode: "replace" },
  );

  assert.equal(translator.translateKey("kept"), "Kept");
  assert.deepEqual(translator.getLanguages(), registry);
  assert.equal(notifications, 0);
  assert.deepEqual([importedKeys, importedValues, importedLanguages], [0, 0, 0]);
  assert.deepEqual(
    issues.map(({ code, path }) => [code, path]),
    [["invalid-root", "translator-i18n"]],
  );
});

test("does not update either store when the only catalog disappears before traversal", () => {
  for (const options of [undefined, { mode: "replace-all", languageMode: "replace" }] as const) {
    const translator = new Translator();
    translator.setTranslation("kept", { en: "Kept" });
    const registry = translator.getLanguages();
    let notifications = 0;
    translator.subscribeCatalog(() => notifications++);
    translator.subscribeLanguages(() => notifications++);

    const root = {
      get languages() {
        Reflect.deleteProperty(root, "language-data");
        return { fi: { nativeName: "Suomi" } };
      },
      "language-data": { en: { greeting: "Hello" } },
    };
    const { importedKeys, importedValues, importedLanguages, issues } =
      translator.importTranslations({ "translator-i18n": root }, options);

    assert.equal(translator.translateKey("kept"), "Kept");
    assert.deepEqual(translator.getLanguages(), registry);
    assert.equal(notifications, 0);
    assert.deepEqual([importedKeys, importedValues, importedLanguages], [0, 0, 0]);
    const expectedIssues = [["invalid-data-bundle", "translator-i18n"]];
    if (options) expectedIssues.push(["destructive-import-aborted", ""]);
    assert.deepEqual(
      issues.map(({ code, path }) => [code, path]),
      expectedIssues,
    );
  }
});

test("skips a later catalog deleted or made non-enumerable while reading an earlier one", () => {
  for (const action of ["delete", "hide"]) {
    const translator = new Translator();
    translator.setTranslation("kept", { en: "Kept" });
    const root = {
      get "multilingual-data"() {
        if (action === "delete") Reflect.deleteProperty(root, "language-data");
        else Object.defineProperty(root, "language-data", { enumerable: false });
        return { greeting: { en: "Hello" } };
      },
      get "language-data"() {
        return assert.fail(`A catalog removed from enumeration (${action}) should not be read`);
      },
    };
    const report = translator.importTranslations(
      { "translator-i18n": root },
      { mode: "replace-all" },
    );
    assert.deepEqual(report, {
      importedKeys: 1,
      importedValues: 1,
      importedLanguages: 0,
      issues: [],
    });
    assert.deepEqual([...translator.getTranslationData().keys()], ["greeting"]);
    assert.equal(translator.translateKey("greeting"), "Hello");
  }
});

test("replace-all still clears translations when given an explicit empty catalog", () => {
  for (const data of [bundle({}), languageBundle({})]) {
    const translator = new Translator();
    translator.setTranslation("kept", { en: "Kept" });
    let notifications = 0;
    translator.subscribeCatalog(() => notifications++);

    const report = translator.importTranslations(data, { mode: "replace-all" });
    assert.deepEqual(report, {
      importedKeys: 0,
      importedValues: 0,
      importedLanguages: 0,
      issues: [],
    });
    assert.equal(translator.getTranslationData().size, 0);
    assert.equal(notifications, 1);
  }
});

test("destructive imports with validation issues are rejected before data is removed", () => {
  const translator = new Translator();
  translator.importTranslations(bundle({ retained: { en: "Retained", fi: "Säilytetty" } }));

  for (const mode of ["replace-keys", "replace-all"] as const) {
    const report = translator.importTranslations(
      bundle({ retained: { en: "Changed" }, broken: { en: 4 as never } }),
      { mode },
    );
    assert.equal(report.importedKeys, 0);
    assert.equal(report.importedValues, 0);
    assert.ok(report.issues.some(issue => issue.code === "destructive-import-aborted"));
    assert.deepEqual(Object.fromEntries(translator.getTranslationData().get("retained")!), {
      en: "Retained",
      fi: "Säilytetty",
    });
  }

  const emptyTranslator = new Translator();
  const report = emptyTranslator.importTranslations(
    bundle({ valid: { en: "Valid" }, broken: { en: 4 as never } }),
    { mode: "replace-all" },
  );
  assert.equal(report.importedKeys, 1);
  assert.equal(emptyTranslator.translateKey("valid"), "Valid");
  assert.equal(
    report.issues.some(issue => issue.code === "destructive-import-aborted"),
    false,
  );
});

test("rejects unsupported import modes without changing translations", () => {
  const translator = new Translator();
  translator.importTranslations(bundle({ retained: { en: "Retained", fi: "Säilytetty" } }));

  assert.throws(
    () =>
      translator.importTranslations(bundle({ retained: { en: "Changed" } }), {
        mode: "invalid" as never,
      }),
    /unsupported translation import mode/,
  );
  assert.equal(translator.translateKey("retained", { language: "fi" }), "Säilytetty");
});

test("requires recognized namespaced data and supports one or more language bundles", () => {
  const translator = new Translator({ language: "fi" });
  const invalid = translator.importTranslations({ greeting: { en: "Hello" } });
  assert.equal(invalid.issues[0]?.code, "invalid-root");
  const oldFormat = translator.importTranslations({
    "translator-i18n-data": { greeting: { en: "Hello" } },
  });
  assert.equal(oldFormat.issues[0]?.code, "invalid-root");
  const missingData = translator.importTranslations({ "translator-i18n": { metadata: {} } });
  assert.equal(missingData.issues[0]?.code, "invalid-root");

  translator.importTranslations(
    languageBundle({
      en: { greeting: "Hello", fragments: ["One", " two"] },
      fi: { greeting: "Hei" },
    }),
  );

  assert.equal(translator.translateKey("greeting"), "Hei");
  assert.equal(translator.translateKey("fragments", { language: "en" }), "One two");
});

test("processes mixed bundle forms in namespace property order", () => {
  const translator = new Translator({ language: "fi" });
  const firstReport = translator.importTranslations({
    "translator-i18n": {
      "language-data": {
        fi: { greeting: "Language first", languageOnly: "Vain suomeksi" },
      },
      "multilingual-data": {
        greeting: { en: "Hello", fi: "Multilingual last" },
      },
    },
  });

  assert.deepEqual(firstReport, {
    importedKeys: 2,
    importedValues: 4,
    importedLanguages: 0,
    issues: [],
  });
  assert.equal(translator.translateKey("greeting"), "Multilingual last");
  assert.equal(translator.translateKey("languageOnly"), "Vain suomeksi");

  translator.importTranslations({
    "translator-i18n": {
      "multilingual-data": { greeting: { fi: "Multilingual first" } },
      "language-data": { fi: { greeting: "Language last" } },
    },
  });
  assert.equal(translator.translateKey("greeting"), "Language last");
});

test("reports malformed multilingual and language-oriented data independently", () => {
  const translator = new Translator();
  const malformedBundles = translator.importTranslations({
    "translator-i18n": {
      "multilingual-data": [],
      "language-data": null,
    },
  });
  assert.deepEqual(
    malformedBundles.issues.map(issue => issue.code),
    ["invalid-data-bundle", "invalid-data-bundle"],
  );

  const report = translator.importTranslations({
    "translator-i18n": {
      "multilingual-data": {
        valid: { en: "Valid" },
        invalidKey: "not a language map",
        invalidValue: { en: 1 },
      },
      "language-data": {
        fi: { valid: "Kelvollinen", invalidValue: ["valid", 2] },
        sv: "not a translation map",
        "": { invalidLanguage: "Invalid" },
      },
    },
  });

  assert.equal(translator.translateKey("valid", { language: "fi" }), "Kelvollinen");
  assert.deepEqual(
    report.issues.map(issue => issue.code),
    [
      "invalid-key-bundle",
      "invalid-value",
      "invalid-value",
      "invalid-language-bundle",
      "invalid-language",
    ],
  );
});

test("emits opt-in structured logs and ignores logger failures", () => {
  const entries: Array<{ event: string; level: string }> = [];
  const translator = new Translator({
    fallbackToAnyLanguage: false,
    logger: entry => entries.push({ event: entry.event, level: entry.level }),
  });
  translator.importTranslations(bundle({ greeting: { en: "Hello" } }));
  translator.translateKey("missing");
  assert.deepEqual(entries, [
    { event: "translation-imported", level: "debug" },
    { event: "missing-translation", level: "warn" },
  ]);

  translator.setLogger(() => {
    throw new Error("consumer logger failed");
  });
  assert.doesNotThrow(() => translator.translateKey("still-missing"));
});

test("subscriptions are symmetric and forced refreshes are explicit", () => {
  const translator = new Translator({ language: "en" });
  const events: string[] = [];
  const unsubscribe = translator.subscribe(event =>
    events.push(`${event.language}:${event.forced}`),
  );

  assert.equal(translator.setLanguage("en"), false);
  assert.equal(translator.setLanguage("en", { force: true }), true);
  assert.equal(translator.setLanguage("fi"), true);
  unsubscribe();
  translator.setLanguage("pt");
  assert.deepEqual(events, ["en:true", "fi:false"]);
});

test("validates, observes, imports, and copies explicit language direction", () => {
  const translator = new Translator();
  let changes = 0;
  translator.subscribeLanguages(() => changes++);
  translator.addLanguage({ code: "az_Arab", direction: "rtl" });
  translator.addLanguage({ code: "az-Arab", direction: "rtl" });
  assert.equal(changes, 1);
  assert.deepEqual(translator.getLanguages()[1], { code: "az-Arab", direction: "rtl" });
  assert.ok(Object.isFrozen(translator.getLanguages()[1]));
  translator.addLanguage({ code: "az-Arab", direction: "ltr" });
  assert.equal(changes, 2);
  for (const direction of ["auto", "RTL", "", null, 1]) {
    assert.throws(
      () => translator.addLanguage({ code: "ar", direction: direction as never }),
      /direction/,
    );
    const previous = translator.getLanguages();
    const report = translator.importTranslations(
      {
        "translator-i18n": {
          languages: { ar: { direction: direction as never } },
          "multilingual-data": {},
        },
      },
      { languageMode: "replace" },
    );
    assert.ok(report.issues.some(issue => issue.code === "invalid-language-metadata"));
    assert.ok(report.issues.some(issue => issue.code === "destructive-import-aborted"));
    assert.deepEqual(translator.getLanguages(), previous);
  }
  const report = translator.importTranslations({
    "translator-i18n": {
      languages: { "az-Arab": { direction: "rtl" }, "az-Latn": { direction: "ltr" }, ar: {} },
      "multilingual-data": {},
    },
  });
  assert.deepEqual(report.issues, []);
  assert.equal(changes, 3);
  assert.equal(translator.getLanguages().find(info => info.code === "ar")?.direction, undefined);
  const copy = new Translator();
  copy.copyFrom(translator);
  assert.deepEqual(copy.getLanguages(), translator.getLanguages());
  translator.addLanguage({ code: "az-Arab" });
  assert.equal(changes, 4);
  assert.equal(copy.getLanguages().find(info => info.code === "az-Arab")?.direction, "rtl");
  let copiedChanges = 0;
  copy.subscribeLanguages(() => copiedChanges++);
  copy.copyFrom(translator);
  assert.equal(copiedChanges, 1);
  assert.equal(copy.getLanguages().find(info => info.code === "az-Arab")?.direction, undefined);
  copy.copyFrom(translator);
  assert.equal(copiedChanges, 1);
});

test("language registry mutations are observable and independent of language state and catalogs", () => {
  const translator = new Translator({ language: "fi" });
  translator.importTranslations(bundle({ greeting: { en: "Hello", fi: "Hei" } }));
  const snapshots: string[][] = [];
  const unsubscribe = translator.subscribeLanguages(({ languages }) => {
    assert.ok(Object.isFrozen(languages));
    snapshots.push(languages.map(language => `${language.code}:${language.nativeName ?? ""}`));
  });

  assert.deepEqual(
    translator.getLanguages().map(language => language.code),
    ["en"],
  );
  translator.addLanguage({ code: "fi_FI", nativeName: "Suomi", englishName: "Finnish" });
  translator.addLanguage({ code: "fi-FI", nativeName: "Suomi" });
  assert.deepEqual(translator.getLanguages(), [
    { code: "en", nativeName: "English", englishName: "English" },
    { code: "fi-FI", nativeName: "Suomi" },
  ]);
  assert.ok(Object.isFrozen(translator.getLanguages()));
  assert.ok(Object.isFrozen(translator.getLanguages()[0]));

  assert.equal(translator.removeLanguage("fi_FI"), true);
  assert.equal(translator.removeLanguage("fi-FI"), false);
  assert.equal(translator.getLanguage(), "fi");
  assert.equal(translator.translateKey("greeting"), "Hei");
  translator.clearLanguages();
  assert.deepEqual(translator.getLanguages(), []);
  unsubscribe();
  translator.addLanguage({ code: "pt", nativeName: "Português" });

  assert.deepEqual(snapshots, [
    ["en:English", "fi-FI:Suomi"],
    ["en:English", "fi-FI:Suomi"],
    ["en:English"],
    [],
  ]);
});

test("registers code-only languages and finishes reentrant notifications with current state", () => {
  const translator = new Translator();
  const receivedByLaterListener: string[][] = [];
  let addNestedLanguage = true;
  translator.subscribeLanguages(() => {
    if (!addNestedLanguage) return;
    addNestedLanguage = false;
    translator.addLanguage({ code: "sv" });
  });
  translator.subscribeLanguages(({ languages }) => {
    receivedByLaterListener.push(languages.map(language => language.code));
  });

  translator.addLanguage({ code: "fi" });

  assert.deepEqual(translator.getLanguages(), [
    { code: "en", nativeName: "English", englishName: "English" },
    { code: "fi" },
    { code: "sv" },
  ]);
  assert.deepEqual(receivedByLaterListener, [
    ["en", "fi"],
    ["en", "fi", "sv"],
  ]);
});

test("imports optional language metadata with independent merge, replace, and ignore modes", () => {
  const translator = new Translator();
  const first = translator.importTranslations({
    "translator-i18n": {
      languages: {
        fi: { nativeName: "Suomi", englishName: "Finnish" },
        pt_BR: { nativeName: "Português" },
      },
      "multilingual-data": { greeting: { en: "Hello", fi: "Hei" } },
    },
  });
  assert.equal(first.importedLanguages, 2);
  assert.deepEqual(
    translator.getLanguages().map(language => language.code),
    ["en", "fi", "pt-BR"],
  );

  translator.importTranslations(
    {
      "translator-i18n": {
        languages: { sv: { nativeName: "Svenska" } },
        "multilingual-data": { greeting: { sv: "Hej" } },
      },
    },
    { languageMode: "replace" },
  );
  assert.deepEqual(translator.getLanguages(), [{ code: "sv", nativeName: "Svenska" }]);
  assert.equal(translator.translateKey("greeting", { language: "fi" }), "Hei");

  const ignored = translator.importTranslations(
    {
      "translator-i18n": {
        languages: [] as never,
        "multilingual-data": { farewell: { en: "Bye" } },
      },
    },
    { languageMode: "ignore" },
  );
  assert.equal(ignored.importedLanguages, 0);
  assert.deepEqual(ignored.issues, []);
  assert.deepEqual(translator.getLanguages(), [{ code: "sv", nativeName: "Svenska" }]);
  assert.equal(translator.translateKey("farewell"), "Bye");
});

test("rejects invalid language import modes and protects destructive registry imports", () => {
  const translator = new Translator();
  translator.addLanguage({ code: "fi", nativeName: "Suomi" });

  assert.throws(
    () => translator.importTranslations(bundle({}), { languageMode: "invalid" as never }),
    /unsupported language import mode/,
  );

  const report = translator.importTranslations(
    {
      "translator-i18n": {
        languages: {
          sv: { nativeName: "Svenska" },
          broken: { nativeName: 4 as never },
        },
        "multilingual-data": {},
      },
    },
    { languageMode: "replace" },
  );
  assert.ok(report.issues.some(issue => issue.code === "invalid-language-metadata"));
  assert.ok(report.issues.some(issue => issue.code === "destructive-import-aborted"));
  assert.deepEqual(
    translator.getLanguages().map(language => language.code),
    ["en", "fi"],
  );

  const translationOnly = translator.importTranslations(bundle({ broken: { en: 4 as never } }), {
    languageMode: "replace",
  });
  assert.equal(
    translationOnly.issues.some(issue => issue.code === "destructive-import-aborted"),
    false,
  );
  assert.deepEqual(
    translator.getLanguages().map(language => language.code),
    ["en", "fi"],
  );
});

test("isolates failing subscribers and validates public callback and language metadata", () => {
  const loggedEvents: string[] = [];
  const translator = new Translator({ logger: entry => loggedEvents.push(entry.event) });
  const updates: string[] = [];
  translator.subscribe(() => {
    throw new Error("listener failed");
  });
  translator.subscribe(event => updates.push(event.language));

  assert.equal(translator.setLanguage("fi"), true);
  assert.deepEqual(updates, ["fi"]);
  assert.ok(loggedEvents.includes("language-change-listener-failed"));
  assert.throws(() => translator.subscribe(null as never), /listener must be a function/);
  assert.throws(() => translator.subscribeLanguages(null as never), /listener must be a function/);
  assert.throws(
    () => translator.addLanguage({ code: "pt", nativeName: 123 as never }),
    /nativeName must be a string/,
  );
  assert.throws(
    () => translator.addLanguage({ code: "pt", englishName: 123 as never }),
    /englishName must be a string/,
  );
});

test("file loading preserves duplicate URL positions and rejects HTTP failures atomically", async () => {
  const requested: string[] = [];
  const translator = new Translator({
    fetch: async url => {
      requested.push(url);
      return {
        ok: true,
        json: async () => bundle({ [requested.length]: { en: url } }),
      };
    },
  });
  const reports = await translator.loadTranslationFiles(["same.json", "same.json"]);
  assert.equal(reports.length, 2);
  assert.deepEqual(requested, ["same.json", "same.json"]);

  translator.importTranslations(bundle({ retained: { en: "yes" } }));
  await assert.rejects(
    translator.loadTranslationFiles(["bad.json"], {
      mode: "replace-all",
      fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    }),
  );
  assert.equal(translator.translateKey("retained"), "yes");
});

test("file loading merges both bundle forms in caller order", async () => {
  const translator = new Translator({ language: "fi" });
  const dataByUrl: Record<string, unknown> = {
    "multilingual.json": bundle({ greeting: { en: "Hello", fi: "Hei" } }),
    "language.json": languageBundle({ fi: { greeting: "Terve", extra: ["Lisä", "arvo"] } }),
  };

  const reports = await translator.loadTranslationFiles(["multilingual.json", "language.json"], {
    fetch: async url => ({ ok: true, json: async () => dataByUrl[url] }),
  });

  assert.equal(reports.length, 2);
  assert.equal(translator.translateKey("greeting"), "Terve");
  assert.equal(translator.translateKey("greeting", { language: "en" }), "Hello");
  assert.equal(translator.translateKey("extra"), "Lisäarvo");
});

test("file loading replaces the registry once and restores it after a later thrown import", async () => {
  const translator = new Translator();
  translator.addLanguage({ code: "fi", nativeName: "Suomi" });
  translator.importTranslations(bundle({ retained: { en: "Retained" } }));
  const first = {
    "translator-i18n": {
      languages: { sv: { nativeName: "Svenska" } },
      "multilingual-data": { first: { en: "First" } },
    },
  };
  const second = {
    "translator-i18n": {
      languages: { pt: { nativeName: "Português" } },
      "multilingual-data": { second: { en: "Second" } },
    },
  };

  await translator.loadTranslationFiles(["first.json", "second.json"], {
    languageMode: "replace",
    fetch: async url => ({ ok: true, json: async () => (url === "first.json" ? first : second) }),
  });
  assert.deepEqual(
    translator.getLanguages().map(language => language.code),
    ["sv", "pt"],
  );

  const brokenRoot = {} as Record<string, unknown>;
  Object.defineProperty(brokenRoot, "multilingual-data", {
    enumerable: true,
    get(): never {
      throw new Error("broken parsed object");
    },
  });
  await assert.rejects(
    translator.loadTranslationFiles(["first.json", "broken.json"], {
      mode: "replace-all",
      languageMode: "replace",
      fetch: async url => ({
        ok: true,
        json: async () => (url === "first.json" ? first : { "translator-i18n": brokenRoot }),
      }),
    }),
    /broken parsed object/,
  );
  assert.deepEqual(
    translator.getLanguages().map(language => language.code),
    ["sv", "pt"],
  );
  assert.equal(translator.translateKey("retained"), "Retained");
  assert.equal(translator.translateKey("second"), "Second");
});

test("import replacements insert dollar metacharacters literally", () => {
  const translator = new Translator();
  const replacement = "$& $$ $` $'";
  translator.importTranslations(bundle({ value: { en: "before TOKEN after" } }), {
    replacements: { TOKEN: replacement },
  });
  assert.equal(translator.translateKey("value"), `before ${replacement} after`);
});

test("brace escapes decode with absent, empty, and populated lookup values", () => {
  const translator = new Translator();
  translator.setTranslation("value", { en: "{{name}} {{{name}}} {name} { a, b }" });
  const unresolved = "{name} {{name}} {name} { a, b }";
  assert.equal(translator.translateKey("value"), unresolved);
  assert.equal(translator.translateKey("value", { values: {} }), unresolved);
  assert.equal(translator.translateKey("value", { values: { name: null } }), "{name} {}  { a, b }");
  assert.equal(
    translator.translateKey("value", { values: { name: "Ada" } }),
    "{name} {Ada} Ada { a, b }",
  );
});

test("raw lookup defers both interpolation and brace decoding to downstream parsers", () => {
  const translator = new Translator();
  translator.setTranslation("value", { en: "{{name}} {name}" });
  assert.equal(
    translator.translateKey("value", { interpolate: false, values: { name: "Ada" } }),
    "{{name}} {name}",
  );
  translator.setTranslation("arbitrary", { fi: "{{name}} {name}" });
  assert.equal(translator.translateKey("arbitrary", { interpolate: false }), "{{name}} {name}");
  assert.throws(() => translator.translateKey("value", { interpolate: "no" as never }), TypeError);
});

const subscriptionChannels = [
  {
    method: "subscribe",
    notify: (translator: Translator, value: string) => translator.setLanguage(value),
  },
  {
    method: "subscribeLanguages",
    notify: (translator: Translator, value: string) => translator.addLanguage({ code: value }),
  },
  {
    method: "subscribeCatalog",
    notify: (translator: Translator, value: string) =>
      translator.setTranslation("key", { en: value }),
  },
] as const;

for (const { method, notify } of subscriptionChannels) {
  test(`${method} cleanup cannot remove a later registration of the same callback`, () => {
    const translator = new Translator();
    const seen: string[] = [];
    const listener = () => seen.push("listener");
    const first = translator[method](listener);
    translator[method](() => seen.push("other"));
    const duplicate = translator[method](listener);

    notify(translator, "fi");
    assert.deepEqual(seen.splice(0), ["listener", "other"]);

    duplicate();
    notify(translator, "sv");
    assert.deepEqual(seen.splice(0), ["other"]);

    const current = translator[method](listener);
    duplicate();
    first();
    notify(translator, "de");
    assert.deepEqual(seen.splice(0), ["other", "listener"]);

    current();
    notify(translator, "it");
    assert.deepEqual(seen, ["other"]);
  });

  test(`${method} changes during dispatch affect only later notifications`, () => {
    const translator = new Translator();
    const seen: string[] = [];
    const listener = () => seen.push("listener");
    let replaced = false;
    translator[method](() => {
      seen.push("first");
      if (replaced) return;
      replaced = true;
      unsubscribe();
      translator[method](listener);
    });
    const unsubscribe = translator[method](listener);
    translator[method](() => seen.push("last"));

    notify(translator, "fi");
    assert.deepEqual(seen.splice(0), ["first", "listener", "last"]);
    notify(translator, "sv");
    assert.deepEqual(seen, ["first", "last", "listener"]);
  });
}

test("language changes queue every nested transition FIFO with matching active state", () => {
  const translator = new Translator();
  const seen: Array<[string, string, boolean, string]> = [];
  translator.subscribe(event => {
    if (event.language !== "fi") return;
    assert.equal(translator.setLanguage("sv"), true);
    assert.equal(translator.setLanguage("sv"), false);
    assert.equal(translator.setLanguage("pt"), true);
    assert.equal(translator.setLanguage("pt", { force: true }), true);
    assert.equal(translator.getLanguage(), "fi");
    throw new Error("subscriber failure must not discard queued transitions");
  });
  translator.subscribe(event =>
    seen.push([event.previousLanguage, event.language, event.forced, translator.getLanguage()]),
  );
  translator.setLanguage("fi");
  assert.deepEqual(seen, [
    ["en", "fi", false, "fi"],
    ["fi", "sv", false, "sv"],
    ["sv", "pt", false, "pt"],
    ["pt", "pt", true, "pt"],
  ]);
  assert.equal(translator.getLanguage(), "pt");
});

test("event wrappers cannot be changed by earlier subscribers", () => {
  const translator = new Translator();
  let languageEvent!: LanguageChangeEvent;
  let registryEvent!: LanguageRegistryChangeEvent;
  const mutationResults: boolean[] = [];
  const received: unknown[] = [];
  translator.subscribe(event => {
    languageEvent = event;
    mutationResults.push(Reflect.set(event, "language", "corrupted"));
  });
  translator.subscribe(event => received.push(event.language));
  translator.subscribeLanguages(event => {
    registryEvent = event;
    mutationResults.push(Reflect.set(event, "languages", []));
  });
  translator.subscribeLanguages(event => received.push(event.languages.length));
  translator.setLanguage("fi");
  translator.addLanguage({ code: "fi" });
  assert.deepEqual(mutationResults, [false, false]);
  assert.deepEqual(received, ["fi", 2]);
  assert.ok(Object.isFrozen(languageEvent));
  assert.ok(Object.isFrozen(registryEvent));
});

test("logger receives detached frozen import details without freezing the returned report", () => {
  let entry: Readonly<TranslatorLogEntry> | undefined;
  let mutationSucceeded: boolean | undefined;
  const translator = new Translator({
    logger: value => {
      entry = value;
      const issues = value.details?.issues as unknown[];
      mutationSucceeded = Reflect.set(issues, "length", 0);
      throw new Error("logger failure");
    },
  });
  const report = translator.importTranslations(bundle({ bad: { en: 4 } }));
  assert.equal(mutationSucceeded, false);
  assert.ok(Object.isFrozen(entry));
  assert.ok(Object.isFrozen(entry?.details));
  const loggedIssues = entry?.details?.issues as unknown[];
  assert.ok(Object.isFrozen(loggedIssues));
  assert.ok(Object.isFrozen(loggedIssues[0]));
  assert.equal(report.issues.length, 1);
  assert.notEqual(entry?.details?.issues, report.issues);
  report.issues.length = 0;
  assert.equal((entry?.details?.issues as unknown[]).length, 1);
});

test("logger preserves the original error identity", () => {
  const error = new Error("subscriber failure");
  let logged: unknown;
  const translator = new Translator({
    logger: entry => {
      logged = entry.error;
    },
  });
  translator.subscribe(() => {
    throw error;
  });
  translator.setLanguage("fi");
  assert.equal(logged, error);
  assert.equal(Object.isFrozen(error), false);
});

test("observes rejected subscriber and logger promises without delaying later callbacks", async () => {
  const languageError = new Error("async language failure");
  const registryError = new Error("async registry failure");
  const entries: Readonly<TranslatorLogEntry>[] = [];
  const calls: string[] = [];
  const translator = new Translator({
    logger: async entry => {
      entries.push(entry);
      await Promise.resolve();
      throw new Error("async logger failure");
    },
  });
  translator.subscribe(async () => {
    await Promise.resolve();
    throw languageError;
  });
  translator.subscribe(() => {
    calls.push("language");
  });
  translator.subscribeLanguages(async () => {
    await Promise.resolve();
    throw registryError;
  });
  translator.subscribeLanguages(() => {
    calls.push("registry");
  });
  translator.setLanguage("fi");
  translator.addLanguage({ code: "fi" });
  translator.setTranslation("value", { fi: "Value" });
  assert.deepEqual(calls, ["language", "registry"]);
  assert.equal(translator.translateKey("value"), "Value");
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(
    entries.find(entry => entry.event === "language-change-listener-failed")?.error,
    languageError,
  );
  assert.equal(
    entries.find(entry => entry.event === "language-registry-listener-failed")?.error,
    registryError,
  );
});

test("observes foreign thenables and throwing then getters from callbacks", async () => {
  const thenError = new Error("then getter failure");
  const foreignError = new Error("foreign promise failure");
  const entries: Readonly<TranslatorLogEntry>[] = [];
  const translator = new Translator({
    logger: () => ({
      get then() {
        throw thenError;
      },
    }),
  });
  // Non-native callback results must be assimilated rather than checked with instanceof Promise.
  translator.setTranslation("value", { en: "Value" });
  translator.setLogger(entry => {
    entries.push(entry);
  });
  translator.subscribe(() => ({
    get then() {
      throw thenError;
    },
  }));
  translator.subscribeLanguages(() =>
    runInNewContext("Promise.reject(error)", { error: foreignError }),
  );
  translator.setLanguage("fi");
  translator.addLanguage({ code: "fi" });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(
    entries.find(entry => entry.event === "language-change-listener-failed")?.error,
    thenError,
  );
  assert.equal(
    entries.find(entry => entry.event === "language-registry-listener-failed")?.error,
    foreignError,
  );
});

test("both bundle orientations reject empty keys and guard destructive imports", () => {
  for (const data of [
    bundle({ "": { en: "bad" }, good: { en: "good" } }),
    languageBundle({ en: { "": "bad", good: "good" } }),
  ]) {
    const translator = new Translator();
    const report = translator.importTranslations(data);
    assert.equal(report.importedKeys, 1);
    assert.equal(report.importedValues, 1);
    assert.equal(report.issues[0]?.code, "invalid-key");
    assert.equal(translator.getTranslationData().has(""), false);
    translator.setTranslation("retained", { en: "old" });
    const rejected = translator.importTranslations(data, { mode: "replace-all" });
    assert.ok(rejected.issues.some(issue => issue.code === "destructive-import-aborted"));
    assert.equal(translator.translateKey("retained"), "old");
    assert.throws(() => translator.setTranslation("", { en: "bad" }), /non-empty string/);
  }
});

test("setTranslation supports cross-realm and structural ReadonlyMaps without retaining them", () => {
  const foreign = runInNewContext('new Map([["en", "foreign"]])') as Map<string, string>;
  const map = new Map([["en", "structural"]]);
  const structural: ReadonlyMap<string, string> = {
    size: map.size,
    get: map.get.bind(map),
    has: map.has.bind(map),
    entries: map.entries.bind(map),
    keys: map.keys.bind(map),
    values: map.values.bind(map),
    forEach: map.forEach.bind(map),
    [Symbol.iterator]: map[Symbol.iterator].bind(map),
  };
  const translator = new Translator();
  assert.deepEqual(translator.setTranslation("foreign", foreign).issues, []);
  assert.deepEqual(translator.setTranslation("structural", structural).issues, []);
  foreign.set("en", "mutated");
  map.set("en", "mutated");
  assert.equal(translator.translateKey("foreign"), "foreign");
  assert.equal(translator.translateKey("structural"), "structural");
});

test("unsupported direct-update input throws before it can delete an existing key", () => {
  const translator = new Translator();
  translator.setTranslation("retained", { en: "old" });
  for (const input of [null, undefined, [], new Set(), new Date(), 4, "text"]) {
    assert.throws(() => translator.setTranslation("retained", input as never), TypeError);
    assert.equal(translator.translateKey("retained"), "old");
  }
  const malformed = { entries: () => [[4, "bad"]], get: () => undefined, has: () => false };
  assert.throws(() => translator.setTranslation("retained", malformed as never), TypeError);
  assert.equal(translator.translateKey("retained"), "old");
});

test("invalid constructor and setter options throw without changing existing state", () => {
  for (const options of [
    null,
    [],
    { language: null },
    { language: 4 },
    { fallbackLanguage: null },
    { missingTranslationPolicy: "typo" },
    { missingTranslationPolicy: null },
    { missingTranslationText: 4 },
    { missingTranslationText: null },
    { fallbackToAnyLanguage: "yes" },
    { fallbackToAnyLanguage: null },
    { logger: null },
    { fetch: {} },
  ])
    assert.throws(() => new Translator(options as never), TypeError);
  const translator = new Translator({
    missingTranslationPolicy: "text",
    missingTranslationText: "old",
  });
  assert.throws(() => translator.setMissingTranslationPolicy("typo" as never), TypeError);
  assert.throws(() => translator.setMissingTranslationText(4 as never), TypeError);
  assert.throws(() => translator.setLanguage("fi", { force: "yes" as never }), TypeError);
  assert.throws(() => translator.setFallbackLanguage(4 as never), TypeError);
  assert.throws(() => translator.setLogger({} as never), TypeError);
  assert.equal(translator.translateKey("missing"), "old");
  assert.equal(translator.getLanguage(), "en");
  assert.equal(translator.getFallbackLanguage(), "en");
  for (const options of [
    { mode: null },
    { languageMode: null },
    { replacements: [] },
    { replacements: { token: {} } },
  ]) {
    assert.throws(() => translator.importTranslations(bundle({}), options as never), TypeError);
  }
});

test("loader snapshots options, URLs, replacements, fetch, and signal before awaiting", async () => {
  let resolveJson!: (value: unknown) => void;
  const json = new Promise<unknown>(resolve => {
    resolveJson = resolve;
  });
  const originalSignal = new AbortController().signal;
  const requested: string[] = [];
  const replacements = { TOKEN: "original" };
  const options: TranslationLoadOptions = {
    mode: "merge",
    languageMode: "merge",
    replacements,
    signal: originalSignal,
    fetch: async (url, init) => {
      requested.push(url);
      assert.equal(init?.signal, originalSignal);
      return { json: async () => json };
    },
  };
  const translator = new Translator();
  translator.setTranslation("retained", { en: "old" });
  const urls = ["original.json"];
  const loading = translator.loadTranslationFiles(urls, options);
  options.mode = "replace-all";
  options.languageMode = "replace";
  replacements.TOKEN = "mutated";
  options.replacements = { TOKEN: "changed" };
  options.signal = new AbortController().signal;
  options.fetch = async () => {
    throw new Error("changed fetch");
  };
  urls[0] = "changed.json";
  resolveJson({
    "translator-i18n": { languages: { fi: {} }, "multilingual-data": { value: { en: "TOKEN" } } },
  });
  await loading;
  assert.deepEqual(requested, ["original.json"]);
  assert.equal(translator.translateKey("value"), "original");
  assert.equal(translator.translateKey("retained"), "old");
  assert.deepEqual(
    translator.getLanguages().map(language => language.code),
    ["en", "fi"],
  );
});

test("loader commits all files before callbacks and preserves callback writes", async () => {
  const observed: string[][] = [];
  const registries: string[][] = [];
  const translator = new Translator({
    logger: entry => {
      if (entry.event !== "translation-imported") return;
      observed.push([...translator.getTranslationData().keys()]);
      translator.setMissingTranslationText("logger ran");
    },
  });
  translator.subscribeLanguages(event => {
    registries.push(event.languages.map(language => language.code));
    assert.deepEqual(
      event.languages.map(language => language.code),
      ["fi", "sv"],
    );
    assert.equal(translator.translateKey("first"), "first");
    assert.equal(translator.translateKey("second"), "second");
    translator.setTranslation("callback", { en: "retained" });
  });
  await translator.loadTranslationFiles(["first", "second"], {
    mode: "replace-all",
    languageMode: "replace",
    fetch: async url => ({
      json: async () => ({
        "translator-i18n": {
          languages: { [url === "first" ? "fi" : "sv"]: {} },
          "multilingual-data": { [url]: { en: url } },
        },
      }),
    }),
  });
  assert.equal(translator.translateKey("callback"), "retained");
  assert.deepEqual(registries, [["fi", "sv"]]);
  assert.ok(observed.length >= 2);
  assert.ok(observed.every(keys => keys.includes("first") && keys.includes("second")));
});

test("thrown staged imports emit no temporary notifications or logs and preserve live state", async () => {
  const notifications: unknown[] = [];
  const translator = new Translator();
  translator.setTranslation("old", { en: "old" });
  translator.subscribeLanguages(event => {
    notifications.push(event);
    translator.setTranslation("callback", { en: "must never run" });
  });
  translator.setLogger(entry => notifications.push(entry));
  const failure = new Error("broken import");
  const broken: Record<string, unknown> = {};
  Object.defineProperty(broken, "multilingual-data", {
    enumerable: true,
    get() {
      throw failure;
    },
  });
  await assert.rejects(
    translator.loadTranslationFiles(["first", "broken"], {
      mode: "replace-all",
      languageMode: "replace",
      fetch: async url => ({
        json: async () =>
          url === "first"
            ? {
                "translator-i18n": {
                  languages: { fi: {} },
                  "multilingual-data": { first: { en: "first" } },
                },
              }
            : { "translator-i18n": broken },
      }),
    }),
    error => error === failure,
  );
  assert.deepEqual(notifications, []);
  assert.equal(translator.translateKey("old"), "old");
  assert.equal(translator.getTranslationData().has("first"), false);
  assert.equal(translator.getTranslationData().has("callback"), false);
  assert.deepEqual(
    translator.getLanguages().map(language => language.code),
    ["en"],
  );
});

test("loader validation issues remain report data and only the first file replaces", async () => {
  const translator = new Translator();
  translator.setTranslation("old", { en: "old" });
  const reports = await translator.loadTranslationFiles(["first", "second"], {
    mode: "replace-all",
    languageMode: "replace",
    fetch: async url => ({
      json: async () =>
        url === "first"
          ? {
              "translator-i18n": {
                languages: { fi: {} },
                "multilingual-data": { first: { en: "first" } },
              },
            }
          : {
              "translator-i18n": {
                languages: { sv: {} },
                "multilingual-data": { second: { en: "second" }, bad: { en: 4 } },
              },
            },
    }),
  });
  assert.equal(reports[1]?.issues[0]?.code, "invalid-value");
  assert.deepEqual([...translator.getTranslationData().keys()], ["first", "second"]);
  assert.deepEqual(
    translator.getLanguages().map(language => language.code),
    ["fi", "sv"],
  );
});

test("loader rejects programmer options before starting requests", async () => {
  const translator = new Translator();
  let requested = false;
  const fetch = async () => {
    requested = true;
    return { json: async () => bundle({}) };
  };
  for (const options of [
    { mode: "invalid" },
    { replacements: { TOKEN: {} } },
    { signal: {} },
    { fetch: {} },
  ]) {
    await assert.rejects(
      translator.loadTranslationFiles(["file"], { fetch, ...options } as never),
      TypeError,
    );
  }
  assert.equal(requested, false);
});

test("core types compile without ambient types and retain native abort/fetch compatibility", async () => {
  const directory = await mkdtemp(join(tmpdir(), "translator-core-types-"));
  const types = fileURLToPath(new URL("../src/types.ts", import.meta.url));
  const index = fileURLToPath(new URL("../src/index.ts", import.meta.url));
  const compiler = resolve(
    dirname(fileURLToPath(import.meta.resolve("typescript/package.json"))),
    "bin/tsc",
  );
  try {
    const imports = `import type { TranslationAbortSignal, TranslatorFetch, LanguageChangeEvent, LanguageRegistryChangeEvent } from ${JSON.stringify(types)};\nimport { Translator, formatNumberToParts, formatCurrencyToParts, formatRelativeTimeToParts, formatDateToParts, formatTimeToParts, formatWeekdayToParts, formatNumberRange, formatNumberRangeToParts, formatCurrencyRange, formatCurrencyRangeToParts, formatDateRange, formatDateRangeToParts, formatTimeRange, formatTimeRangeToParts, type CurrencyFormatOptions, type CalendarDate, type ClockTime, type DateFormatOptions, type TimeFormatOptions, type WeekdayFormatOptions } from ${JSON.stringify(index)};\n`;
    await writeFile(
      join(directory, "clean.ts"),
      `${imports}
      import * as temporal from ${JSON.stringify(index)};
      // @ts-expect-error DOM timestamp parsing is not a public core API.
      temporal.parseDateTime;
      // @ts-expect-error DOM extensions remain outside the DOM-free root.
      temporal.intlDomExtension;
      const instantOptions: temporal.DateTimeFormatOptions = { timeZone: "Europe/Helsinki", language: "fi" };
      ${["", "ToParts", "Range", "RangeToParts"]
        .map(suffix => {
          const range = suffix.startsWith("Range");
          const values = range ? "new Date(), new Date()" : "new Date()";
          const calendars = range ? '"2026-10-03", "2026-10-04"' : '"2026-10-03"';
          const result = suffix.endsWith("ToParts")
            ? range
              ? "Intl.DateTimeRangeFormatPart[]"
              : "Intl.DateTimeFormatPart[]"
            : "string";
          return `
        const instant${suffix || "Text"}: ${result} = temporal.formatDateTime${suffix}(${values}, "en", instantOptions);
        const methodInstant${suffix || "Text"}: ${result} = new temporal.Translator().formatDateTime${suffix}(${values}, instantOptions);
        // @ts-expect-error Calendar helpers never accept Date instants.
        temporal.formatDate${suffix}(${values}, "en");
        // @ts-expect-error Calendar methods never accept Date instants.
        new temporal.Translator().formatDate${suffix}(${values});
        // @ts-expect-error Instant helpers require options with an explicit zone.
        temporal.formatDateTime${suffix}(${values}, "en");
        // @ts-expect-error Instant methods require options with an explicit zone.
        new temporal.Translator().formatDateTime${suffix}(${values});
        // @ts-expect-error An empty options object does not provide a zone.
        temporal.formatDateTime${suffix}(${values}, "en", {});
        // @ts-expect-error Undefined is not an explicit zone.
        new temporal.Translator().formatDateTime${suffix}(${values}, { timeZone: undefined });
        // @ts-expect-error Calendar strings are not instants.
        temporal.formatDateTime${suffix}(${calendars}, "en", instantOptions);
        // @ts-expect-error Calendar records are not instants.
        new temporal.Translator().formatDateTime${suffix}(${range ? "{ year: 2026, month: 10, day: 3 }, new Date()" : "{ year: 2026, month: 10, day: 3 }"}, instantOptions);
        // @ts-expect-error Numeric timestamps are not Date objects.
        temporal.formatDateTime${suffix}(${range ? "new Date(), 0" : "0"}, "en", instantOptions);
        ${[
          "timeStyle",
          "hour",
          "minute",
          "second",
          "fractionalSecondDigits",
          "dayPeriod",
          "hour12",
          "hourCycle",
          "timeZone",
          "timeZoneName",
        ]
          .map(
            key => `
        // @ts-expect-error Calendar options forbid ${key}.
        temporal.formatDate${suffix}(${calendars}, "en", { ${key}: ${key === "hour12" ? "false" : key === "fractionalSecondDigits" ? "3" : ["hour", "minute", "second"].includes(key) ? '"numeric"' : key === "hourCycle" ? '"h23"' : key === "timeZone" ? '"UTC"' : '"short"'} });
        // @ts-expect-error Calendar method options forbid ${key}.
        new temporal.Translator().formatDate${suffix}(${calendars}, { ${key}: ${key === "hour12" ? "false" : key === "fractionalSecondDigits" ? "3" : ["hour", "minute", "second"].includes(key) ? '"numeric"' : key === "hourCycle" ? '"h23"' : key === "timeZone" ? '"UTC"' : '"short"'} });`,
          )
          .join("\n")}
        `;
        })
        .join("\n")}
      ${["", "ToParts", "Range", "RangeToParts"]
        .map(suffix =>
          ["timeZone", "timeZoneName"]
            .map(
              key => `
      // @ts-expect-error Weekdays forbid zones.
      temporal.formatWeekday${suffix}(${suffix.startsWith("Range") ? "0, 6" : "0"}, "en", { ${key}: "UTC" });
      // @ts-expect-error Weekday methods forbid zones.
      new temporal.Translator().formatWeekday${suffix}(${suffix.startsWith("Range") ? "0, 6" : "0"}, { ${key}: "UTC" });`,
            )
            .join("\n"),
        )
        .join("\n")}
      declare const signal: TranslationAbortSignal;
      new Translator().loadTranslationFiles([], { signal });
      declare const event: LanguageChangeEvent;
      // @ts-expect-error Events are immutable.
      event.language = "fi";
      declare const registry: LanguageRegistryChangeEvent;
      // @ts-expect-error Registry event wrappers are immutable.
      registry.languages = [];
      const translator = new Translator();
      const rounding: Intl.NumberFormatOptions = {
        roundingMode: "halfEven", roundingPriority: "morePrecision",
        roundingIncrement: 1, trailingZeroDisplay: "stripIfInteger",
      };
      const number: Intl.NumberFormatPart[] = formatNumberToParts(1.25, "en", rounding);
      const currency: Intl.NumberFormatPart[] = formatCurrencyToParts(1.25, "en", { ...rounding, currency: "EUR" });
      const relative: Intl.RelativeTimeFormatPart[] = formatRelativeTimeToParts(-1, "day", "en", { numeric: "auto" });
      const methodNumber: Intl.NumberFormatPart[] = translator.formatNumberToParts(1.25, { ...rounding, language: "fi" });
      const methodCurrency: Intl.NumberFormatPart[] = translator.formatCurrencyToParts(1.25, { ...rounding, currency: "EUR" });
       const methodRelative: Intl.RelativeTimeFormatPart[] = translator.formatRelativeTimeToParts(1, "weeks");
       const currencyOptions: CurrencyFormatOptions = { ...rounding, currency: "eur", language: "fi" };
       const numberRange: string = formatNumberRange(1, 2, "en");
       const currencyRange: string = formatCurrencyRange(1, 2, "en", currencyOptions);
       const numberRangeParts: Intl.NumberRangeFormatPart[] = formatNumberRangeToParts(1, 2, "en", { ...rounding, language: "fi" });
       const currencyRangeParts: Intl.NumberRangeFormatPart[] = formatCurrencyRangeToParts(1, 2, "en", currencyOptions);
       const methodNumberRange: string = translator.formatNumberRange(1, 2, { ...rounding, language: "fi" });
       const methodCurrencyRange: string = translator.formatCurrencyRange(1, 2, currencyOptions);
       const methodNumberRangeParts: Intl.NumberRangeFormatPart[] = translator.formatNumberRangeToParts(1, 2);
       const methodCurrencyRangeParts: Intl.NumberRangeFormatPart[] = translator.formatCurrencyRangeToParts(1, 2, currencyOptions);
       const approximation: Intl.NumberRangeFormatPart = { type: "approximatelySign", value: "~", source: "shared" };
       numberRangeParts.push(approximation);
       currencyRangeParts[0]!.source = "endRange";
       for (const part of methodNumberRangeParts) {
         const source: "startRange" | "endRange" | "shared" = part.source;
         // @ts-expect-error Native range source metadata is a closed union.
         part.source = "start";
       }
       for (const format of [formatNumberRange, formatNumberRangeToParts]) {
         format(1, 2, "en");
         // @ts-expect-error Start endpoints do not coerce strings.
         format("1", 2, "en");
         // @ts-expect-error End endpoints do not coerce strings.
         format(1, "2", "en");
         // @ts-expect-error Start endpoints do not accept bigint.
         format(1n, 2, "en");
         // @ts-expect-error End endpoints do not accept bigint.
         format(1, 2n, "en");
       }
       for (const format of [translator.formatNumberRange, translator.formatNumberRangeToParts]) {
         // @ts-expect-error Start endpoints do not coerce strings.
         format("1", 2);
         // @ts-expect-error End endpoints do not coerce strings.
         format(1, "2");
         // @ts-expect-error Start endpoints do not accept bigint.
         format(1n, 2);
         // @ts-expect-error End endpoints do not accept bigint.
         format(1, 2n);
       }
       for (const format of [formatCurrencyRange, formatCurrencyRangeToParts]) {
         // @ts-expect-error Currency range options are required.
         format(1, 2, "en");
         // @ts-expect-error Currency range codes are required.
         format(1, 2, "en", {});
         // @ts-expect-error Start endpoints do not coerce strings.
         format("1", 2, "en", currencyOptions);
         // @ts-expect-error End endpoints do not coerce strings.
         format(1, "2", "en", currencyOptions);
         // @ts-expect-error Start endpoints do not accept bigint.
         format(1n, 2, "en", currencyOptions);
         // @ts-expect-error End endpoints do not accept bigint.
         format(1, 2n, "en", currencyOptions);
       }
       for (const format of [translator.formatCurrencyRange, translator.formatCurrencyRangeToParts]) {
         // @ts-expect-error Currency range method options are required.
         format(1, 2);
         // @ts-expect-error Currency range method codes are required.
         format(1, 2, {});
         // @ts-expect-error Start endpoints do not coerce strings.
         format("1", 2, currencyOptions);
         // @ts-expect-error End endpoints do not coerce strings.
         format(1, "2", currencyOptions);
         // @ts-expect-error Start endpoints do not accept bigint.
         format(1n, 2, currencyOptions);
         // @ts-expect-error End endpoints do not accept bigint.
         format(1, 2n, currencyOptions);
       }
       // @ts-expect-error Number range strings are not parts arrays.
       const wrongNumberRange: Intl.NumberRangeFormatPart[] = formatNumberRange(1, 2, "en");
       // @ts-expect-error Currency range strings are not parts arrays.
       const wrongCurrencyRange: Intl.NumberRangeFormatPart[] = formatCurrencyRange(1, 2, "en", currencyOptions);
       // @ts-expect-error Number range parts are not strings.
       const wrongNumberRangeParts: string = formatNumberRangeToParts(1, 2, "en");
       // @ts-expect-error Currency range parts are not strings.
       const wrongCurrencyRangeParts: string = formatCurrencyRangeToParts(1, 2, "en", currencyOptions);
       // @ts-expect-error Number range method strings are not parts arrays.
       const wrongMethodNumberRange: Intl.NumberRangeFormatPart[] = translator.formatNumberRange(1, 2);
       // @ts-expect-error Currency range method strings are not parts arrays.
       const wrongMethodCurrencyRange: Intl.NumberRangeFormatPart[] = translator.formatCurrencyRange(1, 2, currencyOptions);
       // @ts-expect-error Number range method parts are not strings.
       const wrongMethodNumberRangeParts: string = translator.formatNumberRangeToParts(1, 2);
       // @ts-expect-error Currency range method parts are not strings.
       const wrongMethodCurrencyRangeParts: string = translator.formatCurrencyRangeToParts(1, 2, currencyOptions);
      const calendar: CalendarDate = { year: 2026, month: 10, day: 3 };
      const clock: ClockTime = { hour: 13, minute: 45, second: 0 };
      const dateOptions: DateFormatOptions = { language: "fi", dateStyle: "long" };
      const timeOptions: TimeFormatOptions = { language: "fi", timeStyle: "medium", hour12: false };
      const weekdayOptions: WeekdayFormatOptions = { language: "fi", width: "short" };
      const dateRange: string = formatDateRange(calendar, "2026-10-04", "en", dateOptions);
      const timeRange: string = formatTimeRange("13:00", clock, "en", timeOptions);
      const dateRangeParts: Intl.DateTimeRangeFormatPart[] = formatDateRangeToParts(calendar, calendar, "en", dateOptions);
      const timeRangeParts: Intl.DateTimeRangeFormatPart[] = formatTimeRangeToParts(clock, "14:00", "en", timeOptions);
      const methodDateRange: string = translator.formatDateRange(calendar, calendar, dateOptions);
      const methodTimeRange: string = translator.formatTimeRange(clock, "14:00", timeOptions);
      const methodDateRangeParts: Intl.DateTimeRangeFormatPart[] = translator.formatDateRangeToParts("2026-10-03", calendar, dateOptions);
      const methodTimeRangeParts: Intl.DateTimeRangeFormatPart[] = translator.formatTimeRangeToParts("13:00", clock, timeOptions);
      for (const parts of [dateRangeParts, timeRangeParts, methodDateRangeParts, methodTimeRangeParts]) {
        parts.push({ type: "literal", value: "consumer-owned", source: "shared" });
        parts[0]!.value = "consumer-owned";
        const source: "startRange" | "endRange" | "shared" = parts[0]!.source;
        parts[0]!.source = "endRange";
        // @ts-expect-error Native source metadata is a closed union.
        parts[0]!.source = "start";
      }
      for (const format of [formatDateRange, formatDateRangeToParts]) {
        format(calendar, "2026-10-04", "en");
        // @ts-expect-error Calendar ranges reject two instants.
        format(new Date(), new Date(), "en");
        // @ts-expect-error Calendar ranges reject an instant start.
        format(new Date(), calendar, "en");
        // @ts-expect-error Calendar ranges reject an instant end.
        format("2026-10-03", new Date(), "en");
        // @ts-expect-error Date start endpoints do not accept timestamps.
        format(0, calendar, "en");
        // @ts-expect-error Date end endpoints require complete calendar records.
        format(calendar, { year: 2026, month: 10 }, "en");
      }
      for (const format of [translator.formatDateRange, translator.formatDateRangeToParts]) {
        format(calendar, "2026-10-04");
        // @ts-expect-error Calendar ranges reject two instants.
        format(new Date(), new Date());
        // @ts-expect-error Calendar ranges reject an instant end.
        format(calendar, new Date());
        // @ts-expect-error Calendar ranges reject an instant start.
        format(new Date(), "2026-10-04");
        // @ts-expect-error Date start records require a day.
        format({ year: 2026, month: 10 }, calendar);
        // @ts-expect-error Date end endpoints do not accept timestamps.
        format(calendar, 0);
      }
      for (const format of [formatTimeRange, formatTimeRangeToParts]) {
        format("13:00", clock, "en");
        format(clock, "14:00", "en");
        // @ts-expect-error Clock start endpoints are not Date instants.
        format(new Date(), clock, "en");
        // @ts-expect-error Clock end records require minutes.
        format(clock, { hour: 14 }, "en");
        // @ts-expect-error Clock options forbid zones.
        format(clock, clock, "en", { timeZone: "UTC" });
        // @ts-expect-error Long clock styles expose a zone.
        format(clock, clock, "en", { timeStyle: "long" });
      }
      for (const format of [translator.formatTimeRange, translator.formatTimeRangeToParts]) {
        format(clock, "14:00");
        format("13:00", clock);
        // @ts-expect-error Clock start records require minutes.
        format({ hour: 13 }, clock);
        // @ts-expect-error Clock end endpoints are not Date instants.
        format(clock, new Date());
        // @ts-expect-error Clock options forbid calendar fields.
        format(clock, clock, { year: "numeric" });
        // @ts-expect-error Full clock styles expose a zone.
        format(clock, clock, { timeStyle: "full" });
      }
      // @ts-expect-error Date range strings are not parts arrays.
      const wrongDateRange: Intl.DateTimeRangeFormatPart[] = formatDateRange(calendar, calendar, "en");
      // @ts-expect-error Clock range strings are not parts arrays.
      const wrongTimeRange: Intl.DateTimeRangeFormatPart[] = formatTimeRange(clock, clock, "en");
      // @ts-expect-error Date range parts are not strings.
      const wrongDateRangeParts: string = formatDateRangeToParts(calendar, calendar, "en");
      // @ts-expect-error Clock range parts are not strings.
      const wrongTimeRangeParts: string = formatTimeRangeToParts(clock, clock, "en");
      // @ts-expect-error Date method strings are not parts arrays.
      const wrongMethodDateRange: Intl.DateTimeRangeFormatPart[] = translator.formatDateRange(calendar, calendar);
      // @ts-expect-error Clock method strings are not parts arrays.
      const wrongMethodTimeRange: Intl.DateTimeRangeFormatPart[] = translator.formatTimeRange(clock, clock);
      // @ts-expect-error Date method parts are not strings.
      const wrongMethodDateRangeParts: string = translator.formatDateRangeToParts(calendar, calendar);
      // @ts-expect-error Clock method parts are not strings.
      const wrongMethodTimeRangeParts: string = translator.formatTimeRangeToParts(clock, clock);
      const date: Intl.DateTimeFormatPart[] = formatDateToParts(calendar, "en", dateOptions);
      const time: Intl.DateTimeFormatPart[] = formatTimeToParts(clock, "en", timeOptions);
      const weekday: Intl.DateTimeFormatPart[] = formatWeekdayToParts(0, "en", weekdayOptions);
      const methodDate: Intl.DateTimeFormatPart[] = translator.formatDateToParts(calendar, dateOptions);
      const methodTime: Intl.DateTimeFormatPart[] = translator.formatTimeToParts("13:45", timeOptions);
      const methodWeekday: Intl.DateTimeFormatPart[] = translator.formatWeekdayToParts(6, weekdayOptions);
      ${["Range", "RangeToParts"]
        .map(
          suffix => `
      const weekday${suffix}: ${suffix === "Range" ? "string" : "Intl.DateTimeRangeFormatPart[]"} = temporal.formatWeekday${suffix}(4, 0, "en", weekdayOptions);
      const methodWeekday${suffix}: ${suffix === "Range" ? "string" : "Intl.DateTimeRangeFormatPart[]"} = translator.formatWeekday${suffix}(6, 6, weekdayOptions);
      temporal.formatWeekday${suffix}(0, 6, "en");
      translator.formatWeekday${suffix}(4, 0);
      // @ts-expect-error Weekday ranges require numeric starts.
      temporal.formatWeekday${suffix}("0", 6, "en");
      // @ts-expect-error Weekday ranges require numeric ends.
      temporal.formatWeekday${suffix}(0, "6", "en");
      // @ts-expect-error Weekday method ranges require numeric starts.
      translator.formatWeekday${suffix}(new Date(), 6);
      // @ts-expect-error Weekday method ranges require numeric ends.
      translator.formatWeekday${suffix}(0, { day: 6 });
      // @ts-expect-error Standalone weekday ranges require a language.
      temporal.formatWeekday${suffix}(0, 6);
      // @ts-expect-error Weekday methods require both endpoints.
      translator.formatWeekday${suffix}(0);
      // @ts-expect-error Weekday range widths retain native choices.
      temporal.formatWeekday${suffix}(0, 6, "en", { width: "wide" });
      // @ts-expect-error Weekday range method widths retain native choices.
      translator.formatWeekday${suffix}(0, 6, { width: "wide" });
      // @ts-expect-error Weekday range options do not expose synthetic date fields.
      temporal.formatWeekday${suffix}(0, 6, "en", { year: "numeric" });
      // @ts-expect-error Weekday range options do not expose synthetic clock fields.
      translator.formatWeekday${suffix}(0, 6, { hour: "numeric" });
      // @ts-expect-error Weekday range return forms remain distinct.
      const wrongWeekday${suffix}: ${suffix === "Range" ? "Intl.DateTimeRangeFormatPart[]" : "string"} = temporal.formatWeekday${suffix}(0, 6, "en");
      // @ts-expect-error Weekday method range return forms remain distinct.
      const wrongMethodWeekday${suffix}: ${suffix === "Range" ? "Intl.DateTimeRangeFormatPart[]" : "string"} = translator.formatWeekday${suffix}(0, 6);
      `,
        )
        .join("\n")}
      weekdayRangeToParts.push({ type: "weekday", value: "consumer-owned", source: "shared" });
      methodWeekdayRangeToParts[0]!.value = "consumer-owned";
      for (const part of weekdayRangeToParts) {
        const source: "startRange" | "endRange" | "shared" = part.source;
      }
      // @ts-expect-error Native range source metadata remains required.
      weekdayRangeToParts.push({ type: "weekday", value: "missing source" });
      // @ts-expect-error Calendar helpers reject Date instants.
      formatDateToParts(new Date(), "en");
      formatDateToParts("2026-10-03", "en");
      translator.formatDateToParts(calendar);
      translator.formatDateToParts("2026-10-03");
      formatTimeToParts("13:45:00", "en");
      translator.formatTimeToParts(clock);
      formatWeekdayToParts(6, "en");
      translator.formatWeekdayToParts(0);
      date.push({ type: "literal", value: "consumer-owned" });
      time[0]!.value = "consumer-owned";
      // @ts-expect-error Dates do not accept numeric timestamps.
      formatDateToParts(0, "en");
      // @ts-expect-error Calendar records require a day.
      translator.formatDateToParts({ year: 2026, month: 10 });
      // @ts-expect-error Clock inputs are not Date instants.
      formatTimeToParts(new Date(), "en");
      // @ts-expect-error Clock records require minutes.
      translator.formatTimeToParts({ hour: 13 });
      // @ts-expect-error Weekdays use numeric indices, not names.
      formatWeekdayToParts("Monday", "en");
      // @ts-expect-error Weekday methods do not coerce strings.
      translator.formatWeekdayToParts("0");
      // @ts-expect-error Clock parts forbid date styles.
      formatTimeToParts(clock, "en", { dateStyle: "short" });
      // @ts-expect-error Clock parts forbid eras.
      translator.formatTimeToParts(clock, { era: "short" });
      // @ts-expect-error Clock parts forbid years.
      formatTimeToParts(clock, "en", { year: "numeric" });
      // @ts-expect-error Clock parts forbid months.
      translator.formatTimeToParts(clock, { month: "long" });
      // @ts-expect-error Clock parts forbid days.
      formatTimeToParts(clock, "en", { day: "numeric" });
      // @ts-expect-error Clock parts forbid weekdays.
      translator.formatTimeToParts(clock, { weekday: "long" });
      // @ts-expect-error Clock parts forbid time zones.
      formatTimeToParts(clock, "en", { timeZone: "UTC" });
      // @ts-expect-error Clock parts forbid zone names.
      translator.formatTimeToParts(clock, { timeZoneName: "short" });
      // @ts-expect-error Long clock styles include a zone.
      formatTimeToParts(clock, "en", { timeStyle: "long" });
      // @ts-expect-error Full clock styles include a zone.
      translator.formatTimeToParts(clock, { timeStyle: "full" });
      // @ts-expect-error Weekday width is a closed union.
      formatWeekdayToParts(0, "en", { width: "wide" });
      // @ts-expect-error Weekday options do not expose native date fields.
      translator.formatWeekdayToParts(0, { year: "numeric" });
      // @ts-expect-error Date helpers return parts arrays, not strings.
      const wrongDate: string = formatDateToParts(calendar, "en");
      // @ts-expect-error Date methods return parts arrays, not strings.
      const wrongMethodDate: string = translator.formatDateToParts(calendar);
      // @ts-expect-error Clock helpers return parts arrays, not strings.
      const wrongTime: string = formatTimeToParts(clock, "en");
      // @ts-expect-error Clock methods return parts arrays, not strings.
      const wrongMethodTime: string = translator.formatTimeToParts(clock);
      // @ts-expect-error Weekday helpers return parts arrays, not strings.
      const wrongWeekday: string = formatWeekdayToParts(0, "en");
      // @ts-expect-error Weekday methods return parts arrays, not strings.
      const wrongMethodWeekday: string = translator.formatWeekdayToParts(0);
      for (const part of relative) {
        if (part.type !== "literal") {
          const unit: Intl.RelativeTimeFormatUnitSingular = part.unit;
        }
      }
      // @ts-expect-error Numeric strings are not accepted even by newer native declarations.
      formatNumberToParts("1", "en");
      // @ts-expect-error Bigints remain outside the finite-number contract.
      translator.formatNumberToParts(1n);
      // @ts-expect-error Currency values must be numbers.
      formatCurrencyToParts(1n, "en", { currency: "EUR" });
      // @ts-expect-error Currency methods do not coerce numeric strings.
      translator.formatCurrencyToParts("1", { currency: "EUR" });
      // @ts-expect-error Currency options are required.
      formatCurrencyToParts(1, "en");
      // @ts-expect-error The currency code is required.
      formatCurrencyToParts(1, "en", {});
      // @ts-expect-error Currency method options are required.
      translator.formatCurrencyToParts(1);
      // @ts-expect-error The currency method requires a code.
      translator.formatCurrencyToParts(1, {});
      // @ts-expect-error Relative values must be numbers, not numeric strings.
      formatRelativeTimeToParts("1", "day", "en");
      // @ts-expect-error Relative methods do not accept bigint.
      translator.formatRelativeTimeToParts(1n, "day");
      // @ts-expect-error Only native relative-time units are accepted.
      formatRelativeTimeToParts(1, "fortnight", "en");
      // @ts-expect-error Methods retain the native unit union.
      translator.formatRelativeTimeToParts(1, "fortnight");
      // @ts-expect-error Parts helpers return arrays, not strings.
      const wrongNumber: string = formatNumberToParts(1, "en");
      // @ts-expect-error Currency parts methods return arrays, not strings.
      const wrongCurrency: string = translator.formatCurrencyToParts(1, { currency: "EUR" });
      // @ts-expect-error Relative parts methods return arrays, not strings.
      const wrongRelative: string = translator.formatRelativeTimeToParts(1, "day");
    `,
    );
    await writeFile(
      join(directory, "native.ts"),
      `${imports}
      import * as core from ${JSON.stringify(index)};
      import { bindTranslator, intlDomExtension, type IntlDomExtensionOptions,
        type TranslatorDomExtension, type TranslatorDomBinding } from ${JSON.stringify(fileURLToPath(new URL("../src/dom.ts", import.meta.url)))};
      const signal: TranslationAbortSignal = new AbortController().signal;
      const nativeSignal: AbortSignal = signal;
      const nativeFetch: TranslatorFetch = fetch;
      new Translator({ fetch }).loadTranslationFiles([], { fetch, signal });
      const wrapper: TranslatorFetch = (input, init) => fetch(input, init);
      const options: IntlDomExtensionOptions = { attributePrefix: "venue-format" };
      const extension: TranslatorDomExtension = intlDomExtension(options);
      const root = document.createDocumentFragment();
      for (const kind of ["number", "currency", "date", "time", "weekday", "datetime"]) {
        const element = document.createElement("span");
        element.setAttribute("data-venue-format-" + kind + "-range-start", kind === "datetime" ? "2026-10-03T09:00+02:00" : "0");
        element.setAttribute("data-venue-format-" + kind + "-range-end", kind === "datetime" ? "2026-10-03T10:00+02:00" : "4");
        if (kind === "datetime") {
          element.setAttribute("data-venue-format-time-zone", "Europe/Helsinki");
          element.setAttribute("data-venue-format-date-style", "long");
          element.setAttribute("data-venue-format-time-style", "full");
        }
        root.append(element);
      }
      const binding: TranslatorDomBinding = bindTranslator(new Translator(), root, {
        extensions: [extension, intlDomExtension()], updateOnCatalogChange: true,
      });
      binding.update(root);
      binding.dispose();
      // @ts-expect-error DOM extensions remain outside the DOM-free root entry.
      core.intlDomExtension();
      // @ts-expect-error DOM bindings remain outside the DOM-free root entry.
      core.bindTranslator(new Translator(), root);
      // @ts-expect-error Prefix configuration is a string, not a marker map.
      intlDomExtension({ attributePrefix: {} });
      // @ts-expect-error Ranges use HTML attributes, not a new extension option.
      intlDomExtension({ range: true });
      // @ts-expect-error Output zones remain element attributes, not factory configuration.
      intlDomExtension({ timeZone: "Europe/Helsinki" });
      // @ts-expect-error Timestamp parsing is private, not a new public root API.
      core.parseDateTime;
    `,
    );
    for (const [name, lib] of [
      ["clean", ["ES2023"]],
      ["clean", ["ES2022", "ES2023.Intl"]],
      ["native", ["ES2023", "DOM"]],
    ] as const) {
      const config = join(directory, `${name}.json`);
      await writeFile(
        config,
        JSON.stringify({
          compilerOptions: {
            strict: true,
            noEmit: true,
            target: "ES2022",
            module: "ESNext",
            moduleResolution: "Bundler",
            allowImportingTsExtensions: true,
            types: [],
            skipLibCheck: false,
            lib,
          },
          files: [`${name}.ts`],
        }),
      );
      try {
        execFileSync(process.execPath, [compiler, "-p", config], { stdio: "pipe" });
      } catch (error) {
        const failure = error as { stdout?: Buffer; stderr?: Buffer };
        assert.fail(`${failure.stdout ?? ""}${failure.stderr ?? ""}`);
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
