import type { SirenPresetId } from "@ambulance/shared";

/**
 * Plays a short browser preview of the selected siren preset or custom audio URL
 * and returns a cleanup function that stops playback immediately.
 */
export function startSirenPreview(
  preset: SirenPresetId,
  customAudioUrl?: string
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  if (preset === "custom" && customAudioUrl) {
    const audio = new Audio(customAudioUrl);
    audio.loop = true;
    audio.play().catch(() => {});
    return () => {
      audio.pause();
      audio.currentTime = 0;
    };
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) {
    return () => {};
  }

  const ctx = new AudioCtx();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  gain.gain.value = 0.16;
  osc.connect(gain);
  gain.connect(ctx.destination);

  let intervalId: ReturnType<typeof setInterval> | null = null;
  const resolved = preset === "custom" ? "hilo" : preset;

  if (resolved === "hilo") {
    osc.type = "triangle";
    let high = false;
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    intervalId = setInterval(() => {
      high = !high;
      osc.frequency.setValueAtTime(high ? 880 : 660, ctx.currentTime);
    }, 450);
  } else if (resolved === "wail") {
    osc.type = "sawtooth";
    let rising = true;
    osc.frequency.setValueAtTime(520, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(1180, ctx.currentTime + 1.2);
    intervalId = setInterval(() => {
      rising = !rising;
      osc.frequency.cancelScheduledValues(ctx.currentTime);
      osc.frequency.setValueAtTime(rising ? 1180 : 520, ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(
        rising ? 520 : 1180,
        ctx.currentTime + 1.2
      );
    }, 1200);
  } else if (resolved === "yelp") {
    osc.type = "sawtooth";
    let up = true;
    osc.frequency.setValueAtTime(620, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(1240, ctx.currentTime + 0.18);
    intervalId = setInterval(() => {
      up = !up;
      osc.frequency.cancelScheduledValues(ctx.currentTime);
      osc.frequency.setValueAtTime(up ? 1240 : 620, ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(
        up ? 620 : 1240,
        ctx.currentTime + 0.18
      );
    }, 180);
  } else {
    // Urgent triple chime pulse
    osc.type = "sine";
    const notes = [880, 1175, 1480, 0];
    let step = 0;
    const playStep = () => {
      const freq = notes[step % notes.length];
      step += 1;
      if (freq === 0) {
        gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.03);
      } else {
        gain.gain.setTargetAtTime(0.22, ctx.currentTime, 0.01);
        osc.frequency.setValueAtTime(freq, ctx.currentTime);
      }
    };
    playStep();
    intervalId = setInterval(playStep, 220);
  }

  osc.start();

  return () => {
    if (intervalId) clearInterval(intervalId);
    try {
      osc.stop();
    } catch {
      // Ignore already stopped
    }
    ctx.close().catch(() => {});
  };
}
