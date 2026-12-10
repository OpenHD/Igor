import { Text } from './tester-data';

/** Who a page is for. Testers, the team, and the people who run Igor. */
export type World = 'tester' | 'team' | 'admin';
/** What a page is about. Every topic has its own colour, whoever looks at it. */
export type Topic = 'cockpit' | 'problems' | 'measure' | 'hangar' | 'release' | 'admin';
const x = (en: string, de: string): Text => ({ en, de });

export const WORLDS: { id: World; link: string; icon: string; label: Text }[] = [
  { id: 'tester', link: '/test', icon: 'bi-airplane', label: x('Tester', 'Tester') },
  { id: 'team', link: '/test/team', icon: 'bi-people', label: x('Team', 'Team') },
  { id: 'admin', link: '/test/admin', icon: 'bi-gear', label: x('Admin', 'Admin') },
];

export interface Place { link: string; world: World; topic: Topic; icon: string; label: Text; hint: Text; /** Not in the demo. */ live?: boolean; /** Older pages: not in the bar at the bottom of phones. */ old?: boolean; sub?: { match: RegExp; label: Text }[]; }
export const PLACES: Place[] = [
  { link: '/test', world: 'tester', topic: 'cockpit', icon: 'bi-compass', label: x('Cockpit', 'Cockpit'), hint: x('Your setup and what to do next', 'Dein Aufbau und was ansteht') },
  { link: '/test/problems', world: 'tester', topic: 'problems', icon: 'bi-exclamation-triangle', label: x('Problems', 'Probleme'), hint: x('Report something, follow your reports', 'Etwas melden, Meldungen verfolgen'),
    sub: [{ match: /^new$/, label: x('Report a problem', 'Problem melden') }, { match: /\/edit$/, label: x('Change report', 'Meldung ändern') }, { match: /./, label: x('Problem', 'Problem') }] },
  { link: '/test/measure', world: 'tester', topic: 'measure', icon: 'bi-speedometer2', label: x('Measure', 'Messen'), hint: x('Enter values and compare versions', 'Werte eintragen und Versionen vergleichen') },
  { link: '/test/setups', world: 'tester', topic: 'hangar', icon: 'bi-hdd-network', label: x('Hangar', 'Hangar'), hint: x('Your setups', 'Deine Aufbauten'),
    sub: [{ match: /^new$/, label: x('New setup', 'Neuer Aufbau') }, { match: /./, label: x('Edit setup', 'Aufbau bearbeiten') }] },
  { link: '/test/team/problems', world: 'team', topic: 'problems', icon: 'bi-inboxes', label: x('Problems', 'Probleme'), hint: x('Everything testers reported', 'Alles, was Tester gemeldet haben'),
    sub: [{ match: /^new$/, label: x('New problem', 'Neues Problem') }, { match: /\/edit$/, label: x('Edit problem', 'Problem bearbeiten') }] },
  { link: '/test/team/tasks', world: 'team', topic: 'cockpit', icon: 'bi-crosshair', label: x('Requests', 'Aufträge'), hint: x('Ask testers to try something', 'Tester um etwas bitten') },
  { link: '/test/team/release', world: 'team', topic: 'release', icon: 'bi-rocket-takeoff', label: x('Release', 'Freigabe'), hint: x('Can this version go out?', 'Kann diese Version raus?') },
  { link: '/test/team/values', world: 'team', topic: 'measure', icon: 'bi-graph-up', label: x('Results', 'Messwerte'), hint: x('What testers measured', 'Was Tester gemessen haben') },
  { link: '/test/team/testers', world: 'team', topic: 'hangar', icon: 'bi-person-plus', label: x('Testers', 'Tester'), hint: x('Invite people, see who joined', 'Leute einladen, sehen wer dabei ist'), live: true },
  { link: '/test/admin/catalog', world: 'admin', topic: 'admin', icon: 'bi-hdd-stack', label: x('Catalog', 'Katalog'), hint: x('What people can download: upload, move, delete', 'Was man herunterladen kann: hochladen, verschieben, löschen') },
  { link: '/test/admin/devices', world: 'admin', topic: 'admin', icon: 'bi-cpu', label: x('Devices', 'Geräte'), hint: x('The boards images are made for', 'Die Boards, für die es Images gibt') },
  { link: '/test/admin/apps', world: 'admin', topic: 'release', icon: 'bi-app-indicator', label: x('Apps', 'Apps'), hint: x('Apps released next to the images, with their platforms', 'Apps, die neben den Images erscheinen, mit ihren Plattformen') },
  { link: '/test/admin/storage', world: 'admin', topic: 'admin', icon: 'bi-database', label: x('Storage', 'Speicher'), hint: x('S3 buckets and mirrors', 'S3-Buckets und Spiegel') },
  { link: '/test/admin/rules', world: 'admin', topic: 'admin', icon: 'bi-hourglass-split', label: x('Retention', 'Aufbewahrung'), hint: x('How long files stay', 'Wie lange Dateien bleiben') },
  { link: '/test/admin/releases', world: 'admin', topic: 'release', icon: 'bi-box-seam', label: x('Releases', 'Releases'), hint: x('Plan, build, test and publish versions', 'Versionen planen, bauen, testen und veröffentlichen') },
  { link: '/test/admin/lines', world: 'admin', topic: 'release', icon: 'bi-signpost-split', label: x('Lines', 'Linien'), hint: x('The stable line, the next big release and older ones still kept up', 'Die stabile Linie, das nächste große Release und ältere, die noch gepflegt werden') },
  { link: '/test/admin/ci', world: 'admin', topic: 'release', icon: 'bi-gear-wide-connected', label: x('CI', 'CI'), hint: x('GitHub workflows, their runs, and CI tokens', 'GitHub-Workflows, ihre Läufe und CI-Schlüssel') },
  { link: '/test/admin/stats', world: 'admin', topic: 'measure', icon: 'bi-bar-chart', label: x('Statistics', 'Statistik'), hint: x('How often images are downloaded', 'Wie oft Images geladen werden') },
  { link: '/test/admin/users', world: 'admin', topic: 'admin', icon: 'bi-person-gear', label: x('Users', 'Benutzer'), hint: x('Who may change what', 'Wer was ändern darf') },
  { link: '/test/admin/github', world: 'admin', topic: 'admin', icon: 'bi-github', label: x('GitHub sign-in', 'GitHub-Login'), hint: x('Who may sign in with GitHub, who becomes admin', 'Wer sich mit GitHub anmelden darf, wer Admin wird') },
  { link: '/test/admin/images', world: 'admin', old: true, topic: 'admin', icon: 'bi-link-45deg', label: x('Images (old)', 'Images (alt)'), hint: x('Images by address, for older lists', 'Images mit Adressen, für die alten Listen'),
    sub: [{ match: /^new$/, label: x('New image', 'Neues Image') }, { match: /./, label: x('Edit image', 'Image bearbeiten') }] },
  { link: '/test/admin/categories', world: 'admin', old: true, topic: 'admin', icon: 'bi-tags', label: x('Categories (old)', 'Kategorien (alt)'), hint: x('How images are grouped', 'Wie Images gruppiert sind') },
  { link: '/test/admin/lists', world: 'admin', old: true, topic: 'admin', icon: 'bi-collection', label: x('Lists (old)', 'Listen (alt)'), hint: x('What the ImageWriter loads', 'Was der ImageWriter lädt') },
];

/** The page an address belongs to, and the name of the page below it, if any. */
export function placeOf(url: string): { place: Place; sub?: Text } {
  const full = url.split(/[?#]/)[0].replace(/\/$/, ''), path = full === '/test/admin/login' ? '/test/admin/catalog' : full;
  const place = PLACES.filter(p => path === p.link || path.startsWith(p.link + '/')).sort((a, b) => b.link.length - a.link.length)[0] ?? PLACES[0];
  const rest = path.slice(place.link.length + 1);
  return { place, sub: rest ? place.sub?.find(s => s.match.test(rest))?.label : undefined };
}
