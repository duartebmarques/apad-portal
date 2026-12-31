// D144: APAD's own update comes before the playbook sync sessions it opens by itself. A running session keeps the user
// from restarting APAD, so at the start the check for a new version comes first, and while one is offered and not
// answered no sync opens by itself. States and one timer only, no I/O: server/main.ts asks GitHub and opens the sync.
import type { Check } from "./release";

export class UpdateFirst {
  /** what an automatic sync waits for: the start's check, an offer nobody answered, or nothing */
  waits: "" | "asking" | "offered" = "";
  private offered = "";
  private off = new Set<string>();
  /** `opened` is called each time the wait is over */
  constructor(private opened: () => void) {}

  /** The check at the start: over at its answer, at its failure, or after `capMs`; a later answer still counts. */
  start(ask: () => Promise<Pick<Check, "state" | "version">>, capMs = 30_000) {
    this.turn("asking");
    const over = () => { clearTimeout(cap); if (this.waits === "asking") this.turn(""); };
    const cap = setTimeout(over, capMs);
    ask().then((c) => { this.heard(c); over(); }, over);
  }
  /** Any answer of GitHub's, whoever asked; no answer changes nothing. */
  heard(c: Pick<Check, "state" | "version">) {
    if (c.state === "error") return;
    this.offered = c.state === "available" ? c.version ?? "" : "";
    this.turn(c.state === "available" && !this.isOff(c.version) ? "offered" : "");
  }
  /** The user put this version off: not offered again before the next start. */
  later(version: string) { this.off.add(version); if (this.waits === "offered" && this.offered === version) this.turn(""); }
  /** The version whose unanswered offer holds the sync, or "". */
  get holds() { return this.waits === "offered" ? this.offered : ""; }
  isOff(version: string | undefined) { return !!version && this.off.has(version); }

  private turn(to: UpdateFirst["waits"]) { const was = this.waits; this.waits = to; if (was && !to) this.opened(); }
}
