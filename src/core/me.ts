import type { Pick } from './config.ts';
import { canEdit, canEditAll } from './perms.ts';

export type EditablePick = {
  by: string;
  at: number;
  editedBy?: string;
  editedAt?: number;
  note: string;
  showName: boolean;
  hasComment: boolean;
};

export type MeReply =
  | { isMod: false }
  | {
      isMod: true;
      canEditAll: boolean;
      username: string;
      /** False when the team chose "Never show who picked": no "Show my name" field. */
      showNameAllowed: boolean;
      /** True when the week's post is marked for republish: saving without changes retries it. */
      stale: boolean;
      editable: Record<string, EditablePick>;
    };

/** The `/api/me` body. Non-mods get `{ isMod: false }` and nothing else. */
export function buildMe(input: {
  isMod: boolean;
  username: string;
  perms: string[];
  picks: Pick[];
  showNameAllowed?: boolean;
  stale?: boolean;
}): MeReply {
  if (!input.isMod) return { isMod: false };
  const editable: Record<string, EditablePick> = {};
  for (const p of input.picks) {
    if (!canEdit({ username: input.username, pickBy: p.by, isMod: true, perms: input.perms })) continue;
    const e: EditablePick = { by: p.by, at: p.at, note: p.note, showName: p.showName, hasComment: Boolean(p.commentId) };
    if (p.editedBy !== undefined) e.editedBy = p.editedBy;
    if (p.editedAt !== undefined) e.editedAt = p.editedAt;
    editable[p.id] = e;
  }
  return {
    isMod: true,
    canEditAll: canEditAll(input.perms),
    username: input.username,
    showNameAllowed: input.showNameAllowed !== false,
    stale: input.stale === true,
    editable,
  };
}

/** Parses the `/api/picks/edit` body. Null when it is not usable. */
export function parseEditBody(raw: unknown): { pickId: string; note: string; showName?: boolean; drop: boolean } | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  if (typeof b.pickId !== 'string' || b.pickId === '') return null;
  const out: { pickId: string; note: string; showName?: boolean; drop: boolean } = {
    pickId: b.pickId,
    note: typeof b.note === 'string' ? b.note : '',
    drop: b.drop === true,
  };
  if (typeof b.showName === 'boolean') out.showName = b.showName;
  return out;
}
