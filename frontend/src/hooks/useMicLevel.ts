'use client';

import { useEffect, useRef } from 'react';

/** Louder than the room by this much counts as somebody talking. */
const ABOVE_ROOM = 3;
const LEAST = 0.06;

/**
 * How loud it is at the microphone, from 0 to 1, for the ring around the talk button.
 * Measured or not shown: without a measurement the ring stays as it is.
 *
 * The sound goes into a meter and nowhere else: it is not recorded, kept or sent. Only on
 * a computer, because on a phone a second listener takes the microphone away from the
 * speech recogniser, and only with a permission already given.
 */
export function useMicLevel(
  open: boolean,
  { onLevel, onTalking }: { onLevel: (level: number) => void; onTalking: () => void },
): void {
  const tell = useRef({ onLevel, onTalking });
  tell.current = { onLevel, onTalking };

  useEffect(() => {
    if (!open || !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;
    let over = false;
    let frame = 0;
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    const close = (): void => {
      over = true;
      cancelAnimationFrame(frame);
      for (const track of stream?.getTracks() ?? []) track.stop();
      void context?.close().catch(() => undefined);
      stream = context = null;
      tell.current.onLevel(0);
    };

    void (async () => {
      try {
        const allowed = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        if (over || allowed.state !== 'granted') return;
        const heard = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream = heard;
        if (over) {
          close();
          return;
        }
        context = new AudioContext();
        const meter = context.createAnalyser();
        meter.fftSize = 512;
        context.createMediaStreamSource(heard).connect(meter);
        const samples = new Float32Array(meter.fftSize);
        let room = LEAST;
        const read = (): void => {
          meter.getFloatTimeDomainData(samples);
          const power = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;
          const level = Math.min(1, Math.sqrt(power) * 6);
          // Follows an engine up slowly and silence down at once.
          room += (level - room) * (level < room ? 0.3 : 0.004);
          tell.current.onLevel(level);
          if (level > LEAST && level > room * ABOVE_ROOM) tell.current.onTalking();
          frame = requestAnimationFrame(read);
        };
        read();
      } catch {
        // No meter: the conversation does not need one.
      }
    })();
    return close;
  }, [open]);
}
