// D123 (p): does APAD still answer? A server that stands still keeps its connections, so the page's own channel says nothing of
// it. While the page is in sight and connected it asks /api/alive every half minute; after half a minute without any answer
// it says so. Only silence counts: any answer, also a refusal, and anything else that comes from the server means it is there; a
// request that fails at once is a lost connection, which the page tells by its channel. Time is counted in looks of a second
// each, so a computer that slept, or a page that stood still, gets the whole time again.
//   apadAlive({ ask, on, gone, silent, back }) → { tick(now), heard(), pace(every, limit) }
//   ask(signal) a promise: kept = some answer came · on() is the page in sight and connected · gone() is the channel lost (the page
//   then says that, not this) · silent(since) · back()
"use strict";
function apadAlive(o) {
  const GAP = 5000; let every = 30000, limit = 30000, last = null, asked = null, rest = 0, quiet = 0, silent = false;
  function heard() { quiet = 0; if (silent) { silent = false; o.back(); } }
  const drop = () => { if (asked) asked.abort(); asked = null; rest = quiet = 0; };
  function ask() {
    const me = asked = new AbortController(); quiet = 0; rest = 0;
    o.ask(me.signal).then(() => { if (asked === me) { asked = null; heard(); } }, () => { if (asked === me) asked = null; }); // (a silent one is asked again at the next look)
  }
  function tick(now) {
    const gone = last === null ? 0 : now - last; last = now;
    if (!o.on()) { drop(); if (o.gone()) silent = false; return; }
    if (gone < 0 || gone > GAP) { drop(); return; } // slept, or the clock was set: what was asked before counts for nothing
    if (!asked) { rest += gone; if (silent || rest >= every) ask(); return; }
    quiet += gone; if (!silent && quiet >= limit) { silent = true; o.silent(now - quiet); }
  }
  return { tick, heard, pace: (e, l) => { every = e; limit = l; } };
}
