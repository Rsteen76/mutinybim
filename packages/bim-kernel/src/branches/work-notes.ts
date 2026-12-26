import { z } from "zod";
import type { Actor } from "../changeset";

/**
 * Work notes: "I'm on this branch, doing this". One short note per author on
 * each line of a model (Main or a branch), kept beside the branch list and
 * never in the model, so saying one changes no revision and merges nothing.
 *
 * A note is information about someone's work. It reserves nothing, approves
 * nothing and instructs nobody.
 */

/** Most characters in a note: a line someone reads at a glance. */
export const WORK_NOTE_CHARS = 300;
/** Notes kept per line; the oldest goes first. */
export const WORK_NOTES_PER_LINE = 8;
/** A note this old no longer shows. Nothing tells the server that an agent stopped. */
export const WORK_NOTE_DAYS = 14;

export interface WorkNote {
  /** A branch id, or `MAIN_LINE_ID`. */
  readonly line: string;
  /** The account that signed in. For an agent, the person it acts for. */
  readonly person: string;
  /** That person's name in the host's own records, when it has one. */
  readonly personName?: string;
  readonly kind: Actor["kind"];
  /** The author's own name: the agent's, or the person's. */
  readonly name: string;
  readonly doing: string;
  readonly at: string;
}

export const workNoteSchema: z.ZodType<WorkNote> = z.looseObject({
  line: z.string().min(1), person: z.string().min(1), personName: z.string().optional(), kind: z.enum(["human", "agent"]),
  name: z.string(), doing: z.string(), at: z.string(),
});

/** Why this text can't be a note, in words, or null. */
export function workNoteProblem(doing: string): string | null {
  const text = doing.trim();
  if (text.length === 0) return "Say what you are working on, or pass null to take your note back.";
  if (text.length > WORK_NOTE_CHARS) return `A work note is at most ${WORK_NOTE_CHARS} characters (got ${text.length}).`;
  if (/\p{Cc}/u.test(text)) return "A work note is one line of plain text.";
  return null;
}

type Author = Pick<WorkNote, "line" | "person" | "kind" | "name">;
/** A new session of the same agent is the same author, so its note replaces the last one. */
const sameAuthor = (a: Author, b: Author): boolean => a.line === b.line && a.person === b.person && a.kind === b.kind && a.name === b.name;

/** The notes that still show. A date that can't be read counts as old. */
export function currentWorkNotes(notes: readonly WorkNote[], now: number): readonly WorkNote[] {
  return notes.filter((n) => now - Date.parse(n.at) < WORK_NOTE_DAYS * 86_400_000);
}

export function withoutWorkNote(notes: readonly WorkNote[], author: Author): readonly WorkNote[] {
  return notes.filter((n) => !sameAuthor(n, author));
}

/** The notes with this one said: it replaces its author's last one on that line, and old ones go. */
export function saidWorkNote(notes: readonly WorkNote[], note: WorkNote, now: number): readonly WorkNote[] {
  const kept = withoutWorkNote(currentWorkNotes(notes, now), note);
  const onLine = kept.filter((n) => n.line === note.line).sort((a, b) => b.at.localeCompare(a.at)).slice(0, WORK_NOTES_PER_LINE - 1);
  return [...kept.filter((n) => n.line !== note.line), ...onLine, note];
}
