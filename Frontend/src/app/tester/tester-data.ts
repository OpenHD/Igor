// Devices, words and, for the demo, example data. With a real Igor, goLive removes the examples.
import { signal } from '@angular/core';

export type Lang = 'en' | 'de';
export type Text = Record<Lang, string>;
export type Area = 'picture' | 'radio' | 'telemetry' | 'recording' | 'start' | 'ui' | 'other';

const x = (en: string, de: string): Text => ({ en, de });

export const DEVICES = ['X20', 'X21', 'Raspberry Pi', 'Radxa Zero 3W', 'Rock 5', 'Luckfox', 'PC (x86)', 'QOpenHD App'];

export const AREAS: { id: Area; icon: string; label: Text }[] = [
  { id: 'picture', icon: 'bi-camera-video', label: x('Picture', 'Bild') },
  { id: 'radio', icon: 'bi-broadcast', label: x('Radio link', 'Funk') },
  { id: 'telemetry', icon: 'bi-activity', label: x('Telemetry', 'Telemetrie') },
  { id: 'recording', icon: 'bi-record-circle', label: x('Recording', 'Aufnahme') },
  { id: 'start', icon: 'bi-power', label: x('Starting up', 'Start') },
  { id: 'ui', icon: 'bi-phone', label: x('Menus', 'Bedienung') },
  { id: 'other', icon: 'bi-three-dots', label: x('Something else', 'Etwas anderes') },
];

/** How bad it is. Always optional. */
export type Harm = 'minor' | 'annoying' | 'unusable' | 'flight';
export const HARMS: { id: Harm; icon: string; label: Text }[] = [
  { id: 'minor', icon: 'bi-dash-circle', label: x('Minor', 'Kleinigkeit') },
  { id: 'annoying', icon: 'bi-emoji-frown', label: x('Annoying', 'Stört') },
  { id: 'unusable', icon: 'bi-x-circle', label: x('Unusable', 'Unbenutzbar') },
  { id: 'flight', icon: 'bi-exclamation-octagon', label: x('Dangerous in flight', 'Im Flug gefährlich') },
];
/** Building blocks a report can be extended with. text: free words, or the id of an option. */
export interface Detail { kind: string; label?: string; text: string; }
export interface DetailKind { id: string; icon: string; label: Text; options?: { id: string; label: Text }[]; }
export const DETAILS: DetailKind[] = [
  { id: 'often', icon: 'bi-arrow-repeat', label: x('How often', 'Wie oft'), options: [{ id: 'always', label: x('Always', 'Immer') }, { id: 'sometimes', label: x('Sometimes', 'Manchmal') }, { id: 'once', label: x('Only once', 'Nur einmal') }] },
  { id: 'since', icon: 'bi-clock-history', label: x('Since when', 'Seit wann'), options: [{ id: 'new', label: x('New in this version', 'Neu in dieser Version') }, { id: 'before', label: x('It was there before', 'Gab es vorher schon') }, { id: 'unsure', label: x('Not sure', 'Weiß nicht') }] },
  { id: 'steps', icon: 'bi-list-ol', label: x('What leads to it', 'Wie es dazu kommt') },
  { id: 'expected', icon: 'bi-bullseye', label: x('How it should be', 'Wie es sein sollte') },
  { id: 'helps', icon: 'bi-bandaid', label: x('What helps', 'Was hilft') },
  { id: 'settings', icon: 'bi-sliders', label: x('Settings', 'Einstellungen') },
  { id: 'place', icon: 'bi-geo-alt', label: x('Place and distance', 'Ort und Entfernung') },
  { id: 'own', icon: 'bi-pencil-square', label: x('Your own field', 'Eigenes Feld') },
];
/** A report that is being written. */
export interface Draft { text: string; areas: Area[]; harm: Harm | ''; details: Detail[]; files: Attachment[]; setups: string[]; }
export type AttachmentType = 'IMAGE' | 'VIDEO' | 'LOG' | 'OTHER';
export interface Attachment { id: string; name: string; type: AttachmentType; size: number; }

