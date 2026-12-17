/** Small, pure translations for the bot settings page. */
import { saidError } from "../i18n/words.js";

// The settings endpoint currently accepts this exact provider/model grammar.
const MODEL_ROUTE = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.:-]*$/;

/** Validate the route accepted by the bot settings endpoint.
 * @param {string} value @returns {string|null} */
export function normalizeBotModel(value) {
  const route = value.trim();
  if (route === "") return null;
  if (!MODEL_ROUTE.test(route)) throw saidError("discover.bot.modelRoute");
  return route;
}

/** @param {any} catalog @returns {{value: string, label: string}[]} */
export function botModelChoices(catalog) {
  const choices = new Map();
  for (const group of Array.isArray(catalog?.groups) ? catalog.groups : []) {
    if (typeof group?.id !== "string") continue;
    for (const model of Array.isArray(group.models) ? group.models : []) {
      if (typeof model?.id !== "string") continue;
      const value = `${group.id}/${model.id}`;
      if (!MODEL_ROUTE.test(value)) continue;
      choices.set(value, { value, label: `${group.name || group.id} · ${model.name || model.id}` });
    }
  }
  return [...choices.values()];
}

/** @param {Record<string, any>} bot @param {{name:string, description:string, model:string, soul:string}} fields */
export function botSettingsPayload(bot, fields) {
  return {
    id: bot.id,
    revision: bot.revision,
    name: fields.name.trim(),
    description: fields.description.trim(),
    model: normalizeBotModel(fields.model),
    soul: fields.soul,
  };
}
