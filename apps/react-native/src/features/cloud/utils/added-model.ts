/**
 * How the Add model sheet files a model: the type the user picked once they've picked one, the host's
 * suggestion only while they haven't (the suggestion preselects, it never
 * overrides).
 */
export function chosenModelType({
  chosen,
  picked,
  suggested,
}: {
  chosen: string;
  picked: boolean;
  suggested?: string;
}): string {
  if (picked) return chosen;
  return suggested || chosen;
}
