# `@unilarva/translator` Architecture

This guide is for maintainers. Start with the [README](./README.md) to use the package and the
[usage guide](./USAGE.md) for public behavior and examples.

## Contents

- [Public Boundaries](#public-boundaries)
- [Source Modules](#source-modules)
  - [Catalog CLI](#catalog-cli)
- [Core Data Flows](#core-data-flows)
  - [Import](#import)
  - [File Loading](#file-loading)
  - [Lookup](#lookup)
  - [Snapshots and Notifications](#snapshots-and-notifications)
- [Formatting Internals](#formatting-internals)
- [DOM Updates](#dom-updates)
  - [Binding](#binding)
  - [Language Controls](#language-controls)
  - [Built-in Extensions](#built-in-extensions)
- [Failure and Logging Policy](#failure-and-logging-policy)
- [Development](#development)
  - [Testing Strategy](#testing-strategy)
  - [Browser Smoke](#browser-smoke)
  - [Temporal Qualification](#temporal-qualification)
- [Adding or Changing Features](#adding-or-changing-features)
- [Possible Enhancements](#possible-enhancements)
- [Distribution and Release](#distribution-and-release)
  - [CI and Trusted Publishing](#ci-and-trusted-publishing)
- [Documentation Ownership](#documentation-ownership)

## Public Boundaries

Keep the runtime small, ESM-only, framework-independent, and free of runtime dependencies. The
root facade, `src/index.ts`, must compile and run without browser globals or ambient DOM or Node
types. Put browser APIs behind `src/dom.ts`. Keep the ES2022 target independent of the newer
`Intl` declaration libraries required for consumer type checking. Run strict declaration checks
rather than hiding missing types with `any`, a shim, or `skipLibCheck`.

Treat the manifest's `exports` map as the boundary, not the set of files in the tarball. The
individual `dist/` modules are implementation files. The npm executable is separate from the
two library facades. Node-specific tooling must not become a dependency of either facade.

Keep app policy outside the library: language negotiation, persistence, routing, URL construction,
resource limits, scheduling, framework lifecycle, and attributes created by rich renderers all
belong to consumers. Stored translations are context-neutral strings. Do not HTML-escape on
import or widen built-in rendering to URLs, script/style text, or other active sinks.

## Source Modules

| File                                      | Ownership                                                                                                                     |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`, `src/dom.ts`              | Explicit public re-exports for the core and browser entries.                                                                  |
| `src/types.ts`                            | Core data contracts: bundles, settings, change events, logging, and structural fetch and abort types.                         |
| `src/translator.ts`                       | Catalog and registry state, validation and commit paths, language resolution, subscriptions, loader, and `Translator` facade. |
| `src/interpolation.ts`                    | Single-pass interpolation and brace escaping shared by plain and rich translation.                                            |
| `src/intl.ts`                             | Pure `Intl` adapters, validation, defaults, and per-family formatter caches.                                                  |
| `src/rich-text.ts`                        | Semantic token validation and the DOM-free text/tag tree.                                                                     |
| `src/logging.ts`                          | Safe diagnostic callback adapter shared by core and DOM code.                                                                 |
| `src/dom-binding.ts`                      | Scope, marker dispatch, textual attributes, values, document metadata, and extension lifecycle.                               |
| `src/dom-shared.ts`                       | Marker-prefix validation, active-content exclusions, and idempotent plain-text writes.                                        |
| `src/language-controls.ts`                | Select and details bindings, choice ownership, formatting labels, and focus.                                                  |
| `src/intl-dom.ts`, `src/rich-text-dom.ts` | Opt-in adapters for formatting markers and semantic rich rendering.                                                           |
| `scripts/translator-catalog.mjs`          | Node-only CLI: file I/O, argument handling, and key/coverage artifact generation.                                             |

### Catalog CLI

Decode bytes as strict UTF-8 before parsing JSON. Accept a leading BOM, but do not replace malformed
bytes, which could silently change keys. Import into a new `Translator` using merge and ignoring the
language registry; refuse translation issues rather than generating artifacts from partial data.
Derive exact locale key sets from `getTranslationData()`, not fallback-aware lookup or a separate
bundle parser. Sort by string code units, escape TypeScript string literals, and omit catalog
values and source paths from artifacts. See the [CLI contract](./USAGE.md#catalog-cli).

## Core Data Flows

### Import

1. Validate the `translator-i18n` envelope and require at least one own enumerable catalog
   property. Do not infer formats or read unknown namespace properties.
2. Stage optional registry metadata separately; `ignore` must skip reading it. Visit the known
   catalog properties in namespace order. Recheck enumerability before each read because an
   earlier getter may have removed or hidden a later catalog.
3. Validate each fixed orientation into candidate maps. Accept plain cross-realm records, not class
   instances. Capture string-array length once, validate own fragments as they are read, and
   concatenate without invoking input methods such as `join()`. Apply literal replacements before
   storage. Do not round-trip stored strings through import when copying between translators.
4. Require at least one catalog to have actually been read before committing either store. An
   explicit empty catalog can authorize a clear; a skipped catalog cannot. Run all validation and
   destructive-mode guards before writing anything. Mutate only affected maps, then report counts
   and notify for effective changes.

Guard input reads during staging, not option validation or commit. Report a synchronous read failure
with the existing issue code for that part of the schema and the narrowest known path; for a failing
`Object.entries()` call that is the containing record. Direct imports discard all staged state on
read failure, even in merge mode. A validated envelope still goes through the destructive guard,
but an invalid or unreadable envelope reports only `invalid-root`. Do not blanket-catch unexpected
importer errors or try to undo getter side effects. See the
[mode and report contract](./USAGE.md#import-options) for what callers observe.

### File Loading

Reuse import staging, preserving the difference between thrown errors and report data. Snapshot
caller options and replacements before waiting. Fetch concurrently; retain URL order and duplicates.
Wait for HTTP and JSON checks before staging any imports. If a custom `json()` returns an object
whose bundle read throws, reject with the original error instead of turning it into batch report
data. Check cancellation before starting requests and just before commit.

Commit catalog and registry together before notifying subscribers. A rejected file with validation
issues is not a thrown transaction failure; mode selection still follows the original file index.
For observable load ordering and per-file mode rules, see [loading files](./USAGE.md#loading-files).

### Lookup

Cache the normal active/fallback candidate chain and rebuild it when language settings change. A
requested override prepends its own parent chain without modifying the cached chain. Keep stable
deduplication and the [documented fallback order](./USAGE.md#translation-lookup). Display-name
resolution is a separate registry lookup; formatter locales and document direction must not reuse
the catalog chain. Deduplicate the additional list independently so a primary match can still be
used later if the primary changes.

Interpolate only after resolving a stored value. Keep brace scanning linear for malformed input
and do not rescan substitutions. Rich lookup disables ordinary interpolation, parses exact tokens,
then interpolates only text nodes with the shared implementation. Do not retain or inspect the
catalog type witness in `createTypedTranslate()`; the wrapper must delegate to live lookup.

### Snapshots and Notifications

Never expose internal maps or keep caller data as stored state. Catalog reads are detached maps;
registry snapshots and event payloads are frozen. `copyFrom()` snapshots selected data and settings
without subscriptions or runtime configuration. Preserve optional metadata shape: omit absent
direction in stored records and apply direction defaults only at rendering boundaries.

All three channels map callbacks to registration tokens. An old cleanup must not remove a new
registration of the same callback. Dispatch over a snapshot of callback keys so mid-dispatch edits
only affect later notifications. Keep language transitions FIFO with a consistent active language
during delivery. Catalog and registry notifications coalesce reentrant mutations. Compare per-key
language order as well as values because first-available fallback observes it; top-level key
order alone does not affect lookup.

For imports, loads, and copies, commit data before notifying. A copy commits selected fallback
settings before requesting an active-language notification; a copy in a language callback still
uses the active-language queue. Capture catalog and registry revisions before dispatch and suppress
duplicate final-state notifications if an earlier callback already published that state. Never
roll back callback writes.

## Formatting Internals

- **Values and ranges.** Calendar dates and clocks use private UTC anchors to keep fields stable.
  Read clock record fields once. Reject calendar clock/zone fields and clock date/zone fields before
  copying options and again on the snapshot; a getter can add a forbidden field after the first
  check. For clock styles, also reject coerced `long` and `full` before emitting synthetic zone text.
  Weekday spans anchor Monday at `1970-01-05` UTC and add seven days to a descending end. Reject
  reversed calendar, instant, and clock ranges explicitly rather than relying on native checks.
  Leave numeric ordering and equality behavior to `Intl`.
- **Instants.** Read native Date slots (including cross-realm Dates), not caller coercion methods.
  Detach both range timestamps before any option reads. Read and validate `timeZone` once, then read
  `language`, then snapshot other own enumerable string-keyed options. Preserve inherited or
  non-enumerable `timeZone` through that snapshot; use the captured string for both formatting and
  cache identity. Never fall back to a host zone.
- **Defaults and caches.** Keep defaults and validation shared across a family's strings, parts,
  and ranges. Cache formatters, not values or results. Use bounded caches keyed by canonical locale
  and effective primitive options; bypass reuse for observable coercions. For relative time and
  plurals, only the package-owned frozen, null-prototype default sentinel may use a cache. Pass
  supplied options to `Intl` after reading `language`; a descriptor/prototype test cannot prove a
  value is not a Proxy, and eager copying would change native getter/coercion order.
- **Native results and support.** Invoke the exact native operation for the requested form and
  check capability at call time, not import, even with warm caches. Keep fresh parts intact,
  including literals and source metadata. Do not normalize whitespace, hide synthetic fields by
  filtering parts, synthesize ranges, or install polyfills. Consult the
  [consumer formatting guide](./USAGE.md#locale-formatting) for public defaults and inputs.

## DOM Updates

### Binding

Validate options, prefixes, and element-local extension selectors before installing subscriptions.
Run the initial scan; if setup fails, release all resources already installed. On each scan, render
a matching root first, then take a static snapshot of matching descendants. Recheck containment in
the actual scan root before rendering each match: an earlier render can move or remove nodes.
Check against that root, not whether the node is connected to a document.

Check script/style by local name in every namespace, even on detached nodes; `textContent` is
not safe there. Textual attributes are a separate operation with a closed allowlist. Preserve an
empty target for empty output or a sole matching `Text` child; comparing aggregate `textContent`
would preserve markup. Read live text and attributes before deciding to skip a write. Caching
parsed shared-marker attributes by their raw value is safe; caching translation or format results
would go stale. Extensions still run when built-in writes were skipped.

The binding owns its subscriptions and keeps detached per-element interpolation values in a
`WeakMap`. Document metadata always targets the binding's owning document. Compare raw `dir`
so missing/noncanonical values are corrected. Direction has its own registry subscription and
uses the exact active language, never translation fallback. Do not synthesize language/catalog
events for markup or lookup-policy changes. Disposal stops updates without restoring old DOM.

### Language Controls

Controls use their own subscriptions and listeners, not marker-scan dispatch. Preserve the split
between generated choices and consumer-owned choices. Generated selects may keep one temporary
option for the unregistered active language; it is not registry state. Resolve labels before
applying them; reuse directly owned nodes when ordered choice tags still match. Manual and registry
refreshes reevaluate generated labels; active-language changes do not reformat registered choices.

Keep choice identity separate from label text, `lang`, and `dir`. For the details current label,
track authored and last written direction in a `WeakMap`; on rebinding, treat a still-matching last
render as generated, not authored. If the attribute changed between bindings, honor that edit.
Exclude nested controls from ownership and activation. On rebuild, recover focus by choice tag and
use the summary if the choice is unavailable; read focus from the owning document or shadow root.
Do not add ARIA menu roles to native disclosure without implementing their keyboard model.

### Built-in Extensions

**Intl:** Use one marker inventory for both selectors and kind selection, including orphan range
ends. Resolve a single kind or a complete pair before reading options. Keep the validation matrix
in the [usage guide](./USAGE.md#formatting-extension). In particular, fraction markers are validated
for all kinds, but number and currency must not start reading temporal style or zone options.

Parse [datetime attributes](./USAGE.md#datetime-dom-ranges) at the DOM boundary, not with permissive
Date string parsing. Validate Gregorian wall fields before signed-offset subtraction; UTC setters
avoid remapping years `1` through `99`. Pad fractions without rounding. Converted instants may
cross wall-year bounds; delegate ordering and rendering to `formatDateTimeRange()`. Pass both DOM
style defaults independently and keep the parser private. Write only after successful formatting.

**Rich text:** Parse raw lookup results into balanced text/tag nodes before interpolating. The
DOM extension creates the text and fragments, then calls consumer renderers for semantic nodes.
Keep renderer configuration detached and validated. Require synchronous node results; an accidental
promise is invalid, but its rejection is observed. On failure, attempt ordinary text lookup;
if that lookup throws, let the binding isolate the extension failure.

## Failure and Logging Policy

Bad external bundle data generally yields import issues. Invalid programmer options and invalid
formatter input throw; failed fetches and parsing can reject a file load. An ordinary DOM lookup
failure can stop the scan. A failing extension must not stop other extensions or elements.

Log via the safe adapter. Freeze detached plain-record and array details; preserve opaque objects
and the original error reference. Keep diagnostic identifiers and existing detail shapes stable.
Translator formatter methods log the original error, then rethrow that same error even if logging
fails. Standalone formatters throw without logging. Add no sensitive catalog values to diagnostics
without considering how logs will be handled.

Subscribers, loggers, and extension callbacks are synchronous and not awaited. Observe accidental
returned promises/thenables so rejections do not become unhandled: subscriber and extension errors
reach their normal diagnostics; logger errors are discarded to avoid recursive logging. Do not
introduce asynchronous lifecycle semantics by widening callback return types.

## Development

From a standalone package checkout, use npm `11.15.0` to match CI and reproduce packed-file checks.
That is a maintainer tool version, not a consumer requirement. Some npm versions pack different
files (for example, npm 9 includes the nested assets README despite its ignore rule).

```sh
npm install --global npm@11.15.0 --ignore-scripts
npm ci
npm run validate
```

Keep the lockfile in sync with dependency changes. `validate` runs formatting, type checking,
Node tests, a clean ESM/declaration build, and the built/installed distribution checks. Use
`npm run test:everything` to run `validate` followed by all three browser smoke tests in Docker.

### Testing Strategy

| Check                                            | Coverage                                                                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `tests/core.test.ts`                             | Bundle validation, destructive guards, lookup, interpolation, loading, events, and callback isolation.                    |
| `tests/intl.test.ts`                             | Formatter families and formatting markers, including hostile options and missing native methods.                          |
| `tests/dom.test.ts`, `tests/rich-text.test.ts`   | Text and attribute sinks, rendering scopes, semantic grammar, renderer failures, controls, and lifecycle.                 |
| `tests/package.test.ts`, `tests/release.test.ts` | Public entry and packed-file expectations, README and resource examples, guide links, CI and release boundaries.          |
| `scripts/test-dist.mjs`                          | Built ESM, exact tarball contents, clean install, CLI artifacts, entry-point isolation, and strict consumer declarations. |
| `tests/browser/qualification.test.mjs`           | A real-browser smoke test of the installed tarball, not a duplicate of the Node suite.                                    |

Keep malformed-input and hostile-callback regressions when refactoring. Compare strings and parts
to their respective native operations, not to one another. Check absolute instants across zones,
weekday wrapping, synthetic field leakage, formatter cache/coercion behavior, failure identity,
and independent missing-method errors before import and with warm caches. Keep installed export
checks aligned with source coverage for new public functions.

Node tests use `tsx` and Happy DOM. Only the test project relaxes dependency-library checking at
the Happy DOM boundary. Installed consumers use strict declarations with `skipLibCheck: false`
and NodeNext resolution. Test the root with `types: []` using both `ES2023` and `ES2022` plus
`ES2023.Intl`; add DOM types for `/dom`. These checks do not certify every TypeScript version or
module resolution mode. The dist test packs without lifecycle scripts to avoid recursive `prepack`.

### Browser Smoke

```sh
npm run test:browser:docker          # All three engines in the matching Docker image
npm run test:browser:docker:webkit   # WebKit only, without host browser libraries
```

For native runs, install the Playwright browsers with `npx playwright install chromium firefox webkit`
and run `npm run test:browser`, or append `-- chromium` (or another engine) to select one. Native
runs require the corresponding browser libraries. Docker runs use the matching Playwright Noble
image and run without networking.

The runner builds and packs unless you pass `--tarball /path/to/candidate.tgz` after `--`. It
installs the tarball offline and creates an import map from its exports; no bundler or listening
server is used. GitHub CI smoke-tests the exact candidate before retaining it. The fixture checks
native keyboard activation, live language/registry refresh and focus inside a shadow root, plus a
DOM date range and its missing-method diagnostic. `validate` and `prepack` do not require a
browser or Docker.

### Temporal Qualification

The [0.5.0 qualification record](https://github.com/unilarva/translator/blob/v0.5.0/ARCHITECTURE.md#temporal-qualification)
describes the 2026-10-27 Node and manual Chromium, Firefox, and WebKit matrices for the temporal
split. Those probes used source and bundled build entries, not a clean installed browser consumer.
The installed-package smoke above covers a narrower set of cases. Neither qualifies minimum browser
versions, shipping Safari, mobile devices, or exhaustive locale/ICU/tzdata combinations. Record
the entry, engine, and location/zone data when reporting new qualification; don't infer browser
support from the Node suite or type declarations.

## Adding or Changing Features

Start with the smallest public contract that solves a consumer need. Document it in TSDoc, keep
browser types in `/dom`, validate JavaScript and JSON inputs, and test the public entry points as
well as the changed internals. New DOM extensions should live in their own module with an explicit
selector, documented output sink, and isolated failures.

Prefer separate opt-in APIs for new behavior rather than silently changing existing event timing,
snapshot ownership, token grammar, or output sinks.

## Possible Enhancements

**These are ideas, not a roadmap.** The list is unranked and makes no commitment to implement or
release any of them. Revisit an idea when a concrete consumer need justifies it.

- **Automatic refresh for inserted markup:** An opt-in observer where calling `binding.update()`
  at the insertion site is impractical. Keep explicit updates synchronous.
- **Stable reactive snapshots:** An opt-in snapshot and subscription interface for framework stores
  or SSR, without changing today's detached getters or events.
- **A framework adapter:** Build for one demonstrated lifecycle and hydration use case; keep its
  dependencies outside the core package.
- **Compiled plural and select messages:** Explore a separate message format or compiler
  integration that applies plural rules in the resolved message's language.
- **Source key extraction:** Explore separate tooling for discovering keys in a chosen language or
  template format. Keep it separate from the JSON catalog CLI.
- **Richer semantic tokens:** Add an opt-in grammar only for a concrete rendering need; keep
  existing tokens attribute-free and URLs application-owned.
- **Asynchronous rendering:** Consider a separate lifecycle only when synchronous rendering is
  insufficient. Define ordering, cancellation, and disposal before adding it.

## Distribution and Release

The build emits ESM and declarations into ignored `dist/`. `package.json` lists the files for npm;
`scripts/packed-files.mjs` enforces the exact allowlist on the actual tarball. Both checks cover the
bundled guides, changelog, license, adaptive README logo, CLI, and explicitly allowed `dist/` files.
Source, other assets, configuration, and tests are not shipped. Keep links between bundled docs
relative so they open alongside the version being read.

### CI and Trusted Publishing

GitHub and GitLab CI validate on minimum Node `22.13.0` and Node `24`, using npm `11.15.0`. Keep the
npm pin aligned across validation, packing, and isolated publish jobs. GitHub Actions are pinned
to reviewed commit SHAs. Packing runs `prepack`; candidate artifacts include a checksum and expire
after 14 days. The GitHub CI exact-pack job additionally runs the installed browser smoke.

The GitHub release workflow accepts exact `v<package.json version>` tags. An unprivileged job
packs on Node 24, and a separate job validates on minimum Node. Publication requires both jobs, a
protected tag, and the protected `npm` environment. The isolated publish job validates checksum,
name, and version, then uses OIDC and provenance to publish the same tarball. It has no source
checkout or project dependency installation. Stable versions go to `latest`, prereleases to `next`.

GitHub is the default publisher for `unilarva/translator` when `TRANSLATOR_PUBLISH_PROVIDER` is
unset or `github`. GitLab requires `gitlab` as a protected project variable, a protected tag,
GitLab.com hosted runners, and manual deployment. Its publisher also starts without the source
checkout and uses only its pipeline candidate. Switch the repository metadata and npm trusted
publisher configuration together. Never enable both publishers for the same mirrored tag or add a
long-lived npm token.

Release checklist:

1. Confirm public repository metadata and npm scope access. Set the version and move changes from
   `Unreleased` into the release section.
2. Run `npm run validate` and inspect `npm pack --dry-run` for the expected entries, docs, and
   license. Use a clean tarball installation to check export or declaration changes.
3. Tag the qualified commit with an annotated release tag and let the configured trusted publisher
   publish its verified candidate. Do not publish from a local `dist/` directory.
4. Verify registry integrity against the CI candidate, provenance, the npm README links, and both
   package imports.

## Documentation Ownership

- `README.md`: installation, a working first translation and browser example, and links onward.
- `USAGE.md`: the consumer contract, recipes, caveats, and migration instructions.
- `ARCHITECTURE.md`: source ownership, implementation invariants, verification, and release workflow.
- `CHANGELOG.md`: consumer-relevant changes between releases.

Put each detailed explanation in one place and link to it. Keep the two README snippets executable
together. The distribution check type-checks the usage guide's typed-key and cloned-template examples
against the installed package. Run `npm run validate` for documentation changes.
