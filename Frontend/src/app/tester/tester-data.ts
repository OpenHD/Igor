// Example data for the tester mockup. Nothing here comes from a backend.
export type Lang = 'en' | 'de';
export type Text = Record<Lang, string>;
export type Area = 'picture' | 'radio' | 'telemetry' | 'recording' | 'start' | 'ui';

const x = (en: string, de: string): Text => ({ en, de });

export const DEVICES = ['X20', 'X21', 'Raspberry Pi', 'Radxa Zero 3W', 'Rock 5', 'Luckfox', 'PC (x86)', 'QOpenHD App'];

export const AREAS: { id: Area; icon: string; label: Text }[] = [
  { id: 'picture', icon: 'bi-camera-video', label: x('Picture', 'Bild') },
  { id: 'radio', icon: 'bi-broadcast', label: x('Radio link', 'Funk') },
  { id: 'telemetry', icon: 'bi-speedometer2', label: x('Telemetry', 'Telemetrie') },
  { id: 'recording', icon: 'bi-record-circle', label: x('Recording', 'Aufnahme') },
  { id: 'start', icon: 'bi-power', label: x('Starting up', 'Start') },
  { id: 'ui', icon: 'bi-phone', label: x('Menus', 'Bedienung') },
];

export interface Version { id: string; label: Text; date: Text; news: Text[]; }
export const VERSIONS: Version[] = [
  {
    id: '12', label: x('Test version 12', 'Testversion 12'), date: x('5 December', '5. Dezember'),
    news: [x('Telemetry works without extra settings', 'Telemetrie läuft ohne Zusatzeinstellung'),
           x('Channel scan locks on to the air unit', 'Kanalsuche bleibt bei der Air-Unit stehen')],
  },
  {
    id: '11', label: x('Test version 11', 'Testversion 11'), date: x('23 November', '23. November'),
    news: [x('New status sidebar', 'Neue Statusleiste')],
  },
  { id: '2.6.4', label: x('Stable 2.6.4', 'Stabil 2.6.4'), date: x('May 2025', 'Mai 2025'), news: [] },
];

export interface Problem { id: string; devices: string[]; area: Area; status: 'open' | 'check'; text: Text; question?: Text; }
const ALL = DEVICES;
export const PROBLEMS: Problem[] = [
  { id: 'p1', devices: ['X20'], area: 'picture', status: 'open',
    text: x('Camera picture is blurry, very low resolution', 'Kamerabild ist unscharf, sehr niedrige Auflösung') },
  { id: 'p2', devices: ['X20'], area: 'telemetry', status: 'check',
    text: x('No telemetry with the default serial setting', 'Keine Telemetrie mit der Standard-Einstellung'),
    question: x('Does telemetry arrive right away?', 'Kommt die Telemetrie sofort an?') },
  { id: 'p3', devices: ['Raspberry Pi'], area: 'radio', status: 'check',
    text: x('Scan finds the air unit but keeps on searching', 'Suche findet die Air-Unit, sucht aber weiter'),
    question: x('Does the scan stop when it finds the air unit?', 'Stoppt die Suche, sobald die Air-Unit gefunden ist?') },
  { id: 'p4', devices: ALL.filter(d => d !== 'QOpenHD App'), area: 'radio', status: 'open',
    text: x('Heavy picture loss at 10 MHz', 'Starke Bildverluste bei 10 MHz') },
  { id: 'p5', devices: ALL, area: 'telemetry', status: 'open',
    text: x('Telemetry is slow with ArduPilot 4.7', 'Telemetrie ist langsam mit ArduPilot 4.7') },
  { id: 'p6', devices: ['X21'], area: 'recording', status: 'open',
    text: x('Records all the time, even when not armed', 'Nimmt ständig auf, auch wenn nicht scharf') },
  { id: 'p7', devices: ['X21'], area: 'recording', status: 'open',
    text: x('Recording has poor quality and drop-outs', 'Aufnahme hat schlechte Qualität und Aussetzer') },
  { id: 'p8', devices: ['X21'], area: 'radio', status: 'open',
    text: x('Connection drops when changing frequency', 'Verbindung bricht beim Frequenzwechsel ab') },
  { id: 'p9', devices: ['Rock 5'], area: 'telemetry', status: 'open',
    text: x('Telemetry is lost with manual UDP/TCP', 'Telemetrie fällt bei manuellem UDP/TCP aus') },
  { id: 'p10', devices: ['Rock 5'], area: 'start', status: 'open',
    text: x('Restart hangs, needs power off and on', 'Neustart hängt, muss stromlos gemacht werden') },
  { id: 'p11', devices: ['Luckfox'], area: 'picture', status: 'open',
    text: x('Rotating and flipping the picture does nothing', 'Bild drehen und spiegeln geht nicht') },
  { id: 'p12', devices: ['Luckfox'], area: 'recording', status: 'open',
    text: x('Recording stops after about 20 seconds', 'Aufnahme bricht nach etwa 20 Sekunden ab') },
  { id: 'p13', devices: ['Luckfox'], area: 'start', status: 'open',
    text: x('Does not start (model without eMMC)', 'Startet nicht (Modell ohne eMMC)') },
  { id: 'p14', devices: ['Raspberry Pi'], area: 'ui', status: 'open',
    text: x('Screen freezes after tapping “Style”', 'Anzeige hängt nach Tippen auf „Style“') },
  { id: 'p15', devices: ['QOpenHD App'], area: 'ui', status: 'open',
    text: x('Cannot scroll in the camera settings', 'Kamera-Einstellungen lassen sich nicht scrollen') },
  { id: 'p16', devices: ['QOpenHD App'], area: 'ui', status: 'open',
    text: x('Pop-up covers the screen scale setting', 'Hinweisfenster verdeckt die Bildschirmgröße') },
];

