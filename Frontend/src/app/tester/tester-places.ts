import type { ModuleId } from './modules';
import { Text } from './tester-data';

/**
 * Who a page is for, as in the side bar: testers have their own, simple pages; the team works on things
 * (releases, downloads, problems …); admin holds what is set up once, like the settings of a GitHub repository.
 */
export type World = 'tester' | 'team' | 'admin';
/** What a page is about. Every topic has its own colour, wherever it shows up. */
export type Topic = 'cockpit' | 'problems' | 'measure' | 'hangar' | 'release' | 'admin' | 'settings';
/** The tabs of the workspace */
export type Tab = 'overview' | 'releases' | 'downloads' | 'problems' | 'tests' | 'stats';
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
  /** Belongs to a module that can be switched off (see modules.ts) */
  module?: ModuleId;
  /** Not in the side bar: a view below another page, which stays lit */
  parent?: string;
  sub?: { match: RegExp; label: Text }[];
}

export const WORLDS: { id: World; link: string; icon: string; label: Text; module?: ModuleId }[] = [
  { id: 'tester', link: '/test', icon: 'bi-airplane', label: x('Tester', 'Tester'), module: 'tester' },
  { id: 'team', link: '/test/team', icon: 'bi-people', label: x('Team', 'Team') },
  { id: 'admin', link: '/test/admin', icon: 'bi-gear', label: x('Admin', 'Admin') },
];

/** The pages of the team, in order */
export const TABS: { id: Tab; link: string; icon: string; topic: Topic; label: Text; admin?: boolean; module?: ModuleId }[] = [
  { id: 'overview', link: '/test/team', icon: 'bi-grid-1x2', topic: 'cockpit', label: x('Overview', 'Übersicht') },
  { id: 'releases', link: '/test/team/releases', icon: 'bi-box-seam', topic: 'release', label: x('Releases', 'Releases'), admin: true },
  { id: 'downloads', link: '/test/team/downloads', icon: 'bi-hdd-stack', topic: 'admin', label: x('Downloads', 'Downloads'), admin: true },
  { id: 'problems', link: '/test/team/problems', icon: 'bi-exclamation-triangle', topic: 'problems', label: x('Problems', 'Probleme'), module: 'tester' },
  { id: 'tests', link: '/test/team/tests', icon: 'bi-crosshair', topic: 'hangar', label: x('Tests', 'Tests'), module: 'tester' },
  { id: 'stats', link: '/test/team/stats', icon: 'bi-bar-chart', topic: 'measure', label: x('Statistics', 'Statistik'), admin: true },
];

