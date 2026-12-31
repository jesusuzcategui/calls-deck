'use client';

import React from 'react';
import { decodePassphrase } from '@/lib/client-utils';
import { DebugMode } from '@/lib/Debug';
import { KeyboardShortcuts } from '@/lib/KeyboardShortcuts';
import { RecordingIndicator } from '@/lib/RecordingIndicator';
import { SettingsMenu } from '@/lib/SettingsMenu';
import { ConnectionDetails } from '@/lib/types';
import {
  formatChatMessageLinks,
  LocalUserChoices,
  PreJoin,
  RoomContext,
  VideoConference,
} from '@livekit/components-react';
import {
  ExternalE2EEKeyProvider,
  RoomOptions,
  VideoCodec,
  VideoPresets,
  Room,
  DeviceUnsupportedError,
  RoomConnectOptions,
  RoomEvent,
  TrackPublishDefaults,
  VideoCaptureOptions,
} from 'livekit-client';
import { useRouter } from 'next/navigation';
import { useSetupE2EE } from '@/lib/useSetupE2EE';
import { useLowCPUOptimizer } from '@/lib/usePerfomanceOptimiser';
import { WaitingRoomNotice, WaitingRoomPanel } from '@/lib/WaitingRoom';

// Hub that validates the signed link and issues the LiveKit token (POST /calls/join).
const HUB_URL = (process.env.NEXT_PUBLIC_HUB_URL ?? '').replace(/\/$/, '');

// Mensajes para los errores que devuelve el hub.
const JOIN_ERRORS: Record<string, string> = {
  CALL_TOO_EARLY:
    'Todavía no es la hora de la llamada. Puedes entrar 10 minutos antes de que empiece.',
  CALL_ENDED: 'Esta llamada ya terminó.',
  CALL_CANCELLED: 'Esta cita fue cancelada.',
  INVALID_CODE: 'El enlace no es válido. Revisa que lo hayas copiado completo desde el correo.',
  RATE_LIMITED: 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.',
  ROOM_CLOSED: 'El anfitrión cerró esta sala.',
  ROOM_EXPIRED: 'Esta sala ya venció.',
  ROOM_NOT_FOUND: 'Esta sala ya no existe.',
  PASSWORD_REQUIRED: 'Esta sala pide contraseña. Escríbela y vuelve a entrar.',
  PASSWORD_INVALID: 'La contraseña no es correcta.',
};
const PASSWORD_ERRORS = new Set(['PASSWORD_REQUIRED', 'PASSWORD_INVALID']);
const GENERIC_ERROR = 'No se pudo entrar a la llamada. Inténtalo de nuevo en unos minutos.';
const SHOW_SETTINGS_MENU = process.env.NEXT_PUBLIC_SHOW_SETTINGS_MENU == 'true';

