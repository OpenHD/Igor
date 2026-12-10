import { Text } from './tester-data';

/**
 * Who a page is for. Testers have their own, simple pages; the team and the people who run Igor share one workspace,
 * ordered by things (releases, downloads, problems …) like GitHub, with everything that is set up once under settings.
 */
export type World = 'tester' | 'team';
/** What a page is about. Every topic has its own colour, wherever it shows up. */
export type Topic = 'cockpit' | 'problems' | 'measure' | 'hangar' | 'release' | 'admin' | 'settings';
/** The tabs of the workspace */
export type Tab = 'overview' | 'releases' | 'downloads' | 'problems' | 'tests' | 'stats' | 'settings';
const x = (en: string, de: string): Text => ({ en, de });

export interface Place {
  link: string; world: World; topic: Topic; icon: string; label: Text; hint: Text;
  /** Workspace: the tab it belongs to */
  tab?: Tab;
  /** Needs an Igor admin (catalog, releases, settings); otherwise the team is enough */
  admin?: boolean;
  /** Only with a real Igor, not in the demo */
  live?: boolean;
  /** Older pages, kept for the old ImageWriter lists */
  old?: boolean;
  /** Only for those who may manage users */
  manage?: boolean;
  sub?: { match: RegExp; label: Text }[];
}

/** The tabs of the workspace, in order. Settings stand apart, on the right. */
export const TABS: { id: Tab; link: string; icon: string; topic: Topic; label: Text; admin?: boolean }[] = [
  { id: 'overview', link: '/test/team', icon: 'bi-grid-1x2', topic: 'cockpit', label: x('Overview', 'Übersicht') },
  { id: 'releases', link: '/test/team/releases', icon: 'bi-box-seam', topic: 'release', label: x('Releases', 'Releases'), admin: true },
  { id: 'downloads', link: '/test/team/downloads', icon: 'bi-hdd-stack', topic: 'admin', label: x('Downloads', 'Downloads'), admin: true },
  { id: 'problems', link: '/test/team/problems', icon: 'bi-exclamation-triangle', topic: 'problems', label: x('Problems', 'Probleme') },
  { id: 'tests', link: '/test/team/tests', icon: 'bi-crosshair', topic: 'hangar', label: x('Tests', 'Tests') },
  { id: 'stats', link: '/test/team/stats', icon: 'bi-bar-chart', topic: 'measure', label: x('Statistics', 'Statistik'), admin: true },
  { id: 'settings', link: '/test/team/settings', icon: 'bi-gear', topic: 'settings', label: x('Settings', 'Einstellungen') },
];

