// The vocabulary the report tests use (SPEC D123 b; tools/report-test.ts, tools/faults-test.ts): always freshly
// generated, never read from a tracked file. APAD's half comes from this checkout; the playbook's half from the playbook
// at the commit APAD points at, or, in a checkout without it (the hosted runs check out no submodule), from the small
// fixed stand-in below. The golden bodies use APAD's half with the stand-in always, so they are byte-exact everywhere.
import { checkoutSources, parseVocab, vocabText, type Vocab, type VocabSources } from "../server/report-schema";

/** A fixed playbook for the vocabulary's playbook half: two bin/ tools and two rule files. */
export const FIXTURE_PLAYBOOK: Record<string, string> = {
  "bin/lock": "#!/usr/bin/env python3\n# lock: hold or check a named lock\nimport sys\n\ndef main():\n    print(\"lock: OK\")\n\nif __name__ == \"__main__\":\n    main()\n",
  "bin/route-gate": "#!/usr/bin/env python3\n# route-gate: names the rule file a step must read first\ndef main():\n    return 0\n",
  "patterns/testing-and-evidence.md": "# testing-and-evidence (TE)\n- TE4 WHEN you add a check -> make it fail once on purpose.\n- TE9 WHEN you write notes -> label each statement.\n",
  "CORE.md": "# core\n- CO1 WHEN a session starts -> read the state files.\n",
};
export const fixturePlaybook = (): NonNullable<VocabSources["playbook"]> => ({ files: Object.keys(FIXTURE_PLAYBOOK).sort(), read: (rel) => FIXTURE_PLAYBOOK[rel] ?? null });

export interface Fresh { src: VocabSources; realPlaybook: boolean; text: string; vocab: Vocab; goldenText: string; golden: Vocab }
/** A fresh generation for `apadDir` (see the head of this file). */
export async function freshVocab(apadDir: string): Promise<Fresh> {
  const real = await checkoutSources(apadDir);
  const src: VocabSources = real.playbook ? real : { ...real, playbook: fixturePlaybook() };
  const text = vocabText(src), goldenText = vocabText({ apad: real.apad, playbook: fixturePlaybook() });
  return { src, realPlaybook: !!real.playbook, text, vocab: parseVocab(text), goldenText, golden: parseVocab(goldenText) };
}