export function PageClientImpl(props: {
  code: string;
  hq: boolean;
  codec: VideoCodec;
  singlePeerConnection: boolean;
}) {
  const [preJoinChoices, setPreJoinChoices] = React.useState<LocalUserChoices | undefined>(
    undefined,
  );
  const preJoinDefaults = React.useMemo(() => {
    return {
      username: '',
      videoEnabled: true,
      audioEnabled: true,
    };
  }, []);
  const [connectionDetails, setConnectionDetails] = React.useState<ConnectionDetails | undefined>(
    undefined,
  );

  const [callInfo, setCallInfo] = React.useState<{ host: boolean; waiting: boolean }>({
    host: false,
    waiting: false,
  });
  const [joinError, setJoinError] = React.useState<string | undefined>(undefined);
  const [needsPassword, setNeedsPassword] = React.useState(false);
  const [password, setPassword] = React.useState('');
  const [joining, setJoining] = React.useState(false);

  const handlePreJoinSubmit = React.useCallback(
    async (values: LocalUserChoices) => {
      setJoinError(undefined);
      setJoining(true);
      try {
        const joinUrl = props.code.startsWith('c.') ? '/api/join' : `${HUB_URL}/calls/join`;
        const resp = await fetch(joinUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: props.code,
            name: values.username.trim() || undefined,
            password: password || undefined,
          }),
        });
        const data = await resp.json().catch(() => undefined);
        if (!resp.ok) {
          const code = data?.error?.code;
          if (PASSWORD_ERRORS.has(code)) setNeedsPassword(true);
          setJoinError(JOIN_ERRORS[code] ?? GENERIC_ERROR);
          return;
        }
        setCallInfo({ host: data.role === 'host', waiting: data.waiting === true });
        setPreJoinChoices(values);
        setConnectionDetails({
          serverUrl: data.serverUrl,
          roomName: data.roomName,
          participantName: values.username,
          participantToken: data.token,
        });
      } catch (e) {
        console.error(e);
        setJoinError(GENERIC_ERROR);
      } finally {
        setJoining(false);
      }
    },
    [props.code, password],
  );
  const handlePreJoinError = React.useCallback((e: any) => console.error(e), []);

  return (
    <main data-lk-theme="default" style={{ height: '100%' }}>
      {connectionDetails === undefined || preJoinChoices === undefined ? (
        <div style={{ display: 'grid', placeItems: 'center', height: '100%' }}>
          <div>
            <PreJoin
              defaults={preJoinDefaults}
              onSubmit={handlePreJoinSubmit}
              onError={handlePreJoinError}
              joinLabel={joining ? 'Entrando…' : 'Entrar a la llamada'}
              micLabel="Micrófono"
              camLabel="Cámara"
              userLabel="Tu nombre"
            />
            {needsPassword && (
              <label
                style={{
                  display: 'grid',
                  gap: '0.25rem',
                  margin: '1rem auto 0',
                  maxWidth: '28rem',
                }}
              >
                Contraseña de la sala
                <input
                  className="lk-form-control"
                  type="password"
                  autoComplete="off"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </label>
            )}
            {joinError && (
              <p role="alert" style={{ textAlign: 'center', marginTop: '1rem', maxWidth: '28rem' }}>
                {joinError}
              </p>
            )}
          </div>
        </div>
      ) : (
        <VideoConferenceComponent
          connectionDetails={connectionDetails}
          userChoices={preJoinChoices}
          code={props.code}
          host={callInfo.host}
          waiting={callInfo.waiting}
          options={{
            codec: props.codec,
            hq: props.hq,
            singlePeerConnection: props.singlePeerConnection,
          }}
        />
      )}
    </main>
  );
}