const T = '/test/team', S = '/test/admin';
export const PLACES: Place[] = [
  // Testers
  { link: '/test', world: 'tester', module: 'tester', topic: 'cockpit', icon: 'bi-compass', label: x('Cockpit', 'Cockpit'), hint: x('Your setup and what to do next', 'Dein Aufbau und was ansteht') },
  { link: '/test/problems', world: 'tester', module: 'tester', topic: 'problems', icon: 'bi-exclamation-triangle', label: x('Problems', 'Probleme'), hint: x('Report something, follow your reports', 'Etwas melden, Meldungen verfolgen'),
    sub: [{ match: /^new$/, label: x('Report a problem', 'Problem melden') }, { match: /\/edit$/, label: x('Change report', 'Meldung ändern') }, { match: /./, label: x('Problem', 'Problem') }] },
  { link: '/test/measure', world: 'tester', module: 'tester', topic: 'measure', icon: 'bi-speedometer2', label: x('Measure', 'Messen'), hint: x('Enter values and compare versions', 'Werte eintragen und Versionen vergleichen') },
  { link: '/test/setups', world: 'tester', module: 'tester', topic: 'hangar', icon: 'bi-hdd-network', label: x('Hangar', 'Hangar'), hint: x('Your setups', 'Deine Aufbauten'),
    sub: [{ match: /^new$/, label: x('New setup', 'Neuer Aufbau') }, { match: /./, label: x('Edit setup', 'Aufbau bearbeiten') }] },

  { link: '/test/off', world: 'tester', parent: '/test', topic: 'cockpit', icon: 'bi-power', label: x('Switched off', 'Ausgeschaltet'), hint: x('This part of Igor is switched off', 'Dieser Teil von Igor ist ausgeschaltet') },

  // Workspace
  { link: T, world: 'team', tab: 'overview', topic: 'cockpit', icon: 'bi-grid-1x2', label: x('Overview', 'Übersicht'), hint: x('What people have, and what is to do', 'Was die Leute haben und was zu tun ist') },
  { link: `${T}/releases`, world: 'team', tab: 'releases', admin: true, topic: 'release', icon: 'bi-box-seam', label: x('Releases', 'Releases'), hint: x('Releases with their betas, release candidates and final version', 'Releases mit Betas, Release-Kandidaten und finaler Version'),
    sub: [{ match: /^runs$/, label: x('Builds', 'Builds') }, { match: /./, label: x('Version', 'Version') }] },
  { link: `${T}/targets`, world: 'team', tab: 'releases', parent: `${T}/releases`, admin: true, topic: 'release', icon: 'bi-box-seam', label: x('Release', 'Release'), hint: x('One release: where it stands and what comes next', 'Ein Release: wo es steht und was als Nächstes kommt') },
  { link: `${T}/versions`, world: 'team', tab: 'releases', parent: `${T}/releases`, admin: true, topic: 'release', icon: 'bi-stack', label: x('All versions', 'Alle Versionen'), hint: x('Every single version, nightly builds and apps included', 'Jede einzelne Version, auch Nightly-Builds und Apps') },
  { link: `${T}/downloads`, world: 'team', tab: 'downloads', admin: true, topic: 'admin', icon: 'bi-hdd-stack', label: x('Downloads', 'Downloads'), hint: x('What people can download: upload, move, delete', 'Was man herunterladen kann: hochladen, verschieben, löschen') },
  { link: `${T}/problems`, world: 'team', module: 'tester', tab: 'problems', topic: 'problems', icon: 'bi-exclamation-triangle', label: x('Problems', 'Probleme'), hint: x('Everything testers reported', 'Alles, was Tester gemeldet haben'),
    sub: [{ match: /^new$/, label: x('New problem', 'Neues Problem') }, { match: /\/edit$/, label: x('Edit problem', 'Problem bearbeiten') }, { match: /./, label: x('Problem', 'Problem') }] },
  { link: `${T}/reports`, world: 'team', tab: 'problems', admin: true, topic: 'problems', icon: 'bi-file-earmark-medical', label: x('Diagnostics', 'Diagnose'), hint: x('Logs sent from QOpenHD, the ImageWriter and devices, grouped by fault', 'Protokolle aus QOpenHD, dem ImageWriter und von Geräten, nach Fehler gruppiert'),
    sub: [{ match: /./, label: x('Report', 'Bericht') }] },
  { link: `${T}/tests`, world: 'team', module: 'tester', tab: 'tests', topic: 'hangar', icon: 'bi-crosshair', label: x('Requests', 'Aufträge'), hint: x('Ask testers to try or measure something', 'Tester bitten, etwas auszuprobieren oder zu messen') },
  { link: `${T}/tests/results`, world: 'team', module: 'tester', tab: 'tests', parent: `${T}/tests`, topic: 'hangar', icon: 'bi-graph-up', label: x('Results', 'Messwerte'), hint: x('What testers measured', 'Was Tester gemessen haben') },
  { link: `${T}/stats`, world: 'team', tab: 'stats', admin: true, topic: 'measure', icon: 'bi-bar-chart', label: x('Statistics', 'Statistik'), hint: x('How often images and apps are downloaded', 'Wie oft Images und Apps geladen werden') },

  // Admin: set up once, changed seldom
  { link: `${S}/devices`, world: 'admin', admin: true, topic: 'settings', icon: 'bi-cpu', label: x('Devices', 'Geräte'), hint: x('Manufacturers and the boards images are made for', 'Hersteller und die Boards, für die es Images gibt') },
  { link: `${S}/lines`, world: 'admin', admin: true, topic: 'settings', icon: 'bi-signpost-split', label: x('Release lines', 'Release-Linien'), hint: x('The stable line, the next big release and older ones still kept up', 'Die stabile Linie, das nächste große Release und ältere, die noch gepflegt werden'),
    sub: [{ match: /./, label: x('Line', 'Linie') }] },
  { link: `${S}/apps`, world: 'admin', admin: true, topic: 'settings', icon: 'bi-app-indicator', label: x('Apps', 'Apps'), hint: x('Apps released next to the images, with their platforms', 'Apps, die neben den Images erscheinen, mit ihren Plattformen') },
  { link: `${S}/storage`, world: 'admin', admin: true, topic: 'settings', icon: 'bi-database', label: x('Storage', 'Speicher'), hint: x('S3 buckets and mirrors', 'S3-Buckets und Spiegel') },
  { link: `${S}/retention`, world: 'admin', admin: true, topic: 'settings', icon: 'bi-hourglass-split', label: x('Retention', 'Aufbewahrung'), hint: x('How long builds and files stay', 'Wie lange Builds und Dateien bleiben'),
    sub: [{ match: /^builds$/, label: x('Builds by branch', 'Builds je Branch') }] },
  { link: `${S}/integrations`, world: 'admin', admin: true, topic: 'settings', icon: 'bi-plug', label: x('Integrations', 'Integrationen'), hint: x('GitHub App, connected repositories, their workflows and what they may publish', 'GitHub-App, verbundene Repositories, ihre Workflows und was sie veröffentlichen dürfen'),
    sub: [{ match: /./, label: x('Repository', 'Repository') }] },
  { link: `${S}/ci`, world: 'admin', admin: true, parent: `${S}/integrations`, topic: 'settings', icon: 'bi-gear-wide-connected', label: x('CI (old)', 'CI (alt)'), hint: x('GitHub workflows, their runs, release text sources and CI tokens', 'GitHub-Workflows, ihre Läufe, Quellen für Release-Texte und CI-Schlüssel') },
  { link: `${S}/testers`, world: 'admin', module: 'tester', live: true, topic: 'settings', icon: 'bi-person-plus', label: x('Testers', 'Tester'), hint: x('Invite people, see who joined', 'Leute einladen, sehen wer dabei ist') },
  { link: `${S}/modules`, world: 'admin', admin: true, manage: true, topic: 'settings', icon: 'bi-toggles', label: x('Modules', 'Module'), hint: x('Switch parts of Igor on and off', 'Teile von Igor an- und ausschalten') },
  { link: `${S}/users`, world: 'admin', admin: true, manage: true, topic: 'settings', icon: 'bi-person-gear', label: x('Users', 'Benutzer'), hint: x('Who may change what', 'Wer was ändern darf') },
  { link: `${S}/github`, world: 'admin', admin: true, topic: 'settings', icon: 'bi-github', label: x('GitHub sign-in', 'GitHub-Login'), hint: x('Who may sign in with GitHub, who becomes admin', 'Wer sich mit GitHub anmelden darf, wer Admin wird') },
  { link: `${S}/images`, world: 'admin', admin: true, old: true, topic: 'settings', icon: 'bi-link-45deg', label: x('Images (old)', 'Images (alt)'), hint: x('Images by address, for older lists', 'Images mit Adressen, für die alten Listen'),
    sub: [{ match: /^new$/, label: x('New image', 'Neues Image') }, { match: /./, label: x('Edit image', 'Image bearbeiten') }] },
  { link: `${S}/categories`, world: 'admin', admin: true, old: true, topic: 'settings', icon: 'bi-tags', label: x('Categories (old)', 'Kategorien (alt)'), hint: x('How images are grouped', 'Wie Images gruppiert sind') },
  { link: `${S}/lists`, world: 'admin', admin: true, old: true, topic: 'settings', icon: 'bi-collection', label: x('Lists (old)', 'Listen (alt)'), hint: x('What the ImageWriter loads', 'Was der ImageWriter lädt') },
];


