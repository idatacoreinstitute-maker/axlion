import {
  BRANDED_MODELS,
  brandedModelById,
  brandedOptionLabel,
} from '../shared/modelPicker.mjs';

/**
 * Branded model picker, exact display names: Astra 1.0,
 * Kobi 1.0, Minto 1.0, Winsk 1.0, Axlion Dextram 3.2 (chat); Grolo Formian 2.0 (video,
 * not MiniCAD), Grolo Stillmin 1.0 (images), Grolo Vono 0.2 (voice),
 * Animatus 2.1 (animation), Sonaris 0.1 (music), Audion 1.0 (hearing),
 * Sculptor 1.5 (MiniCAD), Mendex 1.0 (Self-Heal), Veyra 1.0 (Alta), plus the
 * Vexeno decides I–IV (careful 120B / verification / cluster
 * debate / full orchestration), shown as picker one-liners.
 * Every option names its real
 * underlying model/engine — brands are presets, not fake models.
 * Chat brands switch the Groq chat model; create brands open the
 * real app.
 */
export interface BrandedConfigLike {
  id: string; configured: boolean; missingEnv: string[];
  availability: string; afrazStep: string | null;
}

export default function ModelPicker({
  value,
  onSelect,
  showNote = false,
  brandedConfig,
}: {
  value: string;
  onSelect: (id: string) => void;
  showNote?: boolean;
  /** Names-only server config (status.brandedModels). */
  brandedConfig?: BrandedConfigLike[];
}) {
  const selected = brandedModelById(value);
  const selectedConfig = brandedConfig?.find((m) => m.id === selected?.id);
  const specialty = BRANDED_MODELS.filter((m) => m.id.startsWith('vexeno-'));
  const dextram = BRANDED_MODELS.filter((m) => m.id.startsWith('dextram-'));
  const chat = BRANDED_MODELS.filter((m) => m.kind === 'chat' && !m.id.startsWith('vexeno-') && !m.id.startsWith('dextram-'));
  const create = BRANDED_MODELS.filter((m) => m.kind === 'app' && !m.id.startsWith('vexeno-'));
  return (
    <>
      <select
        aria-label="Model"
        title={selected?.note}
        value={selected?.id ?? 'axlion-dextram-3-2'}
        onChange={(e) => onSelect(e.target.value)}
      >
        <optgroup label="Chat">
          {chat.map((m) => (
            <option key={m.id} value={m.id}>
              {brandedOptionLabel(m)}
            </option>
          ))}
        </optgroup>
        <optgroup label="Create (opens the app)">
          {create.map((m) => (
            <option key={m.id} value={m.id}>
              {brandedOptionLabel(m)}
            </option>
          ))}
        </optgroup>
        <optgroup label="Dextram codes">
          {dextram.map((m) => (
            <option key={m.id} value={m.id}>
              {brandedOptionLabel(m)}
            </option>
          ))}
        </optgroup>
        <optgroup label="Vexeno decides">
          {specialty.map((m) => (
            <option key={m.id} value={m.id}>
              {brandedOptionLabel(m)}
            </option>
          ))}
        </optgroup>
      </select>
      {showNote && selected && (
        <span className="muted small">
          {selected.note}
          {selected.availability === 'unavailable' && ' UNAVAILABLE.'}
          {selectedConfig && !selectedConfig.configured && selectedConfig.missingEnv.length > 0
            && ` Missing config: ${selectedConfig.missingEnv.join(', ')}.`}
          {selectedConfig?.afrazStep && ` ${selectedConfig.afrazStep}`}
          {!selectedConfig && selected.availability === 'unavailable' && ` ${selected.afrazStep}`}
        </span>
      )}
    </>
  );
}
