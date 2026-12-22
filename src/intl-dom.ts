// SPDX-FileCopyrightText: 2020-2026 Lari Natri <lari.natri@iki.fi>
// SPDX-License-Identifier: Apache-2.0

/**
 * Package-private implementation of the opt-in Intl DOM extension. Its public
 * factory and options are re-exported by `@unilarva/translator/dom`; this file is
 * not a separate public package entry point.
 *
 * SPDX-FileCopyrightText: 2020-2026 Lari Natri <lari.natri@iki.fi>
 * SPDX-License-Identifier: Apache-2.0
 *
 * @packageDocumentation
 * @module intl-dom
 * @author Lari Natri
 */

import type { TranslatorDomExtension } from "./dom-binding.js";
import { getDataAttributeBase, writePlainText } from "./dom-shared.js";
import type { DateFormatOptions, TimeFormatOptions, WeekdayFormatOptions } from "./intl.js";
import type { Translator } from "./translator.js";

/** Options for the opt-in Intl formatting DOM extension. */
export interface IntlDomExtensionOptions {
  /**
   * Marker prefix, defaulting to `i18n` (`data-i18n-number`, etc.). Must start
   * with a letter and contain only letters, digits, and hyphens. Invalid prefixes
   * throw during factory creation. Configure independently of the binding's prefix.
   */
  attributePrefix?: string;
}

const singleKinds = ["number", "currency", "date", "time", "weekday"] as const;
const rangeKinds = [...singleKinds, "datetime"] as const;

type SingleMarker = { kind: (typeof singleKinds)[number]; range: false; startAttribute: string };
type RangeMarker = {
  kind: (typeof rangeKinds)[number];
  range: true;
  startAttribute: string;
  endAttribute: string;
};
type FormatTarget = SingleMarker | (RangeMarker & { start: string; end: string });

/** Selects one kind by presence, then checks that a selected range has both endpoints. */
function selectTarget(
  element: Element,
  markers: readonly (SingleMarker | RangeMarker)[],
): FormatTarget {
  const matches = markers.filter(
    marker =>
      element.hasAttribute(marker.startAttribute) ||
      (marker.range && element.hasAttribute(marker.endAttribute)),
  );
  const [marker] = matches;
  if (!marker || matches.length !== 1) {
    throw new Error("Intl formatting elements must contain exactly one single or range kind");
  }
  if (!marker.range) return marker;

  const { startAttribute, endAttribute } = marker;
  const start = element.getAttribute(startAttribute);
  const end = element.getAttribute(endAttribute);
  if (start === null || end === null || !start.trim() || !end.trim()) {
    throw new Error(`${startAttribute} and ${endAttribute} must both contain nonempty endpoints`);
  }
  return { ...marker, start, end };
}

/** Reads a selected single after option validation, or reuses the already-read range start. */
function readStart(element: Element, target: FormatTarget): string {
  return target.range ? target.start : element.getAttribute(target.startAttribute)!;
}

/** Rejects family-specific forbidden temporal options by presence, even when empty. */
function rejectTemporalOptions(element: Element, ...attributes: string[]): void {
  for (const attribute of attributes) {
    if (element.hasAttribute(attribute)) {
      throw new Error(`${attribute} is not supported for this temporal kind`);
    }
  }
}

/** Parses a non-blank Number-compatible string, rejecting non-finite values with RangeError. */
function parseNumber(value: string, label: string): number {
  if (!value.trim()) throw new RangeError(`${label} must not be empty`);
  const number = Number(value);
  if (!Number.isFinite(number)) throw new RangeError(`${label} must be a finite number`);
  return number;
}

