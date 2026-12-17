/** Formatting and view-only filters for the account snapshot. */

const EM = "—";

/** Broker amounts are numbers or decimal strings; missing values stay missing.
 * @param {unknown} value
 * @returns {number | null}
 */
export function number(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? (parsed === 0 ? 0 : parsed) : null;
}

/** @param {number} value @param {unknown} currency */
function amount(value, currency) {
  const code = typeof currency === "string" ? currency.trim().toUpperCase() : "";
  const prefix = !code || code === "USD" ? "$" : `${code} `;
  return `${prefix}${Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })}`;
}

/** @param {unknown} value @param {unknown} [currency] */
export function money(value, currency) {
  const parsed = number(value);
  return parsed === null ? EM : `${parsed < 0 ? "-" : ""}${amount(parsed, currency)}`;
}

/** @param {unknown} value @param {unknown} [currency] */
export function signedMoney(value, currency) {
  const parsed = number(value);
  if (parsed === null) return EM;
  return `${parsed > 0 ? "+" : parsed < 0 ? "-" : ""}${amount(parsed, currency)}`;
}

/** @param {unknown} value */
export function sign(value) {
  const parsed = number(value);
  return parsed === null || parsed === 0 ? "" : parsed > 0 ? "pos" : "neg";
}