export interface Version { id: string; label: Text; date: Text; news: Text[]; stable?: boolean; files?: { name: string; url: string }[]; build?: string;
  /** Release line, e.g. 3.0; its name and development, stable, maintenance or ended */
  line?: string; lineName?: string; lineStatus?: LineStatus; }
export type LineStatus = 'development' | 'stable' | 'maintenance' | 'ended';
export interface Line { id: string; name: string; status: LineStatus; /** Versions starting with it belong to the line */ prefix?: string; }
/** The lines Igor keeps up, also those without a published version yet; empty in the demo */
export const LINES: Line[] = [];
/** Counts changes of VERSIONS and LINES, so that what shows lines is drawn again */
export const linesChanged = signal(0);
export function setLines(list: Line[]): void { LINES.splice(0, LINES.length, ...list); linesChanged.update(n => n + 1); }
/** The release lines: those Igor keeps up and those the versions belong to; stable first, then the next one, then older ones */
export function lines(versions: Version[] = VERSIONS): Line[] {
  linesChanged();
  const order: LineStatus[] = ['stable', 'development', 'maintenance', 'ended'], seen = new Map<string, Line>();
  for (const l of LINES) seen.set(l.id, l);
  for (const v of versions) if (v.line && !seen.has(v.line)) seen.set(v.line, { id: v.line, name: v.lineName || v.line, status: v.lineStatus ?? 'development' });
  return [...seen.values()].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || b.id.localeCompare(a.id, undefined, { numeric: true }));
}
/** What a problem means for one release line: the fix still has to go there, it is in a version of it, it was never there, or it will not be fixed there. */
export type LineFixState = 'needed' | 'fixed' | 'not' | 'skip';
export interface LineFix { state: LineFixState; fixIn?: string; }
export const VERSIONS: Version[] = [
  {
    id: '12', label: x('Test version 12', 'Testversion 12'), date: x('5 December', '5. Dezember'), line: '3.0', lineName: '3.0 Albatros', lineStatus: 'development',
    news: [x('Telemetry works without extra settings', 'Telemetrie läuft ohne Zusatzeinstellung'),
           x('Channel scan locks on to the air unit', 'Kanalsuche bleibt bei der Air-Unit stehen')],
  },
  {
    id: '11', label: x('Test version 11', 'Testversion 11'), date: x('23 November', '23. November'), line: '3.0', lineName: '3.0 Albatros', lineStatus: 'development',
    news: [x('New status sidebar', 'Neue Statusleiste')],
  },
  { id: '2.6.4', label: x('Stable 2.6.4', 'Stabil 2.6.4'), date: x('May 2025', 'Mai 2025'), news: [], stable: true, line: '2.6', lineName: '2.6', lineStatus: 'stable' },
];

/** What the team sets. Testers see the group and the sentence, never a colour code. */
export type Status = 'open' | 'reproduce' | 'info' | 'attempt' | 'fixed' | 'retest' | 'failed' | 'later' | 'confirmed';
export type Group = 'need' | 'test' | 'open' | 'later' | 'done';
export const STATUSES: Record<Status, { group: Group; team: Text; say: Text }> = {
  open: { group: 'open', team: x('Open', 'Offen'), say: x('', '') },
  reproduce: { group: 'need', team: x('Cannot reproduce', 'Nicht nachstellbar'), say: x('We cannot make it happen. What leads to it?', 'Wir können es nicht nachstellen. Wie kommt es dazu?') },
  info: { group: 'need', team: x('Need more info', 'Infos fehlen'), say: x('We need to know more.', 'Wir brauchen mehr Infos.') },
  attempt: { group: 'test', team: x('Fix attempted', 'Fix versucht'), say: x('Attempted fix in {v}, a log helps', 'Versuchter Fix in {v}, gern mit Log') },
  fixed: { group: 'test', team: x('Should be fixed', 'Sollte behoben sein'), say: x('Should be fixed in {v}', 'Sollte in {v} behoben sein') },
  retest: { group: 'test', team: x('Outdated, retest', 'Veraltet, neu testen'), say: x('Does it still happen in {v}?', 'Gibt es das in {v} noch?') },
  failed: { group: 'open', team: x('Fix did not work', 'Fix hat nicht geholfen'), say: x('The fix in {v} did not help', 'Der Fix in {v} hat nicht geholfen') },
  later: { group: 'later', team: x('Comes with 3.1', 'Kommt mit 3.1'), say: x('Comes with 3.1', 'Kommt mit 3.1') },
  confirmed: { group: 'done', team: x('Confirmed fixed', 'Bestätigt behoben'), say: x('Confirmed by testers', 'Von Testern bestätigt') },
};
/** This many testers have to confirm a fix. */
export const CONFIRMATIONS = 3;