const T = '/test/team', S = '/test/team/settings';
export const PLACES: Place[] = [
  // Testers
  { link: '/test', world: 'tester', topic: 'cockpit', icon: 'bi-compass', label: x('Cockpit', 'Cockpit'), hint: x('Your setup and what to do next', 'Dein Aufbau und was ansteht') },
  { link: '/test/problems', world: 'tester', topic: 'problems', icon: 'bi-exclamation-triangle', label: x('Problems', 'Probleme'), hint: x('Report something, follow your reports', 'Etwas melden, Meldungen verfolgen'),
    sub: [{ match: /^new$/, label: x('Report a problem', 'Problem melden') }, { match: /\/edit$/, label: x('Change report', 'Meldung ändern') }, { match: /./, label: x('Problem', 'Problem') }] },
  { link: '/test/measure', world: 'tester', topic: 'measure', icon: 'bi-speedometer2', label: x('Measure', 'Messen'), hint: x('Enter values and compare versions', 'Werte eintragen und Versionen vergleichen') },
  { link: '/test/setups', world: 'tester', topic: 'hangar', icon: 'bi-hdd-network', label: x('Hangar', 'Hangar'), hint: x('Your setups', 'Deine Aufbauten'),
    sub: [{ match: /^new$/, label: x('New setup', 'Neuer Aufbau') }, { match: /./, label: x('Edit setup', 'Aufbau bearbeiten') }] },

  // Workspace
  { link: T, world: 'team', tab: 'overview', topic: 'cockpit', icon: 'bi-grid-1x2', label: x('Overview', 'Übersicht'), hint: x('What blocks, what runs, what waits', 'Was blockiert, was läuft, was wartet') },
  { link: `${T}/releases`, world: 'team', tab: 'releases', admin: true, topic: 'release', icon: 'bi-box-seam', label: x('Releases', 'Releases'), hint: x('Plan, build, test and publish versions', 'Versionen planen, bauen, testen und veröffentlichen'),
    sub: [{ match: /./, label: x('Release', 'Release') }] },
  { link: `${T}/lines`, world: 'team', tab: 'releases', admin: true, topic: 'release', icon: 'bi-signpost-split', label: x('Release lines', 'Release-Linien'), hint: x('The stable line, the next big release and older ones still kept up', 'Die stabile Linie, das nächste große Release und ältere, die noch gepflegt werden'),
    sub: [{ match: /./, label: x('Line', 'Linie') }] },
  { link: `${T}/downloads`, world: 'team', tab: 'downloads', admin: true, topic: 'admin', icon: 'bi-hdd-stack', label: x('Downloads', 'Downloads'), hint: x('What people can download: upload, move, delete', 'Was man herunterladen kann: hochladen, verschieben, löschen') },
  { link: `${T}/problems`, world: 'team', tab: 'problems', topic: 'problems', icon: 'bi-exclamation-triangle', label: x('Problems', 'Probleme'), hint: x('Everything testers reported', 'Alles, was Tester gemeldet haben'),
    sub: [{ match: /^new$/, label: x('New problem', 'Neues Problem') }, { match: /\/edit$/, label: x('Edit problem', 'Problem bearbeiten') }, { match: /./, label: x('Problem', 'Problem') }] },
  { link: `${T}/tests`, world: 'team', tab: 'tests', topic: 'hangar', icon: 'bi-crosshair', label: x('Requests', 'Aufträge'), hint: x('Ask testers to try or measure something', 'Tester bitten, etwas auszuprobieren oder zu messen') },
  { link: `${T}/tests/results`, world: 'team', tab: 'tests', topic: 'hangar', icon: 'bi-graph-up', label: x('Results', 'Messwerte'), hint: x('What testers measured', 'Was Tester gemessen haben') },
  { link: `${T}/stats`, world: 'team', tab: 'stats', admin: true, topic: 'measure', icon: 'bi-bar-chart', label: x('Statistics', 'Statistik'), hint: x('How often images and apps are downloaded', 'Wie oft Images und Apps geladen werden') },

  // Settings: set up once, changed seldom
  { link: `${S}/devices`, world: 'team', tab: 'settings', admin: true, topic: 'settings', icon: 'bi-cpu', label: x('Devices', 'Geräte'), hint: x('Manufacturers and the boards images are made for', 'Hersteller und die Boards, für die es Images gibt') },
  { link: `${S}/apps`, world: 'team', tab: 'settings', admin: true, topic: 'settings', icon: 'bi-app-indicator', label: x('Apps', 'Apps'), hint: x('Apps released next to the images, with their platforms', 'Apps, die neben den Images erscheinen, mit ihren Plattformen') },
  { link: `${S}/storage`, world: 'team', tab: 'settings', admin: true, topic: 'settings', icon: 'bi-database', label: x('Storage', 'Speicher'), hint: x('S3 buckets and mirrors', 'S3-Buckets und Spiegel') },
  { link: `${S}/retention`, world: 'team', tab: 'settings', admin: true, topic: 'settings', icon: 'bi-hourglass-split', label: x('Retention', 'Aufbewahrung'), hint: x('How long files stay', 'Wie lange Dateien bleiben') },
  { link: `${S}/ci`, world: 'team', tab: 'settings', admin: true, topic: 'settings', icon: 'bi-gear-wide-connected', label: x('CI', 'CI'), hint: x('GitHub workflows, their runs, release text sources and CI tokens', 'GitHub-Workflows, ihre Läufe, Quellen für Release-Texte und CI-Schlüssel') },
  { link: `${S}/testers`, world: 'team', tab: 'settings', live: true, topic: 'settings', icon: 'bi-person-plus', label: x('Testers', 'Tester'), hint: x('Invite people, see who joined', 'Leute einladen, sehen wer dabei ist') },
  { link: `${S}/users`, world: 'team', tab: 'settings', admin: true, manage: true, topic: 'settings', icon: 'bi-person-gear', label: x('Users', 'Benutzer'), hint: x('Who may change what', 'Wer was ändern darf') },
  { link: `${S}/github`, world: 'team', tab: 'settings', admin: true, topic: 'settings', icon: 'bi-github', label: x('GitHub sign-in', 'GitHub-Login'), hint: x('Who may sign in with GitHub, who becomes admin', 'Wer sich mit GitHub anmelden darf, wer Admin wird') },
  { link: `${S}/images`, world: 'team', tab: 'settings', admin: true, old: true, topic: 'settings', icon: 'bi-link-45deg', label: x('Images (old)', 'Images (alt)'), hint: x('Images by address, for older lists', 'Images mit Adressen, für die alten Listen'),
    sub: [{ match: /^new$/, label: x('New image', 'Neues Image') }, { match: /./, label: x('Edit image', 'Image bearbeiten') }] },
  { link: `${S}/categories`, world: 'team', tab: 'settings', admin: true, old: true, topic: 'settings', icon: 'bi-tags', label: x('Categories (old)', 'Kategorien (alt)'), hint: x('How images are grouped', 'Wie Images gruppiert sind') },
  { link: `${S}/lists`, world: 'team', tab: 'settings', admin: true, old: true, topic: 'settings', icon: 'bi-collection', label: x('Lists (old)', 'Listen (alt)'), hint: x('What the ImageWriter loads', 'Was der ImageWriter lädt') },
];

