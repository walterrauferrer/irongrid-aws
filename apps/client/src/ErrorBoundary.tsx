import React from 'react';
import { reportClientError } from './game/errorTelemetry';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Error inesperado en la interfaz 3D.',
    };
  }

  public componentDidCatch(error: Error, info: React.ErrorInfo): void {
    reportClientError('react_crash', error?.message || 'React ErrorBoundary crash', {
      component: info.componentStack?.trim().split('\n')[0]?.slice(0, 120),
    });
  }

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'radial-gradient(circle at top, #1e293b 0%, #020617 75%)',
          color: '#f8fafc',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          padding: 20,
        }}
      >
        <div
          style={{
            maxWidth: 460,
            width: '100%',
            background: 'rgba(15, 23, 42, 0.96)',
            border: '1px solid #ef4444',
            borderRadius: 14,
            padding: 24,
            boxShadow: '0 24px 60px rgba(0, 0, 0, 0.65)',
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 800, color: '#f87171', letterSpacing: 1 }}>
            ⚠️ RECUPERACIÓN AUTOMÁTICA · IRONBLITZ
          </div>
          <h1 style={{ margin: '8px 0 10px', fontSize: 22 }}>Ocurrió un error inesperado</h1>
          <p style={{ margin: '0 0 14px', fontSize: 13, color: '#cbd5e1', lineHeight: 1.5 }}>
            El incidente fue reportado automáticamente a los logs de monitoreo en AWS CloudWatch para su
            diagnóstico. Tu progreso y tus estadísticas están seguros.
          </p>
          <div
            style={{
              background: '#020617',
              border: '1px solid #334155',
              borderRadius: 8,
              padding: '10px 12px',
              fontSize: 12,
              fontFamily: 'monospace',
              color: '#fca5a5',
              marginBottom: 18,
              wordBreak: 'break-word',
            }}
          >
            {this.state.errorMessage}
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              style={{
                flex: 1,
                padding: '10px 14px',
                borderRadius: 8,
                border: '1px solid #475569',
                background: '#1e293b',
                color: '#f8fafc',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Reintentar
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                flex: 1,
                padding: '10px 14px',
                borderRadius: 8,
                border: 'none',
                background: 'linear-gradient(135deg, #f59e0b, #ea580c)',
                color: '#0f172a',
                fontWeight: 900,
                cursor: 'pointer',
              }}
            >
              ↻ Recargar Juego
            </button>
          </div>
        </div>
      </div>
    );
  }
}
