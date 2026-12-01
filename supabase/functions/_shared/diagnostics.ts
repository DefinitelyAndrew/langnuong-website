// The first thing a function should do when something breaks is check its own
// configuration, so the Discord report says what is wrong instead of only that
// something failed.

export function environmentChecks(required: string[]): string[] {
  const missing = required.filter(name => !Deno.env.get(name));
  const checks: string[] = [];
  checks.push(
    missing.length
      ? `Missing settings: ${missing.join(", ")}`
      : `Settings present (${required.length} checked)`,
  );
  checks.push(`Deno runtime ${Deno.version.deno}`);
  return checks;
}
