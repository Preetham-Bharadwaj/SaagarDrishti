import {
  bearsOnTrip,
  forecastPeak,
  WAVE_THRESHOLDS_M,
  WIND_THRESHOLDS_KMH,
  type GeoPoint,
} from '@saagardrishti/shared';

import * as api from './api';
import { uiText } from './i18n';
import { warningEnded } from './offlineTrip';
import { dayText } from './tripContext';
import { isClose } from '@/components/SafetyAlerts';

type Tone = 'plain' | 'caution' | 'danger';

/** Everything the picture says, before any of it is drawn. */
export interface PictureText {
  harbour: string;
  back: string;
  figures: { label: string; value: string; tone: Tone }[];
  warnings: string[];
  /** Said under the warnings, or in their place. */
  note: string;
  ask: string;
  read: string;
  credit: string;
}

const SHOWN_WARNINGS = 2;

const toneOf = (value: number | null, caution: number, danger: number): Tone =>
  value === null || value < caution ? 'plain' : value < danger ? 'caution' : 'danger';

/** Reads the sea and the warnings at a harbour until the return time. Nothing is guessed. */
export async function readPicture(
  harbour: { name: string; point: GeoPoint },
  backBy: string,
  locale: string,
): Promise<PictureText> {
  const t = uiText(locale);
  const from = Date.now();
  const to = Date.parse(backBy);
  const [sea, near] = await Promise.allSettled([
    api.getForecast(harbour.point, Math.min(7, Math.ceil((to - from) / 86_400_000) + 1)),
    api.listAlertsNear(harbour.point),
  ]);
  if (sea.status === 'rejected' && near.status === 'rejected') throw sea.reason;
  const marine = sea.status === 'fulfilled' ? (sea.value.marine?.hours ?? []) : [];
  const weather = sea.status === 'fulfilled' ? sea.value.weather : null;
  const hours = weather?.hours ?? [];
  const wave = forecastPeak(marine, (hour) => hour.waveHeightM, from, to);
  const wind = forecastPeak(hours, (hour) => hour.windSpeedKmh, from, to);
  const gust = forecastPeak(hours, (hour) => hour.windGustKmh, from, to);
  const windTone = (value: number | null): Tone =>
    toneOf(value, WIND_THRESHOLDS_KMH.fresh, WIND_THRESHOLDS_KMH.strong);
  const speed = (value: number | null): string =>
    value === null ? t('picUnread') : `${Math.ceil(value)} km/h`;

  const listed =
    near.status === 'fulfilled'
      ? near.value.alerts.filter(
          (alert) => isClose(alert) && bearsOnTrip(alert) && !warningEnded(alert),
        )
      : [];
  const more = listed.length - SHOWN_WARNINGS;
  const whole = near.status === 'fulfilled' && near.value.feed.status === 'checked';
  return {
    harbour: harbour.name,
    back: `${t('famBack')}: ${dayText(backBy, locale, true)}`,
    figures: [
      {
        label: t('picWaves'),
        // Rounded up: a picture is not to make the sea look smaller than forecast.
        value:
          wave === null ? t('picUnread') : `${(Math.ceil(wave * 10 - 1e-6) / 10).toFixed(1)} m`,
        tone: toneOf(wave, WAVE_THRESHOLDS_M.slight, WAVE_THRESHOLDS_M.moderate),
      },
      { label: t('picWind'), value: speed(wind), tone: windTone(wind) },
      { label: t('picGust'), value: speed(gust), tone: windTone(gust) },
    ],
    warnings: [
      ...listed.slice(0, SHOWN_WARNINGS).map((alert) => alert.headline),
      ...(more > 0 ? [`+${more}`] : []),
    ],
    note: whole ? (listed.length === 0 ? t('picWarnNone') : '') : t('picWarnUnread'),
    ask: t('picAsk'),
    read: t('picRead', { d: dayText(new Date(from).toISOString(), locale, true) }),
    credit: [
      weather?.sourceId === 'met-norway' ? 'Open-Meteo, MET Norway' : 'Open-Meteo',
      'NDMA',
      window.location.host,
    ].join(' · '),
  };
}

