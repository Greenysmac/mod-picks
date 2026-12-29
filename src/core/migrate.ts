/** Runs the old-picks migration. A failure is logged and never stops the request. */
export async function migrateQuietly(
  migrate: () => Promise<void>,
  log: (message: string) => void = (m) => console.error(m),
): Promise<void> {
  try {
    await migrate();
  } catch (e) {
    log(`migrateOldPicks failed: ${e instanceof Error ? e.name : 'Error'}`);
  }
}
