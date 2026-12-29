/** A mod may change their own pick. Changing another mod's pick needs the 'posts' or 'all' permission. */
export function canEdit(input: { username: string; pickBy: string; isMod: boolean; perms: string[] }): boolean {
  if (!input.isMod) return false;
  if (input.username !== '' && input.username.toLowerCase() === input.pickBy.toLowerCase()) return true;
  return canEditAll(input.perms);
}

export function canEditAll(perms: string[]): boolean {
  return perms.includes('all') || perms.includes('posts');
}
