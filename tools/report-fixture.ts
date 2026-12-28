// The vocabulary the report tests use (SPEC D123 b; tools/report-test.ts, tools/faults-test.ts): always freshly
// generated, never read from a tracked file. APAD's half comes from this checkout; the playbook's half from the playbook
// at the commit APAD points at, or, in a checkout without it (the hosted runs check out no submodule), from the small
// fixed stand-in below. The golden bodies use a fixed vocabulary: APAD's frame files as HEAD has them, fixed lists of
// identifiers (GOLDEN_WORDS) and of error-text words (GOLDEN_MESSAGE_WORDS), and the playbook stand-in, so a change
// that adds or drops a word of APAD's never moves them. Some identifiers are names on purpose (mark, Anna, Users):
// they are words of the code, never of its error texts, as in the real vocabulary.
import { checkoutSources, parseVocab, vocabText, type Vocab, type VocabSources } from "../server/report-schema";

/** A fixed playbook for the vocabulary's playbook half: two bin/ tools and two rule files. */
export const FIXTURE_PLAYBOOK: Record<string, string> = {
  "bin/lock": "#!/usr/bin/env python3\n# lock: hold or check a named lock\nimport sys\n\ndef main():\n    print(\"lock: OK\")\n\nif __name__ == \"__main__\":\n    main()\n",
  "bin/route-gate": "#!/usr/bin/env python3\n# route-gate: names the rule file a step must read first\ndef main():\n    return 0\n",
  "patterns/testing-and-evidence.md": "# testing-and-evidence (TE)\n- TE4 WHEN you add a check -> make it fail once on purpose.\n- TE9 WHEN you write notes -> label each statement.\n",
  "CORE.md": "# core\n- CO1 WHEN a session starts -> read the state files.\n",
};
export const fixturePlaybook = (): NonNullable<VocabSources["playbook"]> => ({ files: Object.keys(FIXTURE_PLAYBOOK).sort(), read: (rel) => FIXTURE_PLAYBOOK[rel] ?? null });

/** Identifiers of APAD's the golden fixtures may meet (frame functions, names that are also identifiers). */
export const GOLDEN_WORDS = ["list", "api", "ended", "render", "session", "budget", "Project", "secret", "client", "Mark", "mark", "Anna", "Users", "USER", "xlsx", "notes", "user", "proj", "main"];
/** Words of APAD's error texts the golden messages may keep (with the engine words every vocabulary has). */
export const GOLDEN_MESSAGE_WORDS = ["session", "for", "failed", "open", "cannot", "see", "fetch", "scandir", "reading", "permission", "denied", "by"];
export interface Fresh { src: VocabSources; realPlaybook: boolean; text: string; vocab: Vocab; goldenText: string; golden: Vocab }
/** The golden bodies' own table of flows: a change of APAD's never moves them. */
export const GOLDEN_FLOWS = ["part | notes | Private notes", "part | start | Starting", "part | playbook | The rules", "what | stuck | It hangs", "what | wrong-result | It does something wrong", "what | showed-private | It showed something private",
  "flow | notes-round | notes | look open sync attach | 40 | Brings private notes in step | server/notes-portal.ts", "flow | update | start | look swap | 10 | Gets a new version | server/main.ts", "wait | git | 120 | git", "wait | user | - | the user"];
/** A fresh generation for `apadDir` (see the head of this file). */
export async function freshVocab(apadDir: string): Promise<Fresh> {
  const real = await checkoutSources(apadDir);
  const src: VocabSources = real.playbook ? real : { ...real, playbook: fixturePlaybook() };
  const words = "golden-words.txt", texts = "golden-errors.ts"; // word sources of their own; every other file only names the frame files
  const golden = (rel: string) => (rel === words ? GOLDEN_WORDS.join("\n") : rel === texts ? `throw new Error("${GOLDEN_MESSAGE_WORDS.join(" ")}");\n` : rel === "server/flows.ts" ? `export const TABLE = \`\n${GOLDEN_FLOWS.join("\n")}\n\`;\n` : "");
  const text = vocabText(src), goldenText = vocabText({ apad: { files: [...new Set([...real.apad.files, words, texts, "server/flows.ts"])], read: golden }, playbook: fixturePlaybook() });
  return { src, realPlaybook: !!real.playbook, text, vocab: parseVocab(text), goldenText, golden: parseVocab(goldenText) };
}
