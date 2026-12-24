export const DAYS = Array.from({ length: 7 }, (_, index) => ({
  value: String(index + 1),
  label: `Day ${index + 1}`,
}));

export const MODES = [
  { value: "Reps", label: "Reps" },
  { value: "Duration", label: "Duration" },
] as const;