export interface Problem { id: string; devices: string[]; area: Area; status: Status; text: Text; ask?: Text; mine?: boolean;
  /** The version the fix is in. */ fixIn?: string;
  /** For other release lines than the one of fixIn: does the fix have to go there too? */ lines?: Record<string, LineFix>;
  /** No release for these devices while it is open. */ block?: boolean;
  /** Happened in flight and was dangerous. */ flight?: boolean;
  owner?: string;
  /** When there is more than one. */ areas?: Area[]; harm?: Harm | ''; details?: Detail[]; }
/** What the team changed about a problem. */
export interface TeamState { status?: Status; ask?: string; asked?: number; fixIn?: string; lines?: Record<string, LineFix>; block?: boolean; owner?: string;
  title?: string; devices?: string[]; areas?: Area[]; harm?: Harm | ''; details?: Detail[]; flight?: boolean; }
const ALL = DEVICES;
export const PROBLEMS: Problem[] = [
  { id: 'p1', devices: ['X20'], area: 'picture', status: 'reproduce',
    text: x('Camera picture is blurry, very low resolution', 'Kamerabild ist unscharf, sehr niedrige Auflösung') },
  { id: 'p2', devices: ['X20'], area: 'telemetry', status: 'attempt',
    text: x('No telemetry with the default serial setting', 'Keine Telemetrie mit der Standard-Einstellung') },
  { id: 'p3', devices: ['Raspberry Pi'], area: 'radio', status: 'fixed', lines: { '2.6': { state: 'needed' } },
    text: x('Scan finds the air unit but keeps on searching', 'Suche findet die Air-Unit, sucht aber weiter') },
  { id: 'p4', devices: ALL.filter(d => d !== 'QOpenHD App'), area: 'radio', status: 'info',
    text: x('Heavy picture loss at 10 MHz', 'Starke Bildverluste bei 10 MHz'),
    ask: x('Does it also happen at 20 MHz?', 'Passiert es auch bei 20 MHz?') },
  { id: 'p5', devices: ALL, area: 'telemetry', status: 'failed',
    text: x('Telemetry is slow with ArduPilot 4.7', 'Telemetrie ist langsam mit ArduPilot 4.7') },
  { id: 'p6', devices: ['X21'], area: 'recording', status: 'open',
    text: x('Records all the time, even when not armed', 'Nimmt ständig auf, auch wenn nicht scharf') },
  { id: 'p7', devices: ['X21'], area: 'recording', status: 'open',
    text: x('Recording has poor quality and drop-outs', 'Aufnahme hat schlechte Qualität und Aussetzer') },
  { id: 'p8', devices: ['X21'], area: 'radio', status: 'later',
    text: x('Connection drops when changing frequency', 'Verbindung bricht beim Frequenzwechsel ab') },
  { id: 'p9', devices: ['Rock 5'], area: 'telemetry', status: 'later',
    text: x('Telemetry is lost with manual UDP/TCP', 'Telemetrie fällt bei manuellem UDP/TCP aus') },
  { id: 'p10', devices: ['Rock 5'], area: 'start', status: 'failed', block: true,
    text: x('Restart hangs, needs power off and on', 'Neustart hängt, muss stromlos gemacht werden') },
  { id: 'p11', devices: ['Luckfox'], area: 'picture', status: 'retest',
    text: x('Rotating and flipping the picture does nothing', 'Bild drehen und spiegeln geht nicht') },
  { id: 'p12', devices: ['Luckfox'], area: 'recording', status: 'open',
    text: x('Recording stops after about 20 seconds', 'Aufnahme bricht nach etwa 20 Sekunden ab') },
  { id: 'p13', devices: ['Luckfox'], area: 'start', status: 'open', block: true,
    text: x('Does not start (model without eMMC)', 'Startet nicht (Modell ohne eMMC)') },
  { id: 'p14', devices: ['Raspberry Pi'], area: 'ui', status: 'retest',
    text: x('Screen freezes after tapping “Style”', 'Anzeige hängt nach Tippen auf „Style“') },
  { id: 'p15', devices: ['QOpenHD App'], area: 'ui', status: 'confirmed',
    text: x('Cannot scroll in the camera settings', 'Kamera-Einstellungen lassen sich nicht scrollen') },
  { id: 'p16', devices: ['QOpenHD App'], area: 'ui', status: 'later',
    text: x('Pop-up covers the screen scale setting', 'Hinweisfenster verdeckt die Bildschirmgröße') },
  // Invented, so that every state can be seen with an X20 and a Raspberry Pi.
  { id: 'p17', devices: ['X20', 'Raspberry Pi'], area: 'recording', status: 'open', text: x('Recording has no sound', 'Aufnahme hat keinen Ton') },
  { id: 'p18', devices: ['X20', 'Raspberry Pi'], area: 'ui', status: 'later', text: x('Menu text is very small', 'Schrift im Menü ist sehr klein') },
  { id: 'p19', devices: ['X20', 'Raspberry Pi'], area: 'start', status: 'confirmed', text: x('Takes over a minute to start', 'Start dauert über eine Minute') },
];

