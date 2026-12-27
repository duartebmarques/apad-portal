// D101 (m) Does a text of Claude's memory look as if it held a password or key? Nobody chose to write these texts into the
// notes, and Claude notes a password in a sentence, so this looks harder than the notes' own check (server/redact.ts holdsKey):
// a word for a secret beside anything that could be its value, in five languages. In doubt
// it says yes: the file then stays on this computer and is named on the page. What it cannot know: a value of plain words
// with nothing that marks it ("the password hangs beside the fridge magnet, it is our street").
import { holdsKey, redact, SECRET_SHAPES } from "./redact";

/** Words for a secret, without accents, in small letters. STRONG: nothing else is meant by them. SOFT also stand in sentences about programs. */
const STRONG = "pass(?:word|wd|phrase|code|wort)s?|passworte?r|pwd|pw|kennw[o]rt|kennworter|geheimzahl|zugangsdaten|zugangscode|senhas?|palavras?[ -]passe|palavras?[ -]chave|contrasenas?|mots? de passe|mdp|credentials?|creds|credencia(?:l|is|les)|identifiants?|anmeldedaten|(?:recovery|backup|security|access|unlock|door|alarm|wifi|wi-fi|pairing)[ _-]?(?:codes?|pin)|codes? d'acces|codigos? (?:de )?(?:acesso|acceso|recuperac\\w+|seguranca|seguridad)";
const KEYS = "(?:api|access|pre-?shared|private|secret|signing|encryption|licen[sc]e|deploy|auth|master|account|ssh|service|client|product|recovery|wifi|wi-fi|network)[ _-]?keys?|(?:api|zugangs|zugriffs|lizenz|privater?[ -]|geheimer?[ -])-?schlussel|chaves? (?:de |da |do )?(?:api|acesso|privada|secreta|licenca)|claves?(?: (?:de |del )?(?:api|acceso|privada|secreta|licencia))?|cles? (?:d'|de |du |de la )?(?:api|acces|privee|secrete|licence|wifi)|cles? wi-?fi";
const SOFT = "secrets?|client[ _-]?secrets?|tokens?|jetons?|segredos?|secretos?|geheimnis(?:se)?|schlussel|chaves?|cles?|pins?|otp|2fa|passe";
const WORD = `(?:${STRONG}|${KEYS}|${SOFT})`, HARD = `(?:${STRONG}|${KEYS})`;
/** In a longer name: DB_PASS, sudoPassword, WLAN-Passwort, stripe_key. */
const NAME = "(?:[a-z0-9]+[_.-])*[a-z0-9]*(?:password|passwd|passwort|kennwort|passphrase|pwd|secret|token|credentials?|apikey|api_key|(?<=[_.-])(?:pass|pw|key|pin|auth)|(?<![a-z0-9])pass)(?:[_.-][a-z0-9]+)*";
/** What makes it another thing than the secret itself: "token budget", "password manager". */
const ABOUT = /^[ _-]?(?:managers?|helpers?|prompts?|dialogs?|fields?|polic(?:y|ies)|rules?|length|budgets?|counts?|usage|use|uses|limits?|costs?|savings?|efficienc\w+|refresh\w*|rotation|expiry|expiration|handling|checks?|hash\w*|resets?|stores?|storage|scopes?|types?|names?|formats?|pages?|flow|windows?|scan\w*|protection|strength|requirements?|files?|settings?|class\w*|tests?|errors?|input|box|button|feld|abfrage|verwaltung|manager\w*|estimat\w+|consumption|per|de uso)(?![a-z0-9])/;
/** First words after ":" or "is" that go on with a sentence and are no value. */
const GOES_ON = new Set(("a an the this that these those it its he she we you they i there here where when if once first then only also always never not no none nothing "
  + "called named cut lu lue gelesen ask asks asked asking see read use used uses using keep keeps kept store stored stores saved save set setup get gets got given give gives has have had was were is are be been being will would must may might can cannot could should do does did "
  + "to in on at by for from of with without within inside under over after before until while as and or but so because via per about into out off up down both either each every all any some "
  + "needed required requested optional missing empty unknown unset unchanged changed created deleted removed rotated renewed refreshed revoked expired hidden masked redacted hashed encrypted typed entered shown sent passed checked validated refused rejected accepted wrong right correct valid invalid short long too very now still managed handled generated skipped counted read-only different same new old "
  + "never. todo tbd n/a null undefined true false yes "
  // pt, es
  + "o os as um uma uns umas esta estao fica ficam guardada guardado guardadas pedida pedido pedidas nao nunca no na nos nas em com sem por para pelo pela ao que quando se ver perguntar mudar so sempre e da do das dos a mesma mesmo nova novo antiga antigo errada errado certa certo opcional antes pedir sair "
  + "el la los las un una unos unas esta estan se queda guardada pedida pide con sin en del al por para que cuando si ver preguntar cambiar solo siempre ni misma mismo nueva nuevo opcional necesaria necessaria obrigatoria obligatoria "
  // fr, de
  + "le les un une des du au aux est sont dans avec sans sur sous par pour que quand si voir demander demande demandee affiche affichee stocke stockee enregistre enregistree jamais toujours ne pas "
  + "der die das den dem ein eine einen einem ist sind wird werden wurde liegt liegen steht stehen gespeichert abgefragt gefragt im in am an auf aus bei mit ohne von vom zu zum zur nach vor wenn nur nie nicht kein keine immer siehe fragen notig").split(" "));
