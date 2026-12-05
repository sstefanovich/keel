/** Meal planning: the Meal plan list, the household's preferences, and which week to plan. */
import { addDays, ISODate, weekdayOf } from "./dates";
import { PERSONAL } from "./parse";

/** The list Claude writes the week's dinners to: `- [ ] Mon 7 Dec: [[Chicken Tacos]]`. */
export const MEAL_PLAN_LIST = "Meal plan";

/** What Claude reads before planning: who's eating, which nights, the weeknight time limit, staples. */
export const MEAL_PREFERENCES_PATH = `${PERSONAL}notes/Meal preferences.md`;

export const MEAL_PREFERENCES = `# Meal preferences

Claude reads this before planning meals (Recipes → Plan the week). Fill in the blanks and change anything;
Claude asks about what's still blank.

## Household

- Cooking for:
- Allergies and dislikes:
- Diet (vegetarian nights, less meat, …):

## Weeknights

- Nights to plan: Monday to Friday
- Nights off (takeaway, eating out, leftovers):
- Weeknight dinners take at most: 45 minutes (recipes in the "Weeknight" collection always count)
- Don't repeat a recipe made in the last: 2 weeks
- Untried recipes: at most one a week

## Shopping

- Staples we always have (left off the shopping list): salt, pepper, olive oil, butter, flour, sugar, rice, garlic, onions
`;

/** The Monday of the week to plan: today when it's Monday, otherwise the coming one. */
export function planWeekStart(today: ISODate): ISODate {
  const d = weekdayOf(today);
  return d === 1 ? today : addDays(today, (8 - d) % 7);
}

/** The [[link]] targets in a line of text, in order. */
export function linkTargets(text: string): string[] {
  return [...text.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)].map((m) => m[1].trim());
}

/** Text split into plain parts and [[links]] (shown as the alias after | when there is one). */
export function linkParts(text: string): ({ text: string } | { link: string; label: string })[] {
  const parts: ({ text: string } | { link: string; label: string })[] = [];
  let at = 0;
  for (const m of text.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g)) {
    if (m.index! > at) parts.push({ text: text.slice(at, m.index) });
    parts.push({ link: m[1].trim(), label: (m[2] ?? m[1]).trim() });
    at = m.index! + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}
