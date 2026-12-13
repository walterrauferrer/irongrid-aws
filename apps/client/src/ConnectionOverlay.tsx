import React from 'react';
import type { WsConnectionInfo } from './game/wsClient';

interface ConnectionOverlayProps {
  wsInfo: WsConnectionInfo;
  webglLost: boolean;
  inMatch: boolean;
  onRetry: () => void;
  onLeaveMatch: () => void;
  onRelogin: () => void;
}

/**
 * Production fault-recovery overlay for network drops, duplicate tabs (4001),
 * anti-spam rate limits (4008), expired Cognito sessions, and WebGL GPU context loss.
 */
export function ConnectionOverlay({
  wsInfo,
  webglLost,
  inMatch,
  onRetry,
  onLeaveMatch,
  onRelogin,
}: ConnectionOverlayProps): React.ReactElement | null {
  if (webglLost) {
    return (
      <div style={st.backdrop}>
        <div style={{ ...st.card, borderColor: '#f59e0b' }}>
          <div style={{ ...st.tag, color: '#fbbf24' }}>🖥️ ERROR GRÁFICO 3D (WEBGL)</div>
          <h2 style={st.title}>Contexto 3D interrumpido</h2>
          <p style={st.desc}>
            El navegador suspendió temporalmente la GPU (común en celulares al cambiar de app o al
            ahorrar batería). El incidente fue registrado automáticamente en CloudWatch.
          </p>
          <div style={st.actions}>
            <button type="button" onClick={() => window.location.reload()} style={st.primaryBtn}>
              ↻ Recargar vista 3D
            </button>
            {inMatch && (
              <button type="button" onClick={onLeaveMatch} style={st.secondaryBtn}>
                Volver al Garaje
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (wsInfo.connected) return null;

  if (wsInfo.phase === 'duplicate_session') {
    return (
      <div style={st.backdrop}>
        <div style={{ ...st.card, borderColor: '#f59e0b' }}>
          <div style={{ ...st.tag, color: '#fbbf24' }}>⚠️ SESIÓN DUPLICADA (4001)</div>
          <h2 style={st.title}>Tu cuenta se abrió en otra pestaña o dispositivo</h2>
          <p style={st.desc}>
            Por seguridad y protección anti-bots, ProtoBlitz permite 1 conexión activa por cuenta de
            Amazon Cognito.
          </p>
          <div style={st.actions}>
            <button type="button" onClick={onRetry} style={st.primaryBtn}>
              Tomar control aquí
            </button>
            {inMatch && (
              <button type="button" onClick={onLeaveMatch} style={st.secondaryBtn}>
                Volver al Garaje
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (wsInfo.phase === 'rate_limited') {
    return (
      <div style={st.backdrop}>
        <div style={{ ...st.card, borderColor: '#ef4444' }}>
          <div style={{ ...st.tag, color: '#f87171' }}>🛡️ PROTECCIÓN ANTI-SPAM (4008)</div>
          <h2 style={st.title}>Límite de tráfico superado</h2>
          <p style={st.desc}>
            El servidor cerró temporalmente la conexión al detectar demasiados mensajes por segundo.
            Esperá un instante y volvé a conectarte.
          </p>
          <div style={st.actions}>
            <button type="button" onClick={onRetry} style={st.primaryBtn}>
              ↻ Reconectar
            </button>
            {inMatch && (
              <button type="button" onClick={onLeaveMatch} style={st.secondaryBtn}>
                Volver al Garaje
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (wsInfo.phase === 'auth_failed') {
    return (
      <div style={st.backdrop}>
        <div style={{ ...st.card, borderColor: '#38bdf8' }}>
          <div style={{ ...st.tag, color: '#38bdf8' }}>🔐 AUTENTICACIÓN COGNITO</div>
          <h2 style={st.title}>Tu sesión expiró o no pudo validarse</h2>
          <p style={st.desc}>
            El token JWT de Amazon Cognito venció o el servidor rechazó la credencial. Iniciá sesión
            nuevamente para continuar jugando.
          </p>
          <div style={st.actions}>
            <button type="button" onClick={onRetry} style={st.secondaryBtn}>
              Reintentar conexión
            </button>
            <button type="button" onClick={onRelogin} style={st.primaryBtn}>
              Iniciar sesión de nuevo
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Full modal only when offline OR reconnection failed multiple times; light banner handles brief 1-2s hiccups!
  if (wsInfo.phase === 'offline' || (wsInfo.phase === 'reconnecting' && wsInfo.attempt >= 2)) {
    const isOffline = wsInfo.phase === 'offline';
    return (
      <div style={st.backdrop}>
        <div style={{ ...st.card, borderColor: '#ef4444' }}>
          <div style={{ ...st.tag, color: '#f87171' }}>
            {isOffline ? '📡 SIN CONEXIÓN A INTERNET' : '🔄 RECONECTANDO CON AWS (US-EAST-2)'}
          </div>
          <h2 style={st.title}>
            {isOffline ? 'Conexión de red interrumpida' : 'Servidor momentáneamente inaccesible'}
          </h2>
          <p style={st.desc}>
            {isOffline
              ? 'Verificá tu Wi-Fi o datos móviles. Reconectaremos automáticamente apenas vuelva internet.'
              : `Reintentando conexión automáticamente (intento #${wsInfo.attempt}). Si el contenedor ECS está reiniciando, suele recuperarse en menos de 30 segundos.`}
          </p>
          <div style={st.actions}>
            <button type="button" onClick={onRetry} style={st.primaryBtn}>
              ↻ Reintentar ahora
            </button>
            {inMatch && (
              <button type="button" onClick={onLeaveMatch} style={st.secondaryBtn}>
                Salir al Garaje
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return null;
}

const st: Record<string, React.CSSProperties> = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 90,
    background: 'rgba(2, 6, 23, 0.78)',
    backdropFilter: 'blur(5px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    fontFamily: 'system-ui, -apple-system, sans-serif',
  },
  card: {
    maxWidth: 440,
    width: '100%',
    background: 'rgba(15, 23, 42, 0.97)',
    border: '1px solid #ef4444',
    borderRadius: 14,
    padding: 22,
    color: '#f8fafc',
    boxShadow: '0 24px 60px rgba(0, 0, 0, 0.7)',
  },
  tag: {
    fontSize: 11,
    fontWeight: 900,
    letterSpacing: 1,
    marginBottom: 6,
  },
  title: {
    margin: '0 0 8px',
    fontSize: 19,
  },
  desc: {
    margin: '0 0 18px',
    fontSize: 13,
    color: '#cbd5e1',
    lineHeight: 1.5,
  },
  actions: {
    display: 'flex',
    gap: 10,
    flexWrap: 'wrap',
  },
  primaryBtn: {
    flex: 1,
    minWidth: 140,
    padding: '10px 14px',
    borderRadius: 8,
    border: 'none',
    background: 'linear-gradient(135deg, #f59e0b, #ea580c)',
    color: '#0f172a',
    fontWeight: 900,
    cursor: 'pointer',
    fontSize: 13,
  },
  secondaryBtn: {
    flex: 1,
    minWidth: 130,
    padding: '10px 14px',
    borderRadius: 8,
    border: '1px solid #475569',
    background: '#1e293b',
    color: '#f8fafc',
    fontWeight: 700,
    cursor: 'pointer',
    fontSize: 13,
  },
};