/** same/but/not: an open problem. fixed/almost/broken: one that should be fixed. note: just a comment. */
export type PostKind = 'same' | 'but' | 'not' | 'fixed' | 'almost' | 'broken' | 'note';
export interface ExamplePost { problem: string; name: string; kind: PostKind; text: Text; used: string; team?: boolean; }
// Invented conversations.
export const POSTS: ExamplePost[] = [
  { problem: 'p4', name: 'Tester A', kind: 'same', text: x('', ''), used: 'X20 · RTL8812AU · RunCam V2 → Raspberry Pi · RTL8812EU · 12' },
  { problem: 'p4', name: 'Tester B', kind: 'but', text: x('But only with MCS 1 or higher. MCS 0 is fine.', 'Aber nur ab MCS 1. Mit MCS 0 ist alles gut.'), used: 'Raspberry Pi · RTL8812BU · IMX708 → Rock 5 · RTL8812EU · 12' },
  { problem: 'p4', name: 'Tester D', kind: 'same', text: x('', ''), used: 'X21 · RTL8812AU · OHD Jaguar X21 → Rock 5 · RTL8812EU · 12' },
  { problem: 'p4', name: 'Tester E', kind: 'not', text: x('Fine here with version 11.', 'Mit Version 11 läuft es hier.'), used: 'Radxa Zero 3W · RTL8812EU · IMX415 → Raspberry Pi · RTL8812EU · 11' },
  { problem: 'p4', name: 'Tester F', kind: 'not', text: x('', ''), used: 'Raspberry Pi · RTL8812EU · IMX219 → Raspberry Pi · RTL8812EU · 11' },
  { problem: 'p4', name: 'OpenHD Team', kind: 'note', team: true, text: x('Thanks, that helps. Does it also happen at 20 MHz?', 'Danke, das hilft. Passiert es auch bei 20 MHz?'), used: '' },
  { problem: 'p1', name: 'Tester C', kind: 'but', text: x('But it gets sharp after a restart.', 'Aber nach einem Neustart ist es scharf.'), used: 'X20 · RTL8812AU · HDZero → Raspberry Pi · RTL8812EU · 12' },
  { problem: 'p2', name: 'Tester A', kind: 'fixed', text: x('', ''), used: 'X20 · RTL8812AU · HDZero → Raspberry Pi · RTL8812EU · 12' },
  { problem: 'p2', name: 'Tester B', kind: 'fixed', text: x('', ''), used: 'X20 · RTL8812AU · RunCam V3 → Rock 5 · RTL8812EU · 12' },
];

