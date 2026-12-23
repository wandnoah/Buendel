/** Nimmt Sprachnachrichten auf. Safari liefert MP4, andere Browser WebM; der Server wandelt beides um. */
export interface Recorder {
  startedAt: number;
  /** Beendet die Aufnahme und gibt sie heraus. */
  stop(): Promise<{ blob: Blob; duration: number }>;
  cancel(): void;
}

export async function startRecording(): Promise<Recorder> {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Aufnehmen geht hier nicht. Öffne die App über HTTPS in Safari.');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    throw new Error('Das Mikrofon ist nicht freigegeben. Erlaube es in den iPhone-Einstellungen für diese App.');
  }
  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  const startedAt = Date.now();
  recorder.start();
  const release = () => stream.getTracks().forEach((t) => t.stop());
  return {
    startedAt,
    stop: () =>
      new Promise((resolve) => {
        const duration = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        recorder.onstop = () => {
          release();
          resolve({ blob: new Blob(chunks, { type: recorder.mimeType }), duration });
        };
        // Endet die Aufnahme von selbst, etwa durch einen Anruf, ist das Aufgenommene trotzdem da
        if (recorder.state === 'inactive') recorder.onstop(new Event('stop'));
        else recorder.stop();
      }),
    cancel() {
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    },
  };
}
