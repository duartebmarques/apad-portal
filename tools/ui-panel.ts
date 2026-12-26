// The one door of the browser checks and the tour to the side panel and a project's dialog (drawer step 3): what a
// person does there, as in-page JavaScript (text for Page.ev and Page.waitFor) and as CSS selectors (Page.click, a
// shot's clip). Steps 5 to 7 of the drawer change the panel here, not in each check.
//
// The checks of the old rows themselves still read what stands inside a row. They go, or are written anew, in step 6:
//  ui-check.ts        git info without ↻; D72 Projects header; D81 Tools stay visible; 21 sessions, the fold row and the
//                     projects' order and names; no green dots while the server is down
//  ui-check-plain.ts  the ring of a waiting dot; every check that starts "sidebar:"
//  ui-check-rules.ts  the chips, lines and buttons of the rules files in a project's row
//  ui-check-gate.ts   the branch beside a name, the tag "self-test fails"
//  ui-check-backup.ts the tag "not backed up"
//  ui-check-work.ts   the Work button in a row, its size for a finger
//  ui-tour.ts         the shots "rail-…", "rules-…" of a row, "work-entry", "home-full-expanded" and the session states

const J = JSON.stringify;
const byId = (id: string) => `document.getElementById('${id}')`;
const all = (selector: string) => `[...document.querySelectorAll('${selector}')]`;
const click = (element: string) => `${element}.click()`;

// ---- the panel as a whole ----
export const PANEL_ID = "rail";
export const PANEL_SCROLL = "#rail-scroll";
export const thePanel = byId(PANEL_ID);
export const panelScroll = byId("rail-scroll");
export const panelHeadings = all("#rail h2");
export const toolButtons = all("#rail-tools button");
/** On a phone the panel is out of sight until the bar's button opens it. */
export const PANEL_BUTTON = "#rail-toggle";
export const pressPanelButton = click(byId("rail-toggle"));
export const panelIsOpen = "document.body.classList.contains('rail-open')";
export const openPanel = `${panelIsOpen}||${pressPanelButton}`;
export const closePanel = `${panelIsOpen}&&${pressPanelButton}`;
/** Without the button: the page is only told that the panel is open (or not). */
export const showPanel = "document.body.classList.add('rail-open')";
export const hidePanel = "document.body.classList.remove('rail-open')";
export const showPanelIf = (when: string) => `document.body.classList.toggle('rail-open',${when})`;
export const panelInView = `${thePanel}.getBoundingClientRect().left>=0`;
export const panelAway = `${thePanel}.getBoundingClientRect().right<=0`;
export const refreshPanel = click(byId("refresh"));

// ---- sessions ----
const SESSION_LIST = "#sessions";
export const sessionList = byId("sessions");
export const inSessions = (...what: string[]) => what.map((w) => `${SESSION_LIST} ${w}`).join(", ");
export const sessionRows = all("#sessions li.sess");
export const sessionButtons = all("#sessions .item");
/** The row of the session whose words hold `text`. */
const sessionRow = (text: string) => `${sessionRows}.find((l)=>l.textContent.includes(${J(text)}))`;
const FIRST_SESSION = "#sessions li.sess .item";
export const firstSession = `document.querySelector('${FIRST_SESSION}')`;
export const openFirstSession = click(firstSession);
export const openSessionRow = (text: string) => click(`${sessionRow(text)}.querySelector('.item')`);
/** The row under the sessions that folds the ended ones away, and its button. */
export const foldRow = "document.querySelector('#sessions li.more')";
export const foldButtons = all("#sessions li.more .item");
export const FOLD_BUTTON = "#sessions li.more button";