export interface Benchmark {
  id: string; icon: string; unit: string; lowerIsBetter: boolean; max: number; /** Smaller differences are noise. */ noise: number; needsCamera?: boolean;
  label: Text; hint: Text; how: Text;
  samples: Record<string, number[]>; // invented values, only for EXAMPLE_HARDWARE
}
export const BENCHMARKS: Benchmark[] = [
  { id: 'loss', icon: 'bi-reception-4', unit: '%', lowerIsBetter: true, max: 100, noise: 3,
    label: x('Packet loss', 'Paketverlust'), hint: x('How much gets lost on the way?', 'Wie viel geht unterwegs verloren?'),
    how: x('Place both units about 10 m apart. Wait one minute, then read “Loss” on the screen.',
           'Beide Geräte etwa 10 m auseinander stellen. Eine Minute warten, dann „Loss“ auf dem Bildschirm ablesen.'),
    samples: { '2.6.4': [2, 3, 3, 4, 5], '11': [3, 4, 6], '12': [38, 41, 44, 47] } },
  { id: 'latency', icon: 'bi-stopwatch', unit: 'ms', lowerIsBetter: true, max: 5000, noise: 10, needsCamera: true,
    label: x('Delay', 'Verzögerung'), hint: x('How late does the picture arrive?', 'Wie spät kommt das Bild an?'),
    how: x('Film a running stopwatch. Take a photo of stopwatch and screen together. The difference is your value.',
           'Eine laufende Stoppuhr filmen. Stoppuhr und Bildschirm zusammen fotografieren. Der Unterschied ist dein Wert.'),
    samples: { '2.6.4': [92, 95, 101], '11': [88, 90, 96], '12': [84, 89, 91] } },
  { id: 'range', icon: 'bi-geo-alt', unit: 'm', lowerIsBetter: false, max: 200000, noise: 100,
    label: x('Range', 'Reichweite'), hint: x('How far does it reach?', 'Wie weit reicht es?'),
    how: x('Enter the greatest distance with a steady picture. Stay within the rules of your area.',
           'Größte Entfernung mit stabilem Bild eintragen. Halte dich an die Regeln vor Ort.'),
    samples: { '2.6.4': [2400, 2600, 3100], '11': [2500, 2700, 2900], '12': [2600] } },
];

export type Side = 'air' | 'ground';
/** Anything else worth mentioning, always optional. Not used for comparisons. */
export interface Part { kind: string; text: string; }
export const PARTS: Record<string, { icon: string; label: Text; sides: Side[] }> = {
  antenna: { icon: 'bi-reception-4', label: x('Antenna', 'Antenne'), sides: ['air', 'ground'] },
  power: { icon: 'bi-battery-charging', label: x('Power', 'Akku / Strom'), sides: ['air', 'ground'] },
  fc: { icon: 'bi-motherboard', label: x('Flight controller', 'Flugcontroller'), sides: ['air'] },
  screen: { icon: 'bi-display', label: x('Screen or goggles', 'Bildschirm / Brille'), sides: ['ground'] },
  input: { icon: 'bi-joystick', label: x('Remote control', 'Fernsteuerung'), sides: ['ground'] },
  storage: { icon: 'bi-sd-card', label: x('Storage', 'Speicher'), sides: ['air', 'ground'] },
  cooling: { icon: 'bi-fan', label: x('Cooling', 'Kühlung'), sides: ['air', 'ground'] },
  other: { icon: 'bi-tools', label: x('Something else', 'Etwas anderes'), sides: ['air', 'ground'] },
};

/** One physical unit. It can be part of several setups. */
/** [build]: the builds of the version when the tester chose it (Igor's build stamp); a confirmation counts for those builds only */
export interface Station { id: string; side: Side; device: string; modules: string[]; camera: string; version: string; build?: string; picture: string; parts?: Part[]; }
export interface Setup { id: string; name: string; note?: string; air: string; ground: string; }
/** What was really in use at that moment. Later changes to a setup must not touch it. */
export interface Snapshot { air: Station; ground: Station; note?: string; }
export interface Radio { width: string; mcs: string; }

