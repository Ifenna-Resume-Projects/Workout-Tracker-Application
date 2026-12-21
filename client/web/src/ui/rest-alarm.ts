// A short beep when the rest timer ends, scheduled on the audio clock when the set is ticked.
// iOS only lets a page start audio in response to a tap, so it has to be scheduled then rather
// than played when the timer reaches zero. Nothing plays while the page is in the background.

let context: AudioContext | null = null;
let scheduled: OscillatorNode[] = [];

/** Call from a tap handler. Replaces any alarm already scheduled. */
export function scheduleRestAlarm(inSeconds: number): void {
  cancelRestAlarm();
  const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (Context === undefined) return;
  try {
    context ??= new Context();
    void context.resume();
    const start = context.currentTime + Math.max(0, inSeconds);
    for (const [offset, frequency] of [[0, 880], [0.22, 880], [0.44, 1320]] as const) {
      const tone = context.createOscillator();
      const gain = context.createGain();
      tone.frequency.value = frequency;
      gain.gain.value = 0.12;
      tone.connect(gain).connect(context.destination);
      tone.start(start + offset);
      tone.stop(start + offset + 0.16);
      scheduled.push(tone);
    }
  } catch {
    // No audio on this device: the timer still shows on screen.
  }
}

export function cancelRestAlarm(): void {
  for (const tone of scheduled) {
    try {
      tone.stop();
    } catch {
      // Already stopped.
    }
  }
  scheduled = [];
}