// ---- projects ----
export const PROJECT_LIST_ID = "projects";
export const projectList = byId(PROJECT_LIST_ID);
export const inProjects = (what: string) => `#projects ${what}`;
export const projectRows = all("#projects li.proj");
export const projectButtons = all("#projects .item");
/** The names as the buttons say them, in their order. */
export const projectNames = `${all("#projects li.proj .item")}.map(b=>b.getAttribute('aria-label')).join(',')`;
export const firstProjectRow = "document.querySelector('#projects li.proj')";
export const firstProjectButton = "document.querySelector('#projects li.proj .item')";
export const projectRow = (name: string) => `${projectRows}.find((l)=>l.querySelector('.nm')?.textContent===${J(name)})`;
const projectButton = (name: string) => `${projectButtons}.find((b)=>b.querySelector('.nm')?.textContent===${J(name)})`;
export const NEW_PROJECT = "#new-project";
export const pressNewProject = click(byId("new-project"));
export const ADD_PROJECT = "#integrate-project";
export const addProjectButton = byId("integrate-project");
export const pressAddProject = click(addProjectButton);

// ---- a project: its page (start, continue, earlier sessions) and its settings ----
// Today both are one dialog that a press on the project's row opens.
export const openProjectPage = (name: string) => click(projectButton(name));
export const openProjectSettings = (name: string) => click(projectButton(name));
export const PROJECT_DIALOG = "#launch";
export const projectDialog = byId("launch");
export const projectDialogOpen = `${projectDialog}.open`;
export const closeProject = `${projectDialog}.close()`;
export const PROJECT_CANCEL = "#launch-cancel";
export const projectTitle = byId("launch-title");
export const projectWorkButton = byId("launch-work");
export const startButton = byId("launch-new");
export const startOptions = byId("launch-args");
export const startCommand = byId("launch-cmd");
export const earlierList = byId("launch-convs");
export const EARLIER_MORE = "#launch-convs li.more";
export const inEarlier = (what: string) => `#launch-convs ${what}`;

// ---- the APAD menu ----
export const MENU_BUTTON = "#apad-menu";
export const menuButton = byId("apad-menu");
export const openMenu = click(menuButton);
export const MENU_ENTRIES = "#menu .m-go";
export const menuEntry = (page: string) => `document.querySelector('${MENU_ENTRIES}[data-page="${page}"]')`;
export const openMenuPage = (page: string) => click(menuEntry(page));

// ---- the new homes (step 5): the page Rules for Claude, the dialog Usage, New project's other way in ----
export const openRulesPage = openMenuPage("playbook");
export const rulesHeadings = `[...document.querySelectorAll('#pbm-rules .pr-n')].map((h)=>h.textContent)`;
/** A project on the page Rules for Claude: its row (undefined where only its name stands under a heading), and its words. */
export const ruleOf = (name: string) => `[...document.querySelectorAll('#pbm-rules .pr-p')].find((l)=>l.querySelector('.pr-name').textContent===${J(name)})`;
export const ruleSays = (name: string) => `(${ruleOf(name)}?.querySelector('.pr-last')?.textContent??'')`;
export const undoRuleOf = (name: string) => click(`${ruleOf(name)}.querySelector('.pr-undo')`);
export const seeRuleOf = (name: string) => click(`${ruleOf(name)}.querySelector('button.pr-see')`);
export const undoAllButton = byId("pbm-undo");
export const undoAllRules = click(undoAllButton);
/** What the page answers after an Undo: a line for each project. "" while there is none. */
export const undoneSays = `(document.getElementById('pbm-undone').hidden?'':document.getElementById('pbm-undone').innerText)`;
export const rulesNotices = byId("pbm-notices");
export const USAGE_BUTTON = "#u-all";
export const openUsage = click(byId("u-all"));
export const usageDialog = byId("usage-box");
export const askUsageAgain = byId("usage-again");
export const usageWords = `${usageDialog}.innerText`;
export const HAVE_ONE = "#newproj-have";
/** The way back from there. */
export const ANEW = "#integ-new";
export const pressHaveOne = click(byId("newproj-have"));
/** The card of a published page that cannot be opened. */
export const pageError = byId("artview-card");