export const SIDE_DEVICES: Record<Side, string[]> = {
  air: ['X20', 'X21', 'Raspberry Pi', 'Radxa Zero 3W', 'Rock 5', 'Luckfox'],
  ground: ['Raspberry Pi', 'Radxa Zero 3W', 'Rock 5', 'PC (x86)', 'QOpenHD App'],
};
/** Special values next to real names: not known, none, built into the device. */
export const UNKNOWN = '?', NONE = 'none', BUILT_IN = 'builtin';
export const MODULES = ['RTL8812AU', 'RTL8812EU', 'RTL8812BU', 'LB-Link BL-M8812EU2', 'Alfa AWUS036AC', 'ASUS AC56', 'ASUS AC68',
  'Comfast 8812BU', 'TP-Link T4U', 'TP-Link T4UH', 'TP-Link T9UH'];
/** The same cameras the ImageWriter offers. */
export const CAMERAS: Record<string, string[]> = {
  'X20': ['HDZero', 'RunCam V1', 'RunCam V2', 'RunCam V3', 'RunCam Nano 90', 'OHD Jaguar'],
  'X21': ['OHD Jaguar X21'],
  'Raspberry Pi': ['OV5647', 'IMX219', 'IMX708', 'IMX477', 'Arducam SkyMasterHDR 708', 'Arducam SkyVisionPro 519', 'Arducam IMX477m',
    'Arducam IMX462', 'Arducam IMX462 Mini', 'Arducam IMX327', 'Arducam IMX290', 'Arducam IMX662', 'VEYE 2MP', 'VEYE CS-IMX307', 'VEYE CS-SC137',
    'VEYE MV', 'VEYE IMX662', 'HDMI', 'USB'],
  'Radxa Zero 3W': ['OV5647', 'IMX219', 'IMX415', 'IMX462', 'IMX462 Pivariety', 'IMX477', 'IMX519', 'IMX708', 'OHD Jaguar', 'VEYE', 'HDMI', 'USB'],
  'Rock 5': ['OV5647', 'IMX219', 'IMX415', 'IMX462', 'IMX477', 'IMX519', 'IMX708', 'OHD Jaguar', 'HDMI'],
  'Luckfox': ['MIS5001', 'SC3336'],
};
export const PICTURES: Record<Side, string[]> = {
  air: ['craft-racer', 'craft-plane', 'craft-survey', 'craft-whoop', 'craft-heavy-lift', 'craft-rover', 'craft-boat'],
  ground: ['station-field-case', 'station-rugged-laptop', 'station-handheld-controller', 'station-fpv-goggles', 'station-antenna-tracker'],
};
export const WIDTHS = ['10', '20', '40', '?'];
export const MCS = ['0', '1', '2', '3', '4', '?'];
export const EXAMPLE_HARDWARE = 'X20[RTL8812AU]>Raspberry Pi[RTL8812EU]';
export const EXAMPLE_CAMERA = 'RunCam V2';
export const EXAMPLE_RADIO: Radio = { width: '10', mcs: '1' };

/** "2× RTL8812AU, RTL8812EU" */
export function modulesText(modules: string[]): string {
  return [...new Set(modules)].sort().map(m => {
    const n = modules.filter(o => o === m).length;
    return n > 1 ? `${n}× ${m}` : m;
  }).join(', ');
}
/** What decides whether two measurements may be compared. */
export function hardwareKey(s: Snapshot): string {
  const part = (p: Station) => `${p.device}[${modulesText(p.modules)}]`;
  return `${part(s.air)}>${part(s.ground)}`;
}
export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Only judge with three measurements on both sides and a clear (20 %) difference above the noise. */
export function isWorse(current: number[], base: number[], { lowerIsBetter, noise }: Benchmark): boolean {
  if (current.length < 3 || base.length < 3) return false;
  const c = median(current), b = median(base);
  if (Math.abs(c - b) < noise) return false;
  return lowerIsBetter ? c > b * 1.2 : c < b * 0.8;
}