const WIDTH = 1080;
const EDGE = 64;
const INK = '#0f2f3d';
const MUTED = '#4b6572';
const TONES: Record<Tone, string> = { plain: INK, caution: '#8a5000', danger: '#a61b1b' };

/** A PNG as a data address: the page's own rules allow no other picture made here. */
export async function drawPicture(text: PictureText): Promise<string> {
  await document.fonts?.ready;
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  const pen = canvas.getContext('2d');
  if (!pen) throw new Error('This browser cannot draw');
  const family = getComputedStyle(document.body).fontFamily || 'sans-serif';

  /** Draws, or with `draw` false only measures: the height is not known before. */
  const lay = (draw: boolean): number => {
    let y = 0;
    const write = (
      words: string,
      size: number,
      colour: string,
      options: { bold?: boolean; most?: number; x?: number; gap?: number } = {},
    ): void => {
      const { bold = false, most = 4, x = EDGE, gap = 16 } = options;
      pen.font = `${bold ? 700 : 400} ${size}px ${family}`;
      pen.fillStyle = colour;
      const lines = wrap(pen, words, WIDTH - EDGE - x, most);
      for (const line of lines) {
        y += size * 1.35;
        if (draw) pen.fillText(line, x, y - size * 0.3);
      }
      y += gap;
    };
    const rule = (): void => {
      if (draw) {
        pen.fillStyle = '#cfdfe6';
        pen.fillRect(EDGE, y, WIDTH - 2 * EDGE, 2);
      }
      y += 28;
    };

    if (draw) {
      pen.fillStyle = '#ffffff';
      pen.fillRect(0, 0, WIDTH, canvas.height);
      pen.fillStyle = '#0b6b7f';
      pen.fillRect(0, 0, WIDTH, 112);
    }
    y = 26;
    write('SaagarDrishti', 42, '#ffffff', { bold: true });
    y = 144;
    write(text.harbour, 60, INK, { bold: true, most: 2 });
    write(text.back, 40, INK, { gap: 32 });
    rule();
    for (const { label, value, tone } of text.figures) {
      write(label, 34, MUTED, { most: 1, gap: 0 });
      write(value, 64, TONES[tone], { bold: true, most: 1, gap: 20 });
    }
    rule();
    for (const warning of text.warnings) {
      write(`⚠ ${warning}`, 38, TONES.danger, { bold: true, most: 4 });
    }
    if (text.note) write(text.note, 36, INK);
    y += 12;
    write(text.ask, 40, INK, { bold: true, gap: 28 });
    write(text.read, 30, MUTED, { most: 2, gap: 4 });
    write(text.credit, 26, MUTED, { most: 2, gap: 40 });
    return Math.ceil(y);
  };
  canvas.height = lay(false);
  lay(true);
  return canvas.toDataURL('image/png');
}

/** Whole words on each line; what does not fit in the last line ends in "…". */
export function wrap(
  pen: Pick<CanvasRenderingContext2D, 'measureText'>,
  words: string,
  width: number,
  most: number,
): string[] {
  const fits = (line: string): boolean => pen.measureText(line).width <= width;
  const lines: string[] = [];
  let line = '';
  for (const word of words.split(/\s+/).filter(Boolean)) {
    const longer = line ? `${line} ${word}` : word;
    if (line && !fits(longer)) {
      lines.push(line);
      line = word;
    } else line = longer;
  }
  if (line) lines.push(line);
  const cut = lines.length > most;
  return lines.slice(0, most).map((shown, index) => {
    const ends = cut && index === most - 1;
    let kept = shown;
    while (kept && !fits(ends ? `${kept}…` : kept)) kept = kept.slice(0, -1);
    return ends || kept !== shown ? `${kept.trimEnd()}…` : kept;
  });
}

/** The picture as a file, for the phone's own "share" sheet. */
export function pictureFile(address: string): File {
  const bytes = Uint8Array.from(atob(address.split(',')[1] ?? ''), (sign) => sign.charCodeAt(0));
  return new File([bytes], 'saagardrishti-trip.png', { type: 'image/png' });
}
