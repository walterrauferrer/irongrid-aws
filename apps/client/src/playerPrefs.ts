export type ReticleThemeId = 'green' | 'cyan' | 'amber' | 'crimson' | 'white';
export type TankCamoId =
  | 'standard'
  | 'desert'
  | 'winter'
  | 'forest'
  | 'gold'
  | 'crimson'
  | 'pink'
  | 'cyan';

export interface PlayerPreferences {
  reticleTheme: ReticleThemeId;
  tankCamo: TankCamoId;
  aimSensitivity: number; // 0.5 .. 2.0
  masterVolume: number; // 0.1 .. 1.0
}

export const RETICLE_THEMES: Record<ReticleThemeId, { label: string; color: string }> = {
  green: { label: 'Verde Táctico', color: '#4ade80' },
  cyan: { label: 'Cian Óptico', color: '#38bdf8' },
  amber: { label: 'Ámbar Oro', color: '#facc15' },
  crimson: { label: 'Rojo Láser', color: '#f87171' },
  white: { label: 'Blanco Puro', color: '#f8fafc' },
};

export const TANK_CAMOS: Record<
  TankCamoId,
  { label: string; desc: string; swatch: string; tintHex: number | null; emissiveHex?: number }
> = {
  standard: {
    label: 'Estándar Histórico',
    desc: 'Gris Panzer (Eje) / Verde Oliva (Aliados)',
    swatch: '#5a6354',
    tintHex: null,
  },
  desert: {
    label: 'Arena del Desierto',
    desc: 'Camuflaje Afrika / Ocre cálido',
    swatch: '#c4a472',
    tintHex: 0xd8bd92,
  },
  winter: {
    label: 'Frente Invernal',
    desc: 'Blindaje blanco escarchado',
    swatch: '#cbd8e4',
    tintHex: 0xdce6f0,
  },
  forest: {
    label: 'Emboscada Nocturna',
    desc: 'Verde bosque oscuro táctico',
    swatch: '#384c35',
    tintHex: 0x7c9874,
  },
  gold: {
    label: 'Dorado Imperial',
    desc: 'Blindaje oro metálico brillante',
    swatch: '#facc15',
    tintHex: 0xffd23f,
    emissiveHex: 0x6b4c00,
  },
  crimson: {
    label: 'Rojo Carmesí',
    desc: 'Rojo intenso de alto contraste',
    swatch: '#ef4444',
    tintHex: 0xff3b3b,
    emissiveHex: 0x660b0b,
  },
  pink: {
    label: 'Rosa Neón',
    desc: 'Rosa vibrante imposible de ocultar',
    swatch: '#f472b6',
    tintHex: 0xff62c8,
    emissiveHex: 0x6b1048,
  },
  cyan: {
    label: 'Cian Eléctrico',
    desc: 'Turquesa futurista llamativo',
    swatch: '#22d3ee',
    tintHex: 0x38e8ff,
    emissiveHex: 0x0a5366,
  },
};

const STORAGE_KEY = 'protoblitz_player_prefs_v1';

export const DEFAULT_PLAYER_PREFS: PlayerPreferences = {
  reticleTheme: 'green',
  tankCamo: 'standard',
  aimSensitivity: 1.0,
  masterVolume: 0.85,
};

export function loadPlayerPreferences(): PlayerPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PLAYER_PREFS };
    const parsed = JSON.parse(raw) as Partial<PlayerPreferences>;
    return {
      reticleTheme:
        parsed.reticleTheme && parsed.reticleTheme in RETICLE_THEMES
          ? parsed.reticleTheme
          : DEFAULT_PLAYER_PREFS.reticleTheme,
      tankCamo:
        parsed.tankCamo && parsed.tankCamo in TANK_CAMOS
          ? parsed.tankCamo
          : DEFAULT_PLAYER_PREFS.tankCamo,
      aimSensitivity:
        typeof parsed.aimSensitivity === 'number' && Number.isFinite(parsed.aimSensitivity)
          ? Math.max(0.5, Math.min(2.0, parsed.aimSensitivity))
          : DEFAULT_PLAYER_PREFS.aimSensitivity,
      masterVolume:
        typeof parsed.masterVolume === 'number' && Number.isFinite(parsed.masterVolume)
          ? Math.max(0.1, Math.min(1.0, parsed.masterVolume))
          : DEFAULT_PLAYER_PREFS.masterVolume,
    };
  } catch {
    return { ...DEFAULT_PLAYER_PREFS };
  }
}

export function savePlayerPreferences(prefs: PlayerPreferences): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}
