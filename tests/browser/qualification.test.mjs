// SPDX-FileCopyrightText: 2026 Lari Natri <lari.natri@iki.fi>
// SPDX-License-Identifier: Apache-2.0

/**
 * Package-private browser smoke test for installed public ESM, without a bundler or web server.
 * @packageDocumentation
 * @module qualification.test
 * @author Lari Natri
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { chromium, firefox, webkit } from "playwright";

const engines = { chromium, firefox, webkit };
const origin = "http://translator.test";
const packageDir = join(
  process.env.TRANSLATOR_BROWSER_CONSUMER,
  "node_modules/@unilarva/translator",
);
const { exports } = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
const importMap = {
  imports: {
    "@unilarva/translator": exports["."].import,
    "@unilarva/translator/dom": exports["./dom"].import,
  },
};

/** Routes a synthetic origin to the installed ESM files and initializes a consumer's DOM. */
async function openFixture(page) {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/") {
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><meta charset="utf-8"><title>Translator browser fixture</title>
          <script type="importmap">${JSON.stringify(importMap)}</script><div id="fixture"></div>`,
      });
    }
    if (!/^\/dist\/(?:[\w.-]+\/)*[\w.-]+\.js$/.test(url.pathname)) return route.abort();
    return route.fulfill({ contentType: "text/javascript", path: join(packageDir, url.pathname) });
  });
  await page.goto(origin);
  await page.evaluate(async () => {
    const { Translator } = await import("@unilarva/translator");
    const { bindLanguageDetails, bindTranslator, intlDomExtension } =
      await import("@unilarva/translator/dom");
    const root = document.querySelector("#fixture").attachShadow({ mode: "open" });
    root.innerHTML = `
      <details>
        <summary>Language: <span data-i18n-language-current></span></summary>
        <div data-i18n-language-options></div>
      </details>
      <p data-i18n="hello"></p>
      <p id="range" data-i18n-date-range-start="2026-10-03"
        data-i18n-date-range-end="2026-10-05">Unformatted range</p>`;
    const translator = new Translator({ language: "en" });
    translator.addLanguage({ code: "fi", nativeName: "Suomi" });
    translator.setTranslation("hello", { en: "Hello", fi: "Hei" });
    const logs = [];
    bindTranslator(translator, root, {
      extensions: [intlDomExtension()],
      logger: entry => logs.push(entry),
    });
    bindLanguageDetails(translator, root.querySelector("details"));
    window.fixture = { root, translator, logs };
  });
}

/** Compares rendered text against this browser's Intl or checks the documented capability error. */
async function checkRange(page, language) {
  const { actual, expected, failure } = await page.evaluate(locale => {
    const { root, logs } = window.fixture;
    const native = new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "numeric",
      day: "numeric",
      timeZone: "UTC",
    });
    const lastLog = logs.at(-1);
    return {
      actual: root.querySelector("#range").textContent,
      expected: native.formatRange?.(new Date("2026-10-03"), new Date("2026-10-05")),
      failure: lastLog && {
        event: lastLog.event,
        typeError: lastLog.error instanceof TypeError,
        message: lastLog.error?.message,
      },
    };
  }, language);
  if (expected !== undefined) {
    assert.equal(failure, undefined);
    assert.equal(actual, expected);
  } else {
    assert.equal(actual, "Unformatted range");
    assert.equal(failure?.event, "dom-extension-failed");
    assert.equal(failure.typeError, true);
    assert.match(failure.message, /Intl\.DateTimeFormat\.prototype\.formatRange .*polyfill/);
  }
}

for (const name of process.env.TRANSLATOR_BROWSER_ENGINES.split(",")) {
  test(name, { timeout: 45_000 }, async t => {
    const browser = await engines[name].launch();
    t.diagnostic(`${name} ${browser.version()}`);
    t.after(() => browser.close());

    await t.test("keyboard activation, registry refresh and shadow-root focus", async () => {
      const page = await browser.newPage();
      try {
        await openFixture(page);
        await checkRange(page, "en");
        const summary = page.locator("summary");
        const choice = page.locator('[data-i18n-language="fi"]');
        await summary.press("Enter");
        assert.equal(await page.locator("details").evaluate(el => el.open), true);

        await choice.focus();
        const refreshed = await choice.evaluate(original => {
          const { translator, root } = window.fixture;
          translator.addLanguage({ code: "fi", nativeName: "Suomen kieli", direction: "ltr" });
          return {
            sameChoice: root.querySelector('[data-i18n-language="fi"]') === original,
            focused: root.activeElement === original,
            label: original.textContent,
            dir: original.dir,
          };
        });
        assert.deepEqual(refreshed, {
          sameChoice: true,
          focused: true,
          label: "Suomen kieli",
          dir: "ltr",
        });

        await page.evaluate(() =>
          window.fixture.translator.addLanguage({ code: "sv", nativeName: "Svenska" }),
        );
        assert.equal(await page.getByRole("button", { name: "Svenska" }).count(), 1);
        assert.equal(await choice.evaluate(el => el.getRootNode().activeElement === el), true);
        // Use the keyboard on the retained focus, not a Playwright click or a refocus of the choice.
        await page.keyboard.press("Space");
        assert.equal(await page.locator("details").evaluate(el => el.open), false);
        assert.equal(await summary.evaluate(el => el.getRootNode().activeElement === el), true);
        assert.equal(await choice.getAttribute("aria-current"), "true");
        assert.equal(
          await page.locator("[data-i18n-language-current]").textContent(),
          "Suomen kieli",
        );
        assert.equal(await page.locator("[data-i18n=hello]").textContent(), "Hei");
        await checkRange(page, "fi");
      } finally {
        await page.close();
      }
    });

    await t.test(
      "native select labels stay current when generated options are reused",
      async () => {
        const page = await browser.newPage();
        try {
          await openFixture(page);
          const refreshed = await page.evaluate(async () => {
            const { bindLanguageSelect } = await import("@unilarva/translator/dom");
            const { root, translator } = window.fixture;
            const select = document.createElement("select");
            root.append(select);
            bindLanguageSelect(translator, select);
            const option = select.querySelector('option[value="fi"]');
            option.label = "Stale label";
            translator.addLanguage({ code: "fi", nativeName: "Suomen kieli" });
            return {
              sameOption: select.querySelector('option[value="fi"]') === option,
              label: option.label,
            };
          });
          assert.deepEqual(refreshed, { sameOption: true, label: "Suomen kieli" });
        } finally {
          await page.close();
        }
      },
    );

    await t.test("missing native range preserves the marker and reports a TypeError", async () => {
      const page = await browser.newPage();
      try {
        await page.addInitScript(() => {
          delete Intl.DateTimeFormat.prototype.formatRange;
        });
        await openFixture(page);
        assert.equal(
          await page.evaluate(() => typeof Intl.DateTimeFormat.prototype.formatRange),
          "undefined",
        );
        await checkRange(page, "en");
        assert.equal(await page.locator("[data-i18n=hello]").textContent(), "Hello");
      } finally {
        await page.close();
      }
    });
  });
}
