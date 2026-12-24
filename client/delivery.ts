import type { SourceSummary, Transformation } from "../shared/sources";
import { askPrompt, transformationPrompt, transformations } from "../shared/sources";

/** The slice of a host composer the notebook uses, so tests can supply a plain object. */
export interface PromptComposer {
  insertText(text: string): void;
  focus(): Promise<void>;
}
export type Delivery = "composer" | "copied";

/**
 * Hands a prepared prompt to the person's own Amble chat: it is inserted into the composer (never
 * sent), so the person reads and sends it. With no composer to reach, it is copied instead, like
 * "Reference in chat". No agent is started and no provider is chosen here.
 */
export async function deliverPrompt(
  prompt: string,
  composers: readonly PromptComposer[],
  copy: (text: string) => Promise<void>,
): Promise<Delivery> {
  const composer = composers[0];
  if (!composer) {
    await copy(prompt);
    return "copied";
  }
  composer.insertText(prompt);
  // The text is already in the draft; failing to move the cursor there must not lose it.
  await composer.focus().catch(() => undefined);
  return "composer";
}

export const deliveryNotice = (delivery: Delivery, what: string) =>
  delivery === "composer"
    ? `${what} added to your chat. Send it when you are ready.`
    : `${what} copied. Paste it into your agent's chat.`;

/** `/sources <question>`: the question over every source whose context is on. */
export function sourcesCommandPrompt(args: string) {
  return askPrompt({ sources: [], question: args });
}

const norm = (value: string) => value.trim().toLowerCase();
const unique = <T>(items: T[]) => (items.length === 1 ? items[0] : undefined);

/** Finds the built-in transformation a `/transform` word names, by id or title. */
export function findTransformation(word: string): Transformation | undefined {
  const w = norm(word);
  return w ? transformations.find((t) => t.id === w || norm(t.title) === w) : undefined;
}

/**
 * `/transform <name> [source]`: `name` is a built-in transformation (summary, key-points, questions,
 * timeline); `source` is a source title, part of one, or its id. A source that cannot be pinned to
 * one is left for the agent to find, so the command still produces a prompt the person can fix.
 */
export function transformCommandPrompt(args: string, sources: readonly SourceSummary[]) {
  const [first = "", ...rest] = args.trim().split(/\s+/u);
  const transformation = findTransformation(first);
  const query = (transformation ? rest : [first, ...rest]).join(" ").trim();
  const chosen = transformation ?? transformations[0]!;
  const live = sources.filter((s) => !s.deletedAt);
  const q = norm(query);
  const exact = q ? live.filter((s) => s.id === q || norm(s.title) === q) : [];
  const partial = q ? live.filter((s) => norm(s.title).includes(q)) : [];
  const source = unique(exact) ?? unique(partial) ?? (q ? undefined : unique(live));
  if (source) return transformationPrompt({ source, transformation: chosen });
  return askPrompt({
    sources: [],
    question: `${chosen.prompt}\nApply this to the source ${q ? `titled or matching "${query}"` : "I name next"}. Find it with the list_sources or search_sources action, read all of it, then call the save_insight action with transformation=${JSON.stringify(chosen.id)}.`,
  });
}
