export function formatStudentNumber(number: number): string {
  return String(number).padStart(6, "0");
}

export function parseStudentNumber(value: string): number | null {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 && formatStudentNumber(number) === value
    ? number : null;
}