function VideoConferenceComponent(props: {
  userChoices: LocalUserChoices;
  connectionDetails: ConnectionDetails;
  code: string;
  host: boolean;
  waiting: boolean;
  options: {
    hq: boolean;
    codec: VideoCodec;
    singlePeerConnection: boolean;
  };
}) {
  const keyProvider = new ExternalE2EEKeyProvider();
  const { worker, e2eePassphrase } = useSetupE2EE();
  const e2eeEnabled = !!(e2eePassphrase && worker);

  const [e2eeSetupComplete, setE2eeSetupComplete] = React.useState(false);

  const roomOptions = React.useMemo((): RoomOptions => {
    let videoCodec: VideoCodec | undefined = props.options.codec ? props.options.codec : 'vp9';
    if (e2eeEnabled && (videoCodec === 'av1' || videoCodec === 'vp9')) {
      videoCodec = undefined;
    }
    const videoCaptureDefaults: VideoCaptureOptions = {
      deviceId: props.userChoices.videoDeviceId ?? undefined,
      resolution: props.options.hq ? VideoPresets.h2160 : VideoPresets.h720,
    };
    const publishDefaults: TrackPublishDefaults = {
      dtx: false,
      videoSimulcastLayers: props.options.hq
        ? [VideoPresets.h1080, VideoPresets.h720]
        : [VideoPresets.h540, VideoPresets.h216],
      red: !e2eeEnabled,
      videoCodec,
    };
    return {
      videoCaptureDefaults: videoCaptureDefaults,
      publishDefaults: publishDefaults,
      audioCaptureDefaults: {
        deviceId: props.userChoices.audioDeviceId ?? undefined,
      },
      adaptiveStream: true,
      dynacast: true,
      e2ee: keyProvider && worker && e2eeEnabled ? { keyProvider, worker } : undefined,
      singlePeerConnection: props.options.singlePeerConnection,
    };
  }, [props.userChoices, props.options.hq, props.options.codec]);

  const room = React.useMemo(() => new Room(roomOptions), []);
  const [waiting, setWaiting] = React.useState(props.waiting);

  React.useEffect(() => {
    if (e2eeEnabled) {
      keyProvider
        .setKey(decodePassphrase(e2eePassphrase))
        .then(() => {
          room.setE2EEEnabled(true).catch((e) => {
            if (e instanceof DeviceUnsupportedError) {
              alert(
                `You're trying to join an encrypted meeting, but your browser does not support it. Please update it to the latest version and try again.`,
              );
              console.error(e);
            } else {
              throw e;
            }
          });
        })
        .then(() => setE2eeSetupComplete(true));
    } else {
      setE2eeSetupComplete(true);
    }
  }, [e2eeEnabled, room, e2eePassphrase]);

  const connectOptions = React.useMemo((): RoomConnectOptions => {
    return {
      autoSubscribe: true,
    };
  }, []);

  React.useEffect(() => {
    room.on(RoomEvent.Disconnected, handleOnLeave);
    room.on(RoomEvent.EncryptionError, handleEncryptionError);
    room.on(RoomEvent.MediaDevicesError, handleError);

    if (e2eeSetupComplete) {
      room
        .connect(
          props.connectionDetails.serverUrl,
          props.connectionDetails.participantToken,
          connectOptions,
        )
        .catch((error) => {
          handleError(error);
        });
      // In the waiting room there is nothing to publish until the host admits us.
      if (!props.waiting) {
        enableDevices();
      }
    }
    return () => {
      room.off(RoomEvent.Disconnected, handleOnLeave);
      room.off(RoomEvent.EncryptionError, handleEncryptionError);
      room.off(RoomEvent.MediaDevicesError, handleError);
    };
  }, [e2eeSetupComplete, room, props.connectionDetails, props.userChoices]);

  React.useEffect(() => {
    if (!props.waiting) return;
    const onPermissions = (
      _prev: unknown,
      participant: { identity: string; permissions?: { canPublish?: boolean } },
    ) => {
      if (participant.identity !== room.localParticipant.identity) return;
      if (participant.permissions?.canPublish) {
        setWaiting(false);
        enableDevices();
      }
    };
    room.on(RoomEvent.ParticipantPermissionsChanged, onPermissions);
    return () => {
      room.off(RoomEvent.ParticipantPermissionsChanged, onPermissions);
    };
  }, [room, props.waiting, props.userChoices]);

  const lowPowerMode = useLowCPUOptimizer(room);

  function enableDevices() {
    if (props.userChoices.videoEnabled) {
      room.localParticipant.setCameraEnabled(true).catch((error) => {
        handleError(error);
      });
    }
    if (props.userChoices.audioEnabled) {
      room.localParticipant.setMicrophoneEnabled(true).catch((error) => {
        handleError(error);
      });
    }
  }

  const router = useRouter();
  const handleOnLeave = React.useCallback(() => router.push('/?left=1'), [router]);
  const handleError = React.useCallback((error: Error) => {
    console.error(error);
    alert(`Ocurrió un error inesperado: ${error.message}`);
  }, []);
  const handleEncryptionError = React.useCallback((error: Error) => {
    console.error(error);
    alert(
      `Encountered an unexpected encryption error, check the console logs for details: ${error.message}`,
    );
  }, []);

  React.useEffect(() => {
    if (lowPowerMode) {
      console.warn('Low power mode enabled');
    }
  }, [lowPowerMode]);

  return (
    <div className="lk-room-container">
      <RoomContext.Provider value={room}>
        <KeyboardShortcuts />
        <VideoConference
          chatMessageFormatter={formatChatMessageLinks}
          SettingsComponent={SHOW_SETTINGS_MENU ? SettingsMenu : undefined}
        />
        {props.host && <WaitingRoomPanel code={props.code} />}
        {waiting && <WaitingRoomNotice onLeave={() => room.disconnect()} />}
        <DebugMode />
        <RecordingIndicator />
      </RoomContext.Provider>
    </div>
  );
}
