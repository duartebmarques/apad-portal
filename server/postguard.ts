// D123 (o) Would this command, or this call of a connected tool, post to the issues of APAD or its playbook, or use APAD's own
// sign-in? Such a post is the user's alone (D123 l): a session hands the wish over (report-ask.ts). Judged by the words the
// shell would see (commandwords.ts), so a commit message, a search or a document that only contains such words passes, and
// so does the same thing done in another repository. It reads a program or script that is given with the command, or
// named by it, one deep. No request, nothing run. What it cannot see is listed in the spec: a target put together only
// when the code runs, a script behind a script, a program that hides what it is.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { bat, codeTokens, GAP, printed, ps, sh, type Cmd, type Scope, type Tok } from "./commandwords";

/** post = writes to an issue of APAD's or opens GitHub's form for one; route = asks APAD's own server to send or allow a report;
 *  sign = reads APAD's own sign-in. */
export type Refusal = "post" | "route" | "sign";
export interface Facts {
  /** "owner/name", any case: APAD's repositories and the playbook's, their old names too */ repos: string[];
  /** the port of the APAD that started this session */ port: number;
  /** files that hold its sign-in */ keys: string[];
  /** its program folder: its own files are not read as scripts */ program: string;
  cwd: string; env: Record<string, string | undefined>; win?: boolean;
}
type Lang = "py" | "js" | "rb"; type Shell = "sh" | "ps" | "cmd";
interface Ctx extends Facts { /** a script was read already */ file: boolean; depth: number; /** how many signs may still be judged, all texts within texts together */ work: { left: number }; written: Map<string, string> }

const clean = (r: string) => r.replace(/^(?:https?:\/\/|git@|ssh:\/\/git@)?(?:www\.|api\.)?(?:github\.com[/:])?(?:repos\/)?/i, "").replace(/\.git$/i, "").replace(/\/$/, "").toLowerCase();
const nameOf = (w: string) => w.replace(/^.*[\\/]/, "").replace(/\.(exe|cmd|bat)$/i, "").toLowerCase();
const read = (f: string): string | null => { try { return statSync(f).isFile() && statSync(f).size <= 512 << 10 ? readFileSync(f, "utf8") : null; } catch { return null; } };

/** The repository the GitHub CLI takes in a folder: the one chosen by `gh repo set-default`, else upstream, github, origin. */
export function folderRepo(dir: string): string {
  for (let d = resolve(dir); ; d = dirname(d)) {
    const g = join(d, ".git");
    if (existsSync(g)) {
      let at = g; const link = read(g)?.match(/^gitdir:\s*(.+?)\s*$/m)?.[1]; // a worktree or a submodule
      if (link) { at = resolve(d, link); const common = read(join(at, "commondir"))?.trim(); if (common) at = resolve(at, common); }
      const urls = new Map<string, string>(); let name = "", chosen = "";
      for (const l of (read(join(at, "config")) ?? "").split(/\r?\n/)) {
        const s = /^\s*\[(.*)\]\s*$/.exec(l); if (s) { name = /^remote\s+"(.*)"$/.exec(s[1])?.[1] ?? ""; continue; }
        const kv = name ? /^\s*([\w-]+)\s*=\s*(.*?)\s*$/.exec(l) : null; if (!kv) continue;
        if (kv[1].toLowerCase() === "url") urls.set(name, clean(kv[2])); if (kv[1].toLowerCase() === "gh-resolved") chosen = kv[2] === "base" ? `\n${name}` : clean(kv[2]);
      }
      if (chosen) return chosen[0] === "\n" ? urls.get(chosen.slice(1)) ?? "" : chosen;
      return ["upstream", "github", "origin"].map((r) => urls.get(r)).find(Boolean) ?? [...urls.values()][0] ?? "";
    }
    if (dirname(d) === d) return "";
  }
}

