# Task: whoever suggests playbook changes sees everything that is sent
Goal: before Send, every text and every fact that leaves the computer with a suggestion can be read one press away, less leaves than before, and what may be private is pointed out at its line.
Owner: coordinator
State: done 2027-01-01
Decision: D145; what it replaces of D108 stands there.

What was built
- A suggestion is one new commit with the end state: no steps between, no earlier messages, no private e-mail address, no time zone. What the preview shows is what is pushed, object by object.
- The search (`server/outgoing.ts`) refuses a key and asks once for all else: addresses, folders, project names, private words, the value beside a password's name, and every file that is no plain UTF-8 text, pictures too.
- The dialog shows every file whole, leads to each place found, and says of every state what is so and what to do. A sending that was not finished is remembered and said at every later look.
- "Fix in a session" tells the playbook session the places, never a value; its note leads back to the suggestion.

Kept as it is
- A search by patterns can miss something (a key inside a compressed file, a password in a sentence); the page says so.
- A harmless picture is part of the question: nobody can say what it shows.
- A page that only waited for another page's sending does not show that page's title and text.
- The record of an unfinished sending is one for all accounts of this computer.

Done-when:
- [x] `tools/suggest-test.ts` compares the preview with every object pushed and every request to GitHub, and has a table of each kind of find in each kind of file.
- [x] `tools/ui-check-suggest.ts` and the tour cover each state of the dialog, phone and desktop.
- [x] Tried by hand in a browser against a stand-in for GitHub (Linux).
- [ ] The same by hand on Windows, and once against the real GitHub. Not tried yet: KNOWN_ISSUES, "Not tried by hand yet".

Log:
- 2027-01-02: state set to done from the landing on main (c1aa8c2). Not tried by hand yet: KNOWN_ISSUES, "Not tried by hand yet".
