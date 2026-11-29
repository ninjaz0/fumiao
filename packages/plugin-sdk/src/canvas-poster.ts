import type { FormField } from "./model-form.js";

export const maxPosterSeconds = 15;

export function defaultPosterSeconds(
  field?: FormField,
  fixedDuration = 5,
): number | undefined {
  const minimum = Math.max(1, field?.minimum ?? 1);
  const maximum = Math.min(
    maxPosterSeconds,
    field?.maximum ?? maxPosterSeconds,
  );
  const supported = (value: unknown): value is number =>
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= minimum &&
    value <= maximum;
  if (!field) return supported(fixedDuration) ? fixedDuration : undefined;
  if (field.enum) {
    return supported(field.default) && field.enum.includes(field.default)
      ? field.default
      : field.enum.find(supported);
  }
  const initial =
    typeof field.default === "number" && field.default > 0
      ? field.default
      : fixedDuration;
  const seconds = Math.min(maximum, Math.max(minimum, Math.round(initial)));
  return supported(seconds) ? seconds : undefined;
}