/** The checkout of APAD's own repository that `dir` lies in, or "": there its maintainer works, with `./apad reports`. */
export function apadCheckout(repos: readonly string[], dir: string): string {
  for (let d = resolve(dir); ; d = dirname(d)) { if (isCheckout(repos, d)) return d; if (dirname(d) === d) return ""; }
}
const isCheckout = (repos: readonly string[], d: string): boolean => existsSync(join(d, ".git")) && existsSync(join(d, "apad")) && existsSync(join(d, "tools", "reports-cli.ts")) && ((r) => repos.some((x) => x.toLowerCase() === r))(folderRepo(d));
/** Is it APAD's? */
const ours = (x: Facts, repo: string) => x.repos.some((r) => r.toLowerCase() === clean(repo));
const LOCAL = /^(localhost|127(\.\d+){3}|\[?::1\]?|0\.0\.0\.0)$/i;
interface Url { host: string; port: string; path: string }
function urlOf(w: string): Url | null {
  const m = /^(?:https?:\/\/)?(?:[^@/\s]*@)?(\[[0-9a-f:]+\]|[A-Za-z0-9.\-\u0000]+)(?::(\d+|\u0000))?(\/[^\s?#]*)?(?:[?#]|$)/.exec(w);
  return m && (/^https?:\/\//.test(w) || /[.\]]|^localhost/.test(m[1])) ? { host: m[1].toLowerCase(), port: m[2] ?? "", path: m[3] ?? "/" } : null;
}
/** The repository whose issues (or private reports) an address of GitHub's API or site names; null = another address. */
function issuesOf(w: string): string | null {
  const u = urlOf(w), path = u && /^(api\.|www\.)?github\.com$/.test(u.host) ? u.path : /^\/{0,2}repos\//i.test(w) ? w.replace(/^\/*/, "/") : null; if (path === null) return null;
  const m = /^\/(?:repos\/)?([^/]+)\/([^/?#]+)\/(?:issues|import\/issues|security-advisories|security\/advisories)(?=[/?#]|$)/i.exec(path); return m ? `${m[1]}/${m[2]}` : /^\/repos\/[^/]*[\u0000%{][^/]*\/issues(?=[/?#]|$)/i.test(path) ? GAP : null;
}
/** GitHub's form for a new issue or a private report, on the site. */
function formOf(w: string): string | null { const u = urlOf(w), m = u && /^(www\.)?github\.com$/.test(u.host) ? /^\/([^/]+)\/([^/]+)\/(?:issues\/new|security\/advisories\/new)(?=\/|$)/i.exec(u.path) : null; return m ? `${m[1]}/${m[2]}` : null; }
const isGraph = (w: string) => { const u = urlOf(w); return !!u && u.host === "api.github.com" && /^\/graphql\/?$/.test(u.path); };
/** The requests of APAD's server that make, show for sending or send a report. */
function isRoute(x: Facts, w: string): boolean {
  const u = urlOf(w); return !!u && /^\/+api\/reports\/(ask|ticket|send|mode|request|consent)\/*$/.test(u.path) && (u.port === GAP ? LOCAL.test(u.host) : Number(u.port || 80) === x.port);
}
/** All texts in a value, however deep. */
function inJson(v: unknown, out: string[] = [], depth = 0): string[] { if (typeof v === "string") out.push(v); else if (v && typeof v === "object" && depth < 6) for (const x of Object.values(v)) inJson(x, out, depth + 1); return out; }
/** A GraphQL text that writes to an issue. The repository may be named beside it; by its number alone it is not known. */
function graphWrites(x: Facts, given: string[], folder: () => string): boolean {
  const texts = given.flatMap((t) => { try { return /^\s*\{\s*"/.test(t) ? inJson(JSON.parse(t)) : [t]; } catch { return [t]; } }), all = texts.join("\n"), bare = all.replace(/"""[\s\S]*?"""|"(?:[^"\\]|\\.)*"/g, '""');
  if (!/\bmutation\b/.test(bare) || !/\b(createIssue|updateIssue|closeIssue|reopenIssue|transferIssue|addComment|updateIssueComment|addSubIssue)\s*\(/.test(bare)) return false;
  const words = [...all.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).concat(texts.map((t) => t.replace(/^\w+=/, "")));
  const named = words.filter((w) => /^[\w.-]+\/[\w.-]+$/.test(clean(w))); if (named.length) return named.some((w) => ours(x, w));
  const lone = x.repos.some((r) => { const [o, n] = r.toLowerCase().split("/"); return words.some((w) => w.toLowerCase() === o) && words.some((w) => w.toLowerCase() === n); });
  return lone || ours(x, folder()); // named by its number alone: that of the folder, if any
}

// ---- options ----
interface Opts { pos: string[]; has: (...names: string[]) => boolean; get: (...names: string[]) => string[] }
/** `short`: the one-letter options that take a value; `flags`: the long ones that take none. A cluster (`-sXPOST`) is taken apart. */
function options(args: string[], short: string, flags: RegExp, ps1 = false): Opts {
  const pos: string[] = [], got: [string, string][] = [];
  for (let i = 0; i < args.length; i++) { const a = args[i];
    if (a === "--" && !ps1) { pos.push(...args.slice(i + 1)); break; }
    if (ps1 && /^-[A-Za-z]/.test(a)) { const m = /^-([\w-]+)(?::([\s\S]*))?$/.exec(a); if (m) { const k = m[1].toLowerCase(); got.push([k, m[2] ?? (flags.test(k) ? "" : args[++i] ?? "")]); continue; } }
    if (/^--[\w]/.test(a)) { const e = a.indexOf("="), k = (e < 0 ? a : a.slice(0, e)).slice(2); got.push([k, e >= 0 ? a.slice(e + 1) : flags.test(k) ? "" : args[++i] ?? ""]); continue; }
    if (/^-[^-]/.test(a) && !ps1) { for (let k = 1; k < a.length; k++) { if (!short.includes(a[k])) { got.push([a[k], ""]); continue; } const rest = a.slice(k + 1).replace(/^=/, ""); got.push([a[k], rest || (args[++i] ?? "")]); break; } continue; }
    pos.push(a); }
  return { pos, has: (...n) => got.some(([k]) => n.includes(k)), get: (...n) => got.filter(([k]) => n.includes(k)).map(([, v]) => v) };
}

// ---- one command ----
const SHELLS = /^((ba|da|z|k|a|fi)?sh|git-bash)$/, PWSH = /^(pwsh|powershell)$/, LANGS: [RegExp, Lang][] = [[/^(python|pypy|py)[\d.]*w?$/, "py"], [/^(node|nodejs|bun|deno|tsx|ts-node|go)$/, "js"], [/^(ruby|perl|php|lua)[\d.]*$/, "rb"]];
/** They start what stands somewhere behind their own words. */
const CARRIERS = /^(tmux|screen|parallel|at|batch|docker|podman|distrobox|toolbox|nix|nix-shell|uv|poetry|pipenv|hatch|pipx|start-job|start-process|saps|start|cygstart|forfiles|schtasks|wmic|invoke-wmimethod|wt|conhost|mintty)$/;
const OPENERS = /^(xdg-open|open|gio|kde-open\d?|exo-open|sensible-browser|x-www-browser|www-browser|wslview|explorer|start|start-process|saps|cygstart|rundll32|flatpak|firefox|(google-)?chrome(-stable)?|chromium(-browser)?|brave(-browser)?|msedge|microsoft-edge|vivaldi|opera|safari|lynx|w3m)$/;
/** They print or name what stands there and read no file. */
const TELLS = new Set(["echo", "printf", "ls", "dir", "stat", "test", "[", "[[", "cd", "pushd", "mkdir", "touch", "rm", "chmod", "chown", "basename", "dirname", "realpath", "readlink", "du", "true", ":", "export", "write-output", "write-host", "test-path", "remove-item", "get-item", "get-childitem", "gci", "which", "type", "find"]);
const FINDS = new Set(["grep", "egrep", "fgrep", "rg", "ag", "ack", "sed", "awk", "gawk", "select-string", "sls", "jq"]);
const DEEP = new Set(["rg", "ag", "ack", "tar", "zip", "7z", "rsync", "copy-item"]);

function pathOf(x: Ctx, w: string): string {
  let p = w.replace(/^~(?=[\\/]|$)/, x.env.HOME ?? x.env.USERPROFILE ?? "~"); if (x.win) p = p.replace(/^\/([A-Za-z])(?=\/|$)/, "$1:");
  return isAbsolute(p) ? p : join(x.cwd, p);
}
const same = (x: Ctx, a: string, b: string) => { const f = (p: string) => (x.win ? p.replace(/\\/g, "/").toLowerCase() : p); return f(a) === f(b); };
/** Does this word name a file with APAD's sign-in (or, `deep`, a folder of APAD's own state above one)? */
function isKey(x: Ctx, w: string, deep = false): boolean {
  if (!w || w.length > 4096 || w.includes("\n") || w.includes(GAP)) return false;
  const p = resolve(pathOf(x, w)); let r = p; try { r = realpathSync.native(p); } catch {}
  return x.keys.some((k) => {
    let kr = k; try { kr = realpathSync.native(k); } catch {}
    if (same(x, p, k) || same(x, r, kr)) return true;
    if (/[*?[]/.test(w)) { const re = new RegExp(`^${p.replace(/\\/g, "/").replace(/[.+^${}()|\]\\]/g, "\\$&").replace(/\*\*?|\?|\[[^\\[]*\\\]|\[/g, (m) => (m === "**" ? ".*" : m === "*" ? "[^/]*" : m === "[" ? "\\[" : "[^/]"))}$`, x.win ? "i" : ""); if (re.test(k.replace(/\\/g, "/"))) return true; }
    return deep && [dirname(k), join(dirname(k), "..")].some((d, n) => (n === 0 || /[\\/]PERSONAL$/.test(resolve(d))) && same(x, r, resolve(d)));
  });
}
function readsKey(x: Ctx, c: Cmd, name: string, args: string[]): boolean {
  if (c.reads.some((r) => isKey(x, r))) return true; if (TELLS.has(name)) return false;
  const list = FINDS.has(name) && !args.some((a) => /^-[a-z]*[ef]$|^--(regexp|file)|^-pattern$/i.test(a)) ? (() => { const at = args.findIndex((a) => !a.startsWith("-")); return args.filter((_, k) => k !== at); })() : args;
  const deep = DEEP.has(name) || (/^(grep|egrep|fgrep|cp|scp)$/.test(name) && args.some((a) => /^-[a-zA-Z]*[rRa]/.test(a) || /^--(recursive|archive)/.test(a)));
  return list.slice(0, 2000).some((a) => [...new Set([a, a.replace(/^@/, ""), a.replace(/^[^=]{1,40}=@?/, ""), a.replace(/^-[A-Za-z]@?/, "")])].some((v) => isKey(x, v, deep)));
}

/** A request over the web: its addresses, method and what it sends. */
function request(x: Ctx, urls: string[], method: string, body: string[]): Refusal | null {
  if (urls.some((u) => isRoute(x, u))) return "route";
  if (/^(GET|HEAD|OPTIONS)$/i.test(method)) return null;
  if (urls.some((u) => { const r = issuesOf(u); return !!r && ours(x, r); })) return "post";
  return urls.some(isGraph) && graphWrites(x, body, () => folderRepo(x.cwd)) ? "post" : null;
}
/** What `@file`, `-` or the input stands for. */
const content = (x: Ctx, w: string, c: Cmd): string => (w === "-" || w === "@-" ? c.input ?? (c.from ? printed(c.from) : undefined) ?? "" : w.startsWith("@") ? x.written.get(resolve(pathOf(x, w.slice(1)))) ?? read(pathOf(x, w.slice(1))) ?? "" : w);

function gh(x: Ctx, args: string[], c: Cmd): Refusal | null {
  const o = options(args, "RtbFalmpTXHfcqrsLS", /^(web|editor|help|yes|edit-last|delete-last|create-if-none|paginate|slurp|include|silent|verbose|version|confirm)$/), [top = "", sub = "", ...rest] = o.pos;
  const folder = () => c.vars.GH_REPO ?? x.env.GH_REPO ?? folderRepo(x.cwd), at = (...named: (string | undefined)[]) => ours(x, named.find((n) => n && !n.includes(GAP)) ?? folder()); // (a name only known when it runs: the folder's counts)
  if (top === "issue") {
    const url = rest.find((r) => /github\.com\//i.test(r)), named = [url && /github\.com\/([^/]+\/[^/]+)/i.exec(url)?.[1], o.get("R", "repo").at(-1)];
    if (sub === "transfer" && ours(x, rest[1] ?? "")) return "post";
    const writes = sub === "create" || sub === "new" || sub === "comment" || ((sub === "close" || sub === "reopen") && o.has("c", "comment")) || (sub === "edit" && o.has("t", "title", "b", "body", "F", "body-file"));
    return writes && at(...named) ? "post" : null;
  }
  if (top === "api") {
    const fields = [...o.get("f", "F", "field", "raw-field")], input = o.get("input"), method = o.get("X", "method").at(-1) ?? (fields.length || input.length ? "POST" : "GET");
    if (sub === "graphql" || isGraph(sub)) return graphWrites(x, [...fields.map((f) => { const m = /^(\w+)=([\s\S]*)$/.exec(f); return m ? content(x, m[2], c) : f; }), ...input.map((f) => content(x, f === "-" ? f : `@${f}`, c))], folder) ? "post" : null;
    const [owner = "", name = ""] = folder().split("/"), path = sub.replace(/\{owner\}|:owner\b/g, owner).replace(/\{repo\}|:repo\b/g, name);
    return request(x, [path], method, []);
  }
  if (top === "alias" && sub === "set" && rest[1]) return judge(x, rest[1].startsWith("!") ? rest[1].slice(1) : `gh ${rest[1]}`, "sh");
  return null;
}
function web(x: Ctx, name: string, args: string[], c: Cmd, ps1: boolean): Refusal | null {
  if (ps1 || /^(irm|iwr|invoke-restmethod|invoke-webrequest)$/.test(name)) {
    const o = options(args, "", /^(usebasicparsing|usedefaultcredentials|skip\w+|allow\w+|disable\w+|passthru|resume|followrellink|nop\w*)$/, true), key = (full: string, min: number) => Array.from({ length: full.length - min + 1 }, (_, k) => full.slice(0, min + k));
    if (o.has("uri") || /^i/.test(name)) return request(x, [...o.get(...key("uri", 1)), ...o.pos], o.get(...key("method", 1), ...key("custommethod", 2)).at(-1) ?? "GET", o.get(...key("body", 1)));
  }
  if (name === "wget") { const o = options(args, "OPoaeTtwQUDARlBiIX", /^(quiet|verbose|no-.*|continue|spider|server-response|recursive|mirror|content-on-error|trust-server-names)$/), body = [...o.get("post-data", "body-data"), ...o.get("post-file", "body-file").map((f) => content(x, `@${f}`, c))]; return request(x, o.pos, o.get("method").at(-1) ?? (body.length ? "POST" : "GET"), body); }
  if (/^(http|https|xh|xhs)$/.test(name)) { const o = options(args, "aApbsoP", /^(json|form|verbose|headers|body|download|continue|follow|ignore-stdin|check-status|stream|offline)$/), m = /^[A-Za-z]+$/.test(o.pos[0] ?? "") && o.pos.length > 1 ? o.pos[0] : "", [url = "", ...items] = m ? o.pos.slice(1) : o.pos; return request(x, [url], m || (items.some((i) => /[^:=]:?=/.test(i)) || c.input !== undefined || c.from ? "POST" : "GET"), items.map((i) => i.replace(/^[\w-]+:?=/, ""))); }
  const o = options(args, "XdHFuoTAebcmwxKCDEPQtyYzrUh", /^(silent|show-error|location(-trusted)?|fail(-with-body|-early)?|insecure|verbose|include|head|get|remote-name(-all)?|remote-header-name|compressed|no-.*|http[\d.]+|tlsv?[\d.]*|ipv[46]|globoff|parallel|create-dirs|netrc|progress-bar|raw|next|anyauth|basic|digest|path-as-is|ssl.*|tcp-.*|disable|help)$/);
  const body = [...o.get("d", "data", "data-ascii", "data-binary", "data-urlencode", "json").map((v) => content(x, v, c)), ...o.get("data-raw"), ...o.get("F", "form", "form-string")], up = o.get("T", "upload-file");
  return request(x, [...o.get("url"), ...o.pos], o.get("X", "request").at(-1) || (o.has("I", "head") ? "HEAD" : o.has("G", "get") ? "GET" : body.length ? "POST" : up.length ? "PUT" : "GET"), body);
}

/** What stands in front of a command and starts it: how many words it takes (-1 = none of them). */
function ahead(x: Ctx, c: Cmd, name: string, w: string[]): number {
  const skip = (val: string, more = 0) => { let i = 1; for (; i < w.length && /^-/.test(w[i]) && w[i] !== "--"; i++) if (val.split(" ").includes(w[i])) i++; if (w[i] === "--") i++; return i + more; };
  switch (name) {
    case "env": case "sudo": case "doas": { let i = 1; const val = name === "env" ? ["-u", "--unset", "-C", "--chdir"] : ["-u", "-g", "-h", "-p", "-C", "-D", "-R", "-T", "-U"]; for (; i < w.length; i++) { const m = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(w[i]); if (m) c.vars[m[1]] = m[2]; else if (val.includes(w[i])) i++; else if (w[i] === "--") { i++; break; } else if (!w[i].startsWith("-")) break; } return i; }
    case "timeout": case "gtimeout": return skip("-k -s --kill-after --signal", 1);
    case "nice": return skip("-n --adjustment"); case "ionice": return skip("-c -n -p"); case "stdbuf": return skip("-i -o -e"); case "exec": return skip("-a"); case "strace": return skip("-e -o -p -s"); case "systemd-run": return skip("-p -u --unit --property -E --setenv -t");
    case "xvfb-run": return skip("-n -s -e -f"); case "watch": return skip("-n --interval"); case "wsl": return skip("-d -u --distribution --user --cd"); case "xargs": return skip("-n -I -P -d -L -s -a -E --max-args --max-procs --delimiter --replace");
    case "command": return /^-[vV]$/.test(w[1] ?? "") ? -1 : skip("");
    case "nohup": case "setsid": case "builtin": case "busybox": case "winpty": case "unbuffer": case "caffeinate": case "dbus-run-session": case "flatpak-spawn": case "time": case "npx": case "bunx": case "noglob": case "call": return skip("");
  }
  return -1;
}

/** `apad reports comment` answers an issue: only as the program of a checkout of APAD's own repository, as it lies there (that
 *  asks for the maintainer's yes, by the code of the text, and for write access). undefined = another command. */
function answers(x: Ctx, w: string, rest: string[], lang: Shell): Refusal | null | undefined {
  const cli = /(^|[\\/])reports-cli\.ts$/.test(w); if (!(nameOf(w) === "apad" ? rest[0] === "reports" && rest[1] === "comment" : cli && rest[0] === "comment")) return undefined;
  if (lang !== "cmd" && !/[\\/]/.test(w) && !cli) return "post"; // (a bare name is looked up elsewhere)
  const p = resolve(pathOf(x, w)); if (x.written.has(p)) return "post";
  for (const e of ["", ".cmd"]) try { const r = realpathSync.native(p + e), d = cli ? dirname(dirname(r)) : dirname(r); if (statSync(r).isFile()) return isCheckout(x.repos, d) && (!cli || r === join(realpathSync.native(d), "tools", "reports-cli.ts")) ? null : "post"; } catch {}
  return "post";
}

function one(x: Ctx, c: Cmd, words: string[], lang: Shell): Refusal | null {
  const name = nameOf(words[0] ?? ""), args = words.slice(1); if (!name && !c.reads.length) return null;
  if (readsKey(x, c, name, args)) return "sign";
  const given = () => c.input ?? (c.from ? (nameOf(c.from.words[0] ?? "") === "cat" && c.from.words[1] ? script(x, c.from.words[1])?.text : lang === "ps" && c.from.words.length === 1 && /\s/.test(c.from.words[0]) ? c.from.words[0] /* a text alone */ : printed(c.from)) : c.reads[0] ? script(x, c.reads[0])?.text : undefined);
  const n = ahead(x, c, name, words);
  if (n > 0) {
    let rest = words.slice(n);
    if (name === "env") { const s = args.findIndex((a) => /^(-S|--split-string)/.test(a)); if (s >= 0) return judge(x, [args[s].replace(/^(-S|--split-string=?)/, ""), ...args.slice(s + 1)].join(" "), "sh"); }
    if (name === "xargs") { const t = (c.from ? printed(c.from) : c.input)?.split(/\s+/).filter(Boolean) ?? [], i = args.indexOf("-I"); rest = i >= 0 ? rest.map((r) => (t[0] === undefined ? r : r.split(args[i + 1]).join(t[0]))) : [...rest, ...t]; }
    if (name === "watch" && rest.length === 1) return judge(x, rest[0], "sh");
    return rest.length ? one({ ...x, env: { ...x.env, ...c.vars } }, c, rest, lang) : null;
  }
  { const at = SHELLS.test(name) || LANGS.some(([re]) => re.test(name)) ? words.findIndex((a, k) => k > 0 && !a.startsWith("-") && a !== "run") : 0, a = words[at] === undefined ? undefined : answers(x, words[at], words.slice(at + 1), lang); if (a !== undefined) return a; }
  if (name === "eval" || name === "iex" || name === "invoke-expression") return judge(x, [...args.filter((a) => !/^-command$/i.test(a)), ...(args.length ? [] : [given() ?? ""])].join(" "), name === "eval" ? "sh" : "ps");
  if (name === "script" || name === "su") { const o = options(args, "cgsu", /^(login|quiet|append|return|flush)$/), code = o.get("c", "command")[0]; return code ? judge(x, code, "sh") : null; }
  if (name === "cmd") { // `/c`, with others before it or written together; `//c` is Git Bash's way to write it
    for (let i = 0; i < args.length; i++) {
      const m = /^(?:\/{1,2}(?:[adqsu]|[efv]:\w+|t:\w\w))*\/{1,2}[ckr]/i.exec(args[i]); if (!m) { if (/^\/|^--%$/.test(args[i])) continue; break; }
      const w = [args[i].slice(m[0].length), ...args.slice(i + 1)].filter((a) => a && a !== "--%"), asGiven = w.map((a) => (w.length > 1 && /[\s&|<>()]/.test(a) ? `"${a}"` : a)).join(" ");
      return judge(x, asGiven, "cmd") ?? (w.length > 1 && /\s/.test(w[0]) ? judge(x, w.join(" "), "cmd") : null);
    }
    return judge(x, given() ?? "", "cmd");
  }
  if (CARRIERS.test(name)) {
    for (let i = 0; i < args.length; i++) { const w = args.slice(i), k = nameOf(w[0]), r = /^(gh|hub|curl|wget|cmd)$/.test(k) || SHELLS.test(k) || PWSH.test(k) || LANGS.some(([re]) => re.test(k)) ? one(x, c, w, lang) : /\.py$/.test(w[0]) ? one(x, c, ["python3", ...w], lang) : /\s/.test(w[0]) ? judge(x, w[0], lang) : null; if (r) return r; }
    if (name === "at" || name === "batch") return judge(x, given() ?? "", "sh");
    if (!OPENERS.test(name)) return null;
  }
  if (/^[gmn]?awk$/.test(name)) return code(x, args.find((a) => !a.startsWith("-")) ?? "", "js");
  if (name === "cd" || name === "pushd" || name === "set-location" || name === "sl" || name === "push-location") { const to = args.find((a) => !a.startsWith("-")); if (to && !to.includes(GAP)) x.cwd = resolve(pathOf(x, to)); return null; }
  if (name === "find") return finds(x, c, args, lang);
  if (name === "source" || name === ".") { const s = args[0] && script(x, args[0]); return s ? judge({ ...x, file: true }, s.text, lang) : null; }
  if (SHELLS.test(name)) {
    const i = args.findIndex((a) => !/^[-+]/.test(a) || /^-[a-z]*c$/i.test(a)), a = args[i];
    if (a !== undefined && /^-[a-z]*c$/i.test(a)) { const code = args.slice(i + 1).findIndex((v) => !v.startsWith("-")); return code < 0 ? null : judge(x, args[i + 1 + code], "sh", args.slice(i + 2 + code)); }
    if (a !== undefined && a !== "-") { const s = script(x, a); return s ? judge({ ...x, file: true }, s.text, "sh", args.slice(i)) : null; }
    const text = given(); return text ? judge(x, text, "sh") : null;
  }
  if (PWSH.test(name)) {
    // its options may be shortened, and begin with `/` (from Git Bash `//`) or a long dash too
    const o = args.map((a) => (/^(?:\/{1,2}|--|[\u2013-\u2015])[a-z]+$/i.test(a) ? a.replace(/^[^a-z]+/i, "-") : a).toLowerCase()), is = (a: string, full: string, least = 1) => a.length > least && `-${full}`.startsWith(a);
    let i = 0; for (; i < o.length && o[i].startsWith("-") && o[i] !== "-"; i++) {
      const v = args.slice(i + 1);
      if (is(o[i], "command") || o[i] === "-cwa" || o[i] === "-commandwithargs") return judge(x, (v.length && v[0] !== "-" ? v.join(" ") : given()) ?? "", "ps");
      if (is(o[i], "encodedcommand") || o[i] === "-ec") return judge(x, Buffer.from(v[0] ?? "", "base64").toString("utf16le"), "ps");
      if (is(o[i], "file")) { const s = script(x, v[0] ?? ""); return s ? judge({ ...x, file: true }, s.text, /\.(cmd|bat)$/i.test(v[0]) ? "cmd" : "ps") : null; }
      if (/^-(ex|ep|w|v|in|if|o|of|config|cus|psc|settings)/.test(o[i])) i++; // (they take a value)
    }
    const rest = args.slice(i); return judge(x, (rest.length && rest[0] !== "-" ? rest.join(" ") : given()) ?? "", "ps");
  }
  const l = LANGS.find(([re]) => re.test(name))?.[1];
  if (l) {
    const o = args.findIndex((a) => /^(-[a-zA-Z]*[ce]|-[pr]|--eval|--print)$/.test(a) && !(l === "py" && !/c$/.test(a))), sub = args[0] === "run" || (name === "deno" && args[0] === "eval") ? 1 : 0;
    if (name === "deno" && args[0] === "eval") return code(x, args[1] ?? "", "js");
    const first = args.slice(sub).find((a, k) => a === "-" || (!a.startsWith("-") && !(l === "py" && /^-[mWX]$/.test(args[sub + k - 1] ?? ""))));
    if (o >= 0 && (first === undefined || args.indexOf(first) > o)) return code(x, args[o + 1] ?? "", l);
    if (args.includes("-m")) return args.includes("webbrowser") && args.some((a) => ours(x, formOf(a) ?? "")) ? "post" : null;
    if (first === undefined || first === "-") { const t = given(); return t ? code(x, t, l) : null; }
    const s = script(x, first); return s ? code({ ...x, file: true }, s.text, l) : null;
  }
  if (name === "gh" || name === "hub") return gh(x, args, c);
  if (/^(curl|wget|https?|xhs?|irm|iwr|invoke-restmethod|invoke-webrequest)$/.test(name)) return web(x, name, args, c, lang === "ps" && args.some((a) => /^-(uri|method|body)\b/i.test(a)));
  if (OPENERS.test(name) && args.some((a) => ours(x, formOf(a.replace(/^url\.dll,FileProtocolHandler\s*/i, "")) ?? ""))) return "post";
  if (lang === "cmd" || /\.(cmd|bat)$/i.test(words[0])) { // a script of cmd's, there also by its bare name
    const s = (/\.(cmd|bat)$/i.test(words[0]) ? [""] : lang === "cmd" ? [".cmd", ".bat"] : []).map((e) => script(x, words[0] + e)).find(Boolean); if (s) return judge({ ...x, file: true }, s.text, "cmd", words);
  }
  if (/[\\/]/.test(words[0]) && !words[0].includes(GAP)) { // a script by its path
    const s = script(x, words[0]); if (!s) return null; const y = { ...x, file: true }, head = /^#!.*/.exec(s.text)?.[0] ?? "", by = head.replace(/^#!\s*/, "").split(/[\s]+/).map(nameOf).filter((h) => h !== "env" && !h.startsWith("-"))[0] ?? "";
    if (/\.ps1$/i.test(words[0])) return judge(y, s.text, "ps");
    const sl = LANGS.find(([re]) => re.test(by))?.[1]; return sl ? code(y, s.text, sl) : /[\u0001-\u0008]/.test(s.text.slice(0, 400)) || s.text.includes(GAP) ? null : judge(y, s.text, "sh", args.length ? [words[0], ...args] : undefined);
  }
  return null;
}
/** A script's text: one written by this very command, else the file; not one inside a script, and none of APAD's own program. */
function script(x: Ctx, w: string): { text: string } | null {
  if (x.file || !w || w.includes(GAP)) return null; const p = resolve(pathOf(x, w)), made = x.written.get(p); if (made !== undefined) return { text: made };
  let r = p; try { r = realpathSync.native(p); } catch { return null; }
  const root = (() => { try { return realpathSync.native(x.program); } catch { return x.program; } })(), rel = r.replace(/\\/g, "/").slice(root.length + 1);
  if (r.startsWith(root) && /^(apad(\.cmd)?$|server\/|tools\/|agentic-pipeline-playbook\/bin\/)/.test(rel)) return null;
  const text = read(p); return text === null ? null : { text };
}
function finds(x: Ctx, c: Cmd, args: string[], lang: Shell): Refusal | null {
  const at = args.findIndex((a) => /^-(exec|execdir|ok|okdir)$/.test(a)); if (at < 0) return null;
  const from = args.slice(0, args.findIndex((a) => /^[-(!]/.test(a))), names = args.flatMap((a, k) => (/^-i?name$/.test(a) ? [args[k + 1]] : [])), end = args.findIndex((a, k) => k > at && (a === ";" || a === "+")), cmd = args.slice(at + 1, end < 0 ? undefined : end);
  const met = x.keys.filter((k) => (from.length ? from : ["."]).some((f) => { const d = resolve(pathOf(x, f)); return resolve(k).startsWith(d) && (/[\\/]PERSONAL([\\/]|$)/.test(d) || d === dirname(k) || names.length > 0); }) && (!names.length || names.some((n) => new RegExp(`^${n.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i").test(nameOf(k) === "" ? k : k.replace(/^.*[\\/]/, "")))));
  return one(x, c, cmd.flatMap((w) => (w === "{}" ? (met.length ? met : [GAP]) : [w])), lang);
}

/** A bound by the size, not by the time: loops within loops would be read again and again. Past it the hook goes by the names in the
 *  command. The largest script that is read at all fits twenty times. */
const WORK = 10 << 20;
function spend(x: Ctx, text: string) { if ((x.work.left -= text.length + 200) < 0) throw new Error("this command is too large to judge"); }
/** Every command of a text, in its order. */
function judge(x: Ctx, text: string, lang: Shell, args?: string[]): Refusal | null {
  if (x.depth > 6) return null; spend(x, text);
  for (let pick = 0, most = 1; pick < Math.min(most, 8); pick++) {
    const own = new Map<string, string>(), s: Scope = { get: (k) => own.get(k) ?? (k === "PWD" ? y.cwd : x.env[k]), set: (k, v) => void own.set(k, v), args, pick }, y: Ctx = { ...x, depth: x.depth + 1, env: { ...x.env }, written: new Map(x.written) };
    for (const c of (lang === "ps" ? ps : lang === "cmd" ? bat : sh)(text, s)) {
      for (const k of ["GH_REPO", "GH_HOST"]) if (own.has(k)) y.env[k] = own.get(k);
      const r = one(Object.keys(c.vars).length ? { ...y, env: { ...y.env, ...c.vars } } : y, c, c.words, lang); if (r) return r;
      const t = c.writes.length || nameOf(c.words[0] ?? "") === "tee" || /^(set-content|out-file|sc)$/i.test(c.words[0] ?? "") ? printed(c) ?? (c.from ? printed(c.from) : undefined) : undefined; // written here, perhaps run below
      if (t !== undefined) for (const f of [...c.writes, ...(c.writes.length ? [] : c.words.slice(1))]) if (f && !f.includes(GAP)) y.written.set(resolve(pathOf(y, f)), t);
    }
    if (lang === "ps") { const r = code(y, text, "ps"); if (r) return r; } // what .NET is asked to do
    most = s.loops ?? 0;
  }
  return null;
}

// ---- a program's text ----
const RUNS = /^(system|popen|Popen|run|call|check_call|check_output|getoutput|getstatusoutput|exec|execSync|execFile|execFileSync|spawn|spawnSync|shell_exec|passthru|qx|capture2|capture3|execute|Command|create_subprocess_shell|create_subprocess_exec|execa)$/;
const SENDS = /^(post|put|patch|request_post|PostAsync|PutAsync|PatchAsync|SendAsync|PostAsJsonAsync|UploadString|UploadData|Post|Patch|Put)$/, WRITES = /^(create_issue|createIssue|createComment|create_comment|createIssueComment|create_issue_comment)$/;
function code(x: Ctx, text: string, lang: Lang | "ps"): Refusal | null {
  spend(x, text); const t = codeTokens(text, lang), n = t.length, open = new Map<number, number>(), up: number[] = [], inside: number[] = [];
  for (let i = 0; i < n; i++) { inside[i] = up.at(-1) ?? -1; if (t[i].t !== "p") continue; if (/^[([{]$/.test(t[i].v)) up.push(i); else if (/^[)\]}]$/.test(t[i].v) && up.length) open.set(up.pop()!, i); }
  const name = (at: number) => { let k = at - 1; while (t[k]?.v === "\n") k--; return t[k]?.t === "i" ? t[k].v : ""; }, chain = (at: number) => { const o: string[] = []; for (let k = at - 1; k >= 0 && k > at - 8 && (t[k].t === "i" || t[k].v === "." || t[k].v === ":"); k--) o.push(t[k].v); return o; };
  const sends = (from: number, to: number) => { for (let k = from; k <= to; k++) { if (t[k].t === "s" ? /^(POST|PATCH|PUT)$/i.test(t[k].v) : t[k].t === "i" && (SENDS.test(t[k].v) || (/^(data|json|body)$/.test(t[k].v) && /^[=:]$/.test(t[k + 1]?.v ?? "") && t[k + 2]?.v !== "="))) return true; } return false; };
  /** Is the text at `i` in a call that sends? Named first (`url = …`), then wherever the name is used. */
  const sent = (i: number): boolean => {
    const at = [i]; let v = i; while (v > 0 && t[v - 1].v !== "=" && t[v - 1].v !== "\n" && v > i - 6) v--; if (t[v - 1]?.v === "=" && t[v - 2]?.t === "i") for (let k = 0; k < n; k++) if (t[k].t === "i" && t[k].v === t[v - 2].v && k !== v - 2) at.push(k);
    return at.some((a) => { for (let o = inside[a], d = 0; o >= 0 && d < 6; o = inside[o], d++) if (t[o].v === "(" && (chain(o).some((w) => SENDS.test(w)) || sends(o, open.get(o) ?? n - 1))) return true; return false; });
  };
  const argv = (from: number, to: number): string[] => { const w: string[] = []; for (let k = from; k < to; k++) { if (t[k].t === "s") w.push(t[k].v); else if (t[k].v === "{" || (t[k].t === "i" && t[k + 1]?.v === "=")) break; else if (t[k].t === "i" && /^[,\]]$/.test(t[k + 1]?.v ?? "") && /^[,[(]$/.test(t[k - 1]?.v ?? "")) w.push(GAP); } return w; };
  /** Does the program name this APAD's port, or a file with its sign-in? Then a bare path is this APAD's. */
  let named: boolean | null = null; const mine = () => (named ??= ((re) => t.some((q) => re.test(q.v)))(new RegExp(`(^|\\D)${x.port}(\\D|$)`)) || words.some((w) => isKey(x, w)));
  const words = t.filter((k) => k.t === "s").map((k) => k.v), runs = t.some((k) => k.t === "i" && RUNS.test(k.v));
  /** Does the program name one of the repositories, whole or as its two halves? */
  const about = () => words.some((w) => ours(x, w)) || x.repos.some((r) => { const [o, m] = r.toLowerCase().split("/"); return words.some((w) => w.toLowerCase() === o) && words.some((w) => w.toLowerCase() === m); });
  for (let i = 0; i < n; i++) {
    const k = t[i];
    if (k.t === "i" && WRITES.test(k.v) || (k.v === "issues" && t[i + 1]?.v === "." && /^(create|update)/.test(t[i + 2]?.v ?? ""))) { if (about()) return "post"; }
    if (k.v === "[" && k.t === "p" && runs && /^(gh|curl|(ba|z)?sh|wget)$/.test(nameOf(t[i + 1]?.t === "s" ? t[i + 1].v : ""))) { const r = one(x, newInput(), argv(i + 1, open.get(i) ?? n), "sh"); if (r) return r; }
    if (k.v === "(" && (RUNS.test(name(i)) || (lang === "ps" && /^(Start|Create)$/.test(name(i))))) { const w = argv(i + 1, open.get(i) ?? n), list = t.slice(i + 1, i + 4).some((q) => q.v === "["), r = !w.length ? null : list || (w.length > 1 && !/\s/.test(w[0]) && lang !== "ps") ? one(x, newInput(), w, "sh") : judge(x, lang === "ps" ? w.join(" ") : w[0], "sh"); if (r) return r; }
    if (k.t !== "s") continue;
    if (lang === "js" && name(i) === "$" || lang === "rb" && t[i - 1]?.v === "=" && /^\s*(gh|curl)\s/.test(k.v)) { const r = judge(x, k.v, "sh"); if (r) return r; }
    const called = lang !== "ps" || (inside[i] >= 0 && chain(inside[i]).some((w) => /Read|Open|Load|Stream|Post|Upload|Send/i.test(w))); // (PowerShell's own commands are judged as commands)
    if (called && isKey(x, k.v)) return "sign";
    if (called && (isRoute(x, k.v) || (/^\/api\/reports\/(ask|ticket|send|mode|request|consent)$/.test(k.v) && mine()))) return "route";
    const repo = issuesOf(k.v); if (repo && (ours(x, repo) || (/[\u0000%{]/.test(repo) && about())) && sent(i)) return "post"; // (a repository put in when it runs: one the program names)
    if (isGraph(k.v) && sent(i) && graphWrites(x, words.filter((w) => w !== k.v), () => folderRepo(x.cwd))) return "post";
    const form = formOf(k.v); if (form && ours(x, form) && inside[i] >= 0 && /^(open|open_new|open_new_tab|launch|goto|navigate|startfile|openExternal|Start)$/.test(name(inside[i]))) return "post";
  }
  return null;
}
const newInput = (): Cmd => ({ words: [], vars: {}, reads: [], writes: [] });

// ---- a connected tool ----
/** A tool's input without what is written for people: a title or a body may name APAD's repository. */
const PROSE = /^(body|title|text|description|content|contents|message|comment|note|notes|summary|markdown|html|labels?)$/i;
const aims = (v: unknown, depth = 0): unknown => (v && typeof v === "object" && depth < 6 ? Object.fromEntries(Object.entries(v).filter(([k]) => Array.isArray(v) || !PROSE.test(k)).map(([k, x]) => [k, aims(x, depth + 1)])) : v);
function tool(x: Facts, name: string, input: unknown): Refusal | null {
  const last = name.replace(/^mcp__/, "").replace(/^.*__/, "").replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase(), all = inJson(aims(input)), i = (input ?? {}) as Record<string, unknown>;
  if (typeof i.command === "string") { const r = judge({ ...x, file: false, depth: 0, work: { left: WORK }, written: new Map() }, i.command, /power/.test(last) ? "ps" : "sh"); if (r) return r; } // a shell of a connected service
  if (all.some((t) => isRoute(x, t))) return "route";
  if (all.some((t) => ours(x, formOf(t) ?? ""))) return /(search|list|get|read|find)_|^(search|get|read|fetch)$/.test(last) ? null : "post";
  const named = all.some((t) => t.length < 300 && (ours(x, t) || ours(x, issuesOf(t) ?? ""))) || x.repos.some((r) => { const [o, n] = r.toLowerCase().split("/"); return all.some((t) => t.toLowerCase() === o) && all.some((t) => t.toLowerCase() === n); });
  if (all.some((t) => isGraph(t)) || /graphql/.test(last)) return graphWrites(x, inJson(input), () => folderRepo(x.cwd)) ? "post" : null;
  if (all.some((t) => issuesOf(t) !== null) && /^(POST|PATCH|PUT)$/i.test(String(i.method ?? ""))) return named ? "post" : null;
  const about = /issue|comment/.test(last) && !/pull_request|review|pending/.test(last), writes = /(^|_)(create|add|write|update|edit|close|new|submit|post|open|reply|transfer)(_|$)/.test(last) && !/^(get|list|search|read)_/.test(last);
  return about && writes && named ? "post" : null;
}

/** null = nothing against it. */
export function refusal(x: Facts, toolName: string, input: unknown): Refusal | null {
  if (toolName.startsWith("mcp__")) return tool(x, toolName, input);
  const command = (input as { command?: unknown } | null)?.command; if (typeof command !== "string") return null;
  return judge({ ...x, file: false, depth: 0, work: { left: WORK }, written: new Map() }, command, toolName === "PowerShell" ? "ps" : "sh");
}
/** When the judging itself failed: is one of the repositories named? */
export const names = (x: Pick<Facts, "repos">, input: unknown): boolean => { const t = inJson(input).join("\n").toLowerCase(); return x.repos.some((r) => t.includes(r.toLowerCase())); };
export type { Tok };