export interface Benchmark {
  id: string; icon: string; unit: string; lowerIsBetter: boolean; max: number;
  label: Text; hint: Text; how: Text;
  samples: Record<string, number[]>; // invented values, only for EXAMPLE_HARDWARE
}
export const BENCHMARKS: Benchmark[] = [
  { id: 'loss', icon: 'bi-reception-2', unit: '%', lowerIsBetter: true, max: 100,
    label: x('Packet loss', 'Paketverlust'), hint: x('How much gets lost on the way?', 'Wie viel geht unterwegs verloren?'),
    how: x('Place both units about 10 m apart. Wait one minute, then read “Loss” on the screen.',
           'Beide Geräte etwa 10 m auseinander stellen. Eine Minute warten, dann „Loss“ auf dem Bildschirm ablesen.'),
    samples: { '2.6.4': [2, 3, 3, 4, 5], '11': [3, 4, 6], '12': [38, 41, 44, 47] } },
  { id: 'latency', icon: 'bi-stopwatch', unit: 'ms', lowerIsBetter: true, max: 5000,
    label: x('Delay', 'Verzögerung'), hint: x('How late does the picture arrive?', 'Wie spät kommt das Bild an?'),
    how: x('Film a running stopwatch. Take a photo of stopwatch and screen together. The difference is your value.',
           'Eine laufende Stoppuhr filmen. Stoppuhr und Bildschirm zusammen fotografieren. Der Unterschied ist dein Wert.'),
    samples: { '2.6.4': [92, 95, 101], '11': [88, 90, 96], '12': [84, 89, 91] } },
  { id: 'range', icon: 'bi-geo-alt', unit: 'm', lowerIsBetter: false, max: 200000,
    label: x('Range', 'Reichweite'), hint: x('How far does it reach?', 'Wie weit reicht es?'),
    how: x('Enter the greatest distance with a steady picture. Stay within the rules of your area.',
           'Größte Entfernung mit stabilem Bild eintragen. Halte dich an die Regeln vor Ort.'),
    samples: { '2.6.4': [2400, 2600, 3100], '11': [2500, 2700, 2900], '12': [2600] } },
];

export type Side = 'air' | 'ground';
/** One physical unit. It can be part of several setups. */
export interface Station { id: string; side: Side; device: string; modules: string[]; camera: string; version: string; }
export interface Setup { id: string; name: string; air: string; ground: string; }
/** What was really in use at that moment. Later changes to a setup must not touch it. */
export interface Snapshot { air: Station; ground: Station; }
export interface Radio { width: string; mcs: string; }

export const SIDE_DEVICES: Record<Side, string[]> = {
  air: ['X20', 'X21', 'Raspberry Pi', 'Radxa Zero 3W', 'Rock 5', 'Luckfox'],
  ground: ['Raspberry Pi', 'Radxa Zero 3W', 'Rock 5', 'PC (x86)', 'QOpenHD App'],
};
export const MODULES = ['RTL8812AU', 'RTL8812EU', 'RTL8812BU'];
export const WIDTHS = ['10', '20', '40', '?'];
export const MCS = ['0', '1', '2', '3', '4', '?'];
export const EXAMPLE_HARDWARE = 'X20[RTL8812AU]>Raspberry Pi[RTL8812EU]';
export const EXAMPLE_RADIO: Radio = { width: '10', mcs: '1' };

/** "2× RTL8812AU, RTL8812EU" */
export function modulesText(modules: string[]): string {
  return [...new Set(modules)].sort().map(m => {
    const n = modules.filter(o => o === m).length;
    return n > 1 ? `${n}× ${m}` : m;
  }).join(', ');
}
export function stationText(s: Station): string {
  return [s.device, modulesText(s.modules), s.camera].filter(Boolean).join(' · ');
}
export function hardwareKey(s: Snapshot): string {
  const part = (p: Station) => `${p.device}[${modulesText(p.modules)}]`;
  return `${part(s.air)}>${part(s.ground)}`;
}
export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Only judge with three measurements on both sides and a clear (20 %) difference. */
export function isWorse(current: number[], base: number[], lowerIsBetter: boolean): boolean {
  if (current.length < 3 || base.length < 3) return false;
  const c = median(current), b = median(base);
  return lowerIsBetter ? c > b * 1.2 : c < b * 0.8;
}