/** Something the team asks testers with matching hardware to do. kind: 'try' or the id of a benchmark. */
export interface Task { id: string; text: Text; devices: string[]; version: string; kind: string; }
// Invented, like the numbers below.
export const TASKS: Task[] = [
  { id: 'k1', kind: 'try', version: '12', devices: ['X20', 'X21', 'Raspberry Pi'], text: x('Record for five minutes without a break', 'Fünf Minuten am Stück aufnehmen') },
  { id: 'k2', kind: 'latency', version: '12', devices: ['X20', 'Rock 5'], text: x('Measure the delay', 'Verzögerung messen') },
];
export const TASK_ANSWERS: { task: string; value: 'yes' | 'no'; text: Text; used: string }[] = [
  { task: 'k1', value: 'yes', text: x('', ''), used: 'X20 · RTL8812AU · HDZero → Raspberry Pi · RTL8812EU · 12' },
  { task: 'k1', value: 'no', text: x('Stops after three minutes.', 'Bricht nach drei Minuten ab.'), used: 'X21 · RTL8812AU · OHD Jaguar X21 → Rock 5 · RTL8812EU · 12' },
];
/** This many testers have to say "works" per device before a release. */
export const WORKS_NEEDED = 3;
/** Version, device: testers who said "works", and downloads. */
export const EXAMPLE_USE: Record<string, Record<string, [number, number]>> = {
  '12': { 'X20': [3, 41], 'X21': [2, 18], 'Raspberry Pi': [4, 63], 'Radxa Zero 3W': [1, 12], 'Rock 5': [3, 15], 'Luckfox': [0, 4], 'PC (x86)': [3, 9], 'QOpenHD App': [5, 58] },
  '11': { 'X20': [5, 77], 'X21': [3, 30], 'Raspberry Pi': [8, 120], 'Radxa Zero 3W': [3, 25], 'Rock 5': [4, 31], 'Luckfox': [1, 9], 'PC (x86)': [3, 22], 'QOpenHD App': [6, 101] },
};
// In the demo, release 3.0.0 on the release pages is what testers know as test version 12; with a real Igor both are the version
const DEMO_SAME: Record<string, string> = { '3.0.0': '12' };
/** The version as testers know it, for a version of the release pages */
export const testerVersion = (version: string): string => VERSIONS.some(v => v.id === version) ? version : DEMO_SAME[version] ?? version;
/** 0 is the newest version, -1 is unknown. */
export const age = (version: string): number => VERSIONS.findIndex(v => v.id === version);
export const atLeast = (version: string, wanted: string): boolean => age(version) >= 0 && age(version) <= age(wanted);

/** Which builds a release offers now; the same as Igor's build stamp. Empty without builds (e.g. uploaded by hand). */
export const buildStamp = (files: { build?: string | null; trashed?: boolean; state?: string | null }[]): string =>
  // Only what can be downloaded: a build still uploading does not change what testers confirm
  [...new Set(files.filter(f => !f.trashed && f.build && (!f.state || f.state === 'READY')).map(f => f.build!))].sort().join('+');

/** The newest stable version, which test versions are compared with. */
export const stableVersion = (): string => VERSIONS.find(v => v.stable)?.id ?? '';

/** No more examples, but the real versions. */
export function goLive(versions: Version[]): void {
  VERSIONS.splice(0, VERSIONS.length, ...versions);
  linesChanged.update(n => n + 1);
  if (!VERSIONS.length) VERSIONS.push({ id: 'dev', label: x('Development version', 'Entwicklungsversion'), date: x('No test version yet', 'Noch keine Testversion'), news: [] });
  for (const list of [PROBLEMS, POSTS, TASKS, TASK_ANSWERS]) list.length = 0;
  for (const v of Object.keys(EXAMPLE_USE)) delete EXAMPLE_USE[v];
  for (const v of Object.keys(DEMO_SAME)) delete DEMO_SAME[v];
  for (const b of BENCHMARKS) b.samples = {};
}
