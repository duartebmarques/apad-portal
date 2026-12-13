// The vocabulary the report tests use (SPEC D123 b; tools/report-test.ts, tools/faults-test.ts): always freshly
// generated, never read from a tracked file. APAD's half comes from this checkout; the playbook's half from the playbook
// at the commit APAD points at, or, in a checkout without it (the hosted runs check out no submodule), from the small
// fixed stand-in below. The golden bodies use a fixed vocabulary: APAD's frame files as HEAD has them, a fixed word
// list (GOLDEN_WORDS) and the playbook stand-in, so a change that adds or drops a word of APAD's never moves them.
import { checkoutSources, parseVocab, vocabText, type Vocab, type VocabSources } from "../server/report-schema";

/** A fixed playbook for the vocabulary's playbook half: two bin/ tools and two rule files. */
export const FIXTURE_PLAYBOOK: Record<string, string> = {
  "bin/lock": "#!/usr/bin/env python3\n# lock: hold or check a named lock\nimport sys\n\ndef main():\n    print(\"lock: OK\")\n\nif __name__ == \"__main__\":\n    main()\n",
  "bin/route-gate": "#!/usr/bin/env python3\n# route-gate: names the rule file a step must read first\ndef main():\n    return 0\n",
  "patterns/testing-and-evidence.md": "# testing-and-evidence (TE)\n- TE4 WHEN you add a check -> make it fail once on purpose.\n- TE9 WHEN you write notes -> label each statement.\n",
  "CORE.md": "# core\n- CO1 WHEN a session starts -> read the state files.\n",
};
export const fixturePlaybook = (): NonNullable<VocabSources["playbook"]> => ({ files: Object.keys(FIXTURE_PLAYBOOK).sort(), read: (rel) => FIXTURE_PLAYBOOK[rel] ?? null });

/** The words of APAD's the golden fixtures may keep (message words, frame functions); the engine words come with every vocabulary. */
export const GOLDEN_WORDS = ["list", "api", "ended", "render", "session", "for", "failed", "open", "cannot", "see", "fetch", "budget", "scandir", "reading", "Project", "secret", "client", "Mark", "notes", "user", "proj", "main"];
export interface Fresh { src: VocabSources; realPlaybook: boolean; text: string; vocab: Vocab; goldenText: string; golden: Vocab }
/** A fresh generation for `apadDir` (see the head of this file). */
export async function freshVocab(apadDir: string): Promise<Fresh> {
  const real = await checkoutSources(apadDir);
  const src: VocabSources = real.playbook ? real : { ...real, playbook: fixturePlaybook() };
  const words = "golden-words.txt"; // a word source of its own; every other file only names the frame files
  const text = vocabText(src), goldenText = vocabText({ apad: { files: [...real.apad.files, words], read: (rel) => (rel === words ? GOLDEN_WORDS.join("\n") : "") }, playbook: fixturePlaybook() });
  return { src, realPlaybook: !!real.playbook, text, vocab: parseVocab(text), goldenText, golden: parseVocab(goldenText) };
}
