import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { HttpError } from './errors.ts';

const RATE = 8000;
const BARS = 100;

function ffmpeg(args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-v', 'error', '-nostdin', ...args], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
    const out: Buffer[] = [];
    let error = '';
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => (error = (error + d).slice(-500)));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg: ${error || code}`))));
  });
}

/** Lautstärke im Verlauf, wie Telegram sie unter Sprachnachrichten zeichnet: Werte von 0 bis 31. */
export function waveform(samples: Int16Array, bars = BARS): number[] {
  const step = samples.length / bars;
  const peaks = Array.from({ length: bars }, (_, i) => {
    let peak = 0;
    for (let j = Math.floor(i * step); j < (i + 1) * step && j < samples.length; j++) peak = Math.max(peak, Math.abs(samples[j]));
    return peak;
  });
  const max = Math.max(...peaks, 1);
  return peaks.map((p) => Math.round((p / max) * 31));
}

/** Ältere iPhones spielen Telegrams Sprachformat nicht ab, MP3 dagegen jedes. */
export function toMp3(voice: Readable): Readable {
  const child = spawn('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vn', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '64k', '-f', 'mp3', 'pipe:1'], {
    stdio: ['pipe', 'pipe', 'ignore'],
    timeout: 60_000,
  });
  child.on('error', (e) => child.stdout.destroy(e));
  child.on('close', (code) => code !== 0 && child.stdout.destroy(new Error(`ffmpeg endete mit ${code}`)));
  voice.on('error', (e) => child.stdout.destroy(e));
  // Bricht die App das Laden ab, schließt ffmpeg seinen Eingang
  child.stdin.on('error', () => voice.destroy());
  child.stdout.on('close', () => child.kill());
  voice.pipe(child.stdin);
  return child.stdout;
}

/** Wandelt eine Aufnahme aus dem Browser in das Format, das Telegram als Sprachnachricht abspielt. */
export async function toVoice(recording: Uint8Array): Promise<{ file: Uint8Array; duration: number; waveform: number[] }> {
  const dir = await mkdtemp(join(tmpdir(), 'aufnahme-'));
  try {
    const source = join(dir, 'quelle');
    // Safari nimmt MP4 auf; das lässt sich nur aus einer Datei lesen, nicht aus einem Strom
    await writeFile(source, recording);
    const [file, pcm] = await Promise.all([
      ffmpeg(['-i', source, '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', '-f', 'ogg', '-']),
      ffmpeg(['-i', source, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-']),
    ]);
    const samples = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.length & ~1)));
    if (!samples.length) throw new Error('Aufnahme ist leer');
    return { file, duration: Math.max(1, Math.round(samples.length / RATE)), waveform: waveform(samples) };
  } catch (e) {
    console.error('Aufnahme nicht umgewandelt:', e instanceof Error ? e.message : e);
    throw new HttpError(422, 'Die Aufnahme ließ sich nicht verarbeiten.');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