/** Letters and digits together that are the names of things. */
const KNOWN = /^(?:v?\d+(?:[.,:/x-]\d+)*(?:[a-z]{1,3}|px|min|sec|tokens?|lines?|bytes?|days?|%)?|v\d[\w.-]*|\d+(?:st|nd|rd|th)|(?:oauth|base|sha-?|md|ed|rsa-?|ecdsa-?|x|utf-?|http-?|ipv|es|node|python|py|argon|aes-?|h|k|s|ec|web|win|windows|vue|tls-?|ssl-?|fido|u|llama|gpt-?|qt|gtk|log|port|p|d|rule|step|phase|ubuntu|fedora|debian|bun|jdk|java|php|r|q|t|ru|co|usb-?|mp|ps|id)\d[\d.]*(?:[a-z]{1,4})?|[a-z]\d{1,4}[a-z]?|i18n|l10n|a11y|e2e|k8s|k3s|bcrypt|pbkdf2|2fa|mfa|[a-z]+-\d+(?:-\d+)?(?:\.\d+)*)$/i;
const DATE = /^\d{4}-\d\d(-\d\d)?(t[\d:.]+z?)?$/i, UPPER_NAME = /^\$?\{?[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\}?$/, CODE = /^[$%]?\w+(?:\.\w+)*\(\S*\)?$|^[$%{<[]|^--?[a-z][\w-]*$/;
/** A file, folder or address without anything in it that looks random. */
const PATHLIKE = /^(?:~|\.{1,2})?(?:[a-z]:)?[\\/][^\s]*$|^@?[\w.-]+(?:[\\/][\w.@*-]+)+[\\/]?$|^[\w./-]+\.(?:md|txt|ts|tsx|js|jsx|mjs|json|ya?ml|toml|py|sh|ps1|cmd|go|rs|java|kt|c|cc|cpp|h|css|html?|sql|env|lock|kdbx|db|log|conf|ini|cfg|com|org|net|io|dev|local|example)$|^https?:\/\/\S*$/i;
const mixed = (w: string) => /[a-z]/.test(w) && /[A-Z]/.test(w) && /\d/.test(w);
/** Is this word made as nobody names a thing: letters and digits, or signs, together? */
function odd(w: string): boolean {
  if (/^.*(?:^|[^A-Za-z0-9+_=-])(?=[A-Za-z0-9+_=-]{16})([A-Za-z0-9+_=-]+)/.test(w) && w.split(/[^A-Za-z0-9+_=-]+/).some((p) => p.length >= 16 && mixed(p))) return true;
  if (w.length < 5 || KNOWN.test(w) || DATE.test(w) || UPPER_NAME.test(w) || CODE.test(w) || PATHLIKE.test(w)) return false;
  if (/[A-Za-z]/.test(w) && /\d/.test(w)) return true;
  return /[A-Za-z0-9]/.test(w) && /[!#$%^&*+=?~@|]/.test(w) && !/^[@#][\w./-]+$/.test(w) && !/^[\w.-]+[?!]$/.test(w) && !/^\w+[=]\w*$/.test(w) && !/^[a-z]+(?:[&+|][a-z]+)+$/i.test(w);
}
const bare = (w: string) => w.replace(/^["'`*_([{<«„“”‘’»]+|["'`*_)\]}>«»“”‘’.,;:!?]+$/g, "");
/** Does what stands behind a sign look like a value, or does a sentence go on? */
function isValue(rest: string, soft = false): boolean {
  const t = rest.trim().replace(/^(?:now\s+)?(?:(?:changed|set|reset|updated)\s+to\s+|now\s+|still\s+|agora\s+|ainda\s+)/i, "").replace(/^(?:[oa]|el|la)\s+(?=\S+$)/i, ""); if (!t) return false; const words = t.split(/\s+/), first = bare(words[0]), low = plain(first);
  if (words.some((w) => odd(bare(w)))) return true; if (!first) return /^["'`*]*[^\s\w"'`*|]{3,}/.test(t) && !/^[.…*x•-]+$/i.test(t);
  if (!soft && /^(["“«„])[^"”»“]*\s[^"”»“]*["”»“]/.test(t)) return true; if (/^["'`“‘«„]/.test(t) && !GOES_ON.has(low) && !PATHLIKE.test(first) && !UPPER_NAME.test(first)) return true;
  if (words.length > 1 && (/^[a-z]{4,}ed$/.test(first) || (/^[a-z]{3,}[ai]d[oa]s?$/.test(low) && GOES_ON.has(plain(bare(words[1])))))) return false; // "is fetched and renewed": a sentence goes on
  if (GOES_ON.has(low)) return words.length > 2 && !/^(?:an?|uma?|una?|une|eine?)$/.test(low) && words.every((w, i) => /^[a-z]+$/i.test(w) && (!i || !GOES_ON.has(plain(w)))); // no sentence: words in a row, as in a passphrase
  if (CODE.test(first) || UPPER_NAME.test(first) || PATHLIKE.test(first)) return false;
  return !(soft && /^\d[\d.,]*(?:k|m|%)?$/i.test(first));
}
/** Without accents and signs nobody sees; the verb "é" becomes "is". The text keeps its capital letters. */
const seen = (l: string) => l.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/(^|\s)[éÉ](?=\s)/g, "$1is").normalize("NFD").replace(/\p{M}/gu, "").replace(/ß/g, "ss").replace(/[’‘]/g, "'").replace(/([«“„])\s+/g, "$1").replace(/\s+([»”])/g, "$1");
const plain = (l: string) => seen(l).toLowerCase();
const re = (s: string, f = "gi") => new RegExp(s, f), EDGE = "(?<![a-z0-9])", END = "(?![a-z0-9])", IS = "(?:is|was|are|equals|=|eh|era|sao|es|son|est|sont|ist|war|lautet|sind|now|set to|changed to|reset to|updated to|still|becomes|reads|mudou para|passou a ser|passou para|passou a|ficou|cambio a)";
const SIGN = re(`${EDGE}(${WORD}|${NAME})${END}(["'\`)\\]*_]{0,4})([^:=|\\n]{0,60}?)\\s*(?::=|=>|->|→|==?|:|\\s[-–—]\\s)(?!\\/\\/)`), ISF = re(`${EDGE}(${WORD}|${NAME})${END}(["'\`)*_]{0,4}(?:[^|\\n]{0,60}?))(?:\\s${IS}|'s)\\s+`);
const TO = re(`${EDGE}(?:set|change|changed|reset|update|updated|mudar|mudei|mudou|mudamos|trocar|troquei|trocou|trocamos|alterar|alterei|alterou|cambiar|cambie|cambio|changer|andere)\\s(?:[^\\s]+\\s){0,3}?(?:${WORD}|${NAME})${END}[^:=\\n]{0,40}?\\s(?:to|para|a|en|auf|zu)\\s+(\\S+)`), LAST = re(`${EDGE}${HARD}\\s+(\\S+?)(?=[,;.]?(?:$|\\s(?:for|on|at)\\s))`), BACK = re(`(\\S+)\\s+=\\s+(?:[\\w-]+ ){0,2}(?:${WORD})$`),
  LISTED = re(`(?:[,;/&]|\\sand|\\se|\\sy|\\set|\\sund)\\s*(?:the |a )?(?:${WORD}|pass)\\s+(\\S+?)(?=[,;.]?(?:$|\\s(?:for|on|at|in)\\s))`), INSIDE = re(`${EDGE}(?:${WORD}|pass)\\s*\\((\\S+)\\)`), WITH = re(`${EDGE}(?:use|using|enter|type|try|with|usa|usar|usei|nimm)\\s+(?:the |a )?(?:${WORD})\\s+(\\S+)|${EDGE}(?:pus|usei|com|meti)\\s+a\\s+pass\\s+(\\S+)`);
const HAS = re(`${EDGE}(?:${WORD}|${NAME})${END}`, "i"), HARDS = re(`${EDGE}(?:${HARD}|pin)${END}|(?:password|passwort|kennwort|passwd|pwd)`, "i"), PREP = /^\s*(?:here|there|now|itself|(?:for|of|to|on|at|in|from|da|do|de|dos|das|del|para|na|no|en|pour|du|des|sur|fur|von|vom|zum|zur|im|am|der|des|beim)\s.*)?$/i;
const BESIDE = re(`${EDGE}(?:${HARD}|${SOFT}|${NAME})${END}["'\`)*_]{0,4}\\s+(?:[\\w-]+\\s)?(?:["'“‘«„\`]([^"'”’»“\`\\s]{3,})["'”’»“\`]|(\\d{3,}(?:[ -]\\d{2,})*)(?![\\d.,]*\\s*(?:tokens?|chars?|characters|days?|times?|lines?|bits?|bytes?|k)\\b))`);
const AS = re(`${EDGE}(?:use|uses|using|enter|type|try|has|have|had|usa|usar|tem|use|utilise[rz]?|nimm|with|log ?in with)\\s+(\\S+)\\s+(?:as|for|como|comme|als)\\s+(?:the |its |his |her |their |my |a |o |a |el |la |le |das |den )?(?:[\\w-]+ )?(?:${WORD})${END}`), FIRST = re(`^[\\s>*+-]*(\\S+)\\s+(?:is|ist|est|es)\\s+(?:the|a|o|la|el|le|das|der|die|our|my|your)\\s+(?:[\\w-]+ ){0,2}(?:${WORD})${END}`);
/** A sign-in given in one go: `-u name:x`, `--user name:x`, `name:x@host`, "login: name / x", an address with a password in it. */
const LOGIN = [/(?<![\w.\/-])(?:admin|administrator|root|pi|sa)\s?[\/:]\s?(?!\/)[^\s\/.:]{3,}(?![\w\/.:-])/i, /\becho\s+\S+\s*\|\s*sudo\s+-S/i, /(?:log-?in|sign-?in|credentials|zugang|acesso|acceso|acces)\b.*\s\/\s+\S|\S\s+\/\s.*(?:log-?in|sign-?in|credentials|zugang|acesso|acceso|acces)\b/i, /(?:^|\s)(?:-u|--user|--proxy-user)[ =]?["']?[^\s:"'$<]+:[^\s$<]/i, /[a-z][a-z0-9+.-]*:\/\/[^\s\/:@"'`<>]*:[^\s\/"'`<>]+@/i, /(?:^|[\s"'`(])[\w.-]+:(?!\/)[^\s@\/:]+@[\w-]+(?:\.[\w-]+)*/i,
  /(?<![a-z0-9])(?:log-?in|sign-?in|user(?:name)?|account|admin|benutzer|anmeldung|usuario|utilizador|utilisateur|acesso|acceso)\b[^:=\n]{0,40}[:=]\s*["'`]?[\w.@+-]+["'`]?\s*(?:\s[\/|:,;+&]\s|\s(?:and|e|y|et|und|with|com|con|avec|mit)\s|\/(?=[^\s\/]+(?:\s|$)))\s*["'`]?[^\s\/]/i,
  /(?<![a-z0-9])(?:log-?in|sign-?in|acesso|acceso)\b[^:=\n]{0,40}\s(?:is|are|sao|son|es)\s+["'`]?(?:admin|administrator|root|user|guest|pi|\S+@\S+)["'`]?\s*(?:[\/,;+&]|and|then|e|y|with|com|con)\s/i, /^(?!.*(?:roles?|groups?|users|perfis|papeis)\b).*(?:router|modem|nas|server|servidor|printer|impressora|camera|ssh|\d+\.\d+\.\d+\.\d+)\b[^:=\n]{0,30}[:=]\s*(?:admin|administrator|root|user|guest|pi)\s*[,;+]\s*\S+$/i, /(?:bitwarden|1password|keepass\w*|lastpass|proton ?pass|vault|cofre)\s+master\b[^:=\n]{0,20}[:=]\s*\S/i, /(?:^|\s)(?:sshpass|mysql|mysqldump|mariadb|smbclient)\s(?:.*\s)?-p\s?["']?[^\s$"'-]/i, /\b(?:bearer|basic)\s+["']?[a-z0-9+\/._=-]{8,}(?=["'\s]|$)/i];
/** "the first pass is slow" */
const COUNTED = /(?:first|second|third|next|last|final|each|every|one|single|this|primeira|segunda|terceira|ultima|cada)\s+$/i;
/** A PIN, a code or a combination with its number: "PIN do cartao 4821", "o codigo da porta e o 4821", not "exit code 1", "the code has 4821 lines". */
const NUMBER = /(?<![a-z0-9])(?<!(?:postal|zip|exit|error|status|country|area|source|http|qr|de erro) )(?:pins?|codigos?|codes?|combinac(?:ao|ion)|combination|combinaison|kombination)(?![a-z0-9-])(?! (?:postal|fonte|http|de (?:erro|saida)))([^\d\n]{0,50}?)\s*(?<![\w.,/#-])(\d{4,8}|\d{1,2}(?:-\d{1,2}){2,3})[#*]?(?=[.,;)"'`*_]*(?:$|\s(?:for|on|at|in|no|na|para|e|and|y|\()))/gi, BEFORE_NUMBER = /(?:^|\s)(?:in|em|en|since|desde|from|until|ate|than|que|port|line|linha|rule|issue|over|about|after|before|by|version|tem|has|have|had)$/i;
/** Whole short lines without a verb: "senha do email girassol". */
const SHORT = re(`^[\\s>*+-]*(?:a |o )?(?:${HARD}|pass)\\s+(?:do|da|dos|das|de|del|no|na)\\s+(?:[\\w.-]+\\s+(?:do|da|dos|das|de|del)\\s+)?[\\w.-]+\\s+(\\S+)$`, "i"), LAST_WORD = /(?:[ae]d[oa]s?|iv[oa]s?|a[lr]|eis)$/i;
/** A long run of signs that no word is, whatever stands beside it. */
function hasRun(l: string): boolean {
  for (const m of l.matchAll(/[A-Za-z0-9_+=-]{20,}/g)) { const w = m[0]; if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(w)) continue; if (/^[0-9a-f]{32,}$/i.test(w) ? !/(commit|sha|hash|checksum|digest|merge|revision)/i.test(l) : mixed(w)) return true; }
  return /(?<![\w-])eyJ[\w-]{8,}/.test(l) || /\bssh-(?:rsa|ed25519) AAAA/.test(l) && /private/i.test(l);
}
function lineHolds(raw: string): boolean {
  if (raw.length > 3000) return true; // nobody writes such a line by hand, and it is not looked through
  const all = seen(raw); if (hasRun(all) || LOGIN.some((r) => r.test(all))) return true;
  for (const m of all.matchAll(/\s\/\s(\S{7,})/g)) if (odd(bare(m[1]))) return true; // name / password
  const l = all.replace(/\]\([^)\s]*\)/g, "]").replace(/(\*\*|__)/g, "");
  for (const m of l.matchAll(NUMBER)) if (!BEFORE_NUMBER.test(m[1].trimEnd()) && !(/^(?:19|20)\d\d$/.test(m[2]) && !/(?:^|[\s:=])(?:is|o|e|[:=])$/i.test(m[1].trimEnd()))) return true;
  const net = /(?<![a-z0-9])(?:wi-?fi|wlan)(?![a-z0-9])[^:=|\n]{0,40}?(?:\s(?:is|es|est|ist)|:|=)\s+(\S+)/i.exec(l), key = net && bare(net[1]); if (key && odd(key) && (mixed(key) || key.length > 7)) return true;
  if (!HAS.test(l) && !/(?<![a-z0-9])pass(?![a-z0-9])/i.test(l)) return false;
  { const w = bare(SHORT.exec(l)?.[1] ?? ""), low = plain(w); if (/\w/.test(w) && !GOES_ON.has(low) && !LAST_WORD.test(low) && !ABOUT.test(low) && !UPPER_NAME.test(w) && !CODE.test(w) && !PATHLIKE.test(w)) return true; }
  for (const m of l.matchAll(SIGN)) { const after = m[2] ? "" : m[3], rest = l.slice(m.index! + m[0].length), soft = !HARDS.test(m[1]); if (ABOUT.test(after.toLowerCase())) continue; if (/[-–—]$/.test(m[0].trimEnd()) && !/^\s*["'`]?\S+$/.test(rest)) continue; if (isValue(rest, soft)) return true; }
  for (const m of l.matchAll(ISF)) { const after = m[2].replace(/^["'`)*_]+/, ""); if (/^pass$/i.test(m[1]) && COUNTED.test(l.slice(0, m.index!))) continue; if (ABOUT.test(after.toLowerCase()) || (!HARDS.test(m[1]) && !PREP.test(after))) continue; if (isValue(l.slice(m.index! + m[0].length), !HARDS.test(m[1]))) return true; }
  for (const m of l.matchAll(BESIDE)) if (m[2] ? !/tokens/i.test(m[0]) : !PATHLIKE.test(m[1]) && !UPPER_NAME.test(m[1]) && !CODE.test(m[1])) return true;
  for (const m of [AS, FIRST, BACK, TO, LAST, LISTED, INSIDE, WITH].flatMap((r) => [...l.matchAll(r)])) { const w = bare(m[1] ?? m[2]); if (/\w/.test(w) && !ABOUT.test(plain(w)) && !GOES_ON.has(plain(w)) && !/^(?:what|which|who|one|someone|anyone|isso|das|esto|ceci|dies)$/i.test(w) && !UPPER_NAME.test(w) && !CODE.test(w) && !PATHLIKE.test(w)) return true; }
  if (/(?:^|\s)--?[\w-]*(?:password|passwd|token|secret|api-?key|pwd|pass)[\w-]*[ =]+["']?(?![-$<{%"'\s])\S/i.test(l) && !/--[\w-]*(?:stdin|file|prompt|limit|budget)/i.test(l)) return true;
  return l.split(/\s+/).some((w) => odd(bare(w)) || w.split(/[=:,;|/()]/).some((p) => odd(bare(p)) && !PATHLIKE.test(bare(w))));
}
const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.replace(/[*`_"']/g, " ").trim()), RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/, NAMES = re(`^[^|]{0,40}?${EDGE}(?:${WORD}|${NAME})${END}[^|]{0,30}$`, "i");
const isName = (c: string) => NAMES.test(seen(c)) && c.split(/\s+/).length <= 5 && !new RegExp(`${END}${ABOUT.source.slice(1)}`).test(plain(c).replace(re(`^.*?${EDGE}(?:${WORD})`), ""));
/** The lines (from 0) that look as if they held a password or key, with those around them that belong to it. */
export function secretLines(text: string): Set<number> {
  const out = new Set<number>(), ls = text.split(/\r\n|\n|\r/); let head: number[] | null = null;
  for (const [i, l] of ls.entries()) {
    if (lineHolds(l)) out.add(i);
    if (l.includes("|")) { // a table: the value beside its name, or below it
      if (RULE.test(l)) { head = i ? cells(ls[i - 1]).flatMap((c, k) => (isName(c) ? [k] : [])) : null; continue; }
      const cs = cells(l); if (head?.some((k) => cs[k] && isValue(cs[k]))) out.add(i);
      if (!RULE.test(ls[i + 1] ?? "") && cs.some((c, k) => isName(c) && cs[k + 1] && isValue(cs[k + 1]))) out.add(i);
    } else head = null;
    // a name alone, and its value on the next lines; the last line of a key names it too, but what follows is no part of it
    if (/-----END /.test(l)) continue;
    const t = seen(l).replace(/^[\s>#*+-]+|[*_`"']+|\s+$/g, ""), named = HAS.test(t) && !l.includes("|") && (/[:=]$/.test(t) || (t.split(/\s+/).length <= 5 && (HARDS.test(t) || /^\s*#/.test(l)))) && isName(t.replace(/[:=]$/, "")); if (!named) continue;
    for (let j = i + 1, n = 0; j < ls.length && n < 12; j++) {
      const v = ls[j].replace(/^[\s>*+-]+|^\s*\d+[.)]\s+/, "").trim(); if (!v || /^(```|~~~)/.test(v)) continue;
      const told = !n && /^\s*#/.test(l) && HARDS.test(t) && /^([^:]{1,50}):\s+(\S+)$/.exec(v); if (told && !/(?<![a-z])(?:in|at|em|en|where|onde|see|ver|via|with|by|com|stored|kept|owner|file|rule|length)(?![a-z])/i.test(plain(told[1])) && isValue(told[2])) { out.add(i).add(j); break; }
      if (/^\s*#/.test(ls[j]) || /\s/.test(v) && !/^[\d -]+$/.test(v)) break; n++;
      if (/^\[.*\]/.test(v) || !isValue(v)) break; out.add(i).add(j);
    }
  }
  return out;
}
/** An ordinary sentence: three words in a row; and a run of letters as only a key's own lines have. */
const SENTENCE = /(?:^|\s)\p{L}+\s+\p{L}+\s+\p{L}+(?=[\s.,;:!?)]|$)/u, KEY_RUN = /[A-Za-z0-9+\/=]{32}/, KEY_LINE = /^\W*[A-Za-z0-9+\/=]{32,}\W*$/, KEY_BEGIN = /-----BEGIN [^-]*PRIVATE KEY/;
/** Lines (from 1) where a secret was found, in order, a private key with all of its lines: only its first one is known by its form. Where nothing up to the end
 *  is a key's run, a sentence shows that the text only names that form: it is kept from there on. In doubt a line is the key's. */
export function wholeKeys(lines: string[], found: Iterable<number>): number[] {
  const out = new Set(found); for (const n of [...out]) {
    if (!KEY_BEGIN.test(lines[n - 1] ?? "") || /-----END /.test(lines[n - 1])) continue;
    const end = lines.findIndex((l, i) => i >= n && /-----END /.test(l)), next = lines.findIndex((l, i) => i >= n && KEY_BEGIN.test(l)); let last = end + 1; if (end < 0) for (last = n; lines[last]?.trim() || KEY_LINE.test(lines.slice(last).find((l) => l.trim()) ?? ""); ) last++; // an empty line stands before the letters of some kinds
    if (next >= 0) last = Math.min(last, next); // the next key is found by its own first line
    const body = lines.slice(n, last), told = body.some((l) => KEY_RUN.test(l)) ? -1 : body.findIndex((l) => SENTENCE.test(l)); if (told >= 0) last = n + told;
    for (let i = n + 1; i <= last; i++) out.add(i);
  }
  return [...out].sort((a, b) => a - b);
}
/** The line (from 1) where a file of Claude's memory looks as if it held a password or key; 0 = nowhere. `values`: the secrets this APAD knows. A file that is no
 *  UTF-8 text cannot be judged: line 1. */
export const memoryHolds = (b: Uint8Array, values: string[] = []): number => memoryLines(b, values)[0] ?? 0;
/** All those lines. */
export function memoryLines(b: Uint8Array, values: string[] = []): number[] {
  let t: string; try { t = new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return [1]; } if (t.includes("\0")) return [1];
  const lines = t.split(/\r\n|\n|\r/), at = new Set([...secretLines(t)].map((i) => i + 1));
  lines.forEach((x, i) => { if (!at.has(i + 1) && (redact(x, values) !== x || holdsKey(x, "memory.yml") || SECRET_SHAPES.some((s) => x.search(s.re) >= 0))) at.add(i + 1); });
  return at.size ? wholeKeys(lines, at) : redact(t, values) !== t || holdsKey(t, "memory.yml") ? [1] : [];
}