/** Validates timestamp wall fields before converting an explicit offset into an instant. */
function parseDateTime(value: string, label: string): Date {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))$/.exec(
      value,
    );
  if (!match || value.trim() !== value) {
    throw new RangeError(`${label} must be a strict offset-bearing datetime timestamp`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? 0);
  const millisecond = Number((match[7] ?? "").padEnd(3, "0"));
  const offsetHour = Number(match[10] ?? 0);
  const offsetMinute = Number(match[11] ?? 0);
  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 23 ||
    offsetMinute > 59
  ) {
    throw new RangeError(`${label} contains invalid datetime fields`);
  }
  // Avoid Date.UTC's special handling of years 0-99. Check the Gregorian wall date
  // before applying the offset, which can legitimately change its day or year.
  const wall = new Date(0);
  wall.setUTCFullYear(year, month - 1, day);
  wall.setUTCHours(hour, minute, second, millisecond);
  if (
    wall.getUTCFullYear() !== year ||
    wall.getUTCMonth() !== month - 1 ||
    wall.getUTCDate() !== day
  ) {
    throw new RangeError(`${label} must contain a valid Gregorian date`);
  }
  const offset = (offsetHour * 60 + offsetMinute) * (match[9] === "-" ? -1 : 1);
  return new Date(wall.getTime() - offset * 60_000);
}

/** Validates one exact datetime style token without trimming or case conversion. */
function parseDateTimeStyle(
  value: string,
  attribute: string,
): "full" | "long" | "medium" | "short" {
  if (value !== "full" && value !== "long" && value !== "medium" && value !== "short") {
    throw new Error(`${attribute} must be 'full', 'long', 'medium', or 'short'`);
  }
  return value;
}

/** Reads an optional strict decimal fraction limit (0-20), throwing RangeError when malformed. */
function fractionDigits(element: Element, attribute: string): number | undefined {
  const raw = element.getAttribute(attribute);
  if (raw === null) return undefined;
  // Fraction markers use unsigned decimal integer digits only, with no whitespace or coercions.
  const value = Number(raw);
  if (
    !/^[0-9]+$/.test(raw) ||
    raw.trim() !== raw ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 20
  ) {
    throw new RangeError(`${attribute} must be an integer from 0 through 20`);
  }
  return value;
}

/**
 * Creates a text-only DOM extension for number/currency/field values and datetime ranges.
 * Register the returned extension in `bindTranslator` options to opt in to its
 * synchronous update/disposal lifecycle. Output is always plain text, never HTML.
 * Matching plain text is preserved, but child markup is replaced even if its text matches.
 * The binding excludes template and script/style targets.
 *
 * @remarks
 * Each matching element must have exactly one single marker (`data-i18n-number`,
 * `-currency`, `-date`, `-time`, or `-weekday`) or one complete pair of
 * `data-i18n-{kind}-range-start` and `data-i18n-{kind}-range-end`. Both endpoints
 * must be nonempty; orphan ends and mixed kinds fail without replacing text.
 * Ranges use one native localized string, without custom separators or parts rendering.
 * Datetime has range endpoints only, not a single-value marker. Endpoints require exact
 * uppercase `YYYY-MM-DDTHH:MM[:SS[.fff]]` followed by `Z` or `+/-HH:MM`, without
 * whitespace. Gregorian wall years are 0001-9999; hours are 00-23, minutes/seconds
 * 00-59, with no normalized dates, 24:00 or leap seconds. Fractions require seconds
 * and 1-3 digits, right-padded to milliseconds. Offsets run through 23:59; both signed
 * zero offsets mean UTC. Conversion may cross the wall year bounds. The required
 * `-time-zone` supplies the explicit Intl output zone, never inferred from offsets,
 * locale or host. Datetime styles accept full/long/medium/short: medium date plus short
 * time are always supplied, each independently overridden by its corresponding style.
 * Legacy `-year` is forbidden by presence on datetime ranges, even when empty.
 * Number and currency values accept
 * non-blank finite Number-compatible strings. Currency requires `-currency-code`
 * with a three-letter ISO 4217 code. Dates require valid strict `YYYY-MM-DD`
 * calendar strings and are rendered without time-zone shifts, with numeric year,
 * month, and day by default; `-year` accepts `numeric` or `2-digit`.
 * `-date-style` accepts `full`, `long`, `medium`, or `short`, mutually exclusive
 * with `-year` by presence, and replaces the calendar component defaults.
 * Times require `HH:MM` or `HH:MM:SS` in the 24-hour input range and render a
 * locale-dependent clock without zone conversion; explicit seconds on either
 * range endpoint are displayed by default. `-time-style` accepts `short` or
 * `medium` and replaces clock component/seconds defaults.
 * Weekdays are integers from Monday 0 through Sunday 6; `-weekday-width` accepts
 * `long` (default), `short`, or `narrow`. Weekday ranges run forward through
 * Sunday when needed; equal endpoints mean one weekday, not a full week.
 * Style tokens are exact and untrimmed. Calendar targets forbid `-time-style`,
 * clocks forbid `-date-style`, weekdays forbid both styles, and all three forbid
 * `-time-zone`, even when empty. Numeric/currency targets ignore temporal options.
 *
 * `data-i18n-format-language` overrides the active translator language.
 * `-minimum-fraction-digits` and `-maximum-fraction-digits` accept unsigned decimal
 * integer strings from 0 through 20 with no whitespace; omitted limits use Intl
 * defaults. Both limits are validated on every value kind but applied only to number
 * and currency formatting. Other kind-specific options are read only for that kind.
 * All marker names use the configured prefix. Values come from attributes, not
 * translation keys or the binding's interpolation snapshot.
 *
 * @param options - Marker configuration; defaults to the `i18n` prefix.
 * @returns Stateless synchronous extension matching singles and both range endpoints.
 * Its update callback throws on conflicting markers, missing currency code, invalid
 * options/values, or Intl formatting failure. A translator DOM binding catches and
 * logs those errors; validation/formatting completes before replacing existing text.
 * @throws Error if the configured prefix is invalid. Element validation is deferred
 * until the returned extension is updated, not performed by this factory.
 */
