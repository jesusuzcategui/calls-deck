'use client';

import React from 'react';
import { useRemoteParticipants } from '@livekit/components-react';
import { RoomEvent } from 'livekit-client';
import { WAITING_ATTRIBUTE } from './calls-waiting';

const panel: React.CSSProperties = {
  position: 'fixed',
  top: '1rem',
  right: '1rem',
  zIndex: 50,
  maxWidth: 'min(22rem, calc(100vw - 2rem))',
  padding: '0.75rem',
  borderRadius: '0.5rem',
  background: 'var(--lk-bg2, #1e1e1e)',
  boxShadow: '0 4px 16px rgba(0, 0, 0, 0.4)',
};

/** Host side: guests in the waiting room, with admit and reject buttons. */
export function WaitingRoomPanel({ code }: { code: string }) {
  const participants = useRemoteParticipants({
    updateOnlyOn: [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.ParticipantAttributesChanged,
    ],
  });
  const waiting = participants.filter((p) => p.attributes[WAITING_ATTRIBUTE] === 'true');
  const [busy, setBusy] = React.useState<string | undefined>(undefined);
  const [error, setError] = React.useState<string | undefined>(undefined);

  const decide = async (identity: string, action: 'admit' | 'reject') => {
    setBusy(identity);
    setError(undefined);
    try {
      const resp = await fetch('/api/admit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, identity, action }),
      });
      if (!resp.ok) setError('No se pudo completar. Inténtalo de nuevo.');
    } catch {
      setError('No se pudo completar. Inténtalo de nuevo.');
    } finally {
      setBusy(undefined);
    }
  };

  if (waiting.length === 0) return null;
  return (
    <section style={panel} aria-live="polite" aria-label="Sala de espera">
      <p style={{ margin: '0 0 0.5rem', fontWeight: 600 }}>En sala de espera</p>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: '0.5rem' }}>
        {waiting.map((p) => (
          <li key={p.identity} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {p.name || 'Invitado'}
            </span>
            <button
              className="lk-button"
              disabled={busy === p.identity}
              onClick={() => decide(p.identity, 'admit')}
            >
              Admitir
            </button>
            <button
              className="lk-button"
              disabled={busy === p.identity}
              onClick={() => decide(p.identity, 'reject')}
              aria-label={`Rechazar a ${p.name || 'Invitado'}`}
            >
              Rechazar
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" style={{ margin: '0.5rem 0 0' }}>
          {error}
        </p>
      )}
    </section>
  );
}

/** Guest side: covers the call until the host admits them. */
export function WaitingRoomNotice({ onLeave }: { onLeave: () => void }) {
  return (
    <div
      role="status"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        display: 'grid',
        placeItems: 'center',
        background: 'var(--lk-bg, #111)',
        padding: '1rem',
        textAlign: 'center',
      }}
    >
      <div style={{ maxWidth: '26rem' }}>
        <p style={{ fontSize: '1.25rem', fontWeight: 600 }}>
          Esperando que el anfitrión te admita…
        </p>
        <p>Llegaste antes de la hora. Cuando el anfitrión te dé entrada, pasarás a la llamada.</p>
        <button className="lk-button" onClick={onLeave}>
          Salir
        </button>
      </div>
    </div>
  );
}
