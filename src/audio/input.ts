const RAW: MediaTrackConstraints = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
};

export async function getMicStream(deviceId?: string): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: { ...RAW, deviceId: deviceId ? { exact: deviceId } : undefined, channelCount: { ideal: 2 } },
    video: false,
  });
}

/** タブ/画面共有の音声。Windows の Chrome/Edge では「システム音声も共有」で PC 全体の音が取れる */
export async function getDisplayAudioStream(): Promise<MediaStream> {
  const opts = {
    video: true, // Chrome は video 無しの getDisplayMedia を許可しない
    audio: RAW,
    systemAudio: 'include',
    selfBrowserSurface: 'exclude',
  } as DisplayMediaStreamOptions;
  const stream = await navigator.mediaDevices.getDisplayMedia(opts);
  if (stream.getAudioTracks().length === 0) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('音声トラックがありません。共有ダイアログで「タブの音声を共有」または「システム音声も共有」をオンにしてください。');
  }
  // 映像は使わない
  stream.getVideoTracks().forEach((t) => (t.enabled = false));
  return stream;
}

export async function listAudioInputs(): Promise<MediaDeviceInfo[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'audioinput');
}