/** Old addresses, so that bookmarks and links in chats keep working. */
export const MOVED: [string, string][] = [
  ['admin/catalog', 'team/downloads'], ['admin/releases', 'team/releases'], ['admin/releases/:id', 'team/releases/:id'],
  ['team/lines', 'admin/lines'], ['team/lines/:id', 'admin/lines/:id'], ['admin/stats', 'team/stats'], ['admin/rules', 'admin/retention'], ['team/testers', 'admin/testers'],
  ['team/tasks', 'team/tests'], ['team/values', 'team/tests/results'], ['team/release', 'team/releases'],
  ['team/settings', 'admin'], ['team/settings/:id', 'admin/:id'],
];

/** The page an address belongs to, and the name of the page below it, if any. */
export function placeOf(url: string): { place: Place; sub?: Text } {
  const full = url.split(/[?#]/)[0].replace(/\/$/, ''), path = full === '/test/admin/login' ? '/test/team' : full === '/test/admin' ? '/test/admin/devices' : full;
  const place = PLACES.filter(p => path === p.link || path.startsWith(p.link + '/')).sort((a, b) => b.link.length - a.link.length)[0] ?? PLACES[0];
  const rest = path.slice(place.link.length + 1);
  return { place, sub: rest ? place.sub?.find(s => s.match.test(rest))?.label : undefined };
}