export function intlDomExtension(options: IntlDomExtensionOptions = {}): TranslatorDomExtension {
  const base = getDataAttributeBase(options.attributePrefix);
  const attributes = {
    currencyCode: `${base}-currency-code`,
    weekdayWidth: `${base}-weekday-width`,
    language: `${base}-format-language`,
    minimumFractionDigits: `${base}-minimum-fraction-digits`,
    maximumFractionDigits: `${base}-maximum-fraction-digits`,
    year: `${base}-year`,
    dateStyle: `${base}-date-style`,
    timeStyle: `${base}-time-style`,
    timeZone: `${base}-time-zone`,
  };
  const markers = [
    ...singleKinds.map((kind): SingleMarker => ({
      kind,
      range: false,
      startAttribute: `${base}-${kind}`,
    })),
    ...rangeKinds.map((kind): RangeMarker => ({
      kind,
      range: true,
      startAttribute: `${base}-${kind}-range-start`,
      endAttribute: `${base}-${kind}-range-end`,
    })),
  ];

  /** Validates shared and family-specific options before delegating to the matching formatter. */
  function formatElement(element: Element, translator: Translator): string {
    const target = selectTarget(element, markers);
    const language = element.getAttribute(attributes.language) ?? undefined;
    // Both fraction markers are validated for every family, but only numeric families use them.
    const minimumFractionDigits = fractionDigits(element, attributes.minimumFractionDigits);
    const maximumFractionDigits = fractionDigits(element, attributes.maximumFractionDigits);

    switch (target.kind) {
      case "number": {
        const value = parseNumber(readStart(element, target), target.startAttribute);
        const options = { language, minimumFractionDigits, maximumFractionDigits };
        return target.range
          ? translator.formatNumberRange(
              value,
              parseNumber(target.end, target.endAttribute),
              options,
            )
          : translator.formatNumber(value, options);
      }
      case "currency": {
        const currency = element.getAttribute(attributes.currencyCode);
        if (!currency)
          throw new Error(`${attributes.currencyCode} is required for currency values`);
        const value = parseNumber(readStart(element, target), target.startAttribute);
        const options = { currency, language, minimumFractionDigits, maximumFractionDigits };
        return target.range
          ? translator.formatCurrencyRange(
              value,
              parseNumber(target.end, target.endAttribute),
              options,
            )
          : translator.formatCurrency(value, options);
      }
      case "date": {
        rejectTemporalOptions(element, attributes.timeZone, attributes.timeStyle);
        const year = element.getAttribute(attributes.year);
        if (year !== null && year !== "numeric" && year !== "2-digit") {
          throw new Error(`${attributes.year} must be 'numeric' or '2-digit'`);
        }
        const rawStyle = element.getAttribute(attributes.dateStyle);
        const dateStyle =
          rawStyle === null ? null : parseDateTimeStyle(rawStyle, attributes.dateStyle);
        if (dateStyle !== null && year !== null) {
          throw new Error(`${attributes.dateStyle} and ${attributes.year} are mutually exclusive`);
        }
        const options: DateFormatOptions = {
          language,
          ...(year ? { year } : {}),
          ...(dateStyle ? { dateStyle } : {}),
        };
        return target.range
          ? translator.formatDateRange(target.start, target.end, options)
          : translator.formatDate(readStart(element, target), options);
      }
      case "time": {
        rejectTemporalOptions(element, attributes.timeZone, attributes.dateStyle);
        const timeStyle = element.getAttribute(attributes.timeStyle);
        if (timeStyle !== null && timeStyle !== "short" && timeStyle !== "medium") {
          throw new Error(`${attributes.timeStyle} must be 'short' or 'medium'`);
        }
        const options: TimeFormatOptions = { language, ...(timeStyle ? { timeStyle } : {}) };
        return target.range
          ? translator.formatTimeRange(target.start, target.end, options)
          : translator.formatTime(readStart(element, target), options);
      }
      case "weekday": {
        rejectTemporalOptions(
          element,
          attributes.timeZone,
          attributes.dateStyle,
          attributes.timeStyle,
        );
        const width = element.getAttribute(attributes.weekdayWidth);
        if (width !== null && width !== "long" && width !== "short" && width !== "narrow") {
          throw new Error(`${attributes.weekdayWidth} must be 'long', 'short', or 'narrow'`);
        }
        const value = parseNumber(readStart(element, target), target.startAttribute);
        const options: WeekdayFormatOptions = { language, ...(width ? { width } : {}) };
        return target.range
          ? translator.formatWeekdayRange(
              value,
              parseNumber(target.end, target.endAttribute),
              options,
            )
          : translator.formatWeekday(value, options);
      }
      case "datetime": {
        if (element.hasAttribute(attributes.year)) {
          throw new Error(`${attributes.year} is not supported for datetime ranges`);
        }
        const timeZone = element.getAttribute(attributes.timeZone);
        if (timeZone === null || !timeZone.trim()) {
          throw new Error(`${attributes.timeZone} is required for datetime ranges`);
        }
        const dateStyle = parseDateTimeStyle(
          element.getAttribute(attributes.dateStyle) ?? "medium",
          attributes.dateStyle,
        );
        const timeStyle = parseDateTimeStyle(
          element.getAttribute(attributes.timeStyle) ?? "short",
          attributes.timeStyle,
        );
        return translator.formatDateTimeRange(
          parseDateTime(target.start, target.startAttribute),
          parseDateTime(target.end, target.endAttribute),
          { language, timeZone, dateStyle, timeStyle },
        );
      }
    }
  }

  return {
    selector: markers
      .flatMap(marker =>
        marker.range ? [marker.startAttribute, marker.endAttribute] : [marker.startAttribute],
      )
      .map(attribute => `[${attribute}]`)
      .join(","),
    /** Commits plain text only after selection, validation and formatting succeed. */
    update(element, { translator }): void {
      writePlainText(element, formatElement(element, translator));
    },
  };
}