/** Settings, in the order of their side bar */
export const SETTINGS = PLACES.filter(p => p.tab === 'settings');

/** Old addresses, so that bookmarks and links in chats keep working. */
export const MOVED: [string, string][] = [
  ['admin', 'team'], ['admin/catalog', 'team/downloads'], ['admin/releases', 'team/releases'], ['admin/releases/:id', 'team/releases/:id'],
  ['admin/lines', 'team/lines'], ['admin/lines/:id', 'team/lines/:id'], ['admin/stats', 'team/stats'],
  ['admin/devices', 'team/settings/devices'], ['admin/apps', 'team/settings/apps'], ['admin/storage', 'team/settings/storage'], ['admin/rules', 'team/settings/retention'],
  ['admin/ci', 'team/settings/ci'], ['admin/users', 'team/settings/users'], ['admin/github', 'team/settings/github'], ['team/testers', 'team/settings/testers'],
  ['admin/images', 'team/settings/images'], ['admin/images/new', 'team/settings/images/new'], ['admin/images/:id', 'team/settings/images/:id'],
  ['admin/categories', 'team/settings/categories'], ['admin/lists', 'team/settings/lists'],
  ['team/tasks', 'team/tests'], ['team/values', 'team/tests/results'], ['team/release', 'team/releases'],
];

/** The page an address belongs to, and the name of the page below it, if any. */
export function placeOf(url: string): { place: Place; sub?: Text } {
  const full = url.split(/[?#]/)[0].replace(/\/$/, ''), path = full === '/test/admin/login' ? '/test/team' : full;
  const place = PLACES.filter(p => path === p.link || path.startsWith(p.link + '/')).sort((a, b) => b.link.length - a.link.length)[0] ?? PLACES[0];
  const rest = path.slice(place.link.length + 1);
  return { place, sub: rest ? place.sub?.find(s => s.match.test(rest))?.label : undefined };
}
