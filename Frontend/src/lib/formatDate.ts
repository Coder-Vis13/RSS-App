// Always day/month/year (e.g. 08/12/2026), whatever the browser's language is.
export function formatDate(date: string | Date): string {
  return new Date(date).toLocaleDateString("en-GB");
}
